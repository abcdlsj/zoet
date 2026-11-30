use crate::types::RenderBackend;

/// Display server detected on Linux (DESIGN.md 3.2 startup capability probe).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinuxDisplayServer {
    Wayland,
    X11,
    Unknown,
}

/// Probes the active Linux display server from environment variables.
pub fn probe_linux_display_server() -> LinuxDisplayServer {
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        LinuxDisplayServer::Wayland
    } else if std::env::var_os("DISPLAY").is_some() {
        LinuxDisplayServer::X11
    } else {
        LinuxDisplayServer::Unknown
    }
}

/// Resolves the platform-specific `gpu-api` and `gpu-context` option pair for `vo=gpu-next`.
pub fn resolve_gpu_options(backend: RenderBackend) -> (Option<&'static str>, Option<&'static str>) {
    match backend {
        RenderBackend::MoltenVk => (Some("vulkan"), Some("macvk")),
        RenderBackend::D3d11 => (Some("d3d11"), None),
        RenderBackend::Vulkan => (Some("vulkan"), None),
        RenderBackend::Auto => {
            #[cfg(target_os = "macos")]
            {
                (Some("vulkan"), Some("macvk"))
            }
            #[cfg(target_os = "windows")]
            {
                (Some("d3d11"), None)
            }
            #[cfg(target_os = "linux")]
            {
                match probe_linux_display_server() {
                    LinuxDisplayServer::Wayland => (Some("vulkan"), Some("waylandvk")),
                    LinuxDisplayServer::X11 => (Some("vulkan"), Some("x11vk")),
                    LinuxDisplayServer::Unknown => (None, None),
                }
            }
            #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
            {
                (None, None)
            }
        }
    }
}

/// Returns a crisp, CJK-capable default subtitle font available on the target OS.
pub fn default_subtitle_font() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "SF Pro Text"
    }
    #[cfg(target_os = "windows")]
    {
        "Microsoft YaHei UI"
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "Noto Sans CJK SC"
    }
}

/// Core `libmpv` string options shared across all desktop platforms to guarantee
/// zero-OSD, input-delegated `wid` embedding under `vo=gpu-next`.
pub fn baseline_mpv_options(hwdec: &str, backend: RenderBackend) -> Vec<(&'static str, String)> {
    let mut opts = vec![
        ("vo", "gpu-next".to_string()),
        ("hwdec", hwdec.to_string()),
        // Delegate all input and cursor handling strictly to the top WebView HUD layer.
        ("input-default-bindings", "no".to_string()),
        ("input-vo-keyboard", "no".to_string()),
        ("input-cursor", "no".to_string()),
        ("osc", "no".to_string()),
        ("osd-level", "0".to_string()),
        ("osd-bar", "no".to_string()),
        // Keep the single libmpv instance alive across idle/EOF transitions.
        // `force-window=no` ensures Browse Mode stays window-clean and avoids
        // synchronous main-queue VO creation during Tauri setup on macOS.
        ("idle", "yes".to_string()),
        ("keep-open", "yes".to_string()),
        ("force-window", "no".to_string()),
        ("border", "no".to_string()),
        ("keepaspect-window", "no".to_string()),
        // Avoid reading external CLI mpv configs that could break embedded rendering.
        ("config", "no".to_string()),
        ("terminal", "no".to_string()),
        // Ensure clean dark background inside the video surface before first frame.
        ("background-color", "#000000".to_string()),
        // Generous demuxer buffer and reconnect for smooth high-bitrate network streaming
        // (Emby/Jellyfin direct play & HLS) plus triple-buffered swapchain for steady pacing.
        ("cache", "yes".to_string()),
        ("demuxer-max-bytes", "256MiB".to_string()),
        ("demuxer-max-back-bytes", "64MiB".to_string()),
        ("demuxer-readahead-secs", "60".to_string()),
        ("cache-pause", "yes".to_string()),
        ("cache-pause-initial", "yes".to_string()),
        ("cache-pause-wait", "2".to_string()),
        (
            "stream-lavf-o",
            "reconnect=1,reconnect_streamed=1,reconnect_delay_max=5".to_string(),
        ),
        ("swapchain-depth", "3".to_string()),
        // Persist compiled libplacebo/MoltenVK shader pipelines on disk so toggling
        // super-resolution presets skips redundant SPIR-V/MSL recompilation stalls.
        ("gpu-shader-cache", "yes".to_string()),
        // Default subtitle styling aligned with DESIGN.md 6.2 minimalist captions.
        ("sub-font", default_subtitle_font().to_string()),
        ("sub-color", "#FAFAFA".to_string()),
        ("sub-border-size", "1.5".to_string()),
        ("sub-border-color", "#C8101014".to_string()),
        ("sub-shadow-offset", "1".to_string()),
        ("sub-shadow-color", "#80000000".to_string()),
    ];

    let (gpu_api, gpu_context) = resolve_gpu_options(backend);
    if let Some(api) = gpu_api {
        opts.push(("gpu-api", api.to_string()));
    }
    if let Some(ctx) = gpu_context {
        opts.push(("gpu-context", ctx.to_string()));
    }

    opts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn baseline_options_use_platform_default_subtitle_font() {
        let opts = baseline_mpv_options("auto-safe", RenderBackend::Auto);
        let font = opts
            .iter()
            .find(|(k, _)| *k == "sub-font")
            .map(|(_, v)| v.as_str());
        assert_eq!(font, Some(default_subtitle_font()));
        assert!(!default_subtitle_font().is_empty());
    }

    #[test]
    fn baseline_options_configure_streaming_cache_and_triple_buffered_swapchain() {
        let opts = baseline_mpv_options("auto-safe", RenderBackend::Auto);
        let get = |key: &str| {
            opts.iter()
                .find(|(k, _)| *k == key)
                .map(|(_, v)| v.as_str())
        };
        assert_eq!(get("cache"), Some("yes"));
        assert_eq!(get("demuxer-max-bytes"), Some("256MiB"));
        assert_eq!(get("demuxer-max-back-bytes"), Some("64MiB"));
        assert_eq!(get("demuxer-readahead-secs"), Some("60"));
        assert_eq!(get("cache-pause-wait"), Some("2"));
        assert_eq!(get("swapchain-depth"), Some("3"));
        assert_eq!(get("gpu-shader-cache"), Some("yes"));
    }
}
