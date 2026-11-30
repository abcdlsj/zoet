use std::time::{Duration, Instant};

use crate::throttle::ProgressThrottle;
use crate::types::{
    EndFileReason, HudEvent, MediaTrack, PlaybackSnapshot, PlaybackState, PluginProgressSnapshot,
    TrackType, VideoDimensions,
};

/// Typed representation of raw `libmpv` events and observed property notifications.
/// Decoupling this state transition logic from C FFI allows deterministic behavioral tests.
#[derive(Debug, Clone)]
pub enum MpvCoreEvent {
    StartFile,
    FileLoaded,
    VideoReconfig,
    PlaybackRestart,
    EndFile {
        reason: EndFileReason,
        error: Option<String>,
    },
    Property(MpvPropertyUpdate),
}

#[derive(Debug, Clone)]
pub enum MpvPropertyUpdate {
    TimePos(f64),
    CacheTime(f64),
    Duration(f64),
    Pause(bool),
    EofReached(bool),
    Volume(f64),
    Mute(bool),
    Speed(f64),
    SubVisibility(bool),
    SubDelay(f64),
    AudioDelay(f64),
    Dwidth(u32),
    Dheight(u32),
    MediaTitle(String),
    Filename(String),
    TrackList(Vec<MediaTrack>),
    Aid(Option<i64>),
    Sid(Option<i64>),
    WindowId(i64),
    DelayedFrameCount(i64),
    EstimatedFps(f64),
    VoConfigured(bool),
    PausedForCache(bool),
    Path(Option<String>),
}

#[derive(Debug, Clone, Copy)]
struct ProgressSample {
    position: f64,
    duration: f64,
    cache_time: f64,
    paused: bool,
    buffering: bool,
}

/// Output produced by processing a single `MpvCoreEvent` or flushing due timers.
#[derive(Debug, Default)]
pub struct DispatchBatch {
    pub hud_events: Vec<HudEvent>,
    pub plugin_progress: Option<PluginProgressSnapshot>,
}

/// Pure state-transition and tiered throttling gateway sitting between `libmpv`
/// and the HUD/plugin subscribers.
pub struct EventProcessor {
    hud_throttle: ProgressThrottle<ProgressSample>,
    plugin_throttle: ProgressThrottle<PluginProgressSnapshot>,
    pending_dwidth: Option<u32>,
    pending_dheight: Option<u32>,
    last_emitted_dims: Option<VideoDimensions>,
    file_loaded: bool,
    playback_restarted: bool,
    paused_for_cache: bool,
    vo_configured: bool,
    ready_emitted: bool,
    initial_time_pos: Option<f64>,
}

impl EventProcessor {
    pub fn new(hud_interval: Duration, plugin_interval: Duration) -> Self {
        Self {
            hud_throttle: ProgressThrottle::new(hud_interval),
            plugin_throttle: ProgressThrottle::new(plugin_interval),
            pending_dwidth: None,
            pending_dheight: None,
            last_emitted_dims: None,
            file_loaded: false,
            playback_restarted: false,
            paused_for_cache: false,
            vo_configured: false,
            ready_emitted: false,
            initial_time_pos: None,
        }
    }

    /// Returns the `mpv_wait_event` timeout in seconds: `-1.0` (infinite sleep) when no
    /// throttled samples are pending, or the nearest flush deadline otherwise.
    pub fn next_wait_timeout_secs(&self, now: Instant) -> f64 {
        match (
            self.hud_throttle.next_deadline(now),
            self.plugin_throttle.next_deadline(now),
        ) {
            (None, None) => -1.0,
            (Some(a), None) | (None, Some(a)) => a.as_secs_f64().max(0.005),
            (Some(a), Some(b)) => a.min(b).as_secs_f64().max(0.005),
        }
    }

    /// Processes a single event, updating `snapshot` in place and returning events to emit.
    pub fn process(
        &mut self,
        event: MpvCoreEvent,
        snapshot: &mut PlaybackSnapshot,
        now: Instant,
    ) -> DispatchBatch {
        let mut out = DispatchBatch::default();

        match event {
            MpvCoreEvent::StartFile => {
                self.pending_dwidth = None;
                self.pending_dheight = None;
                self.last_emitted_dims = None;
                self.file_loaded = false;
                self.playback_restarted = false;
                self.paused_for_cache = false;
                self.ready_emitted = false;
                self.initial_time_pos = None;
                self.hud_throttle.clear();
                self.plugin_throttle.clear();

                snapshot.state = PlaybackState::Loading;
                snapshot.position = 0.0;
                snapshot.cache_time = 0.0;
                snapshot.buffering = false;
                snapshot.eof_reached = false;

                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvCoreEvent::FileLoaded => {
                self.file_loaded = true;
                snapshot.state = if snapshot.paused {
                    PlaybackState::Paused
                } else {
                    PlaybackState::Playing
                };
                out.hud_events.push(HudEvent::FileLoaded {
                    path: snapshot.path.clone().unwrap_or_default(),
                    title: snapshot.title.clone(),
                });
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
                self.maybe_emit_playback_ready(snapshot, &mut out);
            }
            MpvCoreEvent::VideoReconfig => {
                if let (Some(w), Some(h)) = (self.pending_dwidth, self.pending_dheight) {
                    self.maybe_emit_dimensions(w, h, snapshot, &mut out);
                }
            }
            MpvCoreEvent::PlaybackRestart => {
                self.playback_restarted = true;
                out.hud_events.push(HudEvent::SeekCompleted {
                    position: snapshot.position,
                });
                let sample = sample_from(snapshot);
                if let Some(emitted) = self.hud_throttle.push(sample, now, true) {
                    out.hud_events.push(progress_event(emitted));
                }
                // Seek completion bypasses the 0.1 Hz plugin throttle (DESIGN.md 2.2).
                out.plugin_progress =
                    self.plugin_throttle
                        .push(to_plugin_progress(snapshot), now, true);
                self.maybe_emit_playback_ready(snapshot, &mut out);
            }
            MpvCoreEvent::EndFile { reason, error } => {
                self.file_loaded = false;
                self.playback_restarted = false;
                self.paused_for_cache = false;
                self.ready_emitted = false;
                self.initial_time_pos = None;
                snapshot.buffering = false;
                snapshot.state = match reason {
                    EndFileReason::Eof => PlaybackState::Ended,
                    EndFileReason::Error => PlaybackState::Error,
                    _ => PlaybackState::Idle,
                };
                if reason == EndFileReason::Eof {
                    snapshot.eof_reached = true;
                }
                if reason == EndFileReason::Stop {
                    snapshot.path = None;
                    snapshot.title.clear();
                    snapshot.position = 0.0;
                    snapshot.duration = 0.0;
                    snapshot.cache_time = 0.0;
                    snapshot.dimensions = None;
                    snapshot.tracks.clear();
                }

                out.hud_events.push(HudEvent::EndFile { reason, error });
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
                if reason == EndFileReason::Eof {
                    out.plugin_progress =
                        self.plugin_throttle
                            .push(to_plugin_progress(snapshot), now, true);
                }
            }
            MpvCoreEvent::Property(prop) => {
                self.process_property(prop, snapshot, now, &mut out);
            }
        }

        self.flush_into(now, &mut out);
        out
    }

    /// Flushes any coalesced HUD or plugin samples whose throttle interval has elapsed.
    pub fn flush_due(&mut self, now: Instant) -> DispatchBatch {
        let mut out = DispatchBatch::default();
        self.flush_into(now, &mut out);
        out
    }

    fn flush_into(&mut self, now: Instant, out: &mut DispatchBatch) {
        if let Some(emitted) = self.hud_throttle.flush_if_due(now) {
            out.hud_events.push(progress_event(emitted));
        }
        if out.plugin_progress.is_none() {
            out.plugin_progress = self.plugin_throttle.flush_if_due(now);
        }
    }

    fn process_property(
        &mut self,
        prop: MpvPropertyUpdate,
        snapshot: &mut PlaybackSnapshot,
        now: Instant,
        out: &mut DispatchBatch,
    ) {
        match prop {
            MpvPropertyUpdate::TimePos(pos) => {
                let clamped = pos.max(0.0);
                snapshot.position = clamped;
                if self.file_loaded && !self.ready_emitted && !self.paused_for_cache {
                    match self.initial_time_pos {
                        None => self.initial_time_pos = Some(clamped),
                        Some(first) if (clamped - first).abs() > 0.01 => {
                            self.playback_restarted = true;
                            self.maybe_emit_playback_ready(snapshot, out);
                        }
                        _ => {}
                    }
                }
                if let Some(emitted) = self.hud_throttle.push(sample_from(snapshot), now, false) {
                    out.hud_events.push(progress_event(emitted));
                }
                if let Some(p) = self
                    .plugin_throttle
                    .push(to_plugin_progress(snapshot), now, false)
                {
                    out.plugin_progress = Some(p);
                }
            }
            MpvPropertyUpdate::CacheTime(cache_time) => {
                snapshot.cache_time = cache_time.max(0.0);
                if let Some(emitted) = self.hud_throttle.push(sample_from(snapshot), now, false) {
                    out.hud_events.push(progress_event(emitted));
                }
            }
            MpvPropertyUpdate::Duration(duration) => {
                snapshot.duration = duration.max(0.0);
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::Pause(paused) => {
                snapshot.paused = paused;
                if snapshot.path.is_some()
                    && !matches!(
                        snapshot.state,
                        PlaybackState::Loading | PlaybackState::Ended
                    )
                {
                    snapshot.state = if paused {
                        PlaybackState::Paused
                    } else {
                        PlaybackState::Playing
                    };
                }
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
                // Pause/resume bypasses 0.1 Hz plugin throttle immediately.
                out.plugin_progress =
                    self.plugin_throttle
                        .push(to_plugin_progress(snapshot), now, true);
            }
            MpvPropertyUpdate::EofReached(eof) => {
                snapshot.eof_reached = eof;
                if eof {
                    snapshot.state = PlaybackState::Ended;
                }
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
                if eof {
                    out.plugin_progress =
                        self.plugin_throttle
                            .push(to_plugin_progress(snapshot), now, true);
                }
            }
            MpvPropertyUpdate::Volume(volume) => {
                snapshot.volume = volume;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::Mute(muted) => {
                snapshot.muted = muted;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::Speed(speed) => {
                snapshot.speed = speed;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::SubVisibility(visible) => {
                snapshot.sub_visible = visible;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::SubDelay(delay) => {
                snapshot.sub_delay = delay;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::AudioDelay(delay) => {
                snapshot.audio_delay = delay;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::Dwidth(w) => {
                self.pending_dwidth = Some(w);
                if let Some(h) = self.pending_dheight {
                    self.maybe_emit_dimensions(w, h, snapshot, out);
                }
            }
            MpvPropertyUpdate::Dheight(h) => {
                self.pending_dheight = Some(h);
                if let Some(w) = self.pending_dwidth {
                    self.maybe_emit_dimensions(w, h, snapshot, out);
                }
            }
            MpvPropertyUpdate::MediaTitle(title) => {
                if !title.trim().is_empty() {
                    snapshot.title = title;
                    out.hud_events.push(HudEvent::StateChanged {
                        snapshot: snapshot.clone(),
                    });
                }
            }
            MpvPropertyUpdate::Filename(filename) => {
                if !filename.trim().is_empty() && snapshot.title.is_empty() {
                    snapshot.title = filename;
                    out.hud_events.push(HudEvent::StateChanged {
                        snapshot: snapshot.clone(),
                    });
                }
            }
            MpvPropertyUpdate::TrackList(tracks) => {
                snapshot.active_audio_id = tracks
                    .iter()
                    .find(|t| t.track_type == TrackType::Audio && t.selected)
                    .map(|t| t.id);
                snapshot.active_sub_id = tracks
                    .iter()
                    .find(|t| t.track_type == TrackType::Sub && t.selected)
                    .map(|t| t.id);
                snapshot.tracks = tracks;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::Aid(aid) => {
                snapshot.active_audio_id = aid;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::Sid(sid) => {
                snapshot.active_sub_id = sid;
                out.hud_events.push(HudEvent::StateChanged {
                    snapshot: snapshot.clone(),
                });
            }
            MpvPropertyUpdate::WindowId(window_id) => {
                if window_id != 0 {
                    out.hud_events
                        .push(HudEvent::NativeWindowReady { window_id });
                }
            }
            MpvPropertyUpdate::DelayedFrameCount(count) => {
                out.hud_events.push(HudEvent::FrameDropSample {
                    delayed_frames: count.max(0) as u64,
                    fps: snapshot.fps.unwrap_or(24.0),
                });
            }
            MpvPropertyUpdate::EstimatedFps(fps) => {
                if fps > 0.0 && fps.is_finite() {
                    snapshot.fps = Some(fps);
                }
            }
            MpvPropertyUpdate::VoConfigured(configured) => {
                self.vo_configured = configured;
                self.maybe_emit_playback_ready(snapshot, out);
            }
            MpvPropertyUpdate::PausedForCache(paused) => {
                self.paused_for_cache = paused;
                if snapshot.buffering != paused {
                    snapshot.buffering = paused;
                    out.hud_events.push(HudEvent::StateChanged {
                        snapshot: snapshot.clone(),
                    });
                }
                self.maybe_emit_playback_ready(snapshot, out);
            }
            MpvPropertyUpdate::Path(path) => {
                if snapshot.path != path {
                    snapshot.path = path;
                    out.hud_events.push(HudEvent::StateChanged {
                        snapshot: snapshot.clone(),
                    });
                }
            }
        }
    }

    /// Emits `HudEvent::PlaybackReady` once per loaded item after headers are parsed,
    /// initial seek/buffering finishes (`PlaybackRestart` and not `paused-for-cache`),
    /// and the video output is configured when a video track is present.
    fn maybe_emit_playback_ready(&mut self, snapshot: &PlaybackSnapshot, out: &mut DispatchBatch) {
        if self.ready_emitted
            || !self.file_loaded
            || !self.playback_restarted
            || self.paused_for_cache
        {
            return;
        }
        let has_video = snapshot
            .tracks
            .iter()
            .any(|t| t.track_type == TrackType::Video)
            || snapshot.dimensions.is_some();
        if has_video && !self.vo_configured {
            return;
        }
        self.ready_emitted = true;
        out.hud_events.push(HudEvent::PlaybackReady);
    }

    fn maybe_emit_dimensions(
        &mut self,
        width: u32,
        height: u32,
        snapshot: &mut PlaybackSnapshot,
        out: &mut DispatchBatch,
    ) {
        let dims = VideoDimensions { width, height };
        if !dims.is_valid() || self.last_emitted_dims == Some(dims) {
            return;
        }
        self.last_emitted_dims = Some(dims);
        snapshot.dimensions = Some(dims);
        out.hud_events
            .push(HudEvent::VideoDimensionsChanged { dimensions: dims });
        out.hud_events.push(HudEvent::StateChanged {
            snapshot: snapshot.clone(),
        });
    }
}

fn sample_from(s: &PlaybackSnapshot) -> ProgressSample {
    ProgressSample {
        position: s.position,
        duration: s.duration,
        cache_time: s.cache_time,
        paused: s.paused,
        buffering: s.buffering,
    }
}

fn progress_event(sample: ProgressSample) -> HudEvent {
    HudEvent::Progress {
        position: sample.position,
        duration: sample.duration,
        cache_time: sample.cache_time,
        paused: sample.paused,
        buffering: sample.buffering,
    }
}

fn to_plugin_progress(s: &PlaybackSnapshot) -> PluginProgressSnapshot {
    PluginProgressSnapshot {
        position: s.position,
        duration: s.duration,
        paused: s.paused,
        eof_reached: s.eof_reached,
        volume: s.volume,
        active_audio_id: s.active_audio_id,
        active_sub_id: s.active_sub_id,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn processor() -> EventProcessor {
        EventProcessor::new(Duration::from_millis(83), Duration::from_secs(10))
    }

    #[test]
    fn emits_dimensions_once_when_both_dwidth_and_dheight_arrive_and_deduplicates() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot::default();
        let t0 = Instant::now();

        let b1 = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Dwidth(1920)),
            &mut snap,
            t0,
        );
        assert!(b1.hud_events.is_empty());

        let b2 = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Dheight(1080)),
            &mut snap,
            t0,
        );
        assert!(b2.hud_events.iter().any(|e| matches!(
            e,
            HudEvent::VideoDimensionsChanged { dimensions }
                if dimensions.width == 1920 && dimensions.height == 1080
        )));

        // Repeated identical reconfig does not trigger duplicate window resizes.
        let b3 = proc.process(MpvCoreEvent::VideoReconfig, &mut snap, t0);
        assert!(b3.hud_events.is_empty());
    }

    #[test]
    fn throttles_hud_at_12hz_and_plugin_at_0_1hz_with_immediate_pause_and_seek_bypass() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            path: Some("/movies/demo.mkv".into()),
            duration: 120.0,
            ..Default::default()
        };
        let t0 = Instant::now();

        // Idle processor requests infinite wait (-1.0) so no polling occurs.
        assert_eq!(proc.next_wait_timeout_secs(t0), -1.0);

        // First sample emits immediately to both HUD and plugin.
        let b0 = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::TimePos(1.0)),
            &mut snap,
            t0,
        );
        assert!(
            matches!(b0.hud_events.as_slice(), [HudEvent::Progress { position, .. }] if *position == 1.0)
        );
        assert_eq!(b0.plugin_progress.as_ref().map(|p| p.position), Some(1.0));

        // 20ms later: coalesced for both HUD and plugin; wait timeout becomes finite.
        let b1 = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::TimePos(1.02)),
            &mut snap,
            t0 + Duration::from_millis(20),
        );
        assert!(b1.hud_events.is_empty());
        assert!(b1.plugin_progress.is_none());
        assert!(proc.next_wait_timeout_secs(t0 + Duration::from_millis(20)) > 0.0);

        // 90ms later: HUD flushes coalesced position, plugin stays throttled.
        let flushed = proc.flush_due(t0 + Duration::from_millis(90));
        assert!(matches!(
            flushed.hud_events.as_slice(),
            [HudEvent::Progress { position, .. }] if (*position - 1.02).abs() < 1e-6
        ));
        assert!(flushed.plugin_progress.is_none());

        // 2 seconds later: pause immediately bypasses the 10s plugin throttle.
        let paused = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Pause(true)),
            &mut snap,
            t0 + Duration::from_secs(2),
        );
        assert!(paused.plugin_progress.as_ref().is_some_and(|p| p.paused));
        assert_eq!(snap.state, PlaybackState::Paused);

        // Seek completion (PlaybackRestart) immediately flushes both HUD and plugin.
        snap.position = 42.5;
        let seeked = proc.process(
            MpvCoreEvent::PlaybackRestart,
            &mut snap,
            t0 + Duration::from_secs(3),
        );
        assert!(seeked
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::SeekCompleted { position } if *position == 42.5)));
        assert_eq!(
            seeked.plugin_progress.as_ref().map(|p| p.position),
            Some(42.5)
        );
    }

    #[test]
    fn resolves_tracks_title_precedence_and_end_file_transitions() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            path: Some("/anime/ep1.mkv".into()),
            ..Default::default()
        };
        let t0 = Instant::now();

        // Filename fills empty title; media-title overrides it cleanly.
        proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Filename("ep1.mkv".into())),
            &mut snap,
            t0,
        );
        assert_eq!(snap.title, "ep1.mkv");

        proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::MediaTitle("Episode 1".into())),
            &mut snap,
            t0,
        );
        assert_eq!(snap.title, "Episode 1");

        // Track-list automatically selects active audio and subtitle IDs.
        let tracks = vec![
            MediaTrack {
                id: 1,
                track_type: TrackType::Audio,
                title: Some("Japanese".into()),
                lang: Some("jpn".into()),
                codec: Some("aac".into()),
                selected: true,
                default: true,
                external: false,
            },
            MediaTrack {
                id: 2,
                track_type: TrackType::Sub,
                title: Some("English".into()),
                lang: Some("eng".into()),
                codec: Some("ass".into()),
                selected: true,
                default: false,
                external: false,
            },
        ];
        proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::TrackList(tracks)),
            &mut snap,
            t0,
        );
        assert_eq!(snap.active_audio_id, Some(1));
        assert_eq!(snap.active_sub_id, Some(2));

        // EOF triggers Ended state and immediate plugin notification.
        let eof = proc.process(
            MpvCoreEvent::EndFile {
                reason: EndFileReason::Eof,
                error: None,
            },
            &mut snap,
            t0 + Duration::from_secs(1),
        );
        assert_eq!(snap.state, PlaybackState::Ended);
        assert!(snap.eof_reached);
        assert!(eof.plugin_progress.is_some());

        // Explicit Stop resets media fields back to Idle.
        proc.process(
            MpvCoreEvent::EndFile {
                reason: EndFileReason::Stop,
                error: None,
            },
            &mut snap,
            t0 + Duration::from_secs(2),
        );
        assert_eq!(snap.state, PlaybackState::Idle);
        assert!(snap.path.is_none());
        assert!(snap.tracks.is_empty());
    }

    #[test]
    fn pause_property_during_loading_does_not_prematurely_enter_playing_or_ready() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            state: PlaybackState::Loading,
            path: Some("https://emby.local/stream.mkv".into()),
            ..Default::default()
        };
        let t0 = Instant::now();

        proc.process(MpvCoreEvent::StartFile, &mut snap, t0);
        assert_eq!(snap.state, PlaybackState::Loading);

        let batch = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Pause(false)),
            &mut snap,
            t0 + Duration::from_millis(10),
        );
        assert_eq!(snap.state, PlaybackState::Loading);
        assert!(!batch
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));
    }

    #[test]
    fn playback_ready_waits_for_vo_and_buffering_and_handles_track_switches() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            path: Some("https://emby.local/ep1.mkv".into()),
            ..Default::default()
        };
        let t0 = Instant::now();

        proc.process(MpvCoreEvent::StartFile, &mut snap, t0);

        // Headers parsed + video dimensions resolved do not mean a frame is rendered yet.
        let loaded = proc.process(MpvCoreEvent::FileLoaded, &mut snap, t0);
        assert!(!loaded
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));

        proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Dwidth(1920)),
            &mut snap,
            t0,
        );
        let dims = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Dheight(1080)),
            &mut snap,
            t0,
        );
        assert!(!dims
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));

        // Still buffering and VO not yet configured: PlaybackRestart must wait.
        proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::PausedForCache(true)),
            &mut snap,
            t0,
        );
        let restart_while_buffering = proc.process(MpvCoreEvent::PlaybackRestart, &mut snap, t0);
        assert!(!restart_while_buffering
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));

        // Buffer clears, but VO still not configured.
        let unbuffered = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::PausedForCache(false)),
            &mut snap,
            t0,
        );
        assert!(!unbuffered
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));

        // VO configured completes readiness and emits PlaybackReady exactly once.
        let vo_ready = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::VoConfigured(true)),
            &mut snap,
            t0,
        );
        assert!(vo_ready
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));

        // Subsequent user seeks must not emit duplicate PlaybackReady.
        let seek = proc.process(MpvCoreEvent::PlaybackRestart, &mut snap, t0);
        assert!(!seek
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));

        // Switching to a second video keeps vo_configured=true across `loadfile replace`
        // but still waits for the new file's FileLoaded + PlaybackRestart.
        snap.path = Some("https://emby.local/ep2.mkv".into());
        proc.process(MpvCoreEvent::StartFile, &mut snap, t0);
        let loaded2 = proc.process(MpvCoreEvent::FileLoaded, &mut snap, t0);
        assert!(!loaded2
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));
        let restart2 = proc.process(MpvCoreEvent::PlaybackRestart, &mut snap, t0);
        assert!(restart2
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));
    }

    #[test]
    fn audio_only_playback_becomes_ready_without_vo_configured() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            path: Some("/music/song.flac".into()),
            ..Default::default()
        };
        let t0 = Instant::now();

        proc.process(MpvCoreEvent::StartFile, &mut snap, t0);
        proc.process(MpvCoreEvent::FileLoaded, &mut snap, t0);
        let restart = proc.process(MpvCoreEvent::PlaybackRestart, &mut snap, t0);
        assert!(restart
            .hud_events
            .iter()
            .any(|e| matches!(e, HudEvent::PlaybackReady)));
    }

    #[test]
    fn observed_path_restores_snapshot_path_after_stop_on_replace_load() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            state: PlaybackState::Loading,
            path: Some("https://emby.local/ep2.mkv".into()),
            ..Default::default()
        };
        let t0 = Instant::now();

        // Previous item's Stop arrives asynchronously after `load_file` queued the replacement.
        proc.process(
            MpvCoreEvent::EndFile {
                reason: EndFileReason::Stop,
                error: None,
            },
            &mut snap,
            t0,
        );
        assert!(snap.path.is_none());

        // New item starts and mpv reports its authoritative `path` property.
        proc.process(MpvCoreEvent::StartFile, &mut snap, t0);
        let path_batch = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::Path(Some(
                "https://emby.local/ep2.mkv".into(),
            ))),
            &mut snap,
            t0,
        );
        assert_eq!(snap.path.as_deref(), Some("https://emby.local/ep2.mkv"));
        assert!(path_batch.hud_events.iter().any(|e| matches!(
            e,
            HudEvent::StateChanged { snapshot } if snapshot.path.as_deref() == Some("https://emby.local/ep2.mkv")
        )));
    }

    #[test]
    fn paused_for_cache_updates_buffering_and_emits_state_changed() {
        let mut proc = processor();
        let mut snap = PlaybackSnapshot {
            path: Some("https://emby.local/stream.mkv".into()),
            state: PlaybackState::Playing,
            ..Default::default()
        };
        let t0 = Instant::now();

        let enter = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::PausedForCache(true)),
            &mut snap,
            t0,
        );
        assert!(snap.buffering);
        assert!(enter.hud_events.iter().any(|e| matches!(
            e,
            HudEvent::StateChanged { snapshot } if snapshot.buffering
        )));

        // Duplicate true does not spam extra StateChanged events.
        let dup = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::PausedForCache(true)),
            &mut snap,
            t0,
        );
        assert!(dup.hud_events.is_empty());

        let leave = proc.process(
            MpvCoreEvent::Property(MpvPropertyUpdate::PausedForCache(false)),
            &mut snap,
            t0,
        );
        assert!(!snap.buffering);
        assert!(leave.hud_events.iter().any(|e| matches!(
            e,
            HudEvent::StateChanged { snapshot } if !snapshot.buffering
        )));
    }
}
