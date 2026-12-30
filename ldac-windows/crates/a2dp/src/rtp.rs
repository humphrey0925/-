//! Media packet framing: 12-byte RTP header, 1-byte LDAC payload header, then LDAC frames.

pub const HEADER_LEN: usize = 13;
/// The LDAC payload header holds the frame count in 4 bits.
pub const MAX_FRAMES: u8 = 15;

const VERSION_2: u8 = 0x80;
const PAYLOAD_TYPE_DYNAMIC: u8 = 96;

pub struct Packetizer {
    sequence: u16,
    timestamp: u32,
    ssrc: u32,
    samples_per_frame: u32,
}

impl Packetizer {
    pub fn new(samples_per_frame: u32) -> Self {
        Self { sequence: 0, timestamp: 0, ssrc: 1, samples_per_frame }
    }

    /// Frames `payload`, which must hold `frames` whole LDAC frames.
    pub fn packet(&mut self, frames: u8, payload: &[u8]) -> Vec<u8> {
        assert!((1..=MAX_FRAMES).contains(&frames), "LDAC packet with {frames} frames");
        let mut out = Vec::with_capacity(HEADER_LEN + payload.len());
        out.extend_from_slice(&[VERSION_2, PAYLOAD_TYPE_DYNAMIC]);
        out.extend_from_slice(&self.sequence.to_be_bytes());
        out.extend_from_slice(&self.timestamp.to_be_bytes());
        out.extend_from_slice(&self.ssrc.to_be_bytes());
        out.push(frames);
        out.extend_from_slice(payload);
        self.sequence = self.sequence.wrapping_add(1);
        self.timestamp = self.timestamp.wrapping_add(frames as u32 * self.samples_per_frame);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn header_layout_and_counters() {
        let mut p = Packetizer::new(256);
        assert_eq!(p.packet(2, &[9])[..], [0x80, 96, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 9]);
        let second = p.packet(3, &[]);
        assert_eq!(second[2..4], [0, 1]);
        assert_eq!(second[4..8], 512u32.to_be_bytes());
    }

    #[test]
    fn counters_wrap() {
        let mut p = Packetizer { sequence: u16::MAX, timestamp: u32::MAX - 127, ssrc: 1, samples_per_frame: 128 };
        p.packet(1, &[]);
        assert_eq!((p.sequence, p.timestamp), (0, 0));
    }
}
