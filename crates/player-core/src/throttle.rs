use std::time::{Duration, Instant};

/// Coalesces high-frequency progress updates (`time-pos`, `demuxer-cache-time`)
/// into a fixed cadence (default ~12 Hz for HUD, 0.1 Hz for plugin callbacks).
#[derive(Debug)]
pub struct ProgressThrottle<T> {
    interval: Duration,
    last_emit: Option<Instant>,
    pending: Option<T>,
}

impl<T> ProgressThrottle<T> {
    pub fn new(interval: Duration) -> Self {
        Self {
            interval,
            last_emit: None,
            pending: None,
        }
    }

    /// Offers a new sample. Returns `Some(sample)` immediately if the throttle window
    /// has elapsed or `force` is true (e.g. on pause, seek, or EOF). Otherwise stores
    /// the latest value so it can be flushed once the window expires.
    pub fn push(&mut self, value: T, now: Instant, force: bool) -> Option<T> {
        if force {
            self.pending = None;
            self.last_emit = Some(now);
            return Some(value);
        }

        match self.last_emit {
            None => {
                self.pending = None;
                self.last_emit = Some(now);
                Some(value)
            }
            Some(last) if now.saturating_duration_since(last) >= self.interval => {
                self.pending = None;
                self.last_emit = Some(now);
                Some(value)
            }
            Some(_) => {
                self.pending = Some(value);
                None
            }
        }
    }

    /// Flushes a coalesced pending sample if its interval has elapsed.
    pub fn flush_if_due(&mut self, now: Instant) -> Option<T> {
        self.pending.as_ref()?;
        let due = match self.last_emit {
            None => true,
            Some(last) => now.saturating_duration_since(last) >= self.interval,
        };
        if due {
            self.last_emit = Some(now);
            self.pending.take()
        } else {
            None
        }
    }

    /// Returns the remaining duration until a pending sample should flush, or `None`
    /// when idle (allowing the libmpv event thread to sleep indefinitely on `mpv_wait_event`).
    pub fn next_deadline(&self, now: Instant) -> Option<Duration> {
        self.pending.as_ref()?;
        let Some(last) = self.last_emit else {
            return Some(Duration::ZERO);
        };
        let elapsed = now.saturating_duration_since(last);
        Some(self.interval.saturating_sub(elapsed))
    }

    pub fn clear(&mut self) {
        self.pending = None;
        self.last_emit = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coalesces_within_interval_and_flushes_latest_value() {
        let mut throttle = ProgressThrottle::new(Duration::from_millis(83));
        let t0 = Instant::now();

        // First sample emits immediately.
        assert_eq!(throttle.push(1.0_f64, t0, false), Some(1.0));
        assert_eq!(throttle.next_deadline(t0), None);

        // Rapid updates within 83ms are coalesced.
        assert_eq!(
            throttle.push(1.01, t0 + Duration::from_millis(16), false),
            None
        );
        assert_eq!(
            throttle.push(1.03, t0 + Duration::from_millis(32), false),
            None
        );
        assert!(throttle
            .next_deadline(t0 + Duration::from_millis(32))
            .is_some());

        // Flush before deadline does nothing.
        assert_eq!(throttle.flush_if_due(t0 + Duration::from_millis(50)), None);

        // Flush after deadline emits only the latest coalesced value.
        assert_eq!(
            throttle.flush_if_due(t0 + Duration::from_millis(90)),
            Some(1.03)
        );
        assert_eq!(throttle.next_deadline(t0 + Duration::from_millis(90)), None);
    }

    #[test]
    fn force_bypasses_plugin_throttle_for_pause_seek_eof() {
        let mut throttle = ProgressThrottle::new(Duration::from_secs(10));
        let t0 = Instant::now();

        assert_eq!(throttle.push(10.0, t0, false), Some(10.0));
        assert_eq!(
            throttle.push(12.0, t0 + Duration::from_secs(2), false),
            None
        );

        // Pause/seek/eof forces immediate emission and drops stale pending sample.
        assert_eq!(
            throttle.push(45.0, t0 + Duration::from_secs(3), true),
            Some(45.0)
        );
        assert_eq!(throttle.next_deadline(t0 + Duration::from_secs(3)), None);
    }
}
