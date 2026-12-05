#[cfg(windows)]
fn main() -> std::process::ExitCode {
    use std::process::{Command, ExitCode, Stdio};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if !args
        .first()
        .is_some_and(|value| value == "--agent-cli" || value == "--agent-mcp")
    {
        eprintln!("Usage: liteasy-agent.exe --agent-cli <command> | --agent-mcp");
        return ExitCode::from(2);
    }
    let result = std::env::current_exe().and_then(|file| {
        Command::new(file.with_file_name("liteasy-desktop.exe"))
            .args(args)
            .stdin(Stdio::inherit())
            .stdout(Stdio::inherit())
            .stderr(Stdio::inherit())
            .status()
    });
    match result {
        Ok(status) => std::process::exit(status.code().unwrap_or(1)),
        Err(error) => {
            eprintln!("Could not start liteasy-desktop.exe: {error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(not(windows))]
fn main() -> std::process::ExitCode {
    eprintln!("Run liteasy-desktop directly on this platform.");
    std::process::ExitCode::from(2)
}
