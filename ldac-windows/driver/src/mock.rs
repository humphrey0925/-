//! User-mode stand-ins for KMDF, the executive's rundown protection and the Bluetooth stack.
//!
//! The mock stack is strict where the real one would corrupt memory: it panics when the driver
//! uses a closed channel handle, frees a BRB twice, or hands over a BRB that is still in use.

use crate::sys::*;
use core::ffi::c_void;
use std::collections::{HashMap, HashSet, VecDeque};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

pub const ADDRESS: u64 = 0x1122_3344_5566;
pub const STATUS_CANCELLED: NTSTATUS = 0xC000_0120_u32 as i32;
pub const STATUS_IO_TIMEOUT: NTSTATUS = 0xC000_00B5_u32 as i32;
const STATUS_BUFFER_TOO_SMALL: NTSTATUS = 0xC000_0023_u32 as i32;

// ---- WDF objects -----------------------------------------------------------------------------

#[derive(Default)]
pub struct Object {
    contexts: Mutex<HashMap<usize, Box<[u64]>>>,
    /// Owning device, for queues and files.
    device: usize,
    lock_held: Mutex<bool>,
    lock_free: Condvar,
    /// Address and length, for memory objects.
    memory: (usize, usize),
    references: AtomicU64,
    pub irp: Option<Arc<Irp>>,
}

/// The user's side of a request.
pub struct Irp {
    file: usize,
    buffer: Mutex<Vec<u8>>,
    in_len: usize,
    out_len: usize,
    done: Mutex<Option<(NTSTATUS, usize)>>,
    signal: Condvar,
    sent: Mutex<Sent>,
}

#[derive(Default)]
struct Sent {
    brb: usize,
    completion: PFN_WDF_REQUEST_COMPLETION_ROUTINE,
    context: usize,
}

impl Irp {
    pub fn try_result(&self) -> Option<(NTSTATUS, Vec<u8>)> {
        self.done.lock().unwrap().map(|(s, n)| (s, self.buffer.lock().unwrap()[..n].to_vec()))
    }

    pub fn wait(&self) -> (NTSTATUS, Vec<u8>) {
        let done = self.done.lock().unwrap();
        let (done, timeout) = self
            .signal
            .wait_timeout_while(done, Duration::from_secs(5), |d| d.is_none())
            .unwrap();
        assert!(!timeout.timed_out(), "request never completed");
        drop(done);
        self.try_result().unwrap()
    }
}

fn new_object(o: Object, attrs: *const WDF_OBJECT_ATTRIBUTES) -> usize {
    let info = if attrs.is_null() { std::ptr::null() } else { unsafe { (*attrs).ContextTypeInfo } };
    if !info.is_null() {
        let size = unsafe { (*info).ContextSize } as usize;
        o.contexts.lock().unwrap().insert(info as usize, vec![0u64; size.div_ceil(8)].into());
    }
    Box::into_raw(Box::new(o)) as usize // leaked: tests are short
}

unsafe fn object<'a, T>(handle: *mut T) -> &'a Object {
    assert!(!handle.is_null(), "null WDF handle");
    &*handle.cast()
}

// ---- Bluetooth stack ---------------------------------------------------------------------------

#[derive(Default)]
pub struct Stack {
    live_brbs: HashSet<usize>,
    channels: HashMap<usize, RemoteChannel>,
    next_handle: usize,
    pub fail_open: Option<NTSTATUS>,
    /// Close requests to fail with STATUS_INSUFFICIENT_RESOURCES before one succeeds.
    pub fail_close: usize,
    pub closes: usize,
    /// Sends stay pending and ignore cancellation until the channel closes.
    pub stall_sends: bool,
    pub sent: Vec<Vec<u8>>,
    pub last_open: Option<(u16, u32, u64, u16)>,
}

impl Stack {
    pub fn open_channels(&self) -> usize {
        self.channels.len()
    }
}

struct RemoteChannel {
    callback: PFNBTHPORT_INDICATION_CALLBACK,
    context: usize,
    inbound: VecDeque<Vec<u8>>,
    receives: Vec<usize>,
    stalled: Vec<usize>,
}

thread_local! {
    /// Whether this thread holds the driver's spin lock.
    static SPINNING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

static STACK: Mutex<Option<Stack>> = Mutex::new(None);
static SERIAL: Mutex<()> = Mutex::new(());
static SUBMITTED: AtomicU64 = AtomicU64::new(0);
static WIDEN_RACE: AtomicBool = AtomicBool::new(false);

pub fn stack<R>(f: impl FnOnce(&mut Stack) -> R) -> R {
    f(STACK.lock().unwrap_or_else(|e| e.into_inner()).as_mut().expect("no World"))
}

unsafe extern "C" fn brb_allocate(kind: BRB_TYPE, _tag: ULONG) -> PBRB {
    let brb = Box::into_raw(Box::new(std::mem::zeroed::<_BRB>()));
    let header = &mut (*brb).__bindgen_anon_1.BrbHeader;
    header.Length = size_of::<_BRB>() as u32;
    header.Type = kind as u16;
    stack(|s| s.live_brbs.insert(brb as usize));
    brb
}

unsafe extern "C" fn brb_free(brb: PBRB) {
    assert!(stack(|s| s.live_brbs.remove(&(brb as usize))), "BRB freed twice, or while in use");
    drop(Box::from_raw(brb));
}

/// Synchronous BRBs: open and close.
unsafe fn submit_blocking(brb: PBRB) -> NTSTATUS {
    let kind = (*brb).__bindgen_anon_1.BrbHeader.Type as i32;
    match kind {
        _BRB_TYPE::BRB_L2CA_OPEN_CHANNEL => {
            let open = &mut (*brb).__bindgen_anon_1.BrbL2caOpenChannel;
            assert!(!open.ReferenceObject.is_null(), "mandatory when a callback is registered");
            stack(|s| {
                s.last_open = Some((
                    open.__bindgen_anon_1.Psm, open.ChannelFlags, open.BtAddress, open.ConfigOut.Mtu.Min,
                ));
                if let Some(status) = s.fail_open {
                    return status;
                }
                s.next_handle += 0x10;
                open.ChannelHandle = s.next_handle as PVOID;
                open.OutResults.Params.Mtu = 895;
                open.InResults.Params.Mtu = 1000;
                s.channels.insert(s.next_handle, RemoteChannel {
                    callback: open.Callback,
                    context: open.CallbackContext as usize,
                    inbound: VecDeque::new(),
                    receives: vec![],
                    stalled: vec![],
                });
                STATUS_SUCCESS
            })
        }
        _BRB_TYPE::BRB_L2CA_CLOSE_CHANNEL => {
            let close = &(*brb).__bindgen_anon_1.BrbL2caCloseChannel;
            assert_eq!(close.BtAddress, ADDRESS);
            let pending = stack(|s| {
                if s.fail_close > 0 {
                    s.fail_close -= 1;
                    return None;
                }
                s.closes += 1;
                let c = s.channels.remove(&(close.ChannelHandle as usize));
                let c = c.expect("closed a channel that is not open");
                // The real stack's behaviour here is undocumented; the driver must not rely on it.
                assert!(c.receives.is_empty(), "closed with cancellable transfers pending");
                Some(c.stalled)
            });
            let Some(pending) = pending else { return STATUS_INSUFFICIENT_RESOURCES };
            for request in pending {
                finish(request, STATUS_CANCELLED);
            }
            STATUS_SUCCESS
        }
        other => panic!("unexpected BRB {other:#x}"),
    }
}

/// Runs a forwarded request's completion routine, as the real stack does.
unsafe fn finish(request: usize, status: NTSTATUS) {
    let irp = object(request as *mut c_void).irp.clone().unwrap();
    let sent = std::mem::take(&mut *irp.sent.lock().unwrap());
    let mut params: WDF_REQUEST_COMPLETION_PARAMS = std::mem::zeroed();
    params.IoStatus.__bindgen_anon_1.Status = status;
    sent.completion.expect("no completion routine")(
        request as WDFREQUEST, null_mut(), &mut params, sent.context as WDFCONTEXT,
    );
}

/// Asynchronous BRBs: ACL transfers.
unsafe fn submit_transfer(request: usize) {
    SUBMITTED.fetch_add(1, SeqCst);
    let irp = object(request as *mut c_void).irp.clone().unwrap();
    let brb = irp.sent.lock().unwrap().brb as PBRB;
    let acl = &mut (*brb).__bindgen_anon_1.BrbL2caAclTransfer;
    assert_eq!(acl.BtAddress, ADDRESS);
    if WIDEN_RACE.load(SeqCst) {
        std::thread::yield_now();
    }
    let finished = stack(|s| {
        let channel = s.channels.get_mut(&(acl.ChannelHandle as usize)).expect("transfer on a closed channel");
        if acl.TransferFlags & ACL_TRANSFER_DIRECTION_IN == 0 {
            let data = std::slice::from_raw_parts(acl.Buffer.cast::<u8>(), acl.BufferSize as usize);
            s.sent.push(data.to_vec());
            if s.stall_sends {
                channel.stalled.push(request);
            }
            !s.stall_sends
        } else if let Some(p) = channel.inbound.pop_front() {
            fill(acl, &p);
            true
        } else {
            channel.receives.push(request);
            false
        }
    });
    if finished {
        finish(request, STATUS_SUCCESS);
    }
}

unsafe fn fill(acl: &mut _BRB_L2CA_ACL_TRANSFER, packet: &[u8]) {
    assert_ne!(acl.TransferFlags & ACL_SHORT_TRANSFER_OK, 0);
    let n = packet.len().min(acl.BufferSize as usize);
    acl.Buffer.cast::<u8>().copy_from_nonoverlapping(packet.as_ptr(), n);
    acl.BufferSize = n as u32;
}

/// The headset sends a packet on every open channel.
pub fn headset_sends(packet: &[u8]) {
    let ready: Vec<usize> = stack(|s| {
        s.channels.values_mut().filter_map(|c| {
            if c.receives.is_empty() {
                c.inbound.push_back(packet.to_vec());
                return None;
            }
            let request = c.receives.remove(0);
            unsafe {
                let irp = object(request as *mut c_void).irp.as_ref().unwrap();
                let brb = irp.sent.lock().unwrap().brb as PBRB;
                fill(&mut (*brb).__bindgen_anon_1.BrbL2caAclTransfer, packet);
            }
            Some(request)
        }).collect()
    });
    for request in ready {
        unsafe { finish(request, STATUS_SUCCESS) };
    }
}

pub fn headset_disconnects() {
    let callbacks: Vec<_> = stack(|s| s.channels.values().map(|c| (c.callback, c.context)).collect());
    for (callback, context) in callbacks {
        let code = _INDICATION_CODE::IndicationRemoteDisconnect;
        unsafe { callback.unwrap()(context as PVOID, code, null_mut()) };
    }
}

// ---- Executive ---------------------------------------------------------------------------------

/// Bit 0: run down. Upper bits: holders. The same encoding the kernel uses.
unsafe fn count<'a>(r: PEX_RUNDOWN_REF) -> &'a AtomicU64 {
    &*r.cast()
}

#[no_mangle]
unsafe extern "C" fn ExInitializeRundownProtection(r: PEX_RUNDOWN_REF) {
    count(r).store(0, SeqCst);
}
#[no_mangle]
unsafe extern "C" fn ExReInitializeRundownProtection(r: PEX_RUNDOWN_REF) {
    assert_eq!(count(r).swap(0, SeqCst), 1, "re-armed while not run down");
}
#[no_mangle]
unsafe extern "C" fn ExAcquireRundownProtection(r: PEX_RUNDOWN_REF) -> BOOLEAN {
    count(r).try_update(SeqCst, SeqCst, |v| (v & 1 == 0).then_some(v + 2)).is_ok() as BOOLEAN
}
#[no_mangle]
unsafe extern "C" fn ExReleaseRundownProtection(r: PEX_RUNDOWN_REF) {
    assert!(count(r).fetch_sub(2, SeqCst) >= 2, "released without holding");
}
#[no_mangle]
unsafe extern "C" fn ExWaitForRundownProtectionRelease(r: PEX_RUNDOWN_REF) {
    count(r).fetch_or(1, SeqCst);
    while count(r).load(SeqCst) != 1 {
        std::thread::yield_now();
    }
}
#[no_mangle]
unsafe extern "C" fn KeDelayExecutionThread(_: KPROCESSOR_MODE, _: BOOLEAN, _: PLARGE_INTEGER) -> NTSTATUS {
    assert!(!SPINNING.get(), "slept with the spin lock held");
    std::thread::yield_now();
    STATUS_SUCCESS
}

// ---- Framework function table ------------------------------------------------------------------

#[no_mangle]
static mut WdfFunctions_01031: *const WDFFUNC = std::ptr::null();
#[no_mangle]
static mut WdfDriverGlobals: PWDF_DRIVER_GLOBALS = null_mut();

/// What the driver registered.
struct Registered {
    device_add: PFN_WDF_DRIVER_DEVICE_ADD,
    pnp: WDF_PNPPOWER_EVENT_CALLBACKS,
    files: WDF_FILEOBJECT_CONFIG,
    file_info: usize,
    request_info: usize,
    device: usize,
    device_cleanup: PFN_WDF_OBJECT_CONTEXT_CLEANUP,
    queue: usize,
    control: PFN_WDF_IO_QUEUE_IO_DEVICE_CONTROL,
    interface_refs: i32,
}
// SAFETY: handles and callbacks are only values here; tests synchronise their use.
unsafe impl Send for Registered {}
impl Default for Registered {
    fn default() -> Self {
        // SAFETY: integers, null handles and `None` callbacks only.
        unsafe { std::mem::zeroed() }
    }
}
static REGISTERED: Mutex<Option<Registered>> = Mutex::new(None);

fn reg<R>(f: impl FnOnce(&mut Registered) -> R) -> R {
    f(REGISTERED.lock().unwrap_or_else(|e| e.into_inner()).as_mut().unwrap())
}

unsafe extern "C" fn unimplemented_entry() {
    eprintln!("driver called a KMDF function the mock lacks");
    std::process::abort();
}

unsafe extern "C" fn interface_dereference(_: PVOID) {
    reg(|r| r.interface_refs -= 1);
}

type G = PWDF_DRIVER_GLOBALS;

fn build_table() -> *const WDFFUNC {
    let mut t: Vec<WDFFUNC> = vec![Some(unimplemented_entry); 600];
    // Assigning through the WDK's own function pointer type checks every mock's signature.
    macro_rules! entry {
        ($index:ident, $pfn:ty, $f:expr) => {{
            let f: $pfn = Some($f);
            t[_WDFFUNCENUM::$index as usize] = unsafe { std::mem::transmute::<$pfn, WDFFUNC>(f) };
        }};
    }
    unsafe extern "C" fn driver_create(_: G, _: PDRIVER_OBJECT, _: PCUNICODE_STRING,
        _: PWDF_OBJECT_ATTRIBUTES, c: PWDF_DRIVER_CONFIG, _: *mut WDFDRIVER) -> NTSTATUS {
        assert_eq!((*c).Size as usize, size_of::<WDF_DRIVER_CONFIG>());
        reg(|r| r.device_add = (*c).EvtDriverDeviceAdd);
        STATUS_SUCCESS
    }
    entry!(WdfDriverCreateTableIndex, PFN_WDFDRIVERCREATE, driver_create);

    unsafe extern "C" fn set_pnp(_: G, _: PWDFDEVICE_INIT, c: PWDF_PNPPOWER_EVENT_CALLBACKS) {
        reg(|r| r.pnp = *c);
    }
    entry!(WdfDeviceInitSetPnpPowerEventCallbacksTableIndex, PFN_WDFDEVICEINITSETPNPPOWEREVENTCALLBACKS, set_pnp);

    unsafe extern "C" fn set_files(_: G, _: PWDFDEVICE_INIT, c: PWDF_FILEOBJECT_CONFIG, a: PWDF_OBJECT_ATTRIBUTES) {
        reg(|r| { r.files = *c; r.file_info = (*a).ContextTypeInfo as usize });
    }
    entry!(WdfDeviceInitSetFileObjectConfigTableIndex, PFN_WDFDEVICEINITSETFILEOBJECTCONFIG, set_files);

    unsafe extern "C" fn set_request_attrs(_: G, _: PWDFDEVICE_INIT, a: PWDF_OBJECT_ATTRIBUTES) {
        reg(|r| r.request_info = (*a).ContextTypeInfo as usize);
    }
    entry!(WdfDeviceInitSetRequestAttributesTableIndex, PFN_WDFDEVICEINITSETREQUESTATTRIBUTES, set_request_attrs);

    unsafe extern "C" fn device_create(_: G, _: *mut PWDFDEVICE_INIT, a: PWDF_OBJECT_ATTRIBUTES, d: *mut WDFDEVICE) -> NTSTATUS {
        let h = new_object(Object::default(), a);
        reg(|r| { r.device = h; r.device_cleanup = (*a).EvtCleanupCallback });
        *d = h as WDFDEVICE;
        STATUS_SUCCESS
    }
    entry!(WdfDeviceCreateTableIndex, PFN_WDFDEVICECREATE, device_create);

    unsafe extern "C" fn create_interface(_: G, _: WDFDEVICE, _: *const GUID, _: PCUNICODE_STRING) -> NTSTATUS { STATUS_SUCCESS }
    entry!(WdfDeviceCreateDeviceInterfaceTableIndex, PFN_WDFDEVICECREATEDEVICEINTERFACE, create_interface);

    unsafe extern "C" fn io_target(_: G, d: WDFDEVICE) -> WDFIOTARGET { d.cast() }
    entry!(WdfDeviceGetIoTargetTableIndex, PFN_WDFDEVICEGETIOTARGET, io_target);

    unsafe extern "C" fn wdm_object(_: G, d: WDFDEVICE) -> PDEVICE_OBJECT { d.cast() }
    entry!(WdfDeviceWdmGetDeviceObjectTableIndex, PFN_WDFDEVICEWDMGETDEVICEOBJECT, wdm_object);

    unsafe extern "C" fn query(_: G, _: WDFDEVICE, _: LPCGUID, i: PINTERFACE, size: USHORT, version: USHORT, _: PVOID) -> NTSTATUS {
        assert_eq!((size as usize, version), (size_of::<BTH_PROFILE_DRIVER_INTERFACE>(), 0x0200));
        let i = &mut *i.cast::<BTH_PROFILE_DRIVER_INTERFACE>();
        i.Interface.InterfaceDereference = Some(interface_dereference);
        i.BthAllocateBrb = Some(brb_allocate);
        i.BthFreeBrb = Some(brb_free);
        reg(|r| r.interface_refs += 1);
        STATUS_SUCCESS
    }
    entry!(WdfFdoQueryForInterfaceTableIndex, PFN_WDFFDOQUERYFORINTERFACE, query);

    unsafe extern "C" fn queue_create(_: G, d: WDFDEVICE, c: PWDF_IO_QUEUE_CONFIG, _: PWDF_OBJECT_ATTRIBUTES, _: *mut WDFQUEUE) -> NTSTATUS {
        assert_eq!((*c).PowerManaged, _WDF_TRI_STATE::WdfFalse);
        let q = new_object(Object { device: d as usize, ..Default::default() }, std::ptr::null());
        reg(|r| { r.queue = q; r.control = (*c).EvtIoDeviceControl });
        STATUS_SUCCESS
    }
    entry!(WdfIoQueueCreateTableIndex, PFN_WDFIOQUEUECREATE, queue_create);

    unsafe extern "C" fn queue_device(_: G, q: WDFQUEUE) -> WDFDEVICE { object(q).device as WDFDEVICE }
    entry!(WdfIoQueueGetDeviceTableIndex, PFN_WDFIOQUEUEGETDEVICE, queue_device);
    unsafe extern "C" fn file_device(_: G, f: WDFFILEOBJECT) -> WDFDEVICE { object(f).device as WDFDEVICE }
    entry!(WdfFileObjectGetDeviceTableIndex, PFN_WDFFILEOBJECTGETDEVICE, file_device);

    unsafe extern "C" fn get_context(_: G, h: WDFOBJECT, info: PCWDF_OBJECT_CONTEXT_TYPE_INFO) -> PVOID {
        let mut c = object(h).contexts.lock().unwrap();
        c.get_mut(&(info as usize)).expect("object lacks this context type").as_mut_ptr().cast()
    }
    entry!(WdfObjectGetTypedContextWorkerTableIndex, PFN_WDFOBJECTGETTYPEDCONTEXTWORKER, get_context);

    unsafe extern "C" fn lock_create(_: G, a: PWDF_OBJECT_ATTRIBUTES, l: *mut WDFWAITLOCK) -> NTSTATUS {
        *l = new_object(Object::default(), a) as WDFWAITLOCK;
        STATUS_SUCCESS
    }
    entry!(WdfWaitLockCreateTableIndex, PFN_WDFWAITLOCKCREATE, lock_create);
    unsafe extern "C" fn lock_acquire(_: G, l: WDFWAITLOCK, _: PLONGLONG) -> NTSTATUS {
        let o = object(l);
        let held = o.lock_held.lock().unwrap();
        let (mut held, t) = o.lock_free.wait_timeout_while(held, Duration::from_secs(5), |h| *h).unwrap();
        assert!(!t.timed_out(), "deadlock on the device lock");
        *held = true;
        STATUS_SUCCESS
    }
    entry!(WdfWaitLockAcquireTableIndex, PFN_WDFWAITLOCKACQUIRE, lock_acquire);
    unsafe extern "C" fn lock_release(_: G, l: WDFWAITLOCK) {
        let o = object(l);
        assert!(std::mem::replace(&mut *o.lock_held.lock().unwrap(), false));
        o.lock_free.notify_one();
    }
    entry!(WdfWaitLockReleaseTableIndex, PFN_WDFWAITLOCKRELEASE, lock_release);

    unsafe extern "C" fn spin_acquire(_: G, l: WDFSPINLOCK) {
        assert!(!SPINNING.replace(true), "spin lock taken recursively");
        assert_eq!(lock_acquire(null_mut(), l.cast(), null_mut()), STATUS_SUCCESS);
    }
    entry!(WdfSpinLockAcquireTableIndex, PFN_WDFSPINLOCKACQUIRE, spin_acquire);
    unsafe extern "C" fn spin_release(_: G, l: WDFSPINLOCK) {
        assert!(SPINNING.replace(false));
        lock_release(null_mut(), l.cast());
    }
    entry!(WdfSpinLockReleaseTableIndex, PFN_WDFSPINLOCKRELEASE, spin_release);
    unsafe extern "C" fn spin_create(_: G, a: PWDF_OBJECT_ATTRIBUTES, l: *mut WDFSPINLOCK) -> NTSTATUS {
        *l = new_object(Object::default(), a) as WDFSPINLOCK;
        STATUS_SUCCESS
    }
    entry!(WdfSpinLockCreateTableIndex, PFN_WDFSPINLOCKCREATE, spin_create);

    unsafe extern "C" fn reference(_: G, h: WDFOBJECT, _: PVOID, _: LONG, _: PCCH) {
        let o = object(h);
        assert!(o.irp.as_ref().unwrap().done.lock().unwrap().is_none(), "referenced after completion");
        o.references.fetch_add(1, SeqCst);
    }
    entry!(WdfObjectReferenceActualTableIndex, PFN_WDFOBJECTREFERENCEACTUAL, reference);
    unsafe extern "C" fn dereference(_: G, h: WDFOBJECT, _: PVOID, _: LONG, _: PCCH) {
        assert!(object(h).references.fetch_sub(1, SeqCst) > 0);
    }
    entry!(WdfObjectDereferenceActualTableIndex, PFN_WDFOBJECTDEREFERENCEACTUAL, dereference);
    unsafe extern "C" fn cancel(_: G, r: WDFREQUEST) -> BOOLEAN {
        assert!(!SPINNING.get(), "cancelled with the spin lock held");
        assert!(object(r).references.load(SeqCst) > 0, "cancelled without a reference");
        let found = stack(|s| {
            s.channels.values_mut().any(|c| {
                let i = c.receives.iter().position(|x| *x == r as usize);
                i.map(|i| c.receives.remove(i)).is_some()
            })
        });
        if found {
            finish(r as usize, STATUS_CANCELLED);
        }
        found as BOOLEAN
    }
    entry!(WdfRequestCancelSentRequestTableIndex, PFN_WDFREQUESTCANCELSENTREQUEST, cancel);

    unsafe extern "C" fn request_file(_: G, r: WDFREQUEST) -> WDFFILEOBJECT {
        object(r).irp.as_ref().unwrap().file as WDFFILEOBJECT
    }
    entry!(WdfRequestGetFileObjectTableIndex, PFN_WDFREQUESTGETFILEOBJECT, request_file);
    unsafe extern "C" fn request_status(_: G, _: WDFREQUEST) -> NTSTATUS { STATUS_SUCCESS }
    entry!(WdfRequestGetStatusTableIndex, PFN_WDFREQUESTGETSTATUS, request_status);
    unsafe extern "C" fn complete(_: G, r: WDFREQUEST, status: NTSTATUS, info: ULONG_PTR) {
        assert!(!SPINNING.get(), "completed with the spin lock held");
        let irp = object(r).irp.as_ref().unwrap();
        let previous = irp.done.lock().unwrap().replace((status, info as usize));
        assert!(previous.is_none(), "request completed twice");
        irp.signal.notify_all();
    }
    entry!(WdfRequestCompleteWithInformationTableIndex, PFN_WDFREQUESTCOMPLETEWITHINFORMATION, complete);

    unsafe fn retrieve(r: WDFREQUEST, len: usize, min: usize, p: *mut PVOID, out: *mut usize) -> NTSTATUS {
        if len == 0 || len < min {
            return STATUS_BUFFER_TOO_SMALL;
        }
        *p = object(r).irp.as_ref().unwrap().buffer.lock().unwrap().as_mut_ptr().cast();
        *out = len;
        STATUS_SUCCESS
    }
    unsafe extern "C" fn input(_: G, r: WDFREQUEST, min: usize, p: *mut PVOID, len: *mut usize) -> NTSTATUS {
        retrieve(r, object(r).irp.as_ref().unwrap().in_len, min, p, len)
    }
    entry!(WdfRequestRetrieveInputBufferTableIndex, PFN_WDFREQUESTRETRIEVEINPUTBUFFER, input);
    unsafe extern "C" fn output(_: G, r: WDFREQUEST, min: usize, p: *mut PVOID, len: *mut usize) -> NTSTATUS {
        retrieve(r, object(r).irp.as_ref().unwrap().out_len, min, p, len)
    }
    entry!(WdfRequestRetrieveOutputBufferTableIndex, PFN_WDFREQUESTRETRIEVEOUTPUTBUFFER, output);

    unsafe extern "C" fn set_completion(_: G, r: WDFREQUEST, f: PFN_WDF_REQUEST_COMPLETION_ROUTINE, c: WDFCONTEXT) {
        let mut s = object(r).irp.as_ref().unwrap().sent.lock().unwrap();
        (s.completion, s.context) = (f, c as usize);
    }
    entry!(WdfRequestSetCompletionRoutineTableIndex, PFN_WDFREQUESTSETCOMPLETIONROUTINE, set_completion);
    unsafe extern "C" fn send(_: G, r: WDFREQUEST, _: WDFIOTARGET, _: PWDF_REQUEST_SEND_OPTIONS) -> BOOLEAN {
        assert!(!SPINNING.get(), "sent with the spin lock held");
        submit_transfer(r as usize);
        1
    }
    entry!(WdfRequestSendTableIndex, PFN_WDFREQUESTSEND, send);

    unsafe extern "C" fn preallocated(_: G, a: PWDF_OBJECT_ATTRIBUTES, p: PVOID, n: usize, m: *mut WDFMEMORY) -> NTSTATUS {
        *m = new_object(Object { memory: (p as usize, n), ..Default::default() }, a) as WDFMEMORY;
        STATUS_SUCCESS
    }
    entry!(WdfMemoryCreatePreallocatedTableIndex, PFN_WDFMEMORYCREATEPREALLOCATED, preallocated);
    unsafe extern "C" fn format(_: G, _: WDFIOTARGET, r: WDFREQUEST, code: ULONG, m: WDFMEMORY, _: PWDFMEMORY_OFFSET,
        _: WDFMEMORY, _: PWDFMEMORY_OFFSET, _: WDFMEMORY, _: PWDFMEMORY_OFFSET) -> NTSTATUS {
        assert_eq!(code, 0x41_0003);
        object(r).irp.as_ref().unwrap().sent.lock().unwrap().brb = object(m).memory.0;
        STATUS_SUCCESS
    }
    entry!(WdfIoTargetFormatRequestForInternalIoctlOthersTableIndex, PFN_WDFIOTARGETFORMATREQUESTFORINTERNALIOCTLOTHERS, format);
    unsafe extern "C" fn others_sync(_: G, _: WDFIOTARGET, _: WDFREQUEST, code: ULONG, a: PWDF_MEMORY_DESCRIPTOR,
        _: PWDF_MEMORY_DESCRIPTOR, _: PWDF_MEMORY_DESCRIPTOR, _: PWDF_REQUEST_SEND_OPTIONS, _: PULONG_PTR) -> NTSTATUS {
        assert_eq!(code, 0x41_0003);
        submit_blocking((*a).u.BufferType.Buffer.cast())
    }
    entry!(WdfIoTargetSendInternalIoctlOthersSynchronouslyTableIndex, PFN_WDFIOTARGETSENDINTERNALIOCTLOTHERSSYNCHRONOUSLY, others_sync);
    unsafe extern "C" fn ioctl_sync(_: G, _: WDFIOTARGET, _: WDFREQUEST, code: ULONG, _: PWDF_MEMORY_DESCRIPTOR,
        out: PWDF_MEMORY_DESCRIPTOR, _: PWDF_REQUEST_SEND_OPTIONS, _: PULONG_PTR) -> NTSTATUS {
        assert_eq!((code, (*out).u.BufferType.Length as usize), (0x41_000B, size_of::<BTH_DEVICE_INFO>()));
        (*(*out).u.BufferType.Buffer.cast::<BTH_DEVICE_INFO>()).address = ADDRESS;
        STATUS_SUCCESS
    }
    entry!(WdfIoTargetSendInternalIoctlSynchronouslyTableIndex, PFN_WDFIOTARGETSENDINTERNALIOCTLSYNCHRONOUSLY, ioctl_sync);

    Vec::leak(t).as_ptr()
}

// ---- Test driver -------------------------------------------------------------------------------

/// Loads the driver and starts one device. Dropping it removes the device and checks for leaks.
pub struct World {
    _serial: MutexGuard<'static, ()>,
}

#[derive(Clone, Copy)]
pub struct File(usize);

impl World {
    pub fn new() -> Self {
        let serial = SERIAL.lock().unwrap_or_else(|e| e.into_inner());
        WIDEN_RACE.store(false, SeqCst);
        *STACK.lock().unwrap_or_else(|e| e.into_inner()) = Some(Stack::default());
        *REGISTERED.lock().unwrap_or_else(|e| e.into_inner()) = Some(Registered::default());
        unsafe {
            if (*&raw const WdfFunctions_01031).is_null() {
                WdfFunctions_01031 = build_table();
            }
            assert_eq!(crate::DriverEntry(null_mut(), null_mut()), STATUS_SUCCESS);
            let add = reg(|r| r.device_add).unwrap();
            assert_eq!(add(null_mut(), null_mut()), STATUS_SUCCESS);
            let init = reg(|r| r.pnp.EvtDeviceSelfManagedIoInit).unwrap();
            assert_eq!(init(reg(|r| r.device) as WDFDEVICE), STATUS_SUCCESS);
        }
        Self { _serial: serial }
    }

    pub fn widen_race(&self) {
        WIDEN_RACE.store(true, SeqCst);
    }

    pub fn open(&self) -> File {
        let (device, info, create) = reg(|r| (r.device, r.file_info, r.files.EvtDeviceFileCreate));
        let mut attrs: WDF_OBJECT_ATTRIBUTES = unsafe { std::mem::zeroed() };
        attrs.ContextTypeInfo = info as _;
        let file = new_object(Object { device, ..Default::default() }, &attrs);
        let (request, irp) = new_request(file, &[], 0);
        unsafe { create.unwrap()(device as WDFDEVICE, request as WDFREQUEST, file as WDFFILEOBJECT) };
        assert_eq!(irp.wait().0, STATUS_SUCCESS);
        File(file)
    }

    pub fn close(&self, file: File) {
        let cleanup = reg(|r| r.files.EvtFileCleanup).unwrap();
        unsafe { cleanup(file.0 as WDFFILEOBJECT) };
    }

    pub fn ioctl(&self, file: File, code: u32, input: &[u8], out_len: usize) -> Arc<Irp> {
        let (queue, control) = reg(|r| (r.queue, r.control));
        let (request, irp) = new_request(file.0, input, out_len);
        unsafe { control.unwrap()(queue as WDFQUEUE, request as WDFREQUEST, out_len as _, input.len() as _, code) };
        irp
    }

    pub fn suspend(&self) {
        let f = reg(|r| r.pnp.EvtDeviceSelfManagedIoSuspend).unwrap();
        assert_eq!(unsafe { f(reg(|r| r.device) as WDFDEVICE) }, STATUS_SUCCESS);
    }

    pub fn restart(&self) {
        let f = reg(|r| r.pnp.EvtDeviceSelfManagedIoRestart).unwrap();
        assert_eq!(unsafe { f(reg(|r| r.device) as WDFDEVICE) }, STATUS_SUCCESS);
    }

    pub fn submitted(&self) -> u64 {
        SUBMITTED.load(SeqCst)
    }
}

impl Drop for World {
    fn drop(&mut self) {
        if std::thread::panicking() {
            return;
        }
        self.suspend();
        unsafe { reg(|r| r.device_cleanup).unwrap()(reg(|r| r.device) as WDFOBJECT) };
        assert_eq!(reg(|r| r.interface_refs), 0, "interface reference leaked");
        stack(|s| {
            assert!(s.channels.is_empty(), "L2CAP channel leaked");
            assert!(s.live_brbs.is_empty(), "{} BRBs leaked", s.live_brbs.len());
        });
    }
}

fn new_request(file: usize, input: &[u8], out_len: usize) -> (usize, Arc<Irp>) {
    let mut buffer = input.to_vec();
    buffer.resize(input.len().max(out_len), 0);
    let irp = Arc::new(Irp {
        file,
        buffer: Mutex::new(buffer),
        in_len: input.len(),
        out_len,
        done: Mutex::new(None),
        signal: Condvar::new(),
        sent: Default::default(),
    });
    let mut attrs: WDF_OBJECT_ATTRIBUTES = unsafe { std::mem::zeroed() };
    attrs.ContextTypeInfo = reg(|r| r.request_info) as _;
    (new_object(Object { irp: Some(irp.clone()), ..Default::default() }, &attrs), irp)
}
