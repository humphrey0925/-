//! `ldacbth.sys`: a deliberately small KMDF function driver for the A2DP sink device that the
//! Windows Bluetooth stack enumerates for a paired headset.
//!
//! Windows only lets kernel code open L2CAP channels, so this driver does that and nothing else.
//! Everything that parses data from the headset or processes audio lives in user mode, where a
//! bug ends a process instead of the machine.

#![cfg_attr(not(test), no_std)]
#![allow(non_snake_case, non_upper_case_globals)] // names fixed by the linker

mod channel;
#[cfg(test)]
mod mock;
mod sys;
#[cfg(test)]
mod tests;
mod wdf;

use channel::{Channel, RequestContext};
use core::mem::{size_of, zeroed};
use core::ptr::null_mut;
use l2cap_ioctl as api;
use sys::*;
use wdf::wdf_context;

/// Channels open at once per headset: signalling, media, and slack for a client restarting.
const MAX_CHANNELS: usize = 4;
const DEVICE_INFO_TIMEOUT_MS: u32 = 5_000;

pub(crate) struct Device {
    pub bth: BTH_PROFILE_DRIVER_INTERFACE,
    pub target: WDFIOTARGET,
    /// Passed to the Bluetooth stack as the object to reference while callbacks are registered.
    pub wdm_object: PDEVICE_OBJECT,
    pub address: BTH_ADDR,
    /// Serialises connecting and disconnecting. Guards the fields below, and each channel's
    /// connection state.
    pub lock: WDFWAITLOCK,
    pub ready: bool,
    /// Guards each channel's `in_flight` table.
    pub transfer_lock: WDFSPINLOCK,
    /// File objects whose channel is connected; null slots are free.
    pub open: [WDFFILEOBJECT; MAX_CHANNELS],
}
wdf_context!(Device, "Device");

#[cfg(not(test))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    const DRIVER_BUG: u32 = 0xE200_1DAC; // customer-defined code: bit 29 set
    // SAFETY: stops the machine; carrying on after a broken invariant could corrupt memory.
    unsafe { KeBugCheckEx(DRIVER_BUG, 0, 0, 0, 0) }
}

/// The MSVC toolchain references this symbol from any code that touches floating point.
#[cfg(not(test))]
#[no_mangle]
#[used]
pub static _fltused: i32 = 0;

/// Oldest KMDF minor version we accept, read by the framework's loader stub. `wdffuncenum.h` defines
/// it in C drivers, as the version built against unless a driver opts in to older frameworks.
#[no_mangle]
#[used]
pub static WdfMinimumVersionRequired: u32 = sys::KMDF_MINOR;

/// # Safety
/// Called once by the framework's loader stub with valid arguments.
#[no_mangle]
pub unsafe extern "system" fn DriverEntry(driver: PDRIVER_OBJECT, registry: PUNICODE_STRING) -> NTSTATUS {
    let mut config: WDF_DRIVER_CONFIG = zeroed();
    config.Size = size_of::<WDF_DRIVER_CONFIG>() as u32;
    config.EvtDriverDeviceAdd = Some(device_add);
    wdf::driver_create(driver, registry, &mut config)
}

unsafe extern "C" fn device_add(_: WDFDRIVER, mut init: PWDFDEVICE_INIT) -> NTSTATUS {
    match try_device_add(&mut init) {
        Ok(()) => STATUS_SUCCESS,
        Err(status) => status,
    }
}

fn check(status: NTSTATUS) -> Result<(), NTSTATUS> {
    if nt_success(status) { Ok(()) } else { Err(status) }
}

unsafe fn try_device_add(init: &mut PWDFDEVICE_INIT) -> Result<(), NTSTATUS> {
    let mut pnp: WDF_PNPPOWER_EVENT_CALLBACKS = zeroed();
    pnp.Size = size_of::<WDF_PNPPOWER_EVENT_CALLBACKS>() as u32;
    // Suspend runs before sleep, disable and both kinds of removal while the stack below still
    // accepts requests, which makes it the one place to tear channels down.
    pnp.EvtDeviceSelfManagedIoInit = Some(io_init);
    pnp.EvtDeviceSelfManagedIoSuspend = Some(io_suspend);
    pnp.EvtDeviceSelfManagedIoRestart = Some(io_restart);
    wdf::device_init_set_pnp_callbacks(*init, &mut pnp);

    let mut files: WDF_FILEOBJECT_CONFIG = zeroed();
    files.Size = size_of::<WDF_FILEOBJECT_CONFIG>() as u32;
    files.EvtDeviceFileCreate = Some(channel::file_create);
    files.EvtFileCleanup = Some(channel::file_cleanup);
    files.FileObjectClass = _WDF_FILEOBJECT_CLASS::WdfFileObjectWdfCannotUseFsContexts;
    files.AutoForwardCleanupClose = _WDF_TRI_STATE::WdfUseDefault;
    wdf::device_init_set_file_config(*init, &mut files, &mut wdf::attributes_with::<Channel>());
    wdf::device_init_set_request_attributes(*init, &mut wdf::attributes_with::<RequestContext>());

    let mut attrs = wdf::attributes_with::<Device>();
    attrs.EvtCleanupCallback = Some(device_cleanup);
    let mut handle: WDFDEVICE = null_mut();
    check(wdf::device_create(init, &mut attrs, &mut handle))?;

    let device = &mut *wdf::context::<Device>(handle.cast());
    device.target = wdf::device_io_target(handle);
    device.wdm_object = wdf::device_wdm_object(handle);

    let mut lock_attrs = wdf::attributes();
    lock_attrs.ParentObject = handle.cast();
    check(wdf::wait_lock_create(&mut lock_attrs, &mut device.lock))?;
    check(wdf::spin_lock_create(&mut lock_attrs, &mut device.transfer_lock))?;

    check(wdf::query_interface(
        handle,
        &GUID_BTHDDI_PROFILE_DRIVER_INTERFACE,
        &mut device.bth.Interface,
        size_of::<BTH_PROFILE_DRIVER_INTERFACE>(),
        BTHDDI_PROFILE_DRIVER_INTERFACE_VERSION_FOR_QI as u16,
    ))?;

    let mut queue: WDF_IO_QUEUE_CONFIG = zeroed();
    queue.Size = size_of::<WDF_IO_QUEUE_CONFIG>() as u32;
    queue.DefaultQueue = 1;
    queue.DispatchType = _WDF_IO_QUEUE_DISPATCH_TYPE::WdfIoQueueDispatchParallel;
    queue.Settings.Parallel.NumberOfPresentedRequests = u32::MAX;
    // A receive can stay pending for ever. A power-managed queue would hold up system sleep until
    // it finished; instead `io_suspend` closes the channels, which completes them.
    queue.PowerManaged = _WDF_TRI_STATE::WdfFalse;
    queue.EvtIoDeviceControl = Some(device_control);
    let mut queue_attrs = wdf::attributes();
    // Connecting blocks, so the callback must run at PASSIVE_LEVEL.
    queue_attrs.ExecutionLevel = _WDF_EXECUTION_LEVEL::WdfExecutionLevelPassive;
    queue_attrs.SynchronizationScope = _WDF_SYNCHRONIZATION_SCOPE::WdfSynchronizationScopeNone;
    check(wdf::queue_create(handle, &mut queue, &mut queue_attrs))?;

    let (d1, d2, d3, d4) = api::INTERFACE_GUID;
    let guid = GUID { Data1: d1, Data2: d2, Data3: d3, Data4: d4 };
    check(wdf::device_create_interface(handle, &guid))
}

/// Drops the reference the interface query took. Null if the query never succeeded.
unsafe extern "C" fn device_cleanup(object: WDFOBJECT) {
    let interface = &(*wdf::context::<Device>(object)).bth.Interface;
    if let Some(dereference) = interface.InterfaceDereference {
        dereference(interface.Context);
    }
}

unsafe extern "C" fn io_init(handle: WDFDEVICE) -> NTSTATUS {
    let device = &mut *wdf::context::<Device>(handle.cast());
    let mut info: BTH_DEVICE_INFO = zeroed();
    let status = wdf::send_internal_ioctl_sync(
        device.target,
        IOCTL_INTERNAL_BTHENUM_GET_DEVINFO,
        (&raw mut info).cast(),
        size_of::<BTH_DEVICE_INFO>(),
        DEVICE_INFO_TIMEOUT_MS,
    );
    if !nt_success(status) {
        return status;
    }
    device.address = info.address;
    io_restart(handle)
}

unsafe extern "C" fn io_restart(handle: WDFDEVICE) -> NTSTATUS {
    let device = wdf::context::<Device>(handle.cast());
    let _guard = wdf::lock((*device).lock);
    (*device).ready = true;
    STATUS_SUCCESS
}

unsafe extern "C" fn io_suspend(handle: WDFDEVICE) -> NTSTATUS {
    let device = wdf::context::<Device>(handle.cast());
    let _guard = wdf::lock((*device).lock);
    (*device).ready = false;
    for slot in 0..MAX_CHANNELS {
        let file = (*device).open[slot];
        if !file.is_null() {
            channel::disconnect_locked(device, file);
        }
    }
    STATUS_SUCCESS
}

unsafe extern "C" fn device_control(
    queue: WDFQUEUE, request: WDFREQUEST, _out_len: usize, _in_len: usize, code: ULONG,
) {
    let device = wdf::context::<Device>(wdf::queue_device(queue).cast());
    let result = match code {
        api::IOCTL_GET_INFO => get_info(device, request),
        api::IOCTL_CONNECT => channel::connect(device, request),
        // On success these two hand the request to the Bluetooth stack, whose completion routine
        // completes it.
        api::IOCTL_SEND => match channel::transfer(device, request, channel::Direction::Out) {
            Ok(()) => return,
            Err(e) => Err(e),
        },
        api::IOCTL_RECV => match channel::transfer(device, request, channel::Direction::In) {
            Ok(()) => return,
            Err(e) => Err(e),
        },
        _ => Err(STATUS_INVALID_DEVICE_REQUEST),
    };
    match result {
        Ok(len) => wdf::request_complete(request, STATUS_SUCCESS, len),
        Err(status) => wdf::request_complete(request, status, 0),
    }
}

unsafe fn get_info(device: *mut Device, request: WDFREQUEST) -> Result<usize, NTSTATUS> {
    let (out, _) = wdf::request_output(request, size_of::<api::Info>())?;
    let info = api::Info { version: api::VERSION, reserved: 0, address: (*device).address };
    out.cast::<api::Info>().write_unaligned(info);
    Ok(size_of::<api::Info>())
}
