use a2dp::codec::SampleRate;
use ldac_encoder::Quality;

pub const USAGE: &str = "\
Streams Windows system audio to a Bluetooth headset with LDAC.

Usage:
  ldac-cli list                 List headsets using the ldacbth driver
  ldac-cli probe [options]      Show the codecs a headset supports
  ldac-cli play  [options]      Stream the default playback device's audio

Options:
  --device N                    Headset number from `list` (default 0)
  --quality auto|hq|sq|mq       990 / 660 / 330 kbps, or adaptive (default auto)
  --tone                        Send a 1 kHz test tone instead of system audio
  --rate HZ                     Test tone sample rate: 44100, 48000, 88200, 96000 (default 48000)";

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PlayOptions {
    pub quality: Quality,
    /// `Some` sends a test tone at this rate; `None` captures system audio.
    pub tone: Option<SampleRate>,
}

#[derive(Debug, PartialEq)]
pub enum Command {
    Help,
    List,
    Probe { device: usize },
    Play { device: usize, options: PlayOptions },
}

pub fn parse(argv: &[String]) -> Result<Command, String> {
    let mut args = argv.iter().map(String::as_str);
    let command = args.next().unwrap_or("help");
    let (mut device, mut quality, mut tone, mut rate) = (0, Quality::Adaptive, false, None);
    let playing = command == "play";
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        match arg {
            "--device" if playing || command == "probe" => {
                device = value()?.parse().map_err(|_| "--device needs a number")?;
            }
            "--quality" if playing => {
                quality = match value()? {
                    "auto" => Quality::Adaptive,
                    "hq" => Quality::High,
                    "sq" => Quality::Standard,
                    "mq" => Quality::Mobile,
                    other => return Err(format!("unknown quality '{other}'")),
                }
            }
            "--tone" if playing => tone = true,
            "--rate" if playing => {
                let hz = value()?;
                rate = Some(
                    hz.parse().ok().and_then(SampleRate::from_hz).ok_or(format!("LDAC has no {hz} Hz mode"))?,
                );
            }
            _ => return Err(format!("unexpected argument '{arg}'\n\n{USAGE}")),
        }
    }
    if rate.is_some() && !tone {
        return Err("--rate applies to --tone only; system audio uses the playback device's rate".into());
    }
    match command {
        "help" | "-h" | "--help" => Ok(Command::Help),
        "list" => Ok(Command::List),
        "probe" => Ok(Command::Probe { device }),
        "play" => {
            let tone = tone.then(|| rate.unwrap_or(SampleRate::Hz48000));
            Ok(Command::Play { device, options: PlayOptions { quality, tone } })
        }
        other => Err(format!("unknown command '{other}'\n\n{USAGE}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> Result<Command, String> {
        parse(&s.split_whitespace().map(String::from).collect::<Vec<_>>())
    }

    #[test]
    fn accepts_valid_lines() {
        assert_eq!(p(""), Ok(Command::Help));
        assert_eq!(p("probe --device 2"), Ok(Command::Probe { device: 2 }));
        let options = PlayOptions { quality: Quality::High, tone: Some(SampleRate::Hz96000) };
        assert_eq!(p("play --quality hq --tone --rate 96000"), Ok(Command::Play { device: 0, options }));
    }

    #[test]
    fn rejects_invalid_lines() {
        for bad in ["nope", "play --rate 48000", "play --tone --rate 32000", "play --quality", "list --tone", "probe --device x"] {
            assert!(p(bad).is_err(), "{bad}");
        }
    }
}
