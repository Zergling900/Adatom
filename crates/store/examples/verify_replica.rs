//! Local end-to-end verification. Never joins the user's actual sync directory.
//! Uses a restored snapshot and a fresh device in a private temporary directory.
//! Displays aggregate counts only.
use adatom_store::Store;
use anyhow::{Context, Result, ensure};
use std::{env, fs, path::PathBuf, time::Instant};

fn main() -> Result<()> {
    let backup = PathBuf::from(env::args_os().nth(1).context("请提供 Adatom 备份目录")?);
    let sandbox = tempfile::Builder::new()
        .prefix("adatom-replica-")
        .tempdir()?;
    let source = sandbox.path().join("source");
    let target = sandbox.path().join("other-device");
    let folder = sandbox.path().join("offline-transport");
    fs::create_dir(&folder)?;
    let start = Instant::now();
    Store::restore(&backup, &source)?;
    let mut a = Store::open(&source)?;
    let original = a.heads()?;
    let vectors = original
        .iter()
        .filter(|r| r.data["kind"] == "vector")
        .count();
    let hashes = a.snapshot()?["available"].clone();
    let count = hashes.as_array().context("附件缺失")?.len();
    a.link_folder(&folder, None)?;
    let first = a.sync_once()?;
    ensure!(
        first.pending == 0 && first.deferred == 0 && first.pending_files == 0,
        "待提交记录未清空"
    );
    let mut b = Store::open(&target)?;
    b.link_folder(&folder, Some(&a.sync_key()?))?;
    ensure!(
        a.device_id()? != b.device_id()? && a.library_id()? == b.library_id()?,
        "设备身份异常"
    );
    let initial = b.sync_once()?;
    ensure!(
        initial.imported == first.published && initial.downloaded == 0 && b.heads()? == original,
        "第二台设备元数据或向量有差异"
    );
    ensure!(
        b.snapshot()?["available"].as_array().unwrap().is_empty(),
        "意外自动下载原文"
    );
    if env::args_os().nth(2).as_deref() == Some(std::ffi::OsStr::new("--verify-reuse")) {
        ensure!(vectors > 0, "需要已有向量的备份");
        let script =
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../scripts/semantic-check.mjs");
        let status = std::process::Command::new("node")
            .arg(script)
            .arg(&target)
            .arg("--reuse-only")
            .status()?;
        ensure!(status.success(), "新设备无法直接检索已同步向量");
    }
    for hash in hashes.as_array().unwrap() {
        b.pin(hash.as_str().context("无效附件")?, true)?;
    }
    let pinned = b.sync_once()?;
    ensure!(
        pinned.downloaded == count
            && pinned.pending_files == 0
            && b.snapshot()?["available"] == hashes,
        "固定副本不完整"
    );
    for hash in hashes.as_array().unwrap() {
        let h = hash.as_str().context("无效附件")?;
        ensure!(a.read_pdf(h)? == b.read_pdf(h)?, "跨设备副本不一致");
    }
    let repeated = b.sync_once()?;
    ensure!(
        repeated.imported + repeated.published + repeated.uploaded + repeated.downloaded == 0
            && repeated.pending_files == 0,
        "重复交换非幂等"
    );
    b.disconnect()?;
    drop(b);
    let offline = Store::open(target)?;
    ensure!(
        offline.heads()? == original && offline.snapshot()?["available"] == hashes,
        "离线重启失败"
    );
    println!(
        "revisions={} heads={} vectors={} files={} repeat_transfers=0 elapsed={:.2}s",
        initial.imported,
        original.len(),
        vectors,
        count,
        start.elapsed().as_secs_f32()
    );
    Ok(())
}
