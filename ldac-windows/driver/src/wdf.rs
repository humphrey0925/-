//! Thin wrappers over the KMDF function table. In C these are the inline functions of `wdf.h`.

use crate::sys::*;
use core::mem::{size_of, zeroed};
use core::ptr::{null, null_mut};

/// Calls entry `$index` of the framework's function table through its typed signature.
macro_rules! call {
    ($index:ident, $pfn:ty $(, $arg:expr)* $(,)?) => {{
        // SAFETY: the framework fills the table before DriverEntry runs, and `$pfn` is the type
        // the WDK declares for this index.
        let entry = *WdfFunctions_01031.add(_WDFFUNCENUM::$index as usize);
        let function: $pfn = core::mem::transmute(entry);
        function.unwrap_unchecked()(WdfDriverGlobals $(, $arg)*)
    }};
}

pub const NO_ATTRIBUTES: PWDF_OBJECT_ATTRIBUTES = null_mut();

/// Marks a type as a WDF object context. The framework zero-fills contexts, so all-zero bytes
/// must be a valid value.
///
/// # Safety
/// `type_info` must return the same `'static` record every time, describing `Self`.
pub unsafe trait Context: Sized {
    fn type_info() -> *const WDF_OBJECT_CONTEXT_TYPE_INFO;
}

#[repr(transparent)]
pub struct TypeInfo(pub WDF_OBJECT_CONTEXT_TYPE_INFO);
// SAFETY: immutable after construction; the raw pointers inside refer to statics.
unsafe impl Sync for TypeInfo {}

macro_rules! wdf_context {
    ($t:ty, $name:literal) => {
        const _: () = {
            static INFO: $crate::wdf::TypeInfo =
                $crate::wdf::TypeInfo($crate::sys::WDF_OBJECT_CONTEXT_TYPE_INFO {
                    Size: core::mem::size_of::<$crate::sys::WDF_OBJECT_CONTEXT_TYPE_INFO>() as u32,
                    ContextName: concat!($name, "\0").as_ptr().cast(),
                    ContextSize: core::mem::size_of::<$t>() as _,
                    // Null means this record itself is the unique type identifier.
                    UniqueType: core::ptr::null(),
                    EvtDriverGetUniqueContextType: None,
                });
            // SAFETY: INFO is a unique static describing $t.
            unsafe impl $crate::wdf::Context for $t {
                fn type_info() -> *const $crate::sys::WDF_OBJECT_CONTEXT_TYPE_INFO {
                    &INFO.0
                }
            }
        };
    };
}
pub(crate) use wdf_context;

pub fn attributes() -> WDF_OBJECT_ATTRIBUTES {
    // SAFETY: plain C struct for which zero is valid.
    let mut a: WDF_OBJECT_ATTRIBUTES = unsafe { zeroed() };
    a.Size = size_of::<WDF_OBJECT_ATTRIBUTES>() as u32;
    a.ExecutionLevel = _WDF_EXECUTION_LEVEL::WdfExecutionLevelInheritFromParent;
    a.SynchronizationScope = _WDF_SYNCHRONIZATION_SCOPE::WdfSynchronizationScopeInheritFromParent;
    a
}

pub fn attributes_with<C: Context>() -> WDF_OBJECT_ATTRIBUTES {
    let mut a = attributes();
    a.ContextTypeInfo = C::type_info();
    a
}

/// # Safety
/// `object` must be a live handle that was created with a `C` context.
pub unsafe fn context<C: Context>(object: WDFOBJECT) -> *mut C {
    call!(WdfObjectGetTypedContextWorkerTableIndex, PFN_WDFOBJECTGETTYPEDCONTEXTWORKER,
        object, C::type_info()).cast()
}

pub unsafe fn driver_create(
    driver: PDRIVER_OBJECT, registry: PCUNICODE_STRING, config: &mut WDF_DRIVER_CONFIG,
) -> NTSTATUS {
    call!(WdfDriverCreateTableIndex, PFN_WDFDRIVERCREATE,
        driver, registry, NO_ATTRIBUTES, config, null_mut())
}

pub unsafe fn device_init_set_pnp_callbacks(init: PWDFDEVICE_INIT, cb: &mut WDF_PNPPOWER_EVENT_CALLBACKS) {
    call!(WdfDeviceInitSetPnpPowerEventCallbacksTableIndex,
        PFN_WDFDEVICEINITSETPNPPOWEREVENTCALLBACKS, init, cb)
}

pub unsafe fn device_init_set_file_config(
    init: PWDFDEVICE_INIT, config: &mut WDF_FILEOBJECT_CONFIG, attrs: &mut WDF_OBJECT_ATTRIBUTES,
) {
    call!(WdfDeviceInitSetFileObjectConfigTableIndex, PFN_WDFDEVICEINITSETFILEOBJECTCONFIG,
        init, config, attrs)
}

pub unsafe fn device_init_set_request_attributes(init: PWDFDEVICE_INIT, attrs: &mut WDF_OBJECT_ATTRIBUTES) {
    call!(WdfDeviceInitSetRequestAttributesTableIndex, PFN_WDFDEVICEINITSETREQUESTATTRIBUTES, init, attrs)
}

pub unsafe fn device_create(
    init: &mut PWDFDEVICE_INIT, attrs: &mut WDF_OBJECT_ATTRIBUTES, device: &mut WDFDEVICE,
) -> NTSTATUS {
    call!(WdfDeviceCreateTableIndex, PFN_WDFDEVICECREATE, init, attrs, device)
}

pub unsafe fn device_create_interface(device: WDFDEVICE, guid: &GUID) -> NTSTATUS {
    call!(WdfDeviceCreateDeviceInterfaceTableIndex, PFN_WDFDEVICECREATEDEVICEINTERFACE,
        device, guid, null())
}

pub unsafe fn device_io_target(device: WDFDEVICE) -> WDFIOTARGET {
    call!(WdfDeviceGetIoTargetTableIndex, PFN_WDFDEVICEGETIOTARGET, device)
}

pub unsafe fn device_wdm_object(device: WDFDEVICE) -> PDEVICE_OBJECT {
    call!(WdfDeviceWdmGetDeviceObjectTableIndex, PFN_WDFDEVICEWDMGETDEVICEOBJECT, device)
}

pub unsafe fn query_interface(
    device: WDFDEVICE, guid: &GUID, out: *mut INTERFACE, size: usize, version: u16,
) -> NTSTATUS {
    call!(WdfFdoQueryForInterfaceTableIndex, PFN_WDFFDOQUERYFORINTERFACE,
        device, guid, out, size as u16, version, null_mut())
}

pub unsafe fn queue_create(
    device: WDFDEVICE, config: &mut WDF_IO_QUEUE_CONFIG, attrs: &mut WDF_OBJECT_ATTRIBUTES,
) -> NTSTATUS {
    call!(WdfIoQueueCreateTableIndex, PFN_WDFIOQUEUECREATE, device, config, attrs, null_mut())
}

pub unsafe fn queue_device(queue: WDFQUEUE) -> WDFDEVICE {
    call!(WdfIoQueueGetDeviceTableIndex, PFN_WDFIOQUEUEGETDEVICE, queue)
}

pub unsafe fn file_device(file: WDFFILEOBJECT) -> WDFDEVICE {
    call!(WdfFileObjectGetDeviceTableIndex, PFN_WDFFILEOBJECTGETDEVICE, file)
}

pub unsafe fn wait_lock_create(attrs: &mut WDF_OBJECT_ATTRIBUTES, lock: &mut WDFWAITLOCK) -> NTSTATUS {
    call!(WdfWaitLockCreateTableIndex, PFN_WDFWAITLOCKCREATE, attrs, lock)
}

/// Holds a WDF wait lock until dropped.
pub struct LockGuard(WDFWAITLOCK);

/// # Safety
/// PASSIVE_LEVEL only; `lock` must stay valid while the guard lives.
pub unsafe fn lock(lock: WDFWAITLOCK) -> LockGuard {
    call!(WdfWaitLockAcquireTableIndex, PFN_WDFWAITLOCKACQUIRE, lock, null_mut());
    LockGuard(lock)
}

impl Drop for LockGuard {
    fn drop(&mut self) {
        // SAFETY: acquired in `lock`, released once.
        unsafe { call!(WdfWaitLockReleaseTableIndex, PFN_WDFWAITLOCKRELEASE, self.0) }
    }
}

pub unsafe fn spin_lock_create(attrs: &mut WDF_OBJECT_ATTRIBUTES, lock: &mut WDFSPINLOCK) -> NTSTATUS {
    call!(WdfSpinLockCreateTableIndex, PFN_WDFSPINLOCKCREATE, attrs, lock)
}

/// Runs `f` with the spin lock held, that is, at DISPATCH_LEVEL. `f` must not send,
/// cancel or complete requests: those can run completion routines that take the lock again.
pub unsafe fn with_spin_lock<R>(lock: WDFSPINLOCK, f: impl FnOnce() -> R) -> R {
    call!(WdfSpinLockAcquireTableIndex, PFN_WDFSPINLOCKACQUIRE, lock);
    let result = f();
    call!(WdfSpinLockReleaseTableIndex, PFN_WDFSPINLOCKRELEASE, lock);
    result
}

pub unsafe fn object_reference(object: WDFOBJECT) {
    call!(WdfObjectReferenceActualTableIndex, PFN_WDFOBJECTREFERENCEACTUAL, object, null_mut(), 0, null())
}

pub unsafe fn object_dereference(object: WDFOBJECT) {
    call!(WdfObjectDereferenceActualTableIndex, PFN_WDFOBJECTDEREFERENCEACTUAL, object, null_mut(), 0, null())
}

/// The caller must hold a reference to the request.
pub unsafe fn request_cancel_sent(request: WDFREQUEST) {
    call!(WdfRequestCancelSentRequestTableIndex, PFN_WDFREQUESTCANCELSENTREQUEST, request);
}

pub unsafe fn request_file(request: WDFREQUEST) -> WDFFILEOBJECT {
    call!(WdfRequestGetFileObjectTableIndex, PFN_WDFREQUESTGETFILEOBJECT, request)
}

pub unsafe fn request_status(request: WDFREQUEST) -> NTSTATUS {
    call!(WdfRequestGetStatusTableIndex, PFN_WDFREQUESTGETSTATUS, request)
}

pub unsafe fn request_complete(request: WDFREQUEST, status: NTSTATUS, information: usize) {
    call!(WdfRequestCompleteWithInformationTableIndex, PFN_WDFREQUESTCOMPLETEWITHINFORMATION,
        request, status, information as _)
}

/// Input buffer of a METHOD_BUFFERED request: pointer and full length.
pub unsafe fn request_input(request: WDFREQUEST, min: usize) -> Result<(*mut u8, usize), NTSTATUS> {
    let (mut p, mut len): (PVOID, _) = (null_mut(), 0);
    let status = call!(WdfRequestRetrieveInputBufferTableIndex, PFN_WDFREQUESTRETRIEVEINPUTBUFFER,
        request, min as _, &mut p, &mut len);
    if nt_success(status) { Ok((p.cast(), len as usize)) } else { Err(status) }
}

/// Output buffer of a METHOD_BUFFERED request. It is the same memory as the input buffer.
pub unsafe fn request_output(request: WDFREQUEST, min: usize) -> Result<(*mut u8, usize), NTSTATUS> {
    let (mut p, mut len): (PVOID, _) = (null_mut(), 0);
    let status = call!(WdfRequestRetrieveOutputBufferTableIndex, PFN_WDFREQUESTRETRIEVEOUTPUTBUFFER,
        request, min as _, &mut p, &mut len);
    if nt_success(status) { Ok((p.cast(), len as usize)) } else { Err(status) }
}

pub unsafe fn request_set_completion(
    request: WDFREQUEST, routine: PFN_WDF_REQUEST_COMPLETION_ROUTINE, context: PVOID,
) {
    call!(WdfRequestSetCompletionRoutineTableIndex, PFN_WDFREQUESTSETCOMPLETIONROUTINE,
        request, routine, context)
}

/// Sends asynchronously. `false` means the request was not sent and is still the caller's.
pub unsafe fn request_send(request: WDFREQUEST, target: WDFIOTARGET) -> bool {
    call!(WdfRequestSendTableIndex, PFN_WDFREQUESTSEND, request, target, null_mut()) != 0
}

pub unsafe fn memory_preallocated(
    attrs: &mut WDF_OBJECT_ATTRIBUTES, buffer: PVOID, len: usize, memory: &mut WDFMEMORY,
) -> NTSTATUS {
    call!(WdfMemoryCreatePreallocatedTableIndex, PFN_WDFMEMORYCREATEPREALLOCATED,
        attrs, buffer, len as _, memory)
}

pub unsafe fn format_internal_ioctl_others(
    target: WDFIOTARGET, request: WDFREQUEST, code: u32, arg1: WDFMEMORY,
) -> NTSTATUS {
    call!(WdfIoTargetFormatRequestForInternalIoctlOthersTableIndex,
        PFN_WDFIOTARGETFORMATREQUESTFORINTERNALIOCTLOTHERS,
        target, request, code, arg1, null_mut(), null_mut(), null_mut(), null_mut(), null_mut())
}

fn buffer_descriptor(buffer: PVOID, len: usize) -> WDF_MEMORY_DESCRIPTOR {
    // SAFETY: plain C struct for which zero is valid.
    let mut d: WDF_MEMORY_DESCRIPTOR = unsafe { zeroed() };
    d.Type = _WDF_MEMORY_DESCRIPTOR_TYPE::WdfMemoryDescriptorTypeBuffer;
    d.u.BufferType.Buffer = buffer;
    d.u.BufferType.Length = len as u32;
    d
}

/// `timeout_ms` of `None` waits for as long as it takes and works even while the target is
/// stopped, which teardown needs.
fn send_options(timeout_ms: Option<u32>) -> WDF_REQUEST_SEND_OPTIONS {
    use _WDF_REQUEST_SEND_OPTIONS_FLAGS as F;
    // SAFETY: plain C struct for which zero is valid.
    let mut o: WDF_REQUEST_SEND_OPTIONS = unsafe { zeroed() };
    o.Size = size_of::<WDF_REQUEST_SEND_OPTIONS>() as u32;
    match timeout_ms {
        Some(ms) => {
            o.Flags = F::WDF_REQUEST_SEND_OPTION_TIMEOUT as u32;
            o.Timeout = -(ms as i64) * 10_000; // relative, 100 ns units
        }
        None => o.Flags = F::WDF_REQUEST_SEND_OPTION_IGNORE_TARGET_STATE as u32,
    }
    o
}

/// PASSIVE_LEVEL. Returns only once the lower driver has finished with `arg1`.
pub unsafe fn send_internal_ioctl_others_sync(
    target: WDFIOTARGET, code: u32, arg1: PVOID, arg1_len: usize, timeout_ms: Option<u32>,
) -> NTSTATUS {
    let mut arg = buffer_descriptor(arg1, arg1_len);
    let mut options = send_options(timeout_ms);
    call!(WdfIoTargetSendInternalIoctlOthersSynchronouslyTableIndex,
        PFN_WDFIOTARGETSENDINTERNALIOCTLOTHERSSYNCHRONOUSLY,
        target, null_mut(), code, &mut arg, null_mut(), null_mut(), &mut options, null_mut())
}

/// PASSIVE_LEVEL.
pub unsafe fn send_internal_ioctl_sync(
    target: WDFIOTARGET, code: u32, out: PVOID, out_len: usize, timeout_ms: u32,
) -> NTSTATUS {
    let mut desc = buffer_descriptor(out, out_len);
    let mut options = send_options(Some(timeout_ms));
    call!(WdfIoTargetSendInternalIoctlSynchronouslyTableIndex,
        PFN_WDFIOTARGETSENDINTERNALIOCTLSYNCHRONOUSLY,
        target, null_mut(), code, null_mut(), &mut desc, &mut options, null_mut())
}
