//! The streaming session: signalling on the calling thread, audio on its own.

use crate::args::PlayOptions;
use crate::audio::{Loopback, Source, Tone};
use crate::channel::{format_address, Channel, DevicePath, MediaSender};
use a2dp::codec::{describe, SampleRate};
use a2dp::rtp::Packetizer;
use a2dp::session::{RemoteEvent, Session, State};
use ldac_encoder::{Encoder, Quality, BLOCK_LEN, BLOCK_SAMPLES};
use std::error::Error;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::mpsc;
use std::thread::JoinHandle;
use windows::core::{w, BOOL};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};
use windows::Win32::System::Console::SetConsoleCtrlHandler;
use windows::Win32::System::Threading::AvSetMmThreadCharacteristicsW;

type DynError = Box<dyn Error + Send + Sync>;

const ABR_INTERVAL_MS: u32 = 20;
const STATS_INTERVAL_S: u32 = 5;

static STOP: AtomicBool = AtomicBool::new(false);

unsafe extern "system" fn on_console_event(_: u32) -> BOOL {
    STOP.store(true, Relaxed);
    true.into()
}

pub fn probe(device: &DevicePath) -> Result<(), Box<dyn Error>> {
    let mut channel = Channel::open(device)?;
    println!("Headset {}", format_address(channel.address()?));
    channel.connect(0)?;
    let mut session = Session::new(channel);
    for info in session.discover()? {
        let ep = info.endpoint;
        println!(
            "  end point {}: {}{}{}",
            ep.seid,
            info.codec.as_deref().map_or("no codec".into(), describe),
            if ep.is_sink { "" } else { " (source)" },
            if ep.in_use { " [in use]" } else { "" },
        );
    }
    Ok(())
}

pub fn play(device: &DevicePath, options: PlayOptions) -> Result<(), Box<dyn Error>> {
    // SAFETY: the handler only touches an atomic.
    unsafe { SetConsoleCtrlHandler(Some(on_console_event), true)? };

    // The capture device decides the sample rate, so the audio thread opens it first and then
    // waits until the headset is ready.
    let (rate_tx, rate_rx) = mpsc::channel();
    let (media_tx, media_rx) = mpsc::channel();
    let audio = std::thread::Builder::new()
        .name("audio".into())
        .spawn(move || audio_thread(options.tone, rate_tx, media_rx))?;
    let Ok(rate_hz) = rate_rx.recv() else { return Err(join(audio)) };

    let result = signalling(device, options.quality, rate_hz, media_tx, &audio);
    STOP.store(true, Relaxed);
    let audio = match audio.join() {
        Ok(r) => r.map_err(|e| e as Box<dyn Error>),
        Err(_) => Err("the audio thread crashed".into()),
    };
    // An audio failure also ends signalling, so it is the more useful of two errors.
    audio.and(result)
}

/// The reason an audio thread ended before streaming began.
fn join(audio: JoinHandle<Result<(), DynError>>) -> Box<dyn Error> {
    match audio.join() {
        Ok(Err(e)) => e,
        _ => "the audio thread stopped unexpectedly".into(),
    }
}

/// Everything the audio thread needs once the headset is ready.
struct Media {
    sender: MediaSender,
    encoder: Encoder,
    packetizer: Packetizer,
    paused: std::sync::Arc<AtomicBool>,
}

fn signalling(
    device: &DevicePath, quality: Quality, rate_hz: u32, media_tx: mpsc::Sender<Media>,
    audio: &JoinHandle<Result<(), DynError>>,
) -> Result<(), Box<dyn Error>> {
    let rate = SampleRate::from_hz(rate_hz).ok_or_else(|| {
        format!(
            "the playback device runs at {rate_hz} Hz, which LDAC does not support; change its \
             format to 48000 or 96000 Hz in Windows sound settings"
        )
    })?;

    let mut channel = Channel::open(device)?;
    println!("Connecting to {}...", format_address(channel.address()?));
    channel.connect(0)?;
    let mut session = Session::new(channel);
    session.configure_ldac(rate)?;

    let result = stream(device, &mut session, quality, rate, media_tx, audio);
    // Best effort: the headset may be the reason we are stopping.
    let _ = session.close();
    result
}

fn stream(
    device: &DevicePath, session: &mut Session<Channel>, quality: Quality, rate: SampleRate,
    media_tx: mpsc::Sender<Media>, audio: &JoinHandle<Result<(), DynError>>,
) -> Result<(), Box<dyn Error>> {
    let mut media = Channel::open(device)?;
    media.connect(ldac_encoder::MIN_MTU)?;
    let mtu = media.mtu_out();
    let encoder = Encoder::new(mtu, quality, rate.hz(), ABR_INTERVAL_MS)?;
    session.start()?;
    println!("Streaming LDAC {} Hz stereo, MTU {mtu}. Press Ctrl+C to stop.", rate.hz());

    let paused = std::sync::Arc::new(AtomicBool::new(false));
    let packetizer = Packetizer::new(rate.frame_samples());
    let sent = media_tx.send(Media { sender: media.into_sender()?, encoder, packetizer, paused: paused.clone() });
    if sent.is_err() {
        return Ok(()); // the audio thread has already failed; `play` reports why
    }

    while !STOP.load(Relaxed) && !audio.is_finished() {
        match session.poll(200)? {
            Some(RemoteEvent::Suspended) => {
                paused.store(true, Relaxed);
                println!("Paused by the headset.");
            }
            Some(RemoteEvent::Started) => {
                paused.store(false, Relaxed);
                println!("Resumed by the headset.");
            }
            Some(RemoteEvent::Closed) => return Err("the headset closed the stream".into()),
            None => {}
        }
        debug_assert_ne!(session.state(), State::Idle);
    }
    Ok(())
}

/// Leaves COM when the audio thread ends. Declared before anything that holds COM objects, so
/// that it is dropped after them.
struct ComGuard;
impl Drop for ComGuard {
    fn drop(&mut self) {
        // SAFETY: balances the successful CoInitializeEx on this thread.
        unsafe { CoUninitialize() }
    }
}

fn audio_thread(
    tone: Option<SampleRate>, rate_tx: mpsc::Sender<u32>, media_rx: mpsc::Receiver<Media>,
) -> Result<(), DynError> {
    // SAFETY: this thread is ours and has not used COM before.
    unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok()? };
    let _com = ComGuard;
    // Without elevated priority the audio still plays, only less robustly.
    // SAFETY: static string, valid out pointer.
    let _ = unsafe { AvSetMmThreadCharacteristicsW(w!("Pro Audio"), &mut 0) };

    let mut source: Box<dyn Source> = match tone {
        Some(rate) => Box::new(Tone::new(rate.hz())),
        None => Box::new(Loopback::new().map_err(|e| e.to_string())?),
    };
    let rate = source.rate_hz();
    if rate_tx.send(rate).is_err() {
        return Ok(());
    }
    let mut pcm: Vec<f32> = Vec::new();
    // Keep draining the source while the headset connects, or stale audio would come out first.
    let mut media = loop {
        source.read(&mut pcm)?;
        pcm.clear();
        match media_rx.try_recv() {
            Ok(m) => break m,
            Err(mpsc::TryRecvError::Empty) => {}
            Err(mpsc::TryRecvError::Disconnected) => return Ok(()), // connecting failed
        }
    };

    let (mut abr_samples, mut stats_samples, mut packets, mut dropped) = (0, 0, 0u32, 0u32);
    while !STOP.load(Relaxed) {
        source.read(&mut pcm)?;
        if media.paused.load(Relaxed) {
            pcm.clear();
            continue;
        }
        let (blocks, rest) = pcm.as_chunks::<BLOCK_LEN>();
        let used = pcm.len() - rest.len();
        for block in blocks {
            if let Some(p) = media.encoder.encode(block)? {
                let packet = media.packetizer.packet(p.frames, p.data);
                packets += 1;
                if !media.sender.send(&packet)? {
                    dropped += 1;
                }
            }
            abr_samples += BLOCK_SAMPLES as u32;
            if abr_samples >= rate * ABR_INTERVAL_MS / 1000 {
                abr_samples = 0;
                let depth = media.sender.depth()?;
                media.encoder.adapt(depth);
            }
            stats_samples += BLOCK_SAMPLES as u32;
        }
        pcm.drain(..used);
        if stats_samples >= rate * STATS_INTERVAL_S {
            println!("{} kbps, {packets} packets, {dropped} dropped", media.encoder.bitrate_kbps().unwrap_or(0));
            (stats_samples, packets, dropped) = (0, 0, 0);
        }
    }
    Ok(())
}
