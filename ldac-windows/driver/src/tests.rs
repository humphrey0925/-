//! Runs the real driver code against `mock`. Every test also checks, when `World` is dropped,
//! that no BRB, channel or interface reference leaked.

use crate::mock::*;
use crate::sys::*;
use l2cap_ioctl::*;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};

fn connect(w: &World, f: File, min_mtu: u16) -> NTSTATUS {
    let [a, b] = min_mtu.to_le_bytes();
    w.ioctl(f, IOCTL_CONNECT, &[a, b, 0, 0], 4).wait().0
}

#[test]
fn info_reports_version_and_address() {
    let w = World::new();
    let f = w.open();
    let (status, out) = w.ioctl(f, IOCTL_GET_INFO, &[], 16).wait();
    assert_eq!(status, STATUS_SUCCESS);
    assert_eq!(out[..4], VERSION.to_le_bytes());
    assert_eq!(out[8..], ADDRESS.to_le_bytes());
    assert!(w.ioctl(f, IOCTL_GET_INFO, &[], 8).wait().0 < 0, "short buffer");
    w.close(f);
}

#[test]
fn connect_send_receive_close() {
    let w = World::new();
    let f = w.open();
    let (status, out) = w.ioctl(f, IOCTL_CONNECT, &[0xA7, 0x02, 0, 0], 4).wait();
    assert_eq!(status, STATUS_SUCCESS);
    assert_eq!(out, [895u16.to_le_bytes(), 1000u16.to_le_bytes()].concat());
    let (psm, flags, address, min_mtu) = stack(|s| s.last_open).unwrap();
    assert_eq!((psm, address, min_mtu), (PSM, ADDRESS, 679));
    assert_ne!(flags & CF_LINK_ENCRYPTED, 0);

    assert_eq!(w.ioctl(f, IOCTL_SEND, &[1, 2, 3], 0).wait().0, STATUS_SUCCESS);
    assert_eq!(stack(|s| s.sent.clone()), [[1, 2, 3]]);

    // A receive that waits for data, then one that finds data waiting.
    let pending = w.ioctl(f, IOCTL_RECV, &[], 1024);
    assert!(pending.try_result().is_none());
    headset_sends(&[4, 5]);
    assert_eq!(pending.wait(), (STATUS_SUCCESS, vec![4, 5]));
    headset_sends(&[6]);
    assert_eq!(w.ioctl(f, IOCTL_RECV, &[], 1024).wait(), (STATUS_SUCCESS, vec![6]));
    w.close(f);
}

#[test]
fn closing_the_handle_completes_pending_receives() {
    let w = World::new();
    let f = w.open();
    connect(&w, f, 0);
    let pending: Vec<_> = (0..4).map(|_| w.ioctl(f, IOCTL_RECV, &[], 64)).collect();
    w.close(f);
    assert!(pending.iter().all(|p| p.wait() == (STATUS_CANCELLED, vec![])));
    assert_eq!(w.ioctl(f, IOCTL_SEND, &[1], 0).wait().0, STATUS_DEVICE_NOT_CONNECTED);
}

#[test]
fn invalid_use_is_refused() {
    let w = World::new();
    let f = w.open();
    assert_eq!(w.ioctl(f, IOCTL_SEND, &[1], 0).wait().0, STATUS_DEVICE_NOT_CONNECTED);
    assert_eq!(w.ioctl(f, IOCTL_RECV, &[], 8).wait().0, STATUS_DEVICE_NOT_CONNECTED);
    assert_eq!(w.ioctl(f, 0x1234, &[], 0).wait().0, STATUS_INVALID_DEVICE_REQUEST);
    assert!(w.ioctl(f, IOCTL_CONNECT, &[0], 4).wait().0 < 0, "short input");
    assert_eq!(connect(&w, f, 5000), STATUS_INVALID_PARAMETER);
    assert_eq!(connect(&w, f, 0), STATUS_SUCCESS);
    assert_eq!(connect(&w, f, 0), STATUS_INVALID_DEVICE_STATE);
    assert_eq!(w.ioctl(f, IOCTL_SEND, &[0; 896], 0).wait().0, STATUS_INVALID_BUFFER_SIZE);
    assert_eq!(w.ioctl(f, IOCTL_SEND, &[0; 895], 0).wait().0, STATUS_SUCCESS);
    assert!(w.ioctl(f, IOCTL_SEND, &[], 0).wait().0 < 0, "empty packet");
    assert!(w.ioctl(f, IOCTL_RECV, &[], 0).wait().0 < 0, "no output buffer");
    w.close(f);
    assert_eq!(connect(&w, f, 0), STATUS_INVALID_DEVICE_STATE, "handles are single-use");
}

#[test]
fn failed_connect_can_be_retried() {
    let w = World::new();
    let f = w.open();
    stack(|s| s.fail_open = Some(STATUS_IO_TIMEOUT));
    assert_eq!(connect(&w, f, 0), STATUS_IO_TIMEOUT);
    stack(|s| s.fail_open = None);
    assert_eq!(connect(&w, f, 0), STATUS_SUCCESS);
    w.close(f);
}

#[test]
fn channel_slots_are_limited_and_reused() {
    let w = World::new();
    let files: Vec<_> = (0..5).map(|_| w.open()).collect();
    for f in &files[..4] {
        assert_eq!(connect(&w, *f, 0), STATUS_SUCCESS);
    }
    assert_eq!(connect(&w, files[4], 0), STATUS_INSUFFICIENT_RESOURCES);
    w.close(files[1]);
    assert_eq!(connect(&w, files[4], 0), STATUS_SUCCESS);
    // The remaining handles are left open: removing the device has to close their channels.
}

#[test]
fn remote_disconnect_fails_transfers_and_still_closes() {
    let w = World::new();
    let f = w.open();
    connect(&w, f, 0);
    headset_disconnects();
    assert_eq!(w.ioctl(f, IOCTL_SEND, &[1], 0).wait().0, STATUS_CONNECTION_DISCONNECTED);
    w.close(f);
    assert_eq!(stack(|s| s.closes), 1);
}

#[test]
fn sleep_closes_channels_and_resume_allows_new_ones() {
    let w = World::new();
    let f = w.open();
    connect(&w, f, 0);
    let pending = w.ioctl(f, IOCTL_RECV, &[], 64);
    w.suspend();
    assert_eq!(pending.wait().0, STATUS_CANCELLED);
    let g = w.open();
    assert_eq!(connect(&w, g, 0), STATUS_DEVICE_NOT_READY);
    w.restart();
    assert_eq!(connect(&w, g, 0), STATUS_SUCCESS);
    w.close(f);
    w.close(g);
    assert_eq!(stack(|s| s.closes), 2, "each channel closed exactly once");
}

/// If a send cannot be cancelled, the driver must still close the channel rather than hang.
#[test]
fn transfers_that_ignore_cancellation_do_not_hang_teardown() {
    let w = World::new();
    let f = w.open();
    connect(&w, f, 0);
    stack(|s| s.stall_sends = true);
    let sends: Vec<_> = (0..3).map(|i| w.ioctl(f, IOCTL_SEND, &[i], 0)).collect();
    assert!(sends.iter().all(|s| s.try_result().is_none()));
    w.close(f);
    assert!(sends.iter().all(|s| s.wait().0 == STATUS_CANCELLED));
}

#[test]
fn pending_transfers_are_limited() {
    let w = World::new();
    let f = w.open();
    connect(&w, f, 0);
    let pending: Vec<_> = (0..32).map(|_| w.ioctl(f, IOCTL_RECV, &[], 8)).collect();
    assert_eq!(w.ioctl(f, IOCTL_RECV, &[], 8).wait().0, STATUS_INSUFFICIENT_RESOURCES);
    headset_sends(&[1]);
    assert_eq!(pending[0].wait().0, STATUS_SUCCESS);
    assert!(w.ioctl(f, IOCTL_RECV, &[], 8).try_result().is_none(), "the slot is free again");
    w.close(f);
}

#[test]
fn close_retries_when_memory_is_short() {
    let w = World::new();
    let f = w.open();
    connect(&w, f, 0);
    stack(|s| s.fail_close = 3);
    w.close(f);
    assert_eq!(stack(|s| s.closes), 1);
}

/// Hammers transfers from several threads while the channel is torn down in every possible way.
/// The mock panics if a transfer reaches a closed channel.
#[test]
fn teardown_races_with_transfers() {
    let w = World::new();
    w.widen_race();
    let before = w.submitted();
    for round in 0..300 {
        let f = w.open();
        assert_eq!(connect(&w, f, 0), STATUS_SUCCESS);
        let stop = AtomicBool::new(false);
        std::thread::scope(|s| {
            for t in 0..4 {
                let (w, stop) = (&w, &stop);
                s.spawn(move || {
                    while !stop.load(SeqCst) {
                        let irp = if t % 2 == 0 {
                            w.ioctl(f, IOCTL_SEND, &[t], 0)
                        } else {
                            w.ioctl(f, IOCTL_RECV, &[], 32)
                        };
                        if let Some((status, _)) = irp.try_result() {
                            if status == STATUS_DEVICE_NOT_CONNECTED {
                                break;
                            }
                        }
                    }
                });
            }
            for _ in 0..round % 20 {
                headset_sends(&[1]);
                std::thread::yield_now();
            }
            match round % 3 {
                0 => w.close(f),
                1 => {
                    w.suspend();
                    w.restart();
                    w.close(f);
                }
                _ => {
                    // Handle closed and device suspended at the same moment.
                    s.spawn(|| w.suspend());
                    w.close(f);
                }
            }
            stop.store(true, SeqCst);
        });
        w.restart();
        stack(|s| s.sent.clear());
    }
    assert!(w.submitted() - before > 1000, "the race was never exercised");
}

/// A connect racing with the close of its own handle must not leave a channel behind.
#[test]
fn connect_races_with_close() {
    let w = World::new();
    for _ in 0..500 {
        let f = w.open();
        std::thread::scope(|s| {
            s.spawn(|| connect(&w, f, 0));
            s.spawn(|| w.close(f));
        });
        // Checked here because removing the device would hide a leak by closing everything.
        assert_eq!(stack(|s| s.open_channels()), 0);
    }
}
