//! LDAC as an A2DP vendor-specific codec.

/// Sony Corporation, Bluetooth SIG company identifier.
pub const LDAC_VENDOR_ID: u32 = 0x0000_012D;
pub const LDAC_CODEC_ID: u16 = 0x00AA;

const MEDIA_TYPE_AUDIO: u8 = 0x00;
const CODEC_TYPE_VENDOR: u8 = 0xFF;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SampleRate {
    Hz44100,
    Hz48000,
    Hz88200,
    Hz96000,
}

impl SampleRate {
    pub const ALL: [SampleRate; 4] =
        [Self::Hz44100, Self::Hz48000, Self::Hz88200, Self::Hz96000];

    pub fn from_hz(hz: u32) -> Option<Self> {
        Self::ALL.into_iter().find(|r| r.hz() == hz)
    }

    pub fn hz(self) -> u32 {
        match self {
            Self::Hz44100 => 44_100,
            Self::Hz48000 => 48_000,
            Self::Hz88200 => 88_200,
            Self::Hz96000 => 96_000,
        }
    }

    pub(crate) fn bit(self) -> u8 {
        match self {
            Self::Hz44100 => 0x20,
            Self::Hz48000 => 0x10,
            Self::Hz88200 => 0x08,
            Self::Hz96000 => 0x04,
        }
    }

    /// Samples per channel in one LDAC frame.
    pub fn frame_samples(self) -> u32 {
        match self {
            Self::Hz44100 | Self::Hz48000 => 128,
            Self::Hz88200 | Self::Hz96000 => 256,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChannelMode {
    Stereo,
    DualChannel,
    Mono,
}

impl ChannelMode {
    /// Bit value in the A2DP capability. libldac's `cm` argument uses the same values.
    pub fn bit(self) -> u8 {
        match self {
            Self::Stereo => 0x01,
            Self::DualChannel => 0x02,
            Self::Mono => 0x04,
        }
    }
}

/// Codec information element; both fields are bit masks in a capability and have exactly one bit
/// set in a configuration.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LdacCapability {
    pub rates: u8,
    pub modes: u8,
}

impl LdacCapability {
    pub const LEN: usize = 10;

    /// Parses the payload of a Media Codec service capability. `None` if it is not LDAC.
    pub fn parse(data: &[u8]) -> Option<Self> {
        let d: &[u8; Self::LEN] = data.get(..Self::LEN)?.try_into().ok()?;
        let vendor = u32::from_le_bytes([d[2], d[3], d[4], d[5]]);
        let codec = u16::from_le_bytes([d[6], d[7]]);
        let is_ldac = d[0] >> 4 == MEDIA_TYPE_AUDIO
            && d[1] == CODEC_TYPE_VENDOR
            && vendor == LDAC_VENDOR_ID
            && codec == LDAC_CODEC_ID;
        is_ldac.then_some(Self { rates: d[8] & 0x3F, modes: d[9] & 0x07 })
    }

    pub fn configuration(rate: SampleRate, mode: ChannelMode) -> Self {
        Self { rates: rate.bit(), modes: mode.bit() }
    }

    pub fn encode(self) -> [u8; Self::LEN] {
        let v = LDAC_VENDOR_ID.to_le_bytes();
        let c = LDAC_CODEC_ID.to_le_bytes();
        [
            MEDIA_TYPE_AUDIO << 4,
            CODEC_TYPE_VENDOR,
            v[0], v[1], v[2], v[3],
            c[0], c[1],
            self.rates,
            self.modes,
        ]
    }

    pub fn supports_rate(self, rate: SampleRate) -> bool {
        self.rates & rate.bit() != 0
    }

    pub fn supports_mode(self, mode: ChannelMode) -> bool {
        self.modes & mode.bit() != 0
    }

    pub fn supported_rates(self) -> impl Iterator<Item = SampleRate> {
        SampleRate::ALL.into_iter().filter(move |r| self.supports_rate(*r))
    }
}

/// Human-readable name for any A2DP media codec capability, for `probe` output.
pub fn describe(data: &[u8]) -> String {
    if let Some(ldac) = LdacCapability::parse(data) {
        let rates: Vec<_> = ldac.supported_rates().map(|r| r.hz().to_string()).collect();
        return format!("LDAC [{} Hz]", rates.join(", "));
    }
    match data {
        [_, 0x00, ..] => "SBC".into(),
        [_, 0x01, ..] => "MPEG-1/2 Audio".into(),
        [_, 0x02, ..] => "AAC".into(),
        [_, 0x04, ..] => "ATRAC".into(),
        [_, 0xFF, a, b, c, d, e, f, ..] => {
            let vendor = u32::from_le_bytes([*a, *b, *c, *d]);
            let codec = u16::from_le_bytes([*e, *f]);
            match (vendor, codec) {
                (0x4F, 0x01) => "aptX".into(),
                (0xD7, 0x24) => "aptX HD".into(),
                _ => format!("vendor codec {vendor:#010x}/{codec:#06x}"),
            }
        }
        _ => "unknown codec".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capability_wire_format() {
        let bytes = [0x00, 0xFF, 0x2D, 0x01, 0x00, 0x00, 0xAA, 0x00, 0x3C, 0x07];
        let cap = LdacCapability::parse(&bytes).unwrap();
        assert_eq!(cap.supported_rates().count(), 4);
        assert!(cap.supports_mode(ChannelMode::Stereo));
        assert_eq!(cap.encode(), bytes);
    }

    #[test]
    fn rejects_other_codecs_and_truncation() {
        let sbc = [0x00, 0x00, 0xFF, 0xFF, 2, 53];
        assert!(LdacCapability::parse(&sbc).is_none());
        let aptx = [0x00, 0xFF, 0x4F, 0, 0, 0, 0x01, 0, 0x22, 0];
        assert!(LdacCapability::parse(&aptx).is_none());
        assert_eq!(describe(&aptx), "aptX");
        let ok = LdacCapability { rates: 0x10, modes: 1 }.encode();
        assert!(LdacCapability::parse(&ok[..9]).is_none());
    }
}
