//! A2DP source logic with no I/O of its own, so all of it can be tested off-device.
//!
//! * [`avdtp`]: signalling message format
//! * [`session`]: initiator state machine (discover, configure, open, start)
//! * [`codec`]: LDAC vendor codec capability
//! * [`rtp`]: media packet framing
//! * [`pacer`]: fills capture gaps with silence so the headset never starves

pub mod avdtp;
pub mod codec;
pub mod pacer;
pub mod rtp;
pub mod session;

/// L2CAP PSM for AVDTP. The signalling and media channels both use it.
pub const AVDTP_PSM: u16 = 0x0019;
