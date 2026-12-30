//! AVDTP initiator: finds the headset's LDAC end point and takes it to the streaming state.

use crate::avdtp::*;
use crate::codec::{ChannelMode, LdacCapability, SampleRate};
use std::fmt;

/// The L2CAP signalling channel.
pub trait SignalChannel {
    type Error: std::error::Error + 'static;
    fn send(&mut self, packet: &[u8]) -> Result<(), Self::Error>;
    /// `Ok(None)` on timeout.
    fn recv(&mut self, timeout_ms: u32) -> Result<Option<Vec<u8>>, Self::Error>;
}

#[derive(Debug)]
pub enum SessionError<E> {
    Channel(E),
    Timeout(Signal),
    Rejected { signal: Signal, code: Option<u8> },
    NoLdacEndpoint { in_use: bool },
    UnsupportedRate { requested: SampleRate, supported: Vec<SampleRate> },
    NoStereo,
    BadState { signal: Signal, state: State },
}

impl<E: fmt::Display> fmt::Display for SessionError<E> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Channel(e) => write!(f, "signalling channel: {e}"),
            Self::Timeout(s) => write!(f, "headset did not answer {s:?}"),
            Self::Rejected { signal, code: Some(c) } => {
                write!(f, "headset rejected {signal:?}: {} ({c:#04x})", error_name(*c))
            }
            Self::Rejected { signal, code: None } => write!(f, "headset does not support {signal:?}"),
            Self::NoLdacEndpoint { in_use: true } => {
                write!(f, "the LDAC end point is in use; disconnect the headset from other devices")
            }
            Self::NoLdacEndpoint { in_use: false } => {
                write!(f, "headset offers no LDAC end point (check that LDAC is enabled in its app)")
            }
            Self::UnsupportedRate { requested, supported } => {
                let s: Vec<_> = supported.iter().map(|r| r.hz().to_string()).collect();
                write!(f, "headset does not support {} Hz (supported: {})", requested.hz(), s.join(", "))
            }
            Self::NoStereo => write!(f, "headset's LDAC end point does not support stereo"),
            Self::BadState { signal, state } => write!(f, "{signal:?} is not valid in state {state:?}"),
        }
    }
}

impl<E: std::error::Error + 'static> std::error::Error for SessionError<E> {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum State {
    Idle,
    Configured,
    Open,
    Streaming,
}

/// Something the headset did on its own initiative.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RemoteEvent {
    Suspended,
    Started,
    Closed,
}

#[derive(Debug, Clone)]
pub struct EndpointInfo {
    pub endpoint: StreamEndpoint,
    pub codec: Option<Vec<u8>>,
}

/// Our own stream end point ID, quoted in SetConfiguration.
const LOCAL_SEID: u8 = 1;
/// AVDTP's response timer (RTX_SIG) allows up to 4 s.
const RESPONSE_TIMEOUT_MS: u32 = 4_000;
/// Unrelated messages tolerated while waiting for a response, so a chatty peer cannot stall us.
const MAX_UNRELATED: usize = 32;

const ERR_SEP_NOT_IN_USE: u8 = 0x14;
const ERR_BAD_ACP_SEID: u8 = 0x12;
const ERR_NOT_SUPPORTED_COMMAND: u8 = 0x19;
const ERR_BAD_STATE: u8 = 0x31;

pub struct Session<C: SignalChannel> {
    channel: C,
    reassembler: Reassembler,
    next_label: u8,
    state: State,
    remote_seid: u8,
    events: std::collections::VecDeque<RemoteEvent>,
}

type SessionResult<T, C> = Result<T, SessionError<<C as SignalChannel>::Error>>;

impl<C: SignalChannel> Session<C> {
    pub fn new(channel: C) -> Self {
        Self {
            channel,
            reassembler: Reassembler::default(),
            next_label: 0,
            state: State::Idle,
            remote_seid: 0,
            events: Default::default(),
        }
    }

    pub fn state(&self) -> State {
        self.state
    }

    /// Lists every stream end point with its codec.
    pub fn discover(&mut self) -> SessionResult<Vec<EndpointInfo>, C> {
        let list = StreamEndpoint::parse_list(&self.request(Signal::Discover, &[])?);
        let mut out = Vec::with_capacity(list.len());
        for endpoint in list {
            let caps = self.capabilities_of(endpoint.seid)?;
            let codec =
                capabilities(&caps).find(|(c, _)| *c == CAP_MEDIA_CODEC).map(|(_, d)| d.to_vec());
            out.push(EndpointInfo { endpoint, codec });
        }
        Ok(out)
    }

    fn capabilities_of(&mut self, seid: u8) -> SessionResult<Vec<u8>, C> {
        match self.request(Signal::GetAllCapabilities, &[seid << 2]) {
            // Pre-1.3 devices know only the older command.
            Err(SessionError::Rejected { .. }) => {
                self.request(Signal::GetCapabilities, &[seid << 2])
            }
            other => other,
        }
    }

    /// Selects LDAC stereo at `rate` and opens the stream. Afterwards the caller must connect a
    /// second L2CAP channel (the media transport) before calling [`Session::start`].
    pub fn configure_ldac(&mut self, rate: SampleRate) -> SessionResult<(), C> {
        self.expect_state(Signal::SetConfiguration, State::Idle)?;
        let endpoints = self.discover()?;
        let mut busy = false;
        let mut found = None;
        for info in &endpoints {
            let ep = info.endpoint;
            let Some(cap) = info.codec.as_deref().and_then(LdacCapability::parse) else { continue };
            if !ep.is_audio || !ep.is_sink {
                continue;
            }
            if ep.in_use {
                busy = true;
            } else {
                found = Some((ep.seid, cap));
                break;
            }
        }
        let (seid, cap) = found.ok_or(SessionError::NoLdacEndpoint { in_use: busy })?;
        if !cap.supports_rate(rate) {
            return Err(SessionError::UnsupportedRate {
                requested: rate,
                supported: cap.supported_rates().collect(),
            });
        }
        if !cap.supports_mode(ChannelMode::Stereo) {
            return Err(SessionError::NoStereo);
        }

        let mut p = vec![seid << 2, LOCAL_SEID << 2];
        push_capability(&mut p, CAP_MEDIA_TRANSPORT, &[]);
        let config = LdacCapability::configuration(rate, ChannelMode::Stereo);
        push_capability(&mut p, CAP_MEDIA_CODEC, &config.encode());
        self.request(Signal::SetConfiguration, &p)?;
        self.remote_seid = seid;
        self.state = State::Configured;

        self.request(Signal::Open, &[seid << 2])?;
        self.state = State::Open;
        Ok(())
    }

    pub fn start(&mut self) -> SessionResult<(), C> {
        if self.state == State::Streaming {
            return Ok(()); // the headset started it first
        }
        self.expect_state(Signal::Start, State::Open)?;
        self.request(Signal::Start, &[self.remote_seid << 2])?;
        self.state = State::Streaming;
        Ok(())
    }

    /// Orderly shutdown. Falls back to Abort, which a peer has to accept in any state.
    pub fn close(&mut self) -> SessionResult<(), C> {
        if self.state == State::Idle {
            return Ok(());
        }
        let seid = [self.remote_seid << 2];
        let result = match self.request(Signal::Close, &seid) {
            Err(SessionError::Rejected { .. }) => self.request(Signal::Abort, &seid),
            other => other,
        };
        self.state = State::Idle;
        result.map(drop)
    }

    /// Services headset-initiated commands; call it regularly while streaming.
    pub fn poll(&mut self, timeout_ms: u32) -> SessionResult<Option<RemoteEvent>, C> {
        if let Some(e) = self.events.pop_front() {
            return Ok(Some(e));
        }
        if let Some(packet) = self.channel.recv(timeout_ms).map_err(SessionError::Channel)? {
            if let Some(msg) = self.reassembler.push(&packet) {
                if msg.kind == MessageType::Command {
                    self.handle_command(&msg)?;
                }
            }
        }
        Ok(self.events.pop_front())
    }

    fn expect_state(&self, signal: Signal, state: State) -> SessionResult<(), C> {
        if self.state == state {
            Ok(())
        } else {
            Err(SessionError::BadState { signal, state: self.state })
        }
    }

    fn request(&mut self, signal: Signal, payload: &[u8]) -> SessionResult<Vec<u8>, C> {
        let label = self.next_label;
        self.next_label = (label + 1) & 0x0F;
        let cmd = Message::new(label, MessageType::Command, signal as u8, payload);
        self.channel.send(&cmd.encode()).map_err(SessionError::Channel)?;

        for _ in 0..MAX_UNRELATED {
            let packet = self
                .channel
                .recv(RESPONSE_TIMEOUT_MS)
                .map_err(SessionError::Channel)?
                .ok_or(SessionError::Timeout(signal))?;
            let Some(msg) = self.reassembler.push(&packet) else { continue };
            if msg.kind == MessageType::Command {
                self.handle_command(&msg)?;
                continue;
            }
            if msg.label != label || msg.signal_id != signal as u8 {
                continue; // late answer to an earlier request
            }
            return match msg.kind {
                MessageType::ResponseAccept => Ok(msg.payload),
                // The error code is the last byte in every reject format.
                MessageType::ResponseReject => {
                    Err(SessionError::Rejected { signal, code: msg.payload.last().copied() })
                }
                _ => Err(SessionError::Rejected { signal, code: None }),
            };
        }
        Err(SessionError::Timeout(signal))
    }

    fn handle_command(&mut self, cmd: &Message) -> SessionResult<(), C> {
        use MessageType::*;
        let for_us = cmd.payload.first().map(|b| b >> 2) == Some(LOCAL_SEID);
        let seid_byte = cmd.payload.first().copied().unwrap_or(0);

        let (kind, payload): (MessageType, Vec<u8>) = match Signal::from_id(cmd.signal_id) {
            Some(Signal::Discover) => {
                let ep = StreamEndpoint {
                    seid: LOCAL_SEID,
                    in_use: self.state != State::Idle,
                    is_audio: true,
                    is_sink: false,
                };
                (ResponseAccept, ep.encode().to_vec())
            }
            Some(Signal::GetCapabilities | Signal::GetAllCapabilities) if for_us => {
                let mut p = Vec::new();
                push_capability(&mut p, CAP_MEDIA_TRANSPORT, &[]);
                let cap = LdacCapability {
                    rates: SampleRate::ALL.iter().fold(0, |m, r| m | r.bit()),
                    modes: ChannelMode::Stereo.bit(),
                };
                push_capability(&mut p, CAP_MEDIA_CODEC, &cap.encode());
                (ResponseAccept, p)
            }
            Some(Signal::GetCapabilities | Signal::GetAllCapabilities) => {
                (ResponseReject, vec![ERR_BAD_ACP_SEID])
            }
            // We always initiate; refuse a headset trying to configure us at the same time.
            Some(Signal::SetConfiguration) => (ResponseReject, vec![0, ERR_BAD_STATE]),
            Some(Signal::Start) if for_us && self.state == State::Open => {
                self.state = State::Streaming;
                self.events.push_back(RemoteEvent::Started);
                (ResponseAccept, vec![])
            }
            Some(Signal::Suspend) if for_us && self.state == State::Streaming => {
                self.state = State::Open;
                self.events.push_back(RemoteEvent::Suspended);
                (ResponseAccept, vec![])
            }
            Some(Signal::Start | Signal::Suspend) => {
                (ResponseReject, vec![seid_byte, ERR_BAD_STATE])
            }
            Some(Signal::Close) if for_us && matches!(self.state, State::Open | State::Streaming) => {
                self.state = State::Idle;
                self.events.push_back(RemoteEvent::Closed);
                (ResponseAccept, vec![])
            }
            Some(Signal::Close) => (ResponseReject, vec![ERR_SEP_NOT_IN_USE]),
            Some(Signal::Abort) => {
                if for_us && self.state != State::Idle {
                    self.state = State::Idle;
                    self.events.push_back(RemoteEvent::Closed);
                }
                (ResponseAccept, vec![])
            }
            Some(Signal::DelayReport) => (ResponseAccept, vec![]),
            Some(_) => (ResponseReject, vec![ERR_NOT_SUPPORTED_COMMAND]),
            None => (GeneralReject, vec![]),
        };
        let reply = Message::new(cmd.label, kind, cmd.signal_id, &payload);
        self.channel.send(&reply.encode()).map_err(SessionError::Channel)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use std::convert::Infallible;

    /// A headset with an SBC and an LDAC sink end point.
    struct Headset {
        tx: VecDeque<Vec<u8>>,
        /// Replies we received to commands the headset sent.
        replies: Vec<Message>,
        configured: Option<LdacCapability>,
        streaming: bool,
        ldac_in_use: bool,
        legacy: bool,
        fragment: bool,
        reject_start: Option<u8>,
        silent: bool,
        /// Sent just before the next response, as a real headset may do.
        interject: Option<Message>,
    }

    impl Headset {
        fn new() -> Self {
            Self {
                tx: VecDeque::new(), replies: vec![], configured: None, streaming: false,
                ldac_in_use: false, legacy: false, fragment: false, reject_start: None,
                silent: false, interject: None,
            }
        }

        fn command(&mut self, signal: u8, payload: &[u8]) {
            self.tx.push_back(Message::new(9, MessageType::Command, signal, payload).encode());
        }
    }

    impl SignalChannel for Headset {
        type Error = Infallible;

        fn recv(&mut self, _: u32) -> Result<Option<Vec<u8>>, Infallible> {
            Ok(self.tx.pop_front())
        }

        fn send(&mut self, packet: &[u8]) -> Result<(), Infallible> {
            assert!(packet.len() <= 48, "exceeds minimum MTU");
            let m = Reassembler::default().push(packet).unwrap();
            if m.kind != MessageType::Command {
                self.replies.push(m);
                return Ok(());
            }
            if self.silent {
                return Ok(());
            }
            if let Some(i) = self.interject.take() {
                self.tx.push_back(i.encode());
            }
            let accept = |p: &[u8]| (MessageType::ResponseAccept, p.to_vec());
            let (kind, payload) = match Signal::from_id(m.signal_id).unwrap() {
                Signal::Discover => {
                    let ep = |seid, in_use| StreamEndpoint { seid, in_use, is_audio: true, is_sink: true };
                    accept(&[ep(1, false).encode(), ep(5, self.ldac_in_use).encode()].concat())
                }
                Signal::GetAllCapabilities if self.legacy => (MessageType::GeneralReject, vec![]),
                Signal::GetAllCapabilities | Signal::GetCapabilities => {
                    let mut p = vec![];
                    push_capability(&mut p, CAP_MEDIA_TRANSPORT, &[]);
                    if m.payload[0] >> 2 == 5 {
                        let cap = LdacCapability { rates: 0x34, modes: 0x07 }; // no 88.2 kHz
                        push_capability(&mut p, CAP_MEDIA_CODEC, &cap.encode());
                    } else {
                        push_capability(&mut p, CAP_MEDIA_CODEC, &[0, 0, 0xFF, 0xFF, 2, 53]);
                    }
                    accept(&p)
                }
                Signal::SetConfiguration => {
                    assert_eq!(m.payload[..2], [5 << 2, 1 << 2]);
                    let codec = capabilities(&m.payload[2..]).find(|c| c.0 == CAP_MEDIA_CODEC).unwrap().1;
                    self.configured = LdacCapability::parse(codec);
                    accept(&[])
                }
                Signal::Start => match self.reject_start {
                    Some(code) => (MessageType::ResponseReject, vec![5 << 2, code]),
                    None => {
                        self.streaming = true;
                        accept(&[])
                    }
                },
                _ => accept(&[]),
            };
            let reply = Message::new(m.label, kind, m.signal_id, &payload);
            if self.fragment && reply.payload.len() > 4 {
                let head = |t: u8| reply.label << 4 | t << 2 | reply.kind as u8;
                let (a, b) = reply.payload.split_at(4);
                self.tx.push_back([&[head(1), 2, reply.signal_id], a].concat());
                self.tx.push_back([&[head(3)], b].concat());
            } else {
                self.tx.push_back(reply.encode());
            }
            Ok(())
        }
    }

    fn run(h: Headset) -> Session<Headset> {
        let mut s = Session::new(h);
        s.configure_ldac(SampleRate::Hz96000).unwrap();
        assert_eq!(s.state(), State::Open);
        s.start().unwrap();
        s
    }

    #[test]
    fn negotiates_ldac_96k_stereo() {
        let mut s = run(Headset::new());
        assert!(s.channel.streaming);
        assert_eq!(s.channel.configured, Some(LdacCapability { rates: 0x04, modes: 0x01 }));
        s.close().unwrap();
        assert_eq!(s.state(), State::Idle);
    }

    #[test]
    fn works_with_legacy_and_fragmenting_headsets() {
        run(Headset { legacy: true, ..Headset::new() });
        run(Headset { fragment: true, ..Headset::new() });
    }

    #[test]
    fn answers_commands_that_arrive_mid_request() {
        let delay = Message::new(9, MessageType::Command, Signal::DelayReport as u8, &[1 << 2, 5, 0]);
        let s = run(Headset { interject: Some(delay), ..Headset::new() });
        assert_eq!(s.channel.replies.len(), 1);
        assert_eq!(s.channel.replies[0].kind, MessageType::ResponseAccept);
        assert_eq!(s.channel.replies[0].label, 9);
    }

    #[test]
    fn reports_specific_failures() {
        let mut s = Session::new(Headset { ldac_in_use: true, ..Headset::new() });
        assert!(matches!(
            s.configure_ldac(SampleRate::Hz48000),
            Err(SessionError::NoLdacEndpoint { in_use: true })
        ));
        let mut s = Session::new(Headset::new());
        assert!(matches!(
            s.configure_ldac(SampleRate::Hz88200),
            Err(SessionError::UnsupportedRate { supported, .. }) if supported.len() == 3
        ));
        let mut s = Session::new(Headset { reject_start: Some(0x31), ..Headset::new() });
        s.configure_ldac(SampleRate::Hz48000).unwrap();
        let e = s.start().unwrap_err();
        assert_eq!(e.to_string(), "headset rejected Start: BAD_STATE (0x31)");
        assert_eq!(s.state(), State::Open);
        let mut s = Session::new(Headset { silent: true, ..Headset::new() });
        assert!(matches!(s.discover(), Err(SessionError::Timeout(Signal::Discover))));
    }

    #[test]
    fn remote_suspend_resume_and_close() {
        let mut s = run(Headset::new());
        s.channel.command(Signal::Suspend as u8, &[1 << 2]);
        assert_eq!(s.poll(0).unwrap(), Some(RemoteEvent::Suspended));
        assert_eq!(s.state(), State::Open);
        s.channel.command(Signal::Start as u8, &[1 << 2]);
        assert_eq!(s.poll(0).unwrap(), Some(RemoteEvent::Started));
        s.channel.command(Signal::Close as u8, &[1 << 2]);
        assert_eq!(s.poll(0).unwrap(), Some(RemoteEvent::Closed));
        assert_eq!(s.state(), State::Idle);
        assert!(s.channel.replies.iter().all(|r| r.kind == MessageType::ResponseAccept));
        // A second Close and an unknown signal are refused, not ignored.
        s.channel.command(Signal::Close as u8, &[1 << 2]);
        s.channel.command(0x3F, &[]);
        assert_eq!(s.poll(0).unwrap(), None);
        assert_eq!(s.poll(0).unwrap(), None);
        let kinds: Vec<_> = s.channel.replies[3..].iter().map(|r| r.kind).collect();
        assert_eq!(kinds, [MessageType::ResponseReject, MessageType::GeneralReject]);
    }
}
