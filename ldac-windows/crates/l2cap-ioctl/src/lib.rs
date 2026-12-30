//! Interface between `ldacbth.sys` and user mode.
//!
//! One open handle is one L2CAP channel. Open the device interface, issue [`IOCTL_CONNECT`] once,
//! then exchange packets with [`IOCTL_SEND`] and [`IOCTL_RECV`]. Closing the handle disconnects.
#![no_std]

/// Fields of the device interface GUID {5B0F7D0C-3C1E-4B0E-9D2A-6A1D0C5E7F21}.
pub const INTERFACE_GUID: (u32, u16, u16, [u8; 8]) =
    (0x5B0F7D0C, 0x3C1E, 0x4B0E, [0x9D, 0x2A, 0x6A, 0x1D, 0x0C, 0x5E, 0x7F, 0x21]);

/// Bumped on every incompatible change to this file.
pub const VERSION: u32 = 1;

const FILE_DEVICE_UNKNOWN: u32 = 0x22;
const METHOD_BUFFERED: u32 = 0;
const FILE_READ_WRITE: u32 = 3;

const fn ctl(function: u32) -> u32 {
    FILE_DEVICE_UNKNOWN << 16 | FILE_READ_WRITE << 14 | function << 2 | METHOD_BUFFERED
}

/// Output: [`Info`].
pub const IOCTL_GET_INFO: u32 = ctl(0x800);
/// Input: [`ConnectRequest`]. Output: [`ConnectResponse`]. Blocks for up to 10 seconds.
pub const IOCTL_CONNECT: u32 = ctl(0x801);
/// Input: one packet, no longer than `ConnectResponse::mtu_out`.
pub const IOCTL_SEND: u32 = ctl(0x802);
/// Output: one packet. Stays pending until a packet arrives; cancel it to stop waiting.
pub const IOCTL_RECV: u32 = ctl(0x803);

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Info {
    pub version: u32,
    pub reserved: u32,
    /// 48-bit Bluetooth address in the low bits.
    pub address: u64,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ConnectRequest {
    /// Fail unless packets at least this long can be sent.
    pub min_mtu_out: u16,
    pub reserved: u16,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ConnectResponse {
    pub mtu_out: u16,
    pub mtu_in: u16,
}

/// The only PSM the driver connects to (AVDTP). It is fixed so that the device interface cannot be
/// used to reach other services on the headset.
pub const PSM: u16 = 0x0019;
/// Smallest MTU every L2CAP implementation supports.
pub const L2CAP_MIN_MTU: u16 = 48;
/// Largest MTU the driver negotiates.
pub const L2CAP_MAX_MTU: u16 = 1024;

// The layouts are an ABI between separately compiled binaries.
const _: () = {
    assert!(core::mem::size_of::<Info>() == 16);
    assert!(core::mem::size_of::<ConnectRequest>() == 4);
    assert!(core::mem::size_of::<ConnectResponse>() == 4);
};
