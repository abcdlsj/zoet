//! On-demand playback diagnostics ("Stats for nerds").
//!
//! Stats are read with one-shot `mpv_get_property_string` calls only while the
//! frontend panel is open, so no extra properties are observed during normal playback.
//! The set is deliberately small: the core lines a viewer checks when playback looks
//! wrong (format, bitrate, decoder, buffer, dropped frames). Node-valued properties
//! (`video-params`, `osd-dimensions`, ...) are returned by libmpv as JSON text.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Snapshot of core decoder, bitrate, buffer and frame-drop diagnostics.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStats {
    pub video_codec: Option<String>,
    pub video_profile: Option<String>,
    pub source_width: Option<u32>,
    pub source_height: Option<u32>,
    pub display_width: Option<u32>,
    pub display_height: Option<u32>,
    pub container_fps: Option<f64>,
    pub estimated_fps: Option<f64>,
    pub video_bitrate: Option<f64>,
    pub audio_bitrate: Option<f64>,
    /// Active hardware decoder (`videotoolbox`, `d3d11va`, ...); `None` for software decoding.
    pub hwdec: Option<String>,
    /// Transfer function when the source is HDR (`pq`, `hlg`); `None` for SDR.
    pub hdr_transfer: Option<String>,
    pub cache_duration: Option<f64>,
    /// Demuxer input speed in bytes per second (`cache-speed`): network speed for streams,
    /// read speed for local files.
    pub input_speed: Option<f64>,
    pub via_network: bool,
    pub dropped_frames: Option<u64>,
    pub decoder_dropped_frames: Option<u64>,
    pub delayed_frames: Option<u64>,
}

/// Every property read by [`PlaybackStats::collect`], one `mpv_get_property_string` each.
pub const STATS_PROPERTIES: &[&str] = &[
    "current-tracks/video",
    "video-params",
    "osd-dimensions",
    "container-fps",
    "estimated-vf-fps",
    "video-bitrate",
    "audio-bitrate",
    "hwdec-current",
    "demuxer-cache-duration",
    "demuxer-via-network",
    "cache-speed",
    "frame-drop-count",
    "decoder-frame-drop-count",
    "vo-delayed-frame-count",
];

impl PlaybackStats {
    /// Builds a stats snapshot from a property getter returning libmpv's string form
    /// (`None` when the property is unavailable, e.g. no video track).
    pub fn collect(get: impl Fn(&str) -> Option<String>) -> Self {
        let text = |name: &str| get(name).filter(|s| !s.is_empty());
        let float = |name: &str| {
            text(name)
                .and_then(|s| s.trim().parse::<f64>().ok())
                .filter(|v| v.is_finite())
        };
        let count = |name: &str| float(name).filter(|v| *v >= 0.0).map(|v| v as u64);
        let json = |name: &str| text(name).and_then(|s| serde_json::from_str::<Value>(&s).ok());

        let vtrack = json("current-tracks/video");
        let vparams = json("video-params");
        let osd = json("osd-dimensions");

        let (display_width, display_height) = osd
            .as_ref()
            .map(|o| {
                let w = num(o, "w") - num(o, "ml") - num(o, "mr");
                let h = num(o, "h") - num(o, "mt") - num(o, "mb");
                (positive_u32(w), positive_u32(h))
            })
            .unwrap_or((None, None));

        let via_network = matches!(text("demuxer-via-network").as_deref(), Some("yes"));

        Self {
            video_codec: str_field(vtrack.as_ref(), "codec"),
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
            video_bitrate: float("video-bitrate").filter(|v| *v > 0.0),
            audio_bitrate: float("audio-bitrate").filter(|v| *v > 0.0),
            hwdec: text("hwdec-current").filter(|v| v != "no"),
            hdr_transfer: str_field(vparams.as_ref(), "gamma")
                .filter(|t| matches!(t.as_str(), "pq" | "hlg")),
            cache_duration: float("demuxer-cache-duration").filter(|v| *v >= 0.0),
            input_speed: float("cache-speed").filter(|v| *v >= 0.0),
            via_network,
            dropped_frames: count("frame-drop-count"),
            decoder_dropped_frames: count("decoder-frame-drop-count"),
            delayed_frames: count("vo-delayed-frame-count"),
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// Property strings captured from mpv 0.42 playing an H.264 + AAC MP4.
    fn sample_properties() -> HashMap<&'static str, String> {
        HashMap::from([
            (
                "current-tracks/video",
                r#"{"id":1,"type":"video","codec":"h264","codec-desc":"H.264 / AVC","codec-profile":"High","demux-w":1280,"demux-h":720}"#.to_string(),
            ),
            (
                "video-params",
                r#"{"pixelformat":"nv12","w":1280,"h":720,"dw":1280,"dh":720,"colormatrix":"bt.709","primaries":"bt.709","gamma":"bt.1886"}"#.to_string(),
            ),
            (
                "osd-dimensions",
                r#"{"w":2560,"h":1600,"par":1.0,"aspect":1.6,"mt":80,"mb":80,"ml":0,"mr":0}"#.to_string(),
            ),
            ("container-fps", "24.000000".to_string()),
            ("estimated-vf-fps", "23.976000".to_string()),
            ("video-bitrate", "2753604.000000".to_string()),
            ("audio-bitrate", "128453".to_string()),
            ("hwdec-current", "videotoolbox".to_string()),
            ("demuxer-cache-duration", "1.000000".to_string()),
            ("demuxer-via-network", "no".to_string()),
            ("cache-speed", "728172".to_string()),
            ("frame-drop-count", "3".to_string()),
            ("decoder-frame-drop-count", "0".to_string()),
            ("vo-delayed-frame-count", "7".to_string()),
        ])
    }

    #[test]
    fn collects_core_diagnostics_from_mpv_strings() {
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
        assert_eq!(stats.video_bitrate, Some(2_753_604.0));
        assert_eq!(stats.audio_bitrate, Some(128_453.0));
        assert_eq!(stats.hwdec.as_deref(), Some("videotoolbox"));
        assert_eq!(stats.hdr_transfer, None, "bt.1886 is SDR");
        assert_eq!(stats.cache_duration, Some(1.0));
        assert_eq!(stats.input_speed, Some(728_172.0));
        assert!(!stats.via_network);
        assert_eq!(stats.dropped_frames, Some(3));
        assert_eq!(stats.decoder_dropped_frames, Some(0));
        assert_eq!(stats.delayed_frames, Some(7));
    }

    #[test]
    fn reports_hdr_network_streams_and_software_decoding() {
        let mut props = sample_properties();
        props.insert(
            "video-params",
            r#"{"w":3840,"h":2160,"dw":3840,"dh":2160,"gamma":"pq"}"#.to_string(),
        );
        props.insert("demuxer-via-network", "yes".to_string());
        props.insert("hwdec-current", "no".to_string());
        let stats = PlaybackStats::collect(|name| props.get(name).cloned());

        assert_eq!(stats.hdr_transfer.as_deref(), Some("pq"));
        assert!(stats.via_network);
        assert_eq!(stats.hwdec, None);
        assert_eq!(stats.source_height, Some(2160));
    }

    #[test]
    fn missing_or_malformed_properties_produce_empty_fields() {
        let stats = PlaybackStats::collect(|name| match name {
            "video-params" => Some("not json".to_string()),
            "container-fps" => Some("0.000000".to_string()),
            "video-bitrate" => Some("nan".to_string()),
            _ => None,
        });
        assert_eq!(stats, PlaybackStats::default());
    }

    #[test]
    fn reads_only_the_declared_property_set() {
        let read = std::cell::RefCell::new(Vec::new());
        PlaybackStats::collect(|name| {
            read.borrow_mut().push(name.to_string());
            None
        });
        let read = read.into_inner();
        for name in &read {
            assert!(
                STATS_PROPERTIES.contains(&name.as_str()),
                "undeclared read {name}"
            );
        }
        assert!(read.len() <= STATS_PROPERTIES.len());
    }
}
