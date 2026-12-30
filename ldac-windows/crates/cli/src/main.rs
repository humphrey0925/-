#[cfg(windows)]
mod args;
#[cfg(windows)]
mod audio;
#[cfg(windows)]
mod channel;
#[cfg(windows)]
mod stream;

#[cfg(windows)]
fn main() -> std::process::ExitCode {
    match run() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e}");
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("ldac-cli only runs on Windows");
    std::process::exit(1);
}

#[cfg(windows)]
fn run() -> Result<(), Box<dyn std::error::Error>> {
    use args::Command;
    let argv: Vec<String> = std::env::args().skip(1).collect();
    match args::parse(&argv)? {
        Command::Help => println!("{}", args::USAGE),
        Command::List => {
            let devices = channel::devices()?;
            if devices.is_empty() {
                println!("No headset is using the ldacbth driver.");
            }
            for (i, d) in devices.iter().enumerate() {
                match channel::Channel::open(d).and_then(|c| c.address()) {
                    Ok(a) => println!("{i}: {}", channel::format_address(a)),
                    Err(e) => println!("{i}: unavailable ({e})"),
                }
            }
        }
        Command::Probe { device } => stream::probe(&channel::select(device)?)?,
        Command::Play { device, options } => stream::play(&channel::select(device)?, options)?,
    }
    Ok(())
}
