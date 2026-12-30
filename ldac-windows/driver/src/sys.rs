//! Raw bindings generated from the WDK headers, plus the constants bindgen cannot express.
#![allow(non_camel_case_types, non_snake_case, non_upper_case_globals, dead_code, unused_imports, clippy::all)]
#![allow(unnecessary_transmutes, unsafe_op_in_unsafe_fn)]

include!(concat!(env!("OUT_DIR"), "/bindings.rs"));

pub const STATUS_SUCCESS: NTSTATUS = 0;
pub const STATUS_INVALID_PARAMETER: NTSTATUS = 0xC000_000D_u32 as i32;
pub const STATUS_INVALID_DEVICE_REQUEST: NTSTATUS = 0xC000_0010_u32 as i32;
pub const STATUS_INSUFFICIENT_RESOURCES: NTSTATUS = 0xC000_009A_u32 as i32;
pub const STATUS_DEVICE_NOT_CONNECTED: NTSTATUS = 0xC000_009D_u32 as i32;
pub const STATUS_DEVICE_NOT_READY: NTSTATUS = 0xC000_00A3_u32 as i32;
pub const STATUS_INVALID_DEVICE_STATE: NTSTATUS = 0xC000_0184_u32 as i32;
pub const STATUS_CONNECTION_DISCONNECTED: NTSTATUS = 0xC000_020C_u32 as i32;
pub const STATUS_INVALID_BUFFER_SIZE: NTSTATUS = 0xC000_0206_u32 as i32;

/// `BTH_KERNEL_CTL(BTH_IOCTL_BASE + n)`: FILE_DEVICE_BLUETOOTH, METHOD_NEITHER, FILE_ANY_ACCESS.
const fn bth_kernel_ctl(n: u32) -> u32 {
    0x41 << 16 | n << 2 | 3
}
pub const IOCTL_INTERNAL_BTH_SUBMIT_BRB: u32 = bth_kernel_ctl(0);
pub const IOCTL_INTERNAL_BTHENUM_GET_DEVINFO: u32 = bth_kernel_ctl(2);

pub const GUID_BTHDDI_PROFILE_DRIVER_INTERFACE: GUID = GUID {
    Data1: 0x94a5_9aa8,
    Data2: 0x4383,
    Data3: 0x4286,
    Data4: [0xaa, 0x4f, 0x34, 0xa1, 0x60, 0xf4, 0x00, 0x04],
};

pub fn nt_success(status: NTSTATUS) -> bool {
    status >= 0
}
