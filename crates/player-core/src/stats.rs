//! On-demand playback diagnostics ("Stats for nerds").
//!
//! Stats are read with one-shot `mpv_get_property_string` calls only while the
//! frontend panel is open, so no extra properties are observed during normal playback.
//! Node-valued properties (`video-params`, `demuxer-cache-state`, ...) are returned by
//! libmpv as JSON text and parsed here.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Snapshot of decoder, renderer, audio, and cache diagnostics for the stats overlay.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStats {
    pub file_format: Option<String>,
    pub file_size: Option<u64>,
    pub video_out: Option<String>,

    pub video_codec: Option<String>,
    pub video_codec_desc: Option<String>,
    pub video_profile: Option<String>,
    pub source_width: Option<u32>,
    pub source_height: Option<u32>,
    pub display_width: Option<u32>,
    pub display_height: Option<u32>,
    pub container_fps: Option<f64>,
    pub estimated_fps: Option<f64>,
    pub display_fps: Option<f64>,
    pub video_bitrate: Option<f64>,
    pub hwdec: Option<String>,
    pub pixel_format: Option<String>,
    pub hw_pixel_format: Option<String>,
    pub color_matrix: Option<String>,
    pub color_levels: Option<String>,
    pub primaries: Option<String>,
    pub transfer: Option<String>,
    pub sig_peak: Option<f64>,
    pub hdr: bool,

    pub audio_codec: Option<String>,
    pub audio_codec_desc: Option<String>,
    pub audio_profile: Option<String>,
    pub audio_channels: Option<String>,
    pub audio_channel_count: Option<u32>,
    pub audio_sample_rate: Option<u32>,
    pub audio_format: Option<String>,
    pub audio_bitrate: Option<f64>,

    pub cache_duration: Option<f64>,
    pub cache_forward_bytes: Option<u64>,
    pub cache_total_bytes: Option<u64>,
    pub cache_speed: Option<f64>,
    pub raw_input_rate: Option<f64>,
    pub via_network: bool,

    pub dropped_frames: Option<u64>,
    pub decoder_dropped_frames: Option<u64>,
    pub delayed_frames: Option<u64>,
    pub mistimed_frames: Option<u64>,
    pub avsync: Option<f64>,

    /// File names (without directories) of the GLSL shaders currently loaded in mpv.
    pub shaders: Vec<String>,
}

/// Every property read by [`PlaybackStats::collect`]. Kept public so tests and
/// engine implementations can see the exact (small) read set.
pub const STATS_PROPERTIES: &[&str] = &[
    "file-format",
    "file-size",
    "current-vo",
    "current-tracks/video",
    "current-tracks/audio",
    "video-params",
    "osd-dimensions",
    "container-fps",
    "estimated-vf-fps",
    "display-fps",
    "video-bitrate",
    "hwdec-current",
    "audio-params",
    "audio-bitrate",
    "demuxer-cache-state",
    "cache-speed",
    "demuxer-via-network",
    "frame-drop-count",
    "decoder-frame-drop-count",
    "vo-delayed-frame-count",
    "mistimed-frame-count",
    "avsync",
    "glsl-shaders",
];

impl PlaybackStats {
    /// Builds a stats snapshot from a property getter returning libmpv's string form
    /// (`None` when the property is unavailable, e.g. no video track).
    pub fn collect(get: impl Fn(&str) -> Option<String>) -> Self {
        let text = |name: &str| get(name).filter(|s| !s.is_empty());
        let float = |name: &str| text(name).and_then(|s| s.trim().parse::<f64>().ok());
        let int = |name: &str| float(name).filter(|v| *v >= 0.0).map(|v| v as u64);
        let json = |name: &str| text(name).and_then(|s| serde_json::from_str::<Value>(&s).ok());

        let vtrack = json("current-tracks/video");
        let atrack = json("current-tracks/audio");
        let vparams = json("video-params");
        let aparams = json("audio-params");
        let osd = json("osd-dimensions");
        let cache = json("demuxer-cache-state");

        let (display_width, display_height) = osd
            .as_ref()
            .map(|o| {
                let w = num(o, "w") - num(o, "ml") - num(o, "mr");
                let h = num(o, "h") - num(o, "mt") - num(o, "mb");
                (positive_u32(w), positive_u32(h))
            })
            .unwrap_or((None, None));

        let transfer = str_field(vparams.as_ref(), "gamma");
        let hdr = matches!(transfer.as_deref(), Some("pq" | "hlg"));

        Self {
            file_format: text("file-format"),
            file_size: int("file-size"),
            video_out: text("current-vo"),

            video_codec: str_field(vtrack.as_ref(), "codec"),
            video_codec_desc: str_field(vtrack.as_ref(), "codec-desc"),
            video_profile: str_field(vtrack.as_ref(), "codec-profile"),
            source_width: vparams
                .as_ref()
                .and_then(|v| positive_u32(num(v, "dw")).or(positive_u32(num(v, "w")))),
            source_height: vparams
                .as_ref()
                .and_then(|v| positive_u32(num(v, "dh")).or(positive_u32(num(v, "h")))),
            display_width,
            display_height,
            container_fps: float("container-fps").filter(|v| *v > 0.0),
            estimated_fps: float("estimated-vf-fps").filter(|v| *v > 0.0),
            display_fps: float("display-fps").filter(|v| *v > 0.0),
            video_bitrate: float("video-bitrate"),
            hwdec: text("hwdec-current"),
            pixel_format: str_field(vparams.as_ref(), "pixelformat"),
            hw_pixel_format: str_field(vparams.as_ref(), "hw-pixelformat"),
            color_matrix: str_field(vparams.as_ref(), "colormatrix"),
            color_levels: str_field(vparams.as_ref(), "colorlevels"),
            primaries: str_field(vparams.as_ref(), "primaries"),
            transfer,
            sig_peak: vparams
                .as_ref()
                .and_then(|v| v.get("sig-peak"))
                .and_then(Value::as_f64)
                .filter(|v| *v > 0.0),
            hdr,

            audio_codec: str_field(atrack.as_ref(), "codec"),
            audio_codec_desc: str_field(atrack.as_ref(), "codec-desc"),
            audio_profile: str_field(atrack.as_ref(), "codec-profile"),
            audio_channels: str_field(aparams.as_ref(), "hr-channels")
                .or_else(|| str_field(aparams.as_ref(), "channels")),
            audio_channel_count: aparams
                .as_ref()
                .and_then(|a| positive_u32(num(a, "channel-count"))),
            audio_sample_rate: aparams
                .as_ref()
                .and_then(|a| positive_u32(num(a, "samplerate"))),
            audio_format: str_field(aparams.as_ref(), "format"),
            audio_bitrate: float("audio-bitrate"),

            cache_duration: cache
                .as_ref()
                .and_then(|c| c.get("cache-duration"))
                .and_then(Value::as_f64),
            cache_forward_bytes: cache
                .as_ref()
                .and_then(|c| c.get("fw-bytes"))
                .and_then(Value::as_u64),
            cache_total_bytes: cache
                .as_ref()
                .and_then(|c| c.get("total-bytes"))
                .and_then(Value::as_u64),
            cache_speed: float("cache-speed"),
            raw_input_rate: cache
                .as_ref()
                .and_then(|c| c.get("raw-input-rate"))
                .and_then(Value::as_f64),
            via_network: matches!(text("demuxer-via-network").as_deref(), Some("yes")),

            dropped_frames: int("frame-drop-count"),
            decoder_dropped_frames: int("decoder-frame-drop-count"),
            delayed_frames: int("vo-delayed-frame-count"),
            mistimed_frames: int("mistimed-frame-count"),
            avsync: float("avsync"),

            shaders: text("glsl-shaders")
                .map(|list| split_shader_list(&list))
                .unwrap_or_default(),
        }
    }
}

fn num(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn positive_u32(v: f64) -> Option<u32> {
    (v >= 1.0 && v <= u32::MAX as f64).then_some(v as u32)
}

fn str_field(v: Option<&Value>, key: &str) -> Option<String> {
    v?.get(key)?
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Splits mpv's `glsl-shaders` path list (`:` on Unix, `;` on Windows) into file names.
fn split_shader_list(list: &str) -> Vec<String> {
    #[cfg(target_os = "windows")]
    let sep = ';';
    #[cfg(not(target_os = "windows"))]
    let sep = ':';
    list.split(sep)
        .filter(|p| !p.trim().is_empty())
        .map(|p| {
            std::path::Path::new(p)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| p.to_string())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// Property strings captured from mpv 0.42 playing an H.264 + AAC MP4.
    fn sample_properties() -> HashMap<&'static str, String> {
        HashMap::from([
            ("file-format", "mov,mp4,m4a,3gp,3g2,mj2".to_string()),
            ("file-size", "10828382".to_string()),
            ("current-vo", "gpu-next".to_string()),
            (
                "current-tracks/video",
                r#"{"id":1,"type":"video","codec":"h264","codec-desc":"H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10","codec-profile":"High","demux-w":1280,"demux-h":720,"demux-fps":24.000000}"#.to_string(),
            ),
            (
                "current-tracks/audio",
                r#"{"id":1,"type":"audio","codec":"aac","codec-desc":"AAC (Advanced Audio Coding)","codec-profile":"LC","demux-samplerate":48000}"#.to_string(),
            ),
            (
                "video-params",
                r#"{"pixelformat":"nv12","hw-pixelformat":"videotoolbox_vld","w":1280,"h":720,"dw":1280,"dh":720,"colormatrix":"bt.2020-ncl","colorlevels":"limited","primaries":"bt.2020","gamma":"pq","sig-peak":10.0}"#.to_string(),
            ),
            (
                "osd-dimensions",
                r#"{"w":2560,"h":1600,"par":1.0,"aspect":1.6,"mt":80,"mb":80,"ml":0,"mr":0}"#.to_string(),
            ),
            ("container-fps", "24.000000".to_string()),
            ("estimated-vf-fps", "23.976000".to_string()),
            ("video-bitrate", "2753604.000000".to_string()),
            ("hwdec-current", "videotoolbox".to_string()),
            (
                "audio-params",
                r#"{"samplerate":48000,"channel-count":2,"channels":"stereo","hr-channels":"stereo","format":"floatp"}"#.to_string(),
            ),
            ("audio-bitrate", "128453".to_string()),
            (
                "demuxer-cache-state",
                r#"{"cache-end":3.08,"reader-pts":2.08,"cache-duration":1.000000,"total-bytes":429952,"fw-bytes":429952,"raw-input-rate":728172}"#.to_string(),
            ),
            ("cache-speed", "728172".to_string()),
            ("demuxer-via-network", "no".to_string()),
            ("frame-drop-count", "3".to_string()),
            ("decoder-frame-drop-count", "0".to_string()),
            ("vo-delayed-frame-count", "7".to_string()),
            ("avsync", "-0.000364".to_string()),
            (
                "glsl-shaders",
                "/shaders/zoet_ab_capture_main.glsl:/shaders/Anime4K_Restore_CNN_M.glsl".to_string(),
            ),
        ])
    }

    #[test]
    fn collects_video_audio_cache_and_shader_diagnostics_from_mpv_strings() {
        let props = sample_properties();
        let stats = PlaybackStats::collect(|name| props.get(name).cloned());

        assert_eq!(stats.video_codec.as_deref(), Some("h264"));
        assert_eq!(stats.video_profile.as_deref(), Some("High"));
        assert_eq!(
            (stats.source_width, stats.source_height),
            (Some(1280), Some(720))
        );
        assert_eq!(
            (stats.display_width, stats.display_height),
            (Some(2560), Some(1440))
        );
        assert_eq!(stats.container_fps, Some(24.0));
        assert_eq!(stats.estimated_fps, Some(23.976));
        assert_eq!(stats.display_fps, None);
        assert_eq!(stats.video_bitrate, Some(2_753_604.0));
        assert_eq!(stats.hwdec.as_deref(), Some("videotoolbox"));
        assert_eq!(stats.pixel_format.as_deref(), Some("nv12"));
        assert_eq!(stats.hw_pixel_format.as_deref(), Some("videotoolbox_vld"));
        assert_eq!(stats.transfer.as_deref(), Some("pq"));
        assert!(stats.hdr);
        assert_eq!(stats.sig_peak, Some(10.0));

        assert_eq!(stats.audio_codec.as_deref(), Some("aac"));
        assert_eq!(stats.audio_channels.as_deref(), Some("stereo"));
        assert_eq!(stats.audio_channel_count, Some(2));
        assert_eq!(stats.audio_sample_rate, Some(48_000));
        assert_eq!(stats.audio_bitrate, Some(128_453.0));

        assert_eq!(stats.cache_duration, Some(1.0));
        assert_eq!(stats.cache_forward_bytes, Some(429_952));
        assert_eq!(stats.raw_input_rate, Some(728_172.0));
        assert!(!stats.via_network);

        assert_eq!(stats.dropped_frames, Some(3));
        assert_eq!(stats.delayed_frames, Some(7));
        assert_eq!(stats.mistimed_frames, None);
        assert_eq!(stats.avsync, Some(-0.000364));

        #[cfg(not(target_os = "windows"))]
        assert_eq!(
            stats.shaders,
            vec!["zoet_ab_capture_main.glsl", "Anime4K_Restore_CNN_M.glsl"]
        );
    }

    #[test]
    fn missing_or_malformed_properties_produce_empty_fields() {
        let stats = PlaybackStats::collect(|name| match name {
            "video-params" => Some("not json".to_string()),
            "glsl-shaders" => Some(String::new()),
            "container-fps" => Some("0.000000".to_string()),
            _ => None,
        });
        assert_eq!(stats, PlaybackStats::default());
    }

    #[test]
    fn stats_read_set_only_contains_known_property_names() {
        let props = sample_properties();
        for key in props.keys() {
            assert!(STATS_PROPERTIES.contains(key), "unlisted property {key}");
        }
    }
}
