//! Space for copies and archive pins is estimated before writing bulk data.
//! A concurrent writer can still fill a volume. Publishing remains atomic.
use super::*;
use crate::objects::valid_hash;

const MIB: u64 = 1024 * 1024;
const RESERVE: u64 = 16 * MIB;

#[cfg(unix)]
fn available(path: &Path) -> Result<u64> {
    let fs = rustix::fs::statvfs(path)?;
    Ok(fs.f_bavail.saturating_mul(if fs.f_frsize == 0 {
        fs.f_bsize
    } else {
        fs.f_frsize
    }))
}

#[cfg(windows)]
fn available(path: &Path) -> Result<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut bytes = 0u64;
    // SAFETY: name is NUL-terminated, bytes is writable, and the last
    // two optional output parameters are unused.
    if unsafe {
        GetDiskFreeSpaceExW(
            name.as_ptr(),
            &mut bytes,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    } == 0
    {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(bytes)
}

fn require(free: u64, bytes: u64) -> Result<()> {
    let needed = bytes.checked_add(RESERVE).context("所需空间超出范围")?;
    ensure!(
        free >= needed,
        "目标存储空间不足。至少需要 {} MiB（含 {} MiB 余量），当前可用 {} MiB",
        needed.div_ceil(MIB),
        RESERVE / MIB,
        free / MIB
    );
    Ok(())
}

pub(super) fn check(path: &Path, bytes: u64) -> Result<()> {
    let free = available(path).context("无法检查目标存储可用空间")?;
    require(free, bytes)?;
    let mut probe = tempfile::Builder::new()
        .prefix(".adatom-write-")
        .tempfile_in(path)
        .context("目标目录不可写")?;
    std::io::Write::write_all(&mut probe, b"Adatom")?;
    probe.as_file().sync_all()?;
    probe.close()?;
    Ok(())
}

impl Store {
    pub(super) fn check_backup_space(&self, parent: &Path) -> Result<()> {
        let file = self.root.join("library.sqlite3");
        // Include a second database copy for the VACUUM of the private backup.
        let mut need = fs::metadata(file)?.len().saturating_mul(2);
        for hash in self.hashes(true)? {
            let path = self.object(&hash);
            if path.try_exists()? {
                need = need.saturating_add(fs::symlink_metadata(path)?.len().saturating_add(4096));
            }
        }
        check(parent, need)
    }

    pub fn check_archive_space(&self) -> Result<u64> {
        // Estimate unique still-absent objects using record sizes. Unknown
        // lengths are checked individually again before downloading.
        let mut stmt=self.db.prepare(
            "SELECT json_extract(f.value,'$.hash'),max(coalesce(json_extract(f.value,'$.size'),0))
             FROM current_docs d, json_each(d.data,'$.files') f
             WHERE json_extract(d.data,'$.kind')='paper' AND json_extract(f.value,'$.hash')!='' GROUP BY 1"
        )?;
        let mut need = 0u64;
        for row in stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))? {
            let (hash, bytes) = row?;
            let bytes = u64::try_from(bytes).context("附件大小异常")?;
            ensure!(valid_hash(&hash) && bytes <= MAX_PDF as u64, "附件信息有误");
            if !self.object(&hash).try_exists()? {
                need = need.saturating_add(bytes.saturating_add(4096));
            }
        }
        check(&self.root, need)?;
        Ok(need)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn low_space_overflow_and_missing_disk_fail_closed() {
        assert!(require(RESERVE - 1, 0).is_err());
        assert!(require(RESERVE + 16, 17).is_err());
        assert!(require(u64::MAX, u64::MAX).is_err());
        assert!(require(RESERVE + 16, 16).is_ok());
        let tmp = tempfile::tempdir().unwrap();
        check(tmp.path(), 0).unwrap();
        assert!(check(&tmp.path().join("missing"), 1).is_err());
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), 0);
    }
}
