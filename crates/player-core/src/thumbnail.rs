//! Off-main-thread video thumbnail extraction using an isolated headless `libmpv`
//! (`vo=image`) context, cached on disk by file fingerprint (`path + size + mtime`).
//!
//! Concurrency guarantees (`docs/DESIGN.md` §§1.2 & 2.2):
//! - Never runs on the OS UI main thread; callers invoke via `spawn_blocking`.
//! - Bounded worker semaphore limits parallel decodes to avoid CPU/I/O contention.
//! - Per-fingerprint deduplication prevents duplicate extraction for the same file.
//! - Atomic write-and-rename ensures no truncated JPEG is ever read from cache.

use std::collections::HashMap;
#[cfg(not(target_os = "ios"))]
use std::ffi::{c_char, CString};
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "ios"))]
use std::ptr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::UNIX_EPOCH;
#[cfg(not(target_os = "ios"))]
use std::time::{Duration, Instant};

#[cfg(not(target_os = "ios"))]
use tracing::{debug, warn};

use crate::error::{PlayerError, Result};
#[cfg(not(target_os = "ios"))]
use crate::ffi;

const MAX_CONCURRENT_EXTRACTIONS: usize = 2;
const MAX_CACHED_THUMBNAILS: usize = 200;
#[cfg(not(target_os = "ios"))]
const EXTRACTION_TIMEOUT: Duration = Duration::from_secs(8);

static TEMP_DIR_COUNTER: AtomicU64 = AtomicU64::new(1);

/// Computes a deterministic 128-bit hex fingerprint from `path`, file size, and mtime.
pub fn compute_file_fingerprint(path: &Path) -> Result<String> {
    let meta = fs::metadata(path).map_err(|e| {
        PlayerError::InvalidArgument(format!("cannot stat media file for thumbnail: {e}"))
    })?;
    if !meta.is_file() {
        return Err(PlayerError::InvalidArgument(
            "thumbnail target is not a regular file".into(),
        ));
    }
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let size = meta.len();
    let mtime_nanos = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    Ok(hash_fingerprint_128(
        &canonical.to_string_lossy(),
        size,
        mtime_nanos,
    ))
}

fn hash_fingerprint_128(path: &str, size: u64, mtime_nanos: u128) -> String {
    // Two independent FNV-1a 64-bit lanes for a fast, deterministic 128-bit cache key.
    let mut h1: u64 = 0xcbf2_9ce4_8422_2325;
    let mut h2: u64 = 0x8422_2325_cbf2_9ce4;
    let prime1: u64 = 0x0000_0100_0000_01b3;
    let prime2: u64 = 0x0000_0100_0000_0163;

    let mut feed = |bytes: &[u8]| {
        for &b in bytes {
            h1 ^= u64::from(b);
            h1 = h1.wrapping_mul(prime1);
            h2 ^= u64::from(b).wrapping_add(0x9e);
            h2 = h2.wrapping_mul(prime2);
        }
    };

    feed(path.as_bytes());
    feed(&[0]);
    feed(&size.to_le_bytes());
    feed(&[0]);
    feed(&mtime_nanos.to_le_bytes());

    format!("{h1:016x}{h2:016x}")
}

/// Simple bounded semaphore keeping parallel CPU/disk thumbnail decodes capped.
struct ConcurrencyGate {
    state: Mutex<usize>,
    cvar: Condvar,
    max: usize,
}

impl ConcurrencyGate {
    fn new(max: usize) -> Self {
        Self {
            state: Mutex::new(0),
            cvar: Condvar::new(),
            max: max.max(1),
        }
    }

    fn acquire(&self) -> GatePermit<'_> {
        let mut active = self.state.lock().unwrap();
        while *active >= self.max {
            active = self.cvar.wait(active).unwrap();
        }
        *active += 1;
        GatePermit { gate: self }
    }
}

struct GatePermit<'a> {
    gate: &'a ConcurrencyGate,
}

impl Drop for GatePermit<'_> {
    fn drop(&mut self) {
        let mut active = self.gate.state.lock().unwrap();
        *active = active.saturating_sub(1);
        self.gate.cvar.notify_one();
    }
}

/// Disk-backed thumbnail cache with per-key deduplication and bounded worker concurrency.
pub struct ThumbnailCache {
    cache_dir: PathBuf,
    in_flight: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    gate: ConcurrencyGate,
}

impl ThumbnailCache {
    pub fn new(cache_dir: PathBuf) -> Self {
        Self {
            cache_dir,
            in_flight: Mutex::new(HashMap::new()),
            gate: ConcurrencyGate::new(MAX_CONCURRENT_EXTRACTIONS),
        }
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    /// Returns cached JPEG bytes if present; otherwise extracts a frame at ~10% duration
    /// via a headless `libmpv` (`vo=image`) context and caches it atomically on disk.
    pub fn get_or_generate_jpeg(&self, media_path: &Path) -> Result<Vec<u8>> {
        let fingerprint = compute_file_fingerprint(media_path)?;
        let cache_path = self.cache_dir.join(format!("{fingerprint}.jpg"));

        // Fast path: cache hit requires zero locks beyond a direct file read.
        if let Ok(bytes) = fs::read(&cache_path) {
            if is_valid_jpeg(&bytes) {
                return Ok(bytes);
            }
        }

        // Deduplicate concurrent requests for the exact same file fingerprint.
        let key_lock = {
            let mut map = self.in_flight.lock().unwrap();
            Arc::clone(
                map.entry(fingerprint.clone())
                    .or_insert_with(|| Arc::new(Mutex::new(()))),
            )
        };
        let _key_guard = key_lock.lock().unwrap();

        // Re-check disk after acquiring per-key lock in case a sibling call finished first.
        if let Ok(bytes) = fs::read(&cache_path) {
            if is_valid_jpeg(&bytes) {
                return Ok(bytes);
            }
        }

        let _permit = self.gate.acquire();
        fs::create_dir_all(&self.cache_dir).map_err(|e| {
            PlayerError::InvalidArgument(format!("failed to create thumbnail cache dir: {e}"))
        })?;

        let jpeg = extract_frame_with_libmpv(media_path, &self.cache_dir, "10%")
            .or_else(|_| extract_frame_with_libmpv(media_path, &self.cache_dir, "0"))?;

        // Atomic write via temporary file so readers never observe partial JPEGs.
        let tmp_name = format!(
            "{fingerprint}.tmp.{}.jpg",
            TEMP_DIR_COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let tmp_path = self.cache_dir.join(tmp_name);
        if fs::write(&tmp_path, &jpeg).is_ok() {
            let _ = fs::rename(&tmp_path, &cache_path);
        }
        prune_old_entries(&self.cache_dir, MAX_CACHED_THUMBNAILS);

        Ok(jpeg)
    }

    /// Convenience wrapper returning a `data:image/jpeg;base64,...` URI for direct WebView rendering.
    pub fn get_or_generate_data_uri(&self, media_path: &Path) -> Result<String> {
        let bytes = self.get_or_generate_jpeg(media_path)?;
        Ok(format!("data:image/jpeg;base64,{}", encode_base64(&bytes)))
    }
}

#[cfg(target_os = "ios")]
fn extract_frame_with_libmpv(
    _media_path: &Path,
    _base_tmp_dir: &Path,
    _start_pos: &str,
) -> Result<Vec<u8>> {
    Err(PlayerError::InvalidArgument(
        "headless libmpv thumbnails are unavailable on iOS".into(),
    ))
}

#[cfg(not(target_os = "ios"))]
fn extract_frame_with_libmpv(
    media_path: &Path,
    base_tmp_dir: &Path,
    start_pos: &str,
) -> Result<Vec<u8>> {
    let seq = TEMP_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
    let out_dir = base_tmp_dir.join(format!("work-{}-{seq}", std::process::id()));
    fs::create_dir_all(&out_dir)
        .map_err(|e| PlayerError::InvalidArgument(format!("cannot create work dir: {e}")))?;

    let result = run_headless_mpv_screenshot(media_path, &out_dir, start_pos);
    let _ = fs::remove_dir_all(&out_dir);
    #[cfg(target_os = "macos")]
    let result = result.or_else(|_| run_headless_mpv_sw_render(media_path, start_pos));
    result
}

#[cfg(target_os = "macos")]
fn run_headless_mpv_sw_render(media_path: &Path, start_pos: &str) -> Result<Vec<u8>> {
    use std::ffi::{c_int, c_void};

    let ctx = unsafe { ffi::mpv_create() };
    if ctx.is_null() {
        return Err(PlayerError::CreateFailed);
    }

    struct MpvGuard(*mut ffi::mpv_handle);
    impl Drop for MpvGuard {
        fn drop(&mut self) {
            unsafe { ffi::mpv_terminate_destroy(self.0) };
        }
    }
    struct RenderGuard(*mut ffi::mpv_render_context);
    impl Drop for RenderGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { ffi::mpv_render_context_free(self.0) };
            }
        }
    }

    let mpv_guard = MpvGuard(ctx);

    let opts: &[(&str, &str)] = &[
        ("config", "no"),
        ("terminal", "no"),
        ("load-scripts", "no"),
        ("ytdl", "no"),
        ("osc", "no"),
        ("osd-level", "0"),
        ("input-default-bindings", "no"),
        ("input-vo-keyboard", "no"),
        ("input-cursor", "no"),
        ("audio", "no"),
        ("sub", "no"),
        ("hwdec", "no"),
        ("idle", "yes"),
        ("pause", "yes"),
        ("vo", "libmpv"),
        ("start", start_pos),
    ];

    for &(k, v) in opts {
        let ck = CString::new(k).expect("static key");
        let cv = CString::new(v)
            .map_err(|_| PlayerError::InvalidArgument(format!("NUL byte in option {k}")))?;
        let rc = unsafe { ffi::mpv_set_option_string(mpv_guard.0, ck.as_ptr(), cv.as_ptr()) };
        if rc < 0 && k == "vo" {
            return Err(PlayerError::Mpv {
                code: rc,
                message: format!("failed to configure headless vo=libmpv ({rc})"),
            });
        }
    }

    let init_rc = unsafe { ffi::mpv_initialize(mpv_guard.0) };
    if init_rc < 0 {
        return Err(PlayerError::Mpv {
            code: init_rc,
            message: "failed to initialize headless sw-render libmpv context".into(),
        });
    }

    let mut render_ctx: *mut ffi::mpv_render_context = ptr::null_mut();
    let api_sw = c"sw";
    let mut create_params = [
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_API_TYPE,
            data: api_sw.as_ptr() as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_INVALID,
            data: ptr::null_mut(),
        },
    ];
    let rc = unsafe {
        ffi::mpv_render_context_create(&mut render_ctx, mpv_guard.0, create_params.as_mut_ptr())
    };
    if rc < 0 || render_ctx.is_null() {
        return Err(PlayerError::Mpv {
            code: rc,
            message: "failed to create libmpv software render context".into(),
        });
    }
    // Declare after `mpv_guard` so `render_guard` is dropped before `mpv_terminate_destroy`.
    let render_guard = RenderGuard(render_ctx);

    let path_str = media_path.to_string_lossy();
    let c_cmd = CString::new("loadfile").unwrap();
    let c_path = CString::new(path_str.as_ref())
        .map_err(|_| PlayerError::InvalidArgument("NUL byte in media path".into()))?;
    let args: [*const c_char; 3] = [c_cmd.as_ptr(), c_path.as_ptr(), ptr::null()];
    let cmd_rc = unsafe { ffi::mpv_command(mpv_guard.0, args.as_ptr()) };
    if cmd_rc < 0 {
        return Err(PlayerError::Mpv {
            code: cmd_rc,
            message: "failed to queue sw-render thumbnail loadfile".into(),
        });
    }

    let mut frame_ready = false;
    let deadline = Instant::now() + EXTRACTION_TIMEOUT;
    while Instant::now() < deadline {
        let flags = unsafe { ffi::mpv_render_context_update(render_guard.0) };
        if (flags & ffi::MPV_RENDER_UPDATE_FRAME) != 0 {
            frame_ready = true;
            break;
        }
        let ev_ptr = unsafe { ffi::mpv_wait_event(mpv_guard.0, 0.05) };
        if ev_ptr.is_null() {
            continue;
        }
        let ev = unsafe { &*ev_ptr };
        if ev.event_id == ffi::MPV_EVENT_END_FILE || ev.event_id == ffi::MPV_EVENT_SHUTDOWN {
            break;
        }
    }

    if !frame_ready {
        return Err(PlayerError::InvalidArgument(
            "no thumbnail frame decoded for sw render".into(),
        ));
    }

    let mut dwidth: i64 = 0;
    let mut dheight: i64 = 0;
    unsafe {
        let _ = ffi::mpv_get_property(
            mpv_guard.0,
            c"dwidth".as_ptr(),
            ffi::MPV_FORMAT_INT64,
            &mut dwidth as *mut i64 as *mut c_void,
        );
        let _ = ffi::mpv_get_property(
            mpv_guard.0,
            c"dheight".as_ptr(),
            ffi::MPV_FORMAT_INT64,
            &mut dheight as *mut i64 as *mut c_void,
        );
    }

    let (src_w, src_h) = if dwidth > 0 && dheight > 0 {
        (dwidth as usize, dheight as usize)
    } else {
        (480usize, 270usize)
    };
    let out_w = 480usize.min(src_w.max(16));
    let out_h =
        (((src_h as f64) * (out_w as f64) / (src_w as f64)).round() as usize).max(16) & !1usize;
    let out_h = out_h.max(2);
    let stride = out_w * 4;
    let mut pixels = vec![0u8; stride * out_h];

    let mut sw_size: [c_int; 2] = [out_w as c_int, out_h as c_int];
    let sw_format = c"rgba";
    let mut sw_stride: usize = stride;
    let mut render_params = [
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_SW_SIZE,
            data: sw_size.as_mut_ptr() as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_SW_FORMAT,
            data: sw_format.as_ptr() as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_SW_STRIDE,
            data: &mut sw_stride as *mut usize as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_SW_POINTER,
            data: pixels.as_mut_ptr() as *mut c_void,
        },
        ffi::mpv_render_param {
            type_: ffi::MPV_RENDER_PARAM_INVALID,
            data: ptr::null_mut(),
        },
    ];

    let render_rc =
        unsafe { ffi::mpv_render_context_render(render_guard.0, render_params.as_mut_ptr()) };
    if render_rc < 0 {
        return Err(PlayerError::Mpv {
            code: render_rc,
            message: "failed to render sw thumbnail frame".into(),
        });
    }

    let bytes = crate::macos_image::encode_pixels(
        &pixels,
        out_w,
        out_h,
        stride,
        crate::macos_image::PixelLayout::Rgba,
        crate::macos_image::ImageFormat::Jpeg { quality: 0.82 },
    )?;
    if !is_valid_jpeg(&bytes) {
        return Err(PlayerError::InvalidArgument(
            "sw-rendered thumbnail is not a valid JPEG".into(),
        ));
    }
    debug!(
        bytes = bytes.len(),
        out_w, out_h, start_pos, "extracted video thumbnail via sw render"
    );
    Ok(bytes)
}

#[cfg(not(target_os = "ios"))]
fn run_headless_mpv_screenshot(
    media_path: &Path,
    out_dir: &Path,
    start_pos: &str,
) -> Result<Vec<u8>> {
    let ctx = unsafe { ffi::mpv_create() };
    if ctx.is_null() {
        return Err(PlayerError::CreateFailed);
    }

    // RAII guard ensures `mpv_terminate_destroy` always runs on early returns.
    struct Guard(*mut ffi::mpv_handle);
    impl Drop for Guard {
        fn drop(&mut self) {
            unsafe { ffi::mpv_terminate_destroy(self.0) };
        }
    }
    let guard = Guard(ctx);

    let out_dir_str = out_dir.to_string_lossy().into_owned();
    let opts: &[(&str, &str)] = &[
        ("config", "no"),
        ("terminal", "no"),
        ("load-scripts", "no"),
        ("ytdl", "no"),
        ("osc", "no"),
        ("osd-level", "0"),
        ("input-default-bindings", "no"),
        ("input-vo-keyboard", "no"),
        ("input-cursor", "no"),
        ("audio", "no"),
        ("sub", "no"),
        ("hwdec", "no"),
        ("idle", "yes"),
        ("vo", "image"),
        ("vo-image-format", "jpeg"),
        ("vo-image-jpeg-quality", "82"),
        ("vo-image-outdir", &out_dir_str),
        ("vf", "scale=480:-2"),
        ("frames", "1"),
        ("start", start_pos),
    ];

    for &(k, v) in opts {
        let ck = CString::new(k).expect("static key");
        let cv = CString::new(v)
            .map_err(|_| PlayerError::InvalidArgument(format!("NUL byte in option {k}")))?;
        let rc = unsafe { ffi::mpv_set_option_string(guard.0, ck.as_ptr(), cv.as_ptr()) };
        if rc < 0 && k == "vo" {
            return Err(PlayerError::Mpv {
                code: rc,
                message: format!("failed to configure headless vo=image ({rc})"),
            });
        }
    }

    let init_rc = unsafe { ffi::mpv_initialize(guard.0) };
    if init_rc < 0 {
        return Err(PlayerError::Mpv {
            code: init_rc,
            message: "failed to initialize headless thumbnail libmpv context".into(),
        });
    }

    let path_str = media_path.to_string_lossy();
    let c_cmd = CString::new("loadfile").unwrap();
    let c_path = CString::new(path_str.as_ref())
        .map_err(|_| PlayerError::InvalidArgument("NUL byte in media path".into()))?;
    let args: [*const c_char; 3] = [c_cmd.as_ptr(), c_path.as_ptr(), ptr::null()];
    let cmd_rc = unsafe { ffi::mpv_command(guard.0, args.as_ptr()) };
    if cmd_rc < 0 {
        return Err(PlayerError::Mpv {
            code: cmd_rc,
            message: "failed to queue thumbnail loadfile".into(),
        });
    }

    let deadline = Instant::now() + EXTRACTION_TIMEOUT;
    while Instant::now() < deadline {
        let remaining = deadline
            .saturating_duration_since(Instant::now())
            .as_secs_f64()
            .min(0.25);
        let ev_ptr = unsafe { ffi::mpv_wait_event(guard.0, remaining) };
        if ev_ptr.is_null() {
            continue;
        }
        let ev = unsafe { &*ev_ptr };
        if ev.event_id == ffi::MPV_EVENT_END_FILE || ev.event_id == ffi::MPV_EVENT_SHUTDOWN {
            break;
        }
    }

    // Destroy libmpv before reading output so vo_image flushes and closes the JPEG cleanly.
    drop(guard);

    let jpeg_path = fs::read_dir(out_dir)
        .ok()
        .and_then(|entries| {
            entries
                .flatten()
                .map(|e| e.path())
                .find(|p| p.extension().and_then(|ext| ext.to_str()) == Some("jpg"))
        })
        .ok_or_else(|| {
            warn!(start_pos, "headless libmpv produced no thumbnail frame");
            PlayerError::InvalidArgument("no thumbnail frame extracted".into())
        })?;

    let bytes = fs::read(&jpeg_path)
        .map_err(|e| PlayerError::InvalidArgument(format!("failed to read thumbnail: {e}")))?;
    if !is_valid_jpeg(&bytes) {
        return Err(PlayerError::InvalidArgument(
            "extracted thumbnail is not a valid JPEG".into(),
        ));
    }
    debug!(bytes = bytes.len(), start_pos, "extracted video thumbnail");
    Ok(bytes)
}

fn is_valid_jpeg(bytes: &[u8]) -> bool {
    bytes.len() > 16 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF
}

fn prune_old_entries(cache_dir: &Path, max_entries: usize) {
    let Ok(entries) = fs::read_dir(cache_dir) else {
        return;
    };
    let mut files: Vec<(PathBuf, std::time::SystemTime)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jpg") {
                return None;
            }
            let modified = entry.metadata().ok()?.modified().ok()?;
            Some((path, modified))
        })
        .collect();

    if files.len() <= max_entries {
        return;
    }
    files.sort_by_key(|(_, mtime)| *mtime);
    let to_remove = files.len() - max_entries;
    for (path, _) in files.into_iter().take(to_remove) {
        let _ = fs::remove_file(path);
    }
}

/// Minimal standard Base64 encoder (RFC 4648) avoiding extra crate dependencies.
pub fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };

        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fingerprint_changes_when_file_size_changes() {
        let dir = std::env::temp_dir().join(format!("zoet-fp-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        fs::write(&file, b"initial-bytes").unwrap();
        let fp1 = compute_file_fingerprint(&file).unwrap();

        fs::write(&file, b"initial-bytes-extended").unwrap();
        let fp2 = compute_file_fingerprint(&file).unwrap();

        assert_eq!(fp1.len(), 32);
        assert_ne!(fp1, fp2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn cache_returns_preexisting_disk_thumbnail_without_extraction() {
        let dir = std::env::temp_dir().join(format!("zoet-thumb-hit-{}", std::process::id()));
        let cache_dir = dir.join("cache");
        fs::create_dir_all(&cache_dir).unwrap();

        let media = dir.join("movie.mkv");
        fs::write(&media, b"fake-video-payload").unwrap();
        let fp = compute_file_fingerprint(&media).unwrap();

        let fake_jpeg = vec![
            0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00, 0x01, 0x01, 0x00,
            0x00, 0x01, 0x00, 0x01, 0xFF, 0xD9,
        ];
        fs::write(cache_dir.join(format!("{fp}.jpg")), &fake_jpeg).unwrap();

        let cache = ThumbnailCache::new(cache_dir);
        let uri = cache.get_or_generate_data_uri(&media).unwrap();
        assert!(uri.starts_with("data:image/jpeg;base64,"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn base64_encodes_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn extracts_and_caches_real_jpeg_thumbnail_when_ffmpeg_is_present() {
        let dir = std::env::temp_dir().join(format!("zoet-thumb-live-{}", std::process::id()));
        let cache_dir = dir.join("cache");
        fs::create_dir_all(&dir).unwrap();
        let video = dir.join("sample.mp4");

        let status = std::process::Command::new("ffmpeg")
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x360:rate=24:duration=2",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&video)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();

        if let Ok(st) = status {
            if st.success() {
                let cache = ThumbnailCache::new(cache_dir.clone());
                let bytes = cache
                    .get_or_generate_jpeg(&video)
                    .expect("should extract real JPEG via headless libmpv");
                assert!(is_valid_jpeg(&bytes));

                let fp = compute_file_fingerprint(&video).unwrap();
                assert!(cache_dir.join(format!("{fp}.jpg")).is_file());

                // Second call serves straight from disk cache.
                let cached = cache.get_or_generate_jpeg(&video).unwrap();
                assert_eq!(bytes, cached);
            }
        }
        let _ = fs::remove_dir_all(&dir);
    }
}
