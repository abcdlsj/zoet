//! Architectural boundary for Phase 3 dual-path AI subtitle translation and
//! look-ahead ASR live captioning.
//!
//! No inference or external subprocess logic is implemented in Phase 1.

use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Translation pipeline mode selected for the active playback session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TranslationMode {
    Off,
    BatchSubtitle,
    LiveAsr,
}

/// Range in seconds that already has translated captions cached and ready.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadySegment {
    pub start_secs: f64,
    pub end_secs: f64,
}

/// Snapshot surfaced to the HUD progress bar and subtitle popover.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranslationStatus {
    pub mode: TranslationMode,
    pub ready_segments: Vec<ReadySegment>,
    pub buffered_ahead_secs: f64,
}

impl Default for TranslationStatus {
    fn default() -> Self {
        Self {
            mode: TranslationMode::Off,
            ready_segments: Vec::new(),
            buffered_ahead_secs: 0.0,
        }
    }
}

#[derive(Debug, Error)]
pub enum AiPipelineError {
    #[error("AI translation pipeline is scheduled for Phase 3")]
    NotImplemented,
}

/// Session-scoped coordinator contract for cancelling and rescheduling
/// look-ahead jobs when playback seeks, switches tracks, or terminates.
pub trait TranslationCoordinator: Send + Sync {
    fn status(&self) -> TranslationStatus;
    fn cancel_active(&self) -> Result<(), AiPipelineError>;
}
