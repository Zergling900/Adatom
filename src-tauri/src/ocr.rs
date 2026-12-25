//! Offline OCR only. Accept a bounded JPEG rendered by PDF.js, never a filesystem path.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};

#[cfg(not(target_os = "macos"))]
fn executable() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "windows")]
    let base = std::env::var_os("ProgramFiles")
        .map(std::path::PathBuf::from)?
        .join("Tesseract-OCR")
        .join("tesseract.exe");
    #[cfg(not(target_os = "windows"))]
    let base = std::path::PathBuf::from("/usr/bin/tesseract");
    (base.is_absolute() && base.is_file()).then_some(base)
}

pub fn engine() -> Option<&'static str> {
    #[cfg(target_os = "macos")]
    {
        Some("Apple Vision")
    }
    #[cfg(not(target_os = "macos"))]
    {
        executable().map(|_| "Tesseract")
    }
}

#[cfg(not(target_os = "macos"))]
fn run(image: &str) -> Result<Value> {
    use base64::prelude::{BASE64_STANDARD, Engine as _};
    use std::{
        io::{Read, Seek, Write},
        process::{Command, Stdio},
        time::Duration,
    };
    use wait_timeout::ChildExt;
    let exe = executable().context("未在系统程序目录找到 Tesseract")?;
    let bytes = BASE64_STANDARD.decode(image)?;
    ensure!(bytes.starts_with(&[255, 216, 255]), "仅支持 JPEG 页面");
    let mut input = tempfile::tempfile()?;
    input.write_all(&bytes)?;
    input.rewind()?;
    let mut output = tempfile::tempfile()?;
    let mut cmd = Command::new(exe);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .args(["stdin", "stdout", "-l", "eng"])
        .env("OMP_THREAD_LIMIT", "2")
        .stdin(input)
        .stdout(output.try_clone()?)
        .stderr(Stdio::null())
        .spawn()?;
    let Some(status) = child.wait_timeout(Duration::from_secs(60))? else {
        let _ = child.kill();
        let _ = child.wait();
        anyhow::bail!("识别超时")
    };
    ensure!(status.success(), "识别失败，请检查 Tesseract 和 eng 语言包");
    output.rewind()?;
    let mut text = String::new();
    output.take(128 * 1024 + 1).read_to_string(&mut text)?;
    Ok(json!({"text":text,"engine":"Tesseract"}))
}

pub fn recognize(image: &str) -> Result<Value> {
    ensure!(
        image.len() <= 6 * 1024 * 1024 && image.starts_with("/9j/"),
        "需要 6 MiB 以内的 JPEG 编码数据"
    );
    #[cfg(target_os = "macos")]
    let value = crate::ai::apple(&json!({"op":"recognize","image":image}))?;
    #[cfg(not(target_os = "macos"))]
    let value = run(image)?;
    let text = value["text"].as_str().context("识别结果格式错误")?;
    ensure!(text.len() <= 128 * 1024, "单页识别文字过长");
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_non_images_and_oversized_inputs_before_tool_invocation() {
        assert!(recognize("../path").is_err());
        assert!(recognize(&format!("/9j/{}", "X".repeat(6 * 1024 * 1024))).is_err());
    }
}
