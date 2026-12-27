//! GUI shortcuts on Windows may inherit a different PATH from the user's shell.
//! Resolve native clients directly. A shell shim would change argument handling.
use std::path::{Path, PathBuf};

fn eligible(path: &Path) -> bool {
    path.is_absolute()
        && !path.to_string_lossy().starts_with('\\')
        && path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        && path.is_file()
}

fn candidates(dir: &Path, program: &str, arch: &str) -> Vec<PathBuf> {
    let mut found = vec![dir.join(format!("{program}.exe"))];
    if program == "codex" {
        let npm = if arch == "x86_64" { "x64" } else { "arm64" };
        let vendor = format!("vendor/{arch}-pc-windows-msvc/codex/codex.exe");
        let platform = format!("node_modules/@openai/codex-win32-{npm}/{vendor}");
        found.push(dir.join("node_modules/@openai/codex").join(&platform));
        found.push(dir.join(&platform));
        found.push(dir.join("node_modules/@openai/codex").join(vendor));
    }
    found
}
#[cfg(windows)]
pub fn resolve(prefix: &str, program: &str) -> Option<PathBuf> {
    use std::env;
    if !matches!(program, "codex" | "agy" | "claude") {
        return None;
    }
    if let Some(raw) = env::var_os(format!("{prefix}_{}", program.to_ascii_uppercase())) {
        // An invalid explicit choice should never switch to a different installation.
        let file = PathBuf::from(raw);
        return eligible(&file).then_some(file);
    }
    let mut dirs = Vec::new();
    if let Some(home) = env::home_dir() {
        for sub in [
            ".local/bin",
            ".claude/local",
            ".antigravity/bin",
            ".antigravity/antigravity/bin",
            ".gemini/bin",
        ] {
            dirs.push(home.join(sub));
        }
    }
    if let Some(base) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        for sub in [
            "Programs/Antigravity/bin",
            "Programs/Claude/bin",
            "Claude/bin",
            "agy/bin",
            "Microsoft/WinGet/Links",
            "Microsoft/WindowsApps",
        ] {
            dirs.push(base.join(sub));
        }
    }
    if let Some(base) = env::var_os("APPDATA").map(PathBuf::from) {
        dirs.push(base.join("npm"));
    }
    if let Some(path) = env::var_os("PATH") {
        dirs.extend(env::split_paths(&path).filter(|p| p.is_absolute()));
    }
    dirs.iter()
        .flat_map(|d| candidates(d, program, env::consts::ARCH))
        .find(|p| eligible(p))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_relative_commands_or_script_wrappers() {
        let tmp = tempfile::tempdir().unwrap();
        for ext in ["cmd", "bat", "ps1", "exe"] {
            let p = tmp.path().join(format!("Desktop Client.{ext}"));
            std::fs::write(&p, []).unwrap();
            assert_eq!(eligible(&p), ext == "exe");
        }
        assert!(!eligible(Path::new("relative.exe")));
        let paths = candidates(tmp.path(), "codex", "x86_64");
        let valid = paths
            .iter()
            .find(|p| p.to_string_lossy().contains("codex-win32-x64"))
            .unwrap();
        assert!(valid.ends_with("vendor/x86_64-pc-windows-msvc/codex/codex.exe"));
        assert_eq!(candidates(tmp.path(), "claude", "x86_64").len(), 1);
    }
}
