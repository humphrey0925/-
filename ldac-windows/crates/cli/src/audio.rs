//! Audio sources producing interleaved stereo `f32`.

use a2dp::pacer::Pacer;
use std::time::{Duration, Instant};
use windows::core::Result;
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::KernelStreaming::WAVE_FORMAT_EXTENSIBLE;
use windows::Win32::Media::Multimedia::{KSDATAFORMAT_SUBTYPE_IEEE_FLOAT, WAVE_FORMAT_IEEE_FLOAT};
use windows::Win32::System::Com::*;

const POLL: Duration = Duration::from_millis(5);
/// Engine-side capture buffer, in 100 ns units: rides out 200 ms without being scheduled.
const CAPTURE_BUFFER: i64 = 2_000_000;
/// The engine works in 10 ms periods; four of them absorb scheduling jitter.
const SILENCE_SLACK_MS: u32 = 40;

pub trait Source {
    fn rate_hz(&self) -> u32;
    /// Appends whatever audio is due, after waiting for a few milliseconds.
    fn read(&mut self, out: &mut Vec<f32>) -> Result<()>;
}

pub struct Tone {
    rate: u32,
    produced: u64,
    started: Instant,
}

impl Tone {
    pub fn new(rate: u32) -> Self {
        Self { rate, produced: 0, started: Instant::now() }
    }
}

impl Source for Tone {
    fn rate_hz(&self) -> u32 {
        self.rate
    }

    fn read(&mut self, out: &mut Vec<f32>) -> Result<()> {
        std::thread::sleep(POLL);
        let due = (self.started.elapsed().as_secs_f64() * self.rate as f64) as u64;
        // After a long stall carry on from now instead of catching up in one burst.
        if due - self.produced > self.rate as u64 {
            self.produced = due;
        }
        for n in self.produced..due {
            // Reduced to one second first, so that precision does not decay over hours.
            let t = (n % self.rate as u64) as f64 / self.rate as f64;
            let s = 0.1 * (t * 1000.0 * std::f64::consts::TAU).sin() as f32;
            out.extend([s, s]);
        }
        self.produced = due;
        Ok(())
    }
}

/// Everything played on the default playback device.
pub struct Loopback {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    rate: u32,
    channels: usize,
    pacer: Pacer,
    started: Instant,
}

/// Frees memory the audio engine allocated.
struct CoTaskMem<T>(*mut T);
impl<T> Drop for CoTaskMem<T> {
    fn drop(&mut self) {
        // SAFETY: allocated with CoTaskMemAlloc by GetMixFormat, freed once.
        unsafe { CoTaskMemFree(Some(self.0.cast())) }
    }
}

impl Loopback {
    /// COM must be initialised on this thread, and the value must stay on it.
    pub fn new() -> std::result::Result<Self, Box<dyn std::error::Error>> {
        // SAFETY: standard WASAPI initialisation; all pointers come from the calls just before.
        unsafe {
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(eRender, eConsole)?;
            let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            let format = CoTaskMem(client.GetMixFormat()?);
            let (tag, rate, channels) = {
                let f = format.0.read_unaligned();
                (f.wFormatTag as u32, f.nSamplesPerSec, f.nChannels as usize)
            };
            let is_float = tag == WAVE_FORMAT_IEEE_FLOAT
                || tag == WAVE_FORMAT_EXTENSIBLE
                    && { format.0.cast::<WAVEFORMATEXTENSIBLE>().read_unaligned().SubFormat }
                        == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
            if !is_float || channels == 0 {
                return Err("the playback device's mix format is not floating point".into());
            }
            client.Initialize(
                AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK, CAPTURE_BUFFER, 0, format.0, None,
            )?;
            let capture = client.GetService()?;
            client.Start()?;
            Ok(Self {
                client, capture, rate, channels,
                pacer: Pacer::new(rate, SILENCE_SLACK_MS, 0),
                started: Instant::now(),
            })
        }
    }
}

impl Source for Loopback {
    fn rate_hz(&self) -> u32 {
        self.rate
    }

    fn read(&mut self, out: &mut Vec<f32>) -> Result<()> {
        std::thread::sleep(POLL);
        let mut captured = 0;
        // SAFETY: the buffer is valid between GetBuffer and ReleaseBuffer and holds
        // `frames * channels` samples of the mix format, which `new` checked is f32.
        unsafe {
            while self.capture.GetNextPacketSize()? > 0 {
                let (mut data, mut frames, mut flags) = (std::ptr::null_mut(), 0, 0);
                self.capture.GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                let n = frames as usize;
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0 {
                    out.resize(out.len() + n * 2, 0.0);
                } else if n > 0 {
                    to_stereo(std::slice::from_raw_parts(data.cast(), n * self.channels), self.channels, out);
                }
                self.capture.ReleaseBuffer(frames)?;
                captured += n;
            }
        }
        let now = self.started.elapsed().as_micros() as u64;
        self.pacer.captured(captured, now);
        out.resize(out.len() + self.pacer.silence_due(now) * 2, 0.0);
        Ok(())
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        // SAFETY: plain COM call.
        let _ = unsafe { self.client.Stop() };
    }
}

/// Keeps front left and right, which come first in every Windows channel layout. Mono is doubled.
fn to_stereo(input: &[f32], channels: usize, out: &mut Vec<f32>) {
    let right = channels.min(2) - 1;
    out.extend(input.chunks_exact(channels).flat_map(|f| [f[0], f[right]]));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channel_mapping() {
        let mut out = vec![];
        to_stereo(&[1.0, 2.0], 1, &mut out);
        to_stereo(&[1.0, 2.0, 3.0, 4.0], 2, &mut out);
        to_stereo(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0], 6, &mut out);
        assert_eq!(out, [1.0, 1.0, 2.0, 2.0, 1.0, 2.0, 3.0, 4.0, 1.0, 2.0]);
    }

    #[test]
    fn tone_runs_in_real_time() {
        let mut t = Tone::new(48_000);
        let mut out = vec![];
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(300) {
            t.read(&mut out).unwrap();
        }
        let expect = start.elapsed().as_secs_f64() * 48_000.0;
        assert!((out.len() as f64 / 2.0 - expect).abs() < 2_000.0, "{} vs {expect}", out.len() / 2);
        assert!(out.iter().all(|s| s.abs() <= 0.1));
    }
}
