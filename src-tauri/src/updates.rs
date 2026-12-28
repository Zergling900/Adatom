//! Only query the original repository. Remote response text is never used
//! as a URL, file path, process argument, script or UI markup.
use serde::{Deserialize, Serialize};
use std::{io::Read, process::Command};
const REPO: &str = "Zergling900/Adatom";
const CURRENT: &str = env!("CARGO_PKG_VERSION");
const LIMIT: u64 = 512 * 1024;

fn version(value: &str) -> Option<[u32; 3]> {
    let mut pieces = value.split('.');
    let mut out = [0; 3];
    for part in &mut out {
        let v = pieces.next()?;
        if !v.bytes().all(|c| c.is_ascii_digit()) || (v.len() > 1 && v.starts_with('0')) {
            return None;
        }
        *part = v.parse().ok()?;
    }
    pieces.next().is_none().then_some(out)
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    state: String,
    size: u64,
}

#[derive(Serialize, Debug)]
pub struct Update {
    latest: String,
    newer: bool,
    download: bool,
}

fn installer(v: &str) -> Option<String> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Some(format!("Adatom-{v}-windows-x64-setup.exe"))
    } else if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        Some(format!("Adatom-{v}-macos-arm64.dmg"))
    } else {
        None
    }
}

fn inspect(bytes: &[u8], current: &str) -> Result<Update, String> {
    const BAD: &str = "未能确认 GitHub 正式版，请查看发布页。";
    let r: Release = serde_json::from_slice(bytes).map_err(|_| BAD)?;
    let latest = r.tag_name.strip_prefix('v').ok_or(BAD)?;
    if r.draft || r.prerelease {
        return Err(BAD.into());
    }
    let newer = version(latest).ok_or(BAD)? > version(current).ok_or(BAD)?;
    let uploaded = |name: &str| {
        r.assets
            .iter()
            .any(|a| a.name == name && a.size > 0 && a.state == "uploaded")
    };
    let download = newer
        && installer(latest).is_some_and(|f| {
            let Some((stem, _)) = f.rsplit_once('.') else {
                return false;
            };
            uploaded(&f) && uploaded(&format!("{stem}.sha256"))
        });
    Ok(Update {
        latest: latest.to_owned(),
        newer,
        download,
    })
}

fn limited(src: impl Read) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    src.take(LIMIT + 1)
        .read_to_end(&mut body)
        .map_err(|_| "无法读取发布信息")?;
    if body.len() as u64 > LIMIT {
        return Err("发布信息过大，请在浏览器中检查。".into());
    }
    Ok(body)
}

fn fetch() -> Result<Vec<u8>, String> {
    use reqwest::{StatusCode, blocking::Client, redirect::Policy};
    use std::time::Duration;
    let response = Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .timeout(Duration::from_secs(12))
        .connect_timeout(Duration::from_secs(5))
        .user_agent(concat!(env!("CARGO_PKG_NAME"), "-release-check"))
        .build()
        .map_err(|_| "无法建立安全连接")?
        .get(format!(
            "https://api.github.com/repos/{REPO}/releases/latest"
        ))
        .send()
        .map_err(|_| "暂时无法连接 GitHub，请检查网络后重试。")?;
    match response.status() {
        StatusCode::OK => limited(response),
        StatusCode::NOT_FOUND => Err("暂时没有可读取的正式版，请查看发布页。".into()),
        StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
            Err("GitHub 限制了本次检查，请稍后再试。".into())
        }
        _ => Err("暂时无法获取版本信息，请稍后再试。".into()),
    }
}

#[tauri::command]
pub async fn check_update() -> Result<Update, String> {
    if cfg!(feature = "qa-runner") {
        return Err("离线验收不连接发布服务".into());
    }
    tauri::async_runtime::spawn_blocking(|| inspect(&fetch()?, CURRENT))
        .await
        .map_err(|_| "版本检查暂时不可用")?
}

fn destination(download: Option<&str>) -> Result<String, String> {
    let base = format!("https://github.com/{REPO}/releases");
    let Some(v) = download else {
        return Ok(format!("{base}/latest"));
    };
    let newer = version(v).is_some_and(|next| version(CURRENT).is_some_and(|here| next > here));
    if !newer {
        return Err("安装包版本无效".into());
    }
    let file = installer(v).ok_or("请在发布页选择适合本机的安装包")?;
    Ok(format!("{base}/download/v{v}/{file}"))
}

#[tauri::command]
pub async fn open_release(download: Option<String>) -> Result<(), String> {
    if cfg!(feature = "qa-runner") {
        return Err("离线验收不连接发布服务".into());
    }
    let url = destination(download.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        let mut cmd = Command::new("/usr/bin/open");
        #[cfg(windows)]
        let mut cmd = {
            use std::os::windows::process::CommandExt;
            let system = std::env::var_os("SystemRoot")
                .map(std::path::PathBuf::from)
                .filter(|p| p.is_absolute())
                .ok_or("无法确认 Windows 系统目录")?;
            let mut c = Command::new(system.join("System32/rundll32.exe"));
            c.creation_flags(0x08000000)
                .arg("url.dll,FileProtocolHandler");
            c
        };
        #[cfg(not(any(windows, target_os = "macos")))]
        let mut cmd = Command::new("/usr/bin/xdg-open");
        if cmd.arg(url).status().is_ok_and(|s| s.success()) {
            Ok(())
        } else {
            Err(format!(
                "请在浏览器打开 https://github.com/{REPO}/releases/latest"
            ))
        }
    })
    .await
    .map_err(|_| "无法打开浏览器")?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn release() -> serde_json::Value {
        let filename = installer("1.10.0").unwrap_or_else(|| "sample.bin".into());
        let checksum = format!("{}.sha256", filename.rsplit_once('.').unwrap().0);
        json!({"draft":false, "prerelease":false, "tag_name":"v1.10.0",
            "html_url":"file:///not-used",
            "assets":[{"name":filename,"state":"uploaded","size":42,"browser_download_url":"file:///not-used"},
                      {"name":checksum,"state":"uploaded","size":80}]})
    }
    #[test]
    fn numeric_version_order_and_complete_installers_only() {
        let mut r = release();
        let data = r.to_string();
        let update = inspect(data.as_bytes(), "1.9.12").unwrap();
        assert!(update.newer);
        assert_eq!(update.download, installer("1.10.0").is_some());
        for current in ["1.10.0", "1.11.0", "2.0.0"] {
            let info = inspect(data.as_bytes(), current).unwrap();
            assert!(!info.newer && !info.download);
        }
        r["assets"][1]["size"] = json!(0);
        let info = inspect(r.to_string().as_bytes(), "1.9.12").unwrap();
        assert!(info.newer && !info.download);
        if let Some(file) = installer("1.10.0") {
            assert_eq!(
                destination(Some("1.10.0")).unwrap(),
                format!("https://github.com/{REPO}/releases/download/v1.10.0/{file}")
            );
        }
    }
    #[test]
    fn rejects_nonstable_malformed_and_unbounded_responses() {
        for flag in ["draft", "prerelease"] {
            let mut r = release();
            r[flag] = json!(true);
            assert!(inspect(r.to_string().as_bytes(), CURRENT).is_err());
        }
        for v in [
            "1.3",
            "1.2.3.4",
            "01.0.0",
            "2.+3.0",
            "1.0.0-beta",
            "8.2.3/../x",
            "file:///tmp",
            "",
        ] {
            assert!(version(v).is_none());
            assert!(destination(Some(v)).is_err());
        }
        assert!(destination(Some(CURRENT)).is_err());
        assert!(limited(std::io::repeat(0)).is_err());
        assert!(inspect(b"{}", CURRENT).is_err());
    }
}
