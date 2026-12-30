//! WASAPI loopback delivers nothing while no application is playing. The headset still expects a
//! continuous stream, so gaps are filled with silence measured against the wall clock.

pub struct Pacer {
    rate: u64,
    /// Frames (samples per channel) handed out so far, relative to `origin_us`.
    frames: u64,
    origin_us: u64,
    slack: u64,
}

impl Pacer {
    /// `slack_ms` is how far real audio may lag before silence is inserted. It has to exceed the
    /// capture period, or ordinary scheduling jitter would punch silence into music.
    pub fn new(rate: u32, slack_ms: u32, now_us: u64) -> Self {
        let rate = rate as u64;
        Self { rate, frames: 0, origin_us: now_us, slack: rate * slack_ms as u64 / 1000 }
    }

    /// Accounts for `n` captured frames. The capture clock is the master: when it runs ahead of
    /// the wall clock the origin moves, so drift cannot build up into a burst or a gap later.
    pub fn captured(&mut self, n: usize, now_us: u64) {
        self.frames += n as u64;
        if self.frames > self.due(now_us) {
            self.rebase(now_us);
        }
    }

    /// Number of silent frames to insert now; zero unless the stream has fallen behind by more
    /// than the slack.
    pub fn silence_due(&mut self, now_us: u64) -> usize {
        let behind = self.due(now_us).saturating_sub(self.frames);
        if behind <= self.slack {
            return 0;
        }
        // After a long stall (sleep, debugger) resume at once rather than replay the lost time.
        if behind > self.rate {
            self.rebase(now_us);
            return 0;
        }
        // Stay half the slack behind, so audio arriving right now is not pushed late.
        let fill = behind - self.slack / 2;
        self.frames += fill;
        fill as usize
    }

    fn due(&self, now_us: u64) -> u64 {
        now_us.saturating_sub(self.origin_us) * self.rate / 1_000_000
    }

    fn rebase(&mut self, now_us: u64) {
        self.origin_us = now_us;
        self.frames = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steady_capture_never_gets_silence() {
        // 10 ms periods from a capture clock running 200 ppm slow, for ten minutes.
        let mut p = Pacer::new(48_000, 40, 0);
        let mut inserted = 0;
        let mut frac = 0.0;
        for tick in 1..=60_000u64 {
            let now = tick * 10_000;
            frac += 480.0 * (1.0 - 200e-6);
            let n = frac as usize;
            frac -= n as f64;
            p.captured(n, now);
            inserted += p.silence_due(now);
        }
        // Drift is 5760 frames; it is made up by rare fills, not by constant ones.
        assert!(inserted <= 5760 + 1920, "inserted {inserted}");
    }

    #[test]
    fn idle_stream_is_filled_in_real_time() {
        let mut p = Pacer::new(48_000, 40, 0);
        let total: usize = (1..=1000u64).map(|t| p.silence_due(t * 10_000)).sum();
        assert!((480_000 - 1920..=480_000).contains(&total), "{total}");
    }

    #[test]
    fn long_stall_does_not_replay() {
        let mut p = Pacer::new(48_000, 40, 0);
        assert_eq!(p.silence_due(3_600_000_000), 0);
        assert_eq!(p.silence_due(3_600_010_000), 0);
        assert!(p.silence_due(3_600_060_000) > 0);
    }
}
