//! Optional, standalone synthetic desktop check. No development tools, user's
//! library, subscriptions, or report uploads are needed on the target machine.
use anyhow::{Context, Result, ensure};
use std::{
    env, fs,
    io::{Read, Write},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use wait_timeout::ChildExt;

pub const ID: &str = "io.github.zergling900.adatom.qa";

#[cfg(target_os = "windows")]
pub fn peak_bytes() -> Option<u64> {
    use windows_sys::Win32::System::{
        ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS},
        Threading::GetCurrentProcess,
    };
    let size = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    let mut stats = PROCESS_MEMORY_COUNTERS {
        cb: size,
        ..Default::default()
    };
    // SAFETY: the current process pseudohandle stays valid, and the supplied
    // pointer references writable storage of the exact requested size.
    let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut stats, size) };
    (ok != 0).then_some(stats.PeakWorkingSetSize as u64)
}
#[cfg(target_os = "macos")]
pub fn peak_bytes() -> Option<u64> {
    let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
    // SAFETY: getrusage initializes the full output structure on success.
    unsafe {
        if libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) == 0 {
            return u64::try_from(usage.assume_init().ru_maxrss).ok();
        }
    }
    None
}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn peak_bytes() -> Option<u64> {
    None
}

fn validated_metrics<'a>(log: &'a str, phase: &str) -> Result<Vec<&'a str>> {
    let expected = format!("diagnostic QA OK {phase}");
    ensure!(
        log.lines().any(|s| s == expected)
            && !log.lines().any(|s| s.starts_with("diagnostic QA ERROR ")),
        "missing completion or failed assertions"
    );
    let metrics: Vec<_> = log
        .lines()
        .filter_map(|s| s.strip_prefix("diagnostic metric "))
        .filter(|s| {
            s.len() <= 180
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b" ._-=".contains(&b))
        })
        .collect();
    if phase == "restart" {
        ensure!(
            metrics
                .iter()
                .any(|s| s.starts_with("dpr=") && s.contains("highlight_delta_css=")),
            "missing selection measurement"
        );
    }
    Ok(metrics)
}

fn run() -> Result<()> {
    let temp = tempfile::Builder::new().prefix("adatom-check-").tempdir()?;
    let exe = env::current_exe()?;
    println!(
        "Adatom {} / {} {} / synthetic offline self-check",
        env!("CARGO_PKG_VERSION"),
        env::consts::OS,
        env::consts::ARCH
    );
    println!("The test will open and close three windows. Leave them untouched.");
    for phase in ["first", "restart", "reopen"] {
        print!("  {phase} ... ");
        std::io::stdout().flush()?;
        let start = Instant::now();
        let log = temp.path().join(format!("{phase}.log"));
        let mut process = Command::new(&exe)
            .arg("--adatom-fixture-window")
            .env("ADATOM_TEST_HOME", temp.path())
            .env("ADATOM_DIAGNOSTIC", phase)
            .env_remove("ADATOM_TEST_BACKUP")
            .env_remove("ADATOM_QA_ALL_PAGES")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(fs::File::create_new(&log)?)
            .spawn()
            .context("could not start the synthetic test window")?;
        let Some(status) = process.wait_timeout(Duration::from_secs(180))? else {
            let _ = process.kill();
            let _ = process.wait();
            anyhow::bail!("timeout at {phase}");
        };
        let mut bytes = Vec::new();
        fs::File::open(log)?
            .take(1024 * 1024)
            .read_to_end(&mut bytes)?;
        let text = String::from_utf8_lossy(&bytes);
        ensure!(status.success(), "window failed at {phase}");
        let metrics =
            validated_metrics(&text, phase).with_context(|| format!("check failed at {phase}"))?;
        println!("OK ({:.1} s)", start.elapsed().as_secs_f64());
        for line in metrics {
            println!("    {line}");
        }
    }
    temp.close()
        .context("could not remove the temporary synthetic library")?;
    println!(
        "PASS / Import, rollback, search, PDF selection, notes, backup controls, citation, draft and restart."
    );
    println!("Peak memory is for the app process only, excluding separate WebView helpers.");
    Ok(())
}

pub fn start() -> ! {
    let result = run();
    if let Err(error) = &result {
        eprintln!("\nFAIL / {error:#}");
    }
    #[cfg(target_os = "windows")]
    if !env::args_os().any(|a| a == "--no-pause") {
        println!("Press Enter to close.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
    std::process::exit(if result.is_ok() { 0 } else { 1 })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_window_closing_is_not_a_pass() {
        assert!(validated_metrics("diagnostic QA OK first\n", "restart").is_err());
        assert!(validated_metrics("diagnostic QA OK restart\n", "restart").is_err());
        assert!(
            validated_metrics(
                "diagnostic QA ERROR example\ndiagnostic QA OK first\n",
                "first"
            )
            .is_err()
        );
        assert!(
            validated_metrics("diagnostic QA OK first\r\nunrelated", "first")
                .unwrap()
                .is_empty()
        );
        let shown=validated_metrics("diagnostic metric dpr=1.5 highlight_delta_css=0.1\r\ndiagnostic metric path=private/file\ndiagnostic QA OK restart\r\n","restart").unwrap();
        assert_eq!(shown, vec!["dpr=1.5 highlight_delta_css=0.1"]);
    }
}
