//! One L2CAP channel per file object.
//!
//! Lifetime rules, which everything here depends on:
//!
//! * `Channel` lives in the file object's context, and the Bluetooth stack holds a pointer to it
//!   while the channel is connected. `file_cleanup` therefore always disconnects first.
//! * `handle` may only be used under rundown protection. `disconnect_locked` waits for the
//!   protection to drain before it closes the handle, so no transfer is submitted on a dead one.
//! * Submitted transfers are listed in `in_flight` until they complete. Microsoft does not document
//!   what closing a channel does to them, so `disconnect_locked` cancels them and does not return
//!   before the list is empty.
//! * Connecting and disconnecting happen under `Device::lock`.

use crate::sys::*;
use crate::wdf::{self, wdf_context};
use crate::{check, Device};
use core::mem::{size_of, zeroed};
use core::ptr::null_mut;
use core::sync::atomic::{AtomicBool, Ordering};
use l2cap_ioctl as api;

const POOL_TAG: u32 = u32::from_le_bytes(*b"ldac");
const CONNECT_TIMEOUT_MS: u32 = 10_000;
/// Packets the stack buffers for us between receives; the value Microsoft recommends.
const INCOMING_QUEUE_DEPTH: u8 = 10;
/// Transfers pending at once per channel. `ldac-cli` uses 8.
const MAX_IN_FLIGHT: usize = 32;
const DRAIN_POLL_MS: u32 = 10;
/// How long cancelled transfers may take before the channel is closed regardless.
const DRAIN_LIMIT_MS: u32 = 2_000;

#[derive(Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
enum State {
    /// WDF zero-fills contexts, so this has to be 0.
    Idle = 0,
    Connected = 1,
    /// Handles are single-use: once closed, or once cleanup has begun, there is no way back.
    Closed = 2,
}

pub(crate) struct Channel {
    /// Guarded by `Device::lock`.
    state: State,
    /// Set by the stack's callback at up to DISPATCH_LEVEL.
    remote_gone: AtomicBool,
    /// Protects `handle` and `mtu_out`. Run down except while connected.
    rundown: EX_RUNDOWN_REF,
    handle: L2CAP_CHANNEL_HANDLE,
    mtu_out: u16,
    /// Requests owned by the Bluetooth stack. Guarded by `Device::transfer_lock`.
    in_flight: [WDFREQUEST; MAX_IN_FLIGHT],
    /// Allocated before connecting, so that disconnecting cannot fail for lack of memory.
    close_brb: PBRB,
}
wdf_context!(Channel, "Channel");

#[derive(Clone, Copy)]
pub(crate) struct RequestContext {
    brb: PBRB,
    channel: *mut Channel,
}
wdf_context!(RequestContext, "RequestContext");

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Direction {
    In,
    Out,
}

pub(crate) unsafe extern "C" fn file_create(_: WDFDEVICE, request: WDFREQUEST, file: WDFFILEOBJECT) {
    let channel = wdf::context::<Channel>(file.cast());
    ExInitializeRundownProtection(&raw mut (*channel).rundown);
    // Start run down: transfers are refused until `connect` re-arms the protection.
    ExWaitForRundownProtectionRelease(&raw mut (*channel).rundown);
    wdf::request_complete(request, STATUS_SUCCESS, 0);
}

/// The last handle was closed. Requests may still be running on other threads.
pub(crate) unsafe extern "C" fn file_cleanup(file: WDFFILEOBJECT) {
    let device = wdf::context::<Device>(wdf::file_device(file).cast());
    let channel = wdf::context::<Channel>(file.cast());
    let _guard = wdf::lock((*device).lock);
    disconnect_locked(device, file);
    // Also stops a connect that is waiting for the lock right now.
    (*channel).state = State::Closed;
}

unsafe fn alloc_brb(device: *mut Device, kind: _BRB_TYPE::Type) -> Result<PBRB, NTSTATUS> {
    let allocate = (*device).bth.BthAllocateBrb.ok_or(STATUS_DEVICE_NOT_READY)?;
    let brb = allocate(kind, POOL_TAG);
    if brb.is_null() { Err(STATUS_INSUFFICIENT_RESOURCES) } else { Ok(brb) }
}

unsafe fn free_brb(device: *mut Device, brb: PBRB) {
    if let Some(free) = (*device).bth.BthFreeBrb {
        free(brb);
    }
}

unsafe fn submit_sync(device: *mut Device, brb: PBRB, timeout_ms: Option<u32>) -> NTSTATUS {
    let len = (*brb).__bindgen_anon_1.BrbHeader.Length as usize;
    wdf::send_internal_ioctl_others_sync(
        (*device).target, IOCTL_INTERNAL_BTH_SUBMIT_BRB, brb.cast(), len, timeout_ms,
    )
}

pub(crate) unsafe fn connect(device: *mut Device, request: WDFREQUEST) -> Result<usize, NTSTATUS> {
    let (input, _) = wdf::request_input(request, size_of::<api::ConnectRequest>())?;
    // Copy before touching the output: both are the same system buffer.
    let params = input.cast::<api::ConnectRequest>().read_unaligned();
    let (output, _) = wdf::request_output(request, size_of::<api::ConnectResponse>())?;
    let min_mtu = params.min_mtu_out.max(api::L2CAP_MIN_MTU);
    if min_mtu > api::L2CAP_MAX_MTU {
        return Err(STATUS_INVALID_PARAMETER);
    }
    let file = wdf::request_file(request);
    if file.is_null() {
        return Err(STATUS_INVALID_DEVICE_REQUEST);
    }
    let channel = wdf::context::<Channel>(file.cast());

    let _guard = wdf::lock((*device).lock);
    if !(*device).ready {
        return Err(STATUS_DEVICE_NOT_READY);
    }
    if (*channel).state != State::Idle {
        return Err(STATUS_INVALID_DEVICE_STATE);
    }
    let slot = (*device).open.iter().position(|f| f.is_null()).ok_or(STATUS_INSUFFICIENT_RESOURCES)?;

    let close_brb = alloc_brb(device, _BRB_TYPE::BRB_L2CA_CLOSE_CHANNEL)?;
    let brb = match alloc_brb(device, _BRB_TYPE::BRB_L2CA_OPEN_CHANNEL) {
        Ok(brb) => brb,
        Err(status) => {
            free_brb(device, close_brb);
            return Err(status);
        }
    };
    let open = &mut (*brb).__bindgen_anon_1.BrbL2caOpenChannel;
    open.BtAddress = (*device).address;
    open.__bindgen_anon_1.Psm = api::PSM;
    // Audio must not cross the air in the clear.
    open.ChannelFlags = CF_ROLE_EITHER | CF_LINK_AUTHENTICATED | CF_LINK_ENCRYPTED;
    open.ConfigOut.Flags = CFG_MTU;
    open.ConfigOut.Mtu.Min = min_mtu;
    open.ConfigOut.Mtu.Preferred = api::L2CAP_MAX_MTU;
    open.ConfigOut.Mtu.Max = api::L2CAP_MAX_MTU;
    open.ConfigIn.Flags = CFG_MTU;
    open.ConfigIn.Mtu.Min = api::L2CAP_MIN_MTU;
    open.ConfigIn.Mtu.Preferred = api::L2CAP_MAX_MTU;
    open.ConfigIn.Mtu.Max = u16::MAX;
    open.CallbackFlags = CALLBACK_DISCONNECT;
    open.Callback = Some(indication);
    open.CallbackContext = channel.cast();
    open.ReferenceObject = (*device).wdm_object.cast();
    open.IncomingQueueDepth = INCOMING_QUEUE_DEPTH;

    (*channel).remote_gone.store(false, Ordering::Release);
    let status = submit_sync(device, brb, Some(CONNECT_TIMEOUT_MS));
    let handle = open.ChannelHandle;
    let mtu_out = open.OutResults.Params.Mtu;
    let mtu_in = open.InResults.Params.Mtu;
    free_brb(device, brb);
    if let Err(status) = check(status) {
        free_brb(device, close_brb);
        return Err(status);
    }

    (*channel).handle = handle;
    (*channel).mtu_out = mtu_out;
    (*channel).close_brb = close_brb;
    (*channel).state = State::Connected;
    (*device).open[slot] = file;
    ExReInitializeRundownProtection(&raw mut (*channel).rundown);

    output.cast::<api::ConnectResponse>().write_unaligned(api::ConnectResponse { mtu_out, mtu_in });
    Ok(size_of::<api::ConnectResponse>())
}

/// Closes the channel if it is connected. When this returns, the Bluetooth stack no longer refers
/// to the file object. The caller holds `Device::lock`.
pub(crate) unsafe fn disconnect_locked(device: *mut Device, file: WDFFILEOBJECT) {
    let channel = wdf::context::<Channel>(file.cast());
    if (*channel).state != State::Connected {
        return;
    }
    (*channel).state = State::Closed;
    // After this no transfer can be submitted, and every submitted one has really been sent.
    ExWaitForRundownProtectionRelease(&raw mut (*channel).rundown);
    cancel_transfers(device, channel);
    // Closing should release a transfer that ignores cancellation, so do not wait for ever here.
    let mut waited = 0;
    while transfers_pending(device, channel) && waited < DRAIN_LIMIT_MS {
        sleep(DRAIN_POLL_MS);
        waited += DRAIN_POLL_MS;
    }

    let brb = (*channel).close_brb;
    let close = &mut (*brb).__bindgen_anon_1.BrbL2caCloseChannel;
    close.BtAddress = (*device).address;
    close.ChannelHandle = (*channel).handle;
    // The framework allocates a request internally. Giving up on a momentary shortage would leave
    // the stack with a dangling callback pointer, so keep trying. Any other failure means the
    // stack is already gone, along with the channel.
    while submit_sync(device, brb, None) == STATUS_INSUFFICIENT_RESOURCES {
        sleep(DRAIN_POLL_MS);
    }
    // A completion routine that ran after this function returned would touch freed memory.
    while transfers_pending(device, channel) {
        sleep(DRAIN_POLL_MS);
    }
    free_brb(device, brb);
    (*channel).close_brb = null_mut();
    (*channel).handle = null_mut();
    for slot in &mut (*device).open {
        if *slot == file {
            *slot = null_mut();
        }
    }
}

unsafe fn sleep(ms: u32) {
    let mut delay: LARGE_INTEGER = zeroed();
    delay.QuadPart = -(ms as i64) * 10_000; // relative, 100 ns units
    let _ = KeDelayExecutionThread(0, 0, &mut delay);
}

unsafe fn cancel_transfers(device: *mut Device, channel: *mut Channel) {
    for slot in 0..MAX_IN_FLIGHT {
        // The reference keeps the handle valid if the request completes before it is cancelled.
        let request = wdf::with_spin_lock((*device).transfer_lock, || {
            let request = (*channel).in_flight[slot];
            if !request.is_null() {
                wdf::object_reference(request.cast());
            }
            request
        });
        if !request.is_null() {
            wdf::request_cancel_sent(request);
            wdf::object_dereference(request.cast());
        }
    }
}

unsafe fn transfers_pending(device: *mut Device, channel: *mut Channel) -> bool {
    wdf::with_spin_lock((*device).transfer_lock, || (*channel).in_flight.iter().any(|r| !r.is_null()))
}

/// Records a request as owned by the Bluetooth stack.
unsafe fn track(device: *mut Device, channel: *mut Channel, request: WDFREQUEST) -> Result<(), NTSTATUS> {
    wdf::with_spin_lock((*device).transfer_lock, || {
        let slot = (*channel).in_flight.iter_mut().find(|r| r.is_null());
        slot.map(|s| *s = request).ok_or(STATUS_INSUFFICIENT_RESOURCES)
    })
}

/// Once the last request is untracked, `disconnect_locked` may return and the channel may be
/// freed: the caller must not touch it afterwards.
unsafe fn untrack(device: *mut Device, channel: *mut Channel, request: WDFREQUEST) {
    wdf::with_spin_lock((*device).transfer_lock, || {
        if let Some(slot) = (*channel).in_flight.iter_mut().find(|r| **r == request) {
            *slot = null_mut();
        }
    });
}

/// Runs at up to DISPATCH_LEVEL. The channel still has to be closed by us, but that blocks, so it
/// is left to the client: its transfers fail from now on and it closes the handle.
unsafe extern "C" fn indication(context: PVOID, code: INDICATION_CODE, _: PINDICATION_PARAMETERS) {
    if code == _INDICATION_CODE::IndicationRemoteDisconnect {
        (*context.cast::<Channel>()).remote_gone.store(true, Ordering::Release);
    }
}

/// Forwards the request to the Bluetooth stack as an ACL transfer. On `Ok` the request is no
/// longer ours; on `Err` the caller completes it.
pub(crate) unsafe fn transfer(
    device: *mut Device, request: WDFREQUEST, direction: Direction,
) -> Result<(), NTSTATUS> {
    let file = wdf::request_file(request);
    if file.is_null() {
        return Err(STATUS_INVALID_DEVICE_REQUEST);
    }
    let channel = wdf::context::<Channel>(file.cast());
    if ExAcquireRundownProtection(&raw mut (*channel).rundown) == 0 {
        return Err(STATUS_DEVICE_NOT_CONNECTED);
    }
    let result = transfer_protected(device, channel, request, direction);
    ExReleaseRundownProtection(&raw mut (*channel).rundown);
    result
}

unsafe fn transfer_protected(
    device: *mut Device, channel: *mut Channel, request: WDFREQUEST, direction: Direction,
) -> Result<(), NTSTATUS> {
    if (*channel).remote_gone.load(Ordering::Acquire) {
        return Err(STATUS_CONNECTION_DISCONNECTED);
    }
    let (buffer, len) = match direction {
        Direction::Out => wdf::request_input(request, 1)?,
        Direction::In => wdf::request_output(request, 1)?,
    };
    if direction == Direction::Out && len > (*channel).mtu_out as usize {
        return Err(STATUS_INVALID_BUFFER_SIZE);
    }
    let len = u32::try_from(len).map_err(|_| STATUS_INVALID_BUFFER_SIZE)?;

    let brb = alloc_brb(device, _BRB_TYPE::BRB_L2CA_ACL_TRANSFER)?;
    let acl = &mut (*brb).__bindgen_anon_1.BrbL2caAclTransfer;
    acl.BtAddress = (*device).address;
    acl.ChannelHandle = (*channel).handle;
    acl.TransferFlags = match direction {
        Direction::Out => ACL_TRANSFER_DIRECTION_OUT,
        Direction::In => ACL_TRANSFER_DIRECTION_IN | ACL_SHORT_TRANSFER_OK,
    };
    acl.Buffer = buffer.cast();
    acl.BufferMDL = null_mut();
    acl.BufferSize = len;

    let result = submit_async(device, channel, request, brb);
    if result.is_err() {
        free_brb(device, brb);
    }
    result
}

unsafe fn submit_async(
    device: *mut Device, channel: *mut Channel, request: WDFREQUEST, brb: PBRB,
) -> Result<(), NTSTATUS> {
    let mut attrs = wdf::attributes();
    attrs.ParentObject = request.cast(); // deleted together with the request
    let mut memory: WDFMEMORY = null_mut();
    let brb_len = (*brb).__bindgen_anon_1.BrbHeader.Length as usize;
    check(wdf::memory_preallocated(&mut attrs, brb.cast(), brb_len, &mut memory))?;
    check(wdf::format_internal_ioctl_others(
        (*device).target, request, IOCTL_INTERNAL_BTH_SUBMIT_BRB, memory,
    ))?;
    *wdf::context::<RequestContext>(request.cast()) = RequestContext { brb, channel };
    wdf::request_set_completion(request, Some(transfer_complete), device.cast());
    track(device, channel, request)?;
    if wdf::request_send(request, (*device).target) {
        // The request may already be complete; it must not be touched again.
        Ok(())
    } else {
        untrack(device, channel, request);
        let status = wdf::request_status(request);
        // Never report a request that was not sent as a success.
        Err(if nt_success(status) { STATUS_DEVICE_NOT_READY } else { status })
    }
}

/// Runs at up to DISPATCH_LEVEL.
unsafe extern "C" fn transfer_complete(
    request: WDFREQUEST, _: WDFIOTARGET, params: PWDF_REQUEST_COMPLETION_PARAMS, context: WDFCONTEXT,
) {
    let device: *mut Device = context.cast();
    let RequestContext { brb, channel } = *wdf::context::<RequestContext>(request.cast());
    let status = (*params).IoStatus.__bindgen_anon_1.Status;
    let acl = &(*brb).__bindgen_anon_1.BrbL2caAclTransfer;
    let transferred = if nt_success(status) { acl.BufferSize as usize } else { 0 };
    free_brb(device, brb);
    untrack(device, channel, request);
    wdf::request_complete(request, status, transferred);
}
