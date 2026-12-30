//! Safe wrapper around Sony's libldac encoder and its adaptive bit rate (ABR) library.

use std::ffi::{c_int, c_uint, c_void};
use std::{fmt, ptr};

#[repr(C)]
struct LdacBt {
    _opaque: [u8; 0],
}
#[repr(C)]
struct LdacAbr {
    _opaque: [u8; 0],
}

extern "C" {
    fn ldacBT_get_handle() -> *mut LdacBt;
    fn ldacBT_free_handle(h: *mut LdacBt);
    fn ldacBT_init_handle_encode(
        h: *mut LdacBt, mtu: c_int, eqmid: c_int, cm: c_int, fmt: c_int, sf: c_int,
    ) -> c_int;
    fn ldacBT_get_bitrate(h: *mut LdacBt) -> c_int;
    fn ldacBT_encode(
        h: *mut LdacBt, pcm: *mut c_void, pcm_used: *mut c_int,
        stream: *mut u8, stream_sz: *mut c_int, frame_num: *mut c_int,
    ) -> c_int;
    fn ldacBT_get_error_code(h: *mut LdacBt) -> c_int;

    fn ldac_ABR_get_handle() -> *mut LdacAbr;
    fn ldac_ABR_free_handle(h: *mut LdacAbr);
    fn ldac_ABR_Init(h: *mut LdacAbr, interval_ms: c_uint) -> c_int;
    fn ldac_ABR_set_thresholds(h: *mut LdacAbr, critical: c_uint, danger: c_uint, safe: c_uint) -> c_int;
    fn ldac_ABR_Proc(h: *mut LdacBt, abr: *mut LdacAbr, depth: c_uint, enable: c_uint) -> c_int;
}

/// Samples per channel consumed by each [`Encoder::encode`] call, at every sample rate.
pub const BLOCK_SAMPLES: usize = 128;
/// Interleaved stereo samples per call.
pub const BLOCK_LEN: usize = BLOCK_SAMPLES * 2;
/// Smallest L2CAP MTU libldac accepts.
pub const MIN_MTU: u16 = 679;

const CM_STEREO: c_int = 0x01;
const FMT_F32: c_int = 0x5;
const MAX_PACKET: usize = 1024;

// ABR queue-depth thresholds, in packets. They must stay below the sender's queue capacity.
const ABR_CRITICAL: c_uint = 6;
const ABR_DANGER: c_uint = 4;
const ABR_SAFE: c_uint = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Quality {
    /// 990 kbps (909 at 44.1/88.2 kHz)
    High,
    /// 660 kbps (606)
    Standard,
    /// 330 kbps (303)
    Mobile,
    /// Follows the state of the radio link
    Adaptive,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub operation: &'static str,
    /// Error code from `ldacBT.h`; 0 when the library reported none.
    pub code: i32,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "libldac {} failed (code {:#x})", self.operation, self.code)
    }
}
impl std::error::Error for Error {}

/// A group of whole LDAC frames sized to fit one media packet.
#[derive(Debug, PartialEq, Eq)]
pub struct Packet<'a> {
    pub frames: u8,
    pub data: &'a [u8],
}

pub struct Encoder {
    ldac: *mut LdacBt,
    /// Null unless the quality is `Adaptive`.
    abr: *mut LdacAbr,
    out: [u8; MAX_PACKET],
}

// SAFETY: libldac keeps all mutable state behind the handles, which this struct owns exclusively.
unsafe impl Send for Encoder {}

impl Encoder {
    /// `mtu` is the media channel's L2CAP MTU; libldac itself reserves room for the RTP header.
    /// `abr_interval_ms` is how often [`Encoder::adapt`] will be called (ignored for fixed quality).
    pub fn new(mtu: u16, quality: Quality, rate_hz: u32, abr_interval_ms: u32) -> Result<Self, Error> {
        let mut enc = Self { ldac: ptr::null_mut(), abr: ptr::null_mut(), out: [0; MAX_PACKET] };
        // SAFETY: plain FFI calls; `enc` owns each handle as soon as it exists, so every early
        // return releases it through Drop.
        unsafe {
            enc.ldac = ldacBT_get_handle();
            if enc.ldac.is_null() {
                return Err(Error { operation: "ldacBT_get_handle", code: 0 });
            }
            let eqmid = match quality {
                Quality::High => 0,
                // Start adaptive in the middle and let the link decide.
                Quality::Standard | Quality::Adaptive => 1,
                Quality::Mobile => 2,
            };
            let rc = ldacBT_init_handle_encode(
                enc.ldac, mtu.into(), eqmid, CM_STEREO, FMT_F32, rate_hz as c_int,
            );
            if rc != 0 {
                return Err(enc.error("ldacBT_init_handle_encode"));
            }
            if quality == Quality::Adaptive {
                enc.abr = ldac_ABR_get_handle();
                if enc.abr.is_null() {
                    return Err(Error { operation: "ldac_ABR_get_handle", code: 0 });
                }
                if ldac_ABR_Init(enc.abr, abr_interval_ms) != 0
                    || ldac_ABR_set_thresholds(enc.abr, ABR_CRITICAL, ABR_DANGER, ABR_SAFE) != 0
                {
                    return Err(Error { operation: "ldac_ABR_Init", code: 0 });
                }
            }
        }
        Ok(enc)
    }

    /// Encodes 128 interleaved stereo samples in -1.0..=1.0. Returns a packet once enough frames
    /// have accumulated to fill the MTU.
    pub fn encode(&mut self, pcm: &[f32; BLOCK_LEN]) -> Result<Option<Packet<'_>>, Error> {
        // libldac takes a non-const pointer, and does not clip: out-of-range input would wrap.
        let mut block = pcm.map(|s| if s.is_finite() { s.clamp(-1.0, 1.0) } else { 0.0 });
        let (mut used, mut size, mut frames) = (0, 0, 0);
        // SAFETY: `block` holds the 128 stereo f32 samples libldac reads per call, and `out` is
        // LDACBT_MAX_NBYTES long, the documented maximum output.
        let rc = unsafe {
            ldacBT_encode(
                self.ldac, block.as_mut_ptr().cast(), &mut used,
                self.out.as_mut_ptr(), &mut size, &mut frames,
            )
        };
        if rc != 0 {
            return Err(self.error("ldacBT_encode"));
        }
        if size <= 0 || frames <= 0 {
            return Ok(None);
        }
        Ok(Some(Packet { frames: frames as u8, data: &self.out[..size as usize] }))
    }

    /// Feeds the number of packets waiting in the transmit queue to the ABR algorithm. Does
    /// nothing for fixed quality.
    pub fn adapt(&mut self, tx_queue_depth: usize) {
        if !self.abr.is_null() {
            // SAFETY: both handles are live. A failure leaves the bit rate unchanged.
            unsafe { ldac_ABR_Proc(self.ldac, self.abr, tx_queue_depth as c_uint, 1) };
        }
    }

    /// Current bit rate in kbps, or `None` before the first packet.
    pub fn bitrate_kbps(&self) -> Option<u32> {
        // SAFETY: the handle is live and initialised.
        u32::try_from(unsafe { ldacBT_get_bitrate(self.ldac) }).ok()
    }

    fn error(&self, operation: &'static str) -> Error {
        // SAFETY: the handle is live.
        Error { operation, code: unsafe { ldacBT_get_error_code(self.ldac) } }
    }
}

impl Drop for Encoder {
    fn drop(&mut self) {
        // SAFETY: each handle is freed exactly once, and only if it was created.
        unsafe {
            if !self.abr.is_null() {
                ldac_ABR_free_handle(self.abr);
            }
            if !self.ldac.is_null() {
                ldacBT_free_handle(self.ldac);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(block: usize, rate: u32, amplitude: f32) -> [f32; BLOCK_LEN] {
        std::array::from_fn(|i| {
            let n = (block * BLOCK_SAMPLES + i / 2) as f32;
            amplitude * (n * 997.0 * std::f32::consts::TAU / rate as f32).sin()
        })
    }

    /// Encodes `secs` of audio, checking every LDAC frame header, and returns the measured kbps.
    fn measure(enc: &mut Encoder, rate: u32, mtu: u16, secs: f32) -> f32 {
        let rate_index = [44_100, 48_000, 88_200, 96_000].iter().position(|r| *r == rate).unwrap() as u8;
        let frame_samples = if rate > 48_000 { 256 } else { 128 };
        let blocks = (rate as f32 * secs) as usize / BLOCK_SAMPLES;
        let (mut bytes, mut frames) = (0usize, 0usize);
        for b in 0..blocks {
            let Some(p) = enc.encode(&sine(b, rate, 0.5)).unwrap() else { continue };
            assert!(p.data.len() + 18 <= mtu as usize, "{} bytes in MTU {mtu}", p.data.len());
            let mut rest = p.data;
            for _ in 0..p.frames {
                // Frame header: sync word (8), sample rate (3), channel config (2), length-1 (9), status (2)
                assert_eq!(rest[0], 0xAA, "sync word");
                assert_eq!(rest[1] >> 5, rate_index);
                assert_eq!(rest[1] >> 3 & 3, 2, "stereo");
                let len = ((rest[1] as usize & 7) << 6 | rest[2] as usize >> 2) + 1;
                rest = &rest[3 + len..];
            }
            assert!(rest.is_empty(), "trailing bytes");
            bytes += p.data.len();
            frames += p.frames as usize;
        }
        bytes as f32 * 8.0 / (frames as f32 * frame_samples as f32 / rate as f32) / 1000.0
    }

    #[test]
    fn bit_rates_match_the_specification() {
        for (rate, expect) in [(44_100, [909, 606, 303]), (48_000, [990, 660, 330]),
                               (88_200, [909, 606, 303]), (96_000, [990, 660, 330])] {
            for (q, kbps) in [Quality::High, Quality::Standard, Quality::Mobile].into_iter().zip(expect) {
                for mtu in [MIN_MTU, 895, 1008] {
                    let mut e = Encoder::new(mtu, q, rate, 20).unwrap();
                    let got = measure(&mut e, rate, mtu, 1.0);
                    assert!((got - kbps as f32).abs() < 5.0, "{rate} Hz {q:?} MTU {mtu}: {got} kbps");
                }
            }
        }
    }

    #[test]
    fn adaptive_mode_follows_the_queue() {
        let mut e = Encoder::new(MIN_MTU, Quality::Adaptive, 48_000, 20).unwrap();
        let mut run = |depth, ticks| {
            for _ in 0..ticks {
                e.adapt(depth);
                measure(&mut e, 48_000, MIN_MTU, 0.02);
            }
            e.bitrate_kbps().unwrap()
        };
        let congested = run(8, 200);
        let clear = run(0, 5000);
        assert!(congested <= 330, "congested link still at {congested} kbps");
        assert!(clear > congested, "no recovery: {clear} kbps");
    }

    #[test]
    fn hostile_samples_are_harmless() {
        let mut e = Encoder::new(MIN_MTU, Quality::High, 48_000, 20).unwrap();
        for v in [f32::NAN, f32::INFINITY, -1e30, 4.0, 0.0] {
            for _ in 0..8 {
                e.encode(&[v; BLOCK_LEN]).unwrap();
            }
        }
    }

    #[test]
    fn rejects_bad_parameters() {
        assert!(Encoder::new(MIN_MTU - 1, Quality::High, 48_000, 20).is_err());
        assert!(Encoder::new(MIN_MTU, Quality::High, 32_000, 20).is_err());
    }
}
