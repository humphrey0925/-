//! User-mode side of the driver: one [`Channel`] is one L2CAP channel.

use a2dp::session::SignalChannel;
use l2cap_ioctl as api;
use std::collections::VecDeque;
use std::fmt;
use std::sync::Arc;
use windows::core::{Owned, GUID, PCWSTR};
use windows::Win32::Devices::DeviceAndDriverInstallation::*;
use windows::Win32::Foundation::*;
use windows::Win32::Storage::FileSystem::*;
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
use windows::Win32::System::IO::{CancelIoEx, DeviceIoControl, GetOverlappedResult, OVERLAPPED};

/// The driver itself gives up on a connection after 10 s.
const CONNECT_WAIT_MS: u32 = 15_000;
const SEND_WAIT_MS: u32 = 5_000;

#[derive(Debug)]
pub enum ChannelError {
    Windows(windows::core::Error),
    ConfigManager(u32),
    /// Interface version of the installed driver.
    DriverVersion(u32),
}

type Result<T> = std::result::Result<T, ChannelError>;

impl fmt::Display for ChannelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Windows(e) => write!(f, "{} ({:#010x})", e.message(), e.code().0),
            Self::ConfigManager(cr) => write!(f, "cannot list devices (configuration manager error {cr:#x})"),
            Self::DriverVersion(v) => {
                write!(f, "driver interface is version {v}, expected {}; reinstall the driver", api::VERSION)
            }
        }
    }
}

impl std::error::Error for ChannelError {}

impl From<windows::core::Error> for ChannelError {
    fn from(e: windows::core::Error) -> Self {
        Self::Windows(e)
    }
}

impl From<WIN32_ERROR> for ChannelError {
    fn from(e: WIN32_ERROR) -> Self {
        Self::Windows(windows::core::Error::from_hresult(e.to_hresult()))
    }
}

/// NUL-terminated device interface path.
pub struct DevicePath(Vec<u16>);

pub fn devices() -> Result<Vec<DevicePath>> {
    let (d1, d2, d3, d4) = api::INTERFACE_GUID;
    let guid = GUID::from_values(d1, d2, d3, d4);
    let check = |cr: CONFIGRET| match cr {
        CR_SUCCESS => Ok(()),
        _ => Err(ChannelError::ConfigManager(cr.0)),
    };
    let flags = CM_GET_DEVICE_INTERFACE_LIST_PRESENT;
    let mut len = 0;
    // SAFETY: valid pointers; the buffer has the length the system asked for.
    let list = unsafe {
        check(CM_Get_Device_Interface_List_SizeW(&mut len, &guid, None, flags))?;
        let mut list = vec![0u16; len as usize];
        check(CM_Get_Device_Interface_ListW(&guid, None, &mut list, flags))?;
        list
    };
    Ok(list
        .split(|c| *c == 0)
        .filter(|s| !s.is_empty())
        .map(|s| DevicePath(s.iter().copied().chain([0]).collect()))
        .collect())
}

pub fn select(index: usize) -> std::result::Result<DevicePath, String> {
    let mut all = devices().map_err(|e| e.to_string())?;
    match all.len() {
        0 => Err("no headset is using the ldacbth driver; see README.md for installing it".into()),
        n if index >= n => Err(format!("there is no headset {index}; `ldac-cli list` shows {n}")),
        _ => Ok(all.swap_remove(index)),
    }
}

pub fn format_address(a: u64) -> String {
    let b = a.to_be_bytes();
    b[2..].iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":")
}

/// Shared because every request in flight keeps the device open.
struct OwnedFile(Owned<HANDLE>);
// SAFETY: file handles may be used from any thread.
unsafe impl Send for OwnedFile {}
unsafe impl Sync for OwnedFile {}
type File = Arc<OwnedFile>;

/// One overlapped request. The kernel writes to `overlapped` and `buffer` until the request ends,
/// so both sit behind stable heap allocations and `drop` waits for it to finish.
struct Request {
    file: File,
    overlapped: Box<OVERLAPPED>,
    event: Owned<HANDLE>,
    buffer: Vec<u8>,
    pending: bool,
}

// SAFETY: event handles may be used from any thread, and the struct has exclusive use of the rest.
unsafe impl Send for Request {}

impl Request {
    fn new(file: File, out_len: usize) -> Result<Self> {
        // SAFETY: creates an unnamed manual-reset event that we own.
        let event = unsafe { Owned::new(CreateEventW(None, true, false, PCWSTR::null())?) };
        let overlapped = Box::new(OVERLAPPED { hEvent: *event, ..Default::default() });
        Ok(Self { file, overlapped, event, buffer: vec![0; out_len], pending: false })
    }

    fn start(&mut self, code: u32, input: &[u8]) -> Result<()> {
        assert!(!self.pending);
        // All IOCTLs are METHOD_BUFFERED: the kernel copies `input` before returning.
        let input_ptr = (!input.is_empty()).then_some(input.as_ptr().cast());
        let output = (!self.buffer.is_empty()).then_some(self.buffer.as_mut_ptr().cast());
        // SAFETY: see the struct documentation for how long the pointers stay valid.
        let result = unsafe {
            DeviceIoControl(
                *self.file.0, code, input_ptr, input.len() as u32, output, self.buffer.len() as u32,
                None, Some(&mut *self.overlapped),
            )
        };
        match result {
            Ok(()) => {}
            Err(e) if e.code() == ERROR_IO_PENDING.into() => {}
            Err(e) => return Err(e.into()),
        }
        self.pending = true;
        Ok(())
    }

    /// `None` if the request is still running after `timeout_ms`.
    fn wait(&mut self, timeout_ms: u32) -> Option<Result<usize>> {
        assert!(self.pending);
        // SAFETY: valid event handle.
        if unsafe { WaitForSingleObject(*self.event, timeout_ms) } == WAIT_TIMEOUT {
            return None;
        }
        Some(self.finish())
    }

    fn finish(&mut self) -> Result<usize> {
        let mut len = 0;
        // SAFETY: waits for the request this OVERLAPPED belongs to.
        let result = unsafe { GetOverlappedResult(*self.file.0, &*self.overlapped, &mut len, true) };
        self.pending = false;
        result?;
        Ok(len as usize)
    }
}

impl Drop for Request {
    fn drop(&mut self) {
        if self.pending {
            // SAFETY: valid handle and OVERLAPPED. Fails harmlessly if the request just finished.
            let _ = unsafe { CancelIoEx(*self.file.0, Some(&*self.overlapped)) };
            let _ = self.finish();
        }
    }
}

pub struct Channel {
    /// Receive that is waiting for a packet. It survives a timeout, so no packet is ever lost to
    /// cancellation.
    receive: Option<Request>,
    file: File,
    mtu_in: u16,
    mtu_out: u16,
}

impl Channel {
    pub fn open(path: &DevicePath) -> Result<Self> {
        // SAFETY: the path is NUL-terminated and we own the returned handle.
        let handle = unsafe {
            Owned::new(CreateFileW(
                PCWSTR(path.0.as_ptr()),
                (GENERIC_READ | GENERIC_WRITE).0,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                None,
                OPEN_EXISTING,
                FILE_FLAG_OVERLAPPED,
                None,
            )?)
        };
        let channel = Self { receive: None, file: Arc::new(OwnedFile(handle)), mtu_in: 0, mtu_out: 0 };
        let version = u32::from_le_bytes(channel.info()?[..4].try_into().unwrap());
        if version != api::VERSION {
            return Err(ChannelError::DriverVersion(version));
        }
        Ok(channel)
    }

    fn call(&self, code: u32, input: &[u8], out_len: usize, timeout_ms: u32) -> Result<Vec<u8>> {
        let mut request = Request::new(self.file.clone(), out_len)?;
        request.start(code, input)?;
        let len = request.wait(timeout_ms).ok_or(ERROR_TIMEOUT)??;
        request.buffer.truncate(len);
        Ok(std::mem::take(&mut request.buffer))
    }

    fn info(&self) -> Result<[u8; size_of::<api::Info>()]> {
        self.call(api::IOCTL_GET_INFO, &[], size_of::<api::Info>(), SEND_WAIT_MS)?
            .try_into()
            .map_err(|_| ERROR_INVALID_DATA.into())
    }

    pub fn address(&self) -> Result<u64> {
        Ok(u64::from_le_bytes(self.info()?[8..].try_into().unwrap()))
    }

    pub fn connect(&mut self, min_mtu_out: u16) -> Result<()> {
        let [a, b] = min_mtu_out.to_le_bytes();
        let out = self.call(
            api::IOCTL_CONNECT, &[a, b, 0, 0], size_of::<api::ConnectResponse>(), CONNECT_WAIT_MS,
        )?;
        let [a, b, c, d] = out[..] else { return Err(ERROR_INVALID_DATA.into()) };
        self.mtu_out = u16::from_le_bytes([a, b]);
        self.mtu_in = u16::from_le_bytes([c, d]);
        Ok(())
    }

    pub fn mtu_out(&self) -> u16 {
        self.mtu_out
    }

    pub fn into_sender(self) -> Result<MediaSender> {
        let slots = (0..MediaSender::CAPACITY)
            .map(|_| Request::new(self.file.clone(), 0))
            .collect::<Result<_>>()?;
        Ok(MediaSender { idle: slots, busy: VecDeque::new() })
    }
}

impl SignalChannel for Channel {
    type Error = ChannelError;

    fn send(&mut self, packet: &[u8]) -> Result<()> {
        self.call(api::IOCTL_SEND, packet, 0, SEND_WAIT_MS).map(drop)
    }

    fn recv(&mut self, timeout_ms: u32) -> Result<Option<Vec<u8>>> {
        let request = match &mut self.receive {
            Some(r) => r,
            None => {
                let len = self.mtu_in.max(api::L2CAP_MAX_MTU) as usize;
                let mut r = Request::new(self.file.clone(), len)?;
                r.start(api::IOCTL_RECV, &[])?;
                self.receive.insert(r)
            }
        };
        let Some(result) = request.wait(timeout_ms) else { return Ok(None) };
        let mut request = self.receive.take().expect("set above");
        let len = result?;
        request.buffer.truncate(len);
        Ok(Some(std::mem::take(&mut request.buffer)))
    }
}

/// Keeps several packets in flight so that the radio never waits for us.
pub struct MediaSender {
    idle: Vec<Request>,
    /// Oldest first.
    busy: VecDeque<Request>,
}

impl MediaSender {
    /// More than the ABR algorithm's critical depth (6), so that it can react before we drop.
    pub const CAPACITY: usize = 8;
    /// How long to wait for room before giving up on a packet.
    const FULL_WAIT_MS: u32 = 50;

    /// Packets handed to the driver and not sent yet.
    pub fn depth(&mut self) -> Result<usize> {
        self.reap(0)?;
        Ok(self.busy.len())
    }

    /// Queues a packet. `false` means the link is congested and the packet was dropped.
    pub fn send(&mut self, packet: &[u8]) -> Result<bool> {
        self.reap(0)?;
        if self.idle.is_empty() {
            self.reap(Self::FULL_WAIT_MS)?;
        }
        let Some(mut request) = self.idle.pop() else { return Ok(false) };
        request.start(api::IOCTL_SEND, packet)?;
        self.busy.push_back(request);
        Ok(true)
    }

    /// Collects finished requests, waiting up to `timeout_ms` for the first.
    fn reap(&mut self, mut timeout_ms: u32) -> Result<()> {
        while let Some(oldest) = self.busy.front_mut() {
            let Some(result) = oldest.wait(timeout_ms) else { break };
            timeout_ms = 0;
            self.idle.extend(self.busy.pop_front());
            result?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn address_format() {
        assert_eq!(format_address(0x0011_2233_AABB), "00:11:22:33:AA:BB");
    }
}
