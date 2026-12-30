//! AVDTP signalling message format (AVDTP 1.3, chapter 8).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Signal {
    Discover = 0x01,
    GetCapabilities = 0x02,
    SetConfiguration = 0x03,
    GetConfiguration = 0x04,
    Reconfigure = 0x05,
    Open = 0x06,
    Start = 0x07,
    Close = 0x08,
    Suspend = 0x09,
    Abort = 0x0A,
    SecurityControl = 0x0B,
    GetAllCapabilities = 0x0C,
    DelayReport = 0x0D,
}

impl Signal {
    pub fn from_id(id: u8) -> Option<Self> {
        use Signal::*;
        [
            Discover, GetCapabilities, SetConfiguration, GetConfiguration, Reconfigure, Open, Start,
            Close, Suspend, Abort, SecurityControl, GetAllCapabilities, DelayReport,
        ]
        .into_iter()
        .find(|s| *s as u8 == id)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum MessageType {
    Command = 0,
    GeneralReject = 1,
    ResponseAccept = 2,
    ResponseReject = 3,
}

impl MessageType {
    fn from_bits(b: u8) -> Self {
        match b & 3 {
            0 => Self::Command,
            1 => Self::GeneralReject,
            2 => Self::ResponseAccept,
            _ => Self::ResponseReject,
        }
    }
}

/// A complete (reassembled) signalling message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Message {
    pub label: u8,
    pub kind: MessageType,
    pub signal_id: u8,
    pub payload: Vec<u8>,
}

impl Message {
    pub fn new(label: u8, kind: MessageType, signal_id: u8, payload: &[u8]) -> Self {
        Self { label: label & 0x0F, kind, signal_id: signal_id & 0x3F, payload: payload.to_vec() }
    }

    /// Everything this crate sends fits the 48-byte minimum L2CAP MTU, so it is never fragmented.
    pub fn encode(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(2 + self.payload.len());
        out.push(self.label << 4 | self.kind as u8);
        out.push(self.signal_id);
        out.extend_from_slice(&self.payload);
        out
    }
}

const PACKET_SINGLE: u8 = 0;
const PACKET_START: u8 = 1;
const PACKET_CONTINUE: u8 = 2;
const PACKET_END: u8 = 3;

/// Capability lists fit well inside this; anything longer is a broken or hostile peer.
const MAX_MESSAGE: usize = 4096;

/// Rebuilds messages from L2CAP packets. Malformed input is dropped, never an error: a bad packet
/// then simply shows up as a response timeout.
#[derive(Default)]
pub struct Reassembler {
    partial: Option<Message>,
}

impl Reassembler {
    pub fn push(&mut self, packet: &[u8]) -> Option<Message> {
        let (&head, rest) = packet.split_first()?;
        let label = head >> 4;
        let kind = MessageType::from_bits(head);
        match (head >> 2) & 3 {
            PACKET_SINGLE => {
                self.partial = None;
                let (&id, payload) = rest.split_first()?;
                Some(Message::new(label, kind, id, payload))
            }
            PACKET_START => {
                self.partial = None;
                // rest[0] is the packet count; the END marker already tells us when to stop.
                let (&id, payload) = rest.get(1..)?.split_first()?;
                self.partial = Some(Message::new(label, kind, id, payload));
                None
            }
            kind_bits => {
                let mut msg = self.partial.take()?;
                if msg.label != label || msg.payload.len() + rest.len() > MAX_MESSAGE {
                    return None;
                }
                msg.payload.extend_from_slice(rest);
                if kind_bits == PACKET_END {
                    return Some(msg);
                }
                debug_assert_eq!(kind_bits, PACKET_CONTINUE);
                self.partial = Some(msg);
                None
            }
        }
    }
}

/// One stream end point from a Discover response.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StreamEndpoint {
    pub seid: u8,
    pub in_use: bool,
    pub is_audio: bool,
    pub is_sink: bool,
}

impl StreamEndpoint {
    pub fn parse_list(payload: &[u8]) -> Vec<Self> {
        payload
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| Self {
                seid: c[0] >> 2,
                in_use: c[0] & 0x02 != 0,
                is_audio: c[1] >> 4 == 0,
                is_sink: c[1] & 0x08 != 0,
            })
            .collect()
    }

    pub fn encode(self) -> [u8; 2] {
        [
            self.seid << 2 | (self.in_use as u8) << 1,
            (if self.is_audio { 0x00 } else { 0x10 }) | (self.is_sink as u8) << 3,
        ]
    }
}

pub const CAP_MEDIA_TRANSPORT: u8 = 0x01;
pub const CAP_MEDIA_CODEC: u8 = 0x07;

/// Iterates over `(category, data)` pairs, stopping at the first truncated one.
pub fn capabilities(mut payload: &[u8]) -> impl Iterator<Item = (u8, &[u8])> {
    std::iter::from_fn(move || {
        let [category, len, rest @ ..] = payload else { return None };
        let data = rest.get(..*len as usize)?;
        payload = &rest[*len as usize..];
        Some((*category, data))
    })
}

pub fn push_capability(out: &mut Vec<u8>, category: u8, data: &[u8]) {
    out.push(category);
    out.push(data.len() as u8);
    out.extend_from_slice(data);
}

pub fn error_name(code: u8) -> &'static str {
    match code {
        0x01 => "BAD_HEADER_FORMAT",
        0x11 => "BAD_LENGTH",
        0x12 => "BAD_ACP_SEID",
        0x13 => "SEP_IN_USE",
        0x14 => "SEP_NOT_IN_USE",
        0x17 => "BAD_SERV_CATEGORY",
        0x18 => "BAD_PAYLOAD_FORMAT",
        0x19 => "NOT_SUPPORTED_COMMAND",
        0x1A => "INVALID_CAPABILITIES",
        0x29 => "UNSUPPORTED_CONFIGURATION",
        0x31 => "BAD_STATE",
        0xC1 => "INVALID_CODEC_TYPE",
        0xC2 => "NOT_SUPPORTED_CODEC_TYPE",
        0xC3 => "INVALID_SAMPLING_FREQUENCY",
        0xC4 => "NOT_SUPPORTED_SAMPLING_FREQUENCY",
        0xC5 => "INVALID_CHANNEL_MODE",
        0xC6 => "NOT_SUPPORTED_CHANNEL_MODE",
        _ => "unknown error",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_packet_round_trip() {
        let m = Message::new(5, MessageType::ResponseAccept, 0x0C, &[1, 2, 3]);
        assert_eq!(m.encode(), [0x52, 0x0C, 1, 2, 3]);
        assert_eq!(Reassembler::default().push(&m.encode()), Some(m));
    }

    #[test]
    fn reassembles_fragments() {
        let mut r = Reassembler::default();
        assert_eq!(r.push(&[0x36, 3, 0x0C, 1, 2]), None); // start
        assert_eq!(r.push(&[0x3A, 3, 4]), None); // continue
        let m = r.push(&[0x3E, 5]).unwrap(); // end
        assert_eq!((m.label, m.signal_id, m.payload), (3, 0x0C, vec![1, 2, 3, 4, 5]));
    }

    #[test]
    fn malformed_input_never_panics() {
        let mut r = Reassembler::default();
        for len in 0..4 {
            for head in 0..=255u8 {
                let mut p = vec![0u8; len];
                if let Some(b) = p.first_mut() {
                    *b = head;
                }
                let _ = r.push(&p);
            }
        }
        // An END with no START, and one whose label belongs to another transaction.
        assert_eq!(Reassembler::default().push(&[0x3E, 5]), None);
        assert_eq!(r.push(&[0x36, 2, 0x0C, 1]), None);
        assert_eq!(r.push(&[0x4E, 5]), None);
    }

    #[test]
    fn capability_list_stops_at_truncation() {
        let p = [1, 0, 7, 2, 0xAA, 0xBB, 4, 9, 0];
        let v: Vec<_> = capabilities(&p).collect();
        assert_eq!(v, [(1, &[][..]), (7, &[0xAA, 0xBB][..])]);
    }

    #[test]
    fn endpoint_bits() {
        let e = StreamEndpoint::parse_list(&[0x06, 0x08, 0xFF])[0];
        assert_eq!(e, StreamEndpoint { seid: 1, in_use: true, is_audio: true, is_sink: true });
        assert_eq!(e.encode(), [0x06, 0x08]);
    }
}
