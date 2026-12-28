//! Only user-initiated operations on entries in the selected project. The
//! directory listing is metadata-only, including for large cloud files.
use super::{
    Context, Deserialize, Metadata, Path, PathBuf, Result, TEXT, Value, Workspace, digest, ensure,
    inspect, json, kind, read_file, valid_path,
};

#[cfg(test)]
mod tests;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Expected {
    size: u64,
    stamp: String,
    etag: Option<String>,
}

pub(super) fn stamp(meta: &Metadata) -> Option<String> {
    let modified = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Some(format!("{modified}:{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Some(format!("{modified}:{}", meta.creation_time()))
    }
}

fn visible(path: &str) -> bool {
    valid_path(path)
        && path
            .split('/')
            .all(|name| !name.starts_with('~') && !name.ends_with(".app"))
}

impl Workspace {
    fn file_path(&self, path: &str, directory: bool) -> Result<String> {
        ensure!(visible(path), "请选择项目中的普通文件或目录");
        let p = self.resolve(path, false, directory)?;
        ensure!(inspect(&p)?.is_some(), "项目条目已不存在，请刷新文件树");
        #[cfg(windows)]
        let p = dunce::simplified(&p);
        Ok(p.to_str().context("文件路径不能表示为文字")?.to_owned())
    }

    pub(super) fn copy_path(&self, path: &str, directory: bool) -> Result<Value> {
        let address = self.file_path(path, directory)?;
        // On macOS the IPC round trip can outlive a WebKit user gesture. Keep
        // the absolute path native and write it directly to the pasteboard.
        #[cfg(target_os = "macos")]
        {
            use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
            use objc2_foundation::NSString;
            #[cfg(all(feature = "qa-runner", debug_assertions))]
            let board = NSPasteboard::pasteboardWithUniqueName();
            #[cfg(not(all(feature = "qa-runner", debug_assertions)))]
            let board = NSPasteboard::generalPasteboard();
            // SAFETY: AppKit exports this immutable, process-lifetime constant.
            let plain = unsafe { NSPasteboardTypeString };
            let value = NSString::from_str(&address);
            board.clearContents();
            ensure!(board.setString_forType(&value, plain), "无法复制文件路径");
            #[cfg(all(feature = "qa-runner", debug_assertions))]
            {
                let matches = board.stringForType(plain).as_deref() == Some(&value);
                board.clearContents();
                ensure!(matches, "测试剪贴板未能读回路径");
            }
            Ok(Value::Null)
        }
        #[cfg(not(target_os = "macos"))]
        Ok(Value::String(address))
    }

    fn checked_source(&self, path: &str, expected: &Expected) -> Result<PathBuf> {
        ensure!(visible(path), "只能管理项目中的普通文件");
        let p = self.target(path, false)?;
        let changed = "文件已在外部更改，请刷新并核对后再试";
        let m = inspect(&p)?.context(changed)?;
        ensure!(
            m.is_file() && !m.permissions().readonly(),
            "不能修改目录或只读文件"
        );
        ensure!(
            m.len() == expected.size && stamp(&m).as_ref() == Some(&expected.stamp),
            changed
        );
        if let Some(etag) = &expected.etag {
            ensure!(m.len() <= TEXT as u64 && kind(path) == "text", changed);
            let (bytes, current) = read_file(&p, TEXT)?;
            ensure!(
                stamp(&current) == stamp(&m) && digest(&bytes) == *etag,
                changed
            );
        }
        Ok(p)
    }

    pub(super) fn rename(&self, path: &str, name: &str, expected: &Expected) -> Result<Value> {
        ensure!(
            !name.contains('/') && visible(name),
            "只需输入文件名，不能指定目录"
        );
        let prefix = path
            .rsplit_once('/')
            .map_or("", |(dir, _)| &path[..=dir.len()]);
        let relative = format!("{prefix}{name}");
        ensure!(
            path != relative && visible(&relative),
            "请使用有效的新文件名"
        );
        let to = self.target(&relative, false)?;
        let from = self.checked_source(path, expected)?;
        // No check-then-replace: the OS must reject an occupied destination even
        // when a synchronizer creates it between the menu opening and this call.
        rename_exclusive(&from, &to).context("无法重命名，请检查是否重名、目录权限和云盘状态")?;
        Ok(
            json!({"path":relative, "kind":kind(name), "size":expected.size, "stamp":expected.stamp}),
        )
    }

    pub(super) fn trash(
        &self,
        path: &str,
        expected: &Expected,
        send: impl FnOnce(&Path) -> Result<()>,
    ) -> Result<Value> {
        let p = self.checked_source(path, expected)?;
        send(&p).context("无法移入系统回收站，请检查目录权限和所在磁盘是否支持回收")?;
        Ok(Value::Null)
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn rename_exclusive(from: &Path, to: &Path) -> Result<()> {
    use rustix::fs::{CWD, RenameFlags, renameat_with};
    renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE)?;
    Ok(())
}

#[cfg(windows)]
fn rename_exclusive(from: &Path, to: &Path) -> Result<()> {
    use windows::{Win32::Storage::FileSystem::MoveFileW, core::HSTRING};
    // SAFETY: both HSTRINGs own their NUL-terminated buffers for this call.
    // MoveFileW never replaces a pre-existing file.
    unsafe {
        MoveFileW(
            &HSTRING::from(from.as_os_str()),
            &HSTRING::from(to.as_os_str()),
        )?;
    }
    Ok(())
}

// Test WebViews use a disposable, synthetic project only. Never put test
// files in the user's real Trash or permanently delete anything on failure.
#[cfg(all(feature = "qa-runner", debug_assertions))]
pub(super) fn recycle(p: &Path) -> Result<()> {
    rename_exclusive(p, &p.with_file_name(format!(".qa-trash-{}", super::uid())))
}

#[cfg(all(target_os = "macos", not(all(feature = "qa-runner", debug_assertions))))]
pub(super) fn recycle(p: &Path) -> Result<()> {
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let name = NSString::from_str(p.to_str().context("文件路径编码无效")?);
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&NSURL::fileURLWithPath(&name), None)
        .map_err(|_| anyhow::anyhow!("访达无法回收此文件"))
}

#[cfg(all(target_os = "linux", not(all(feature = "qa-runner", debug_assertions))))]
pub(super) fn recycle(p: &Path) -> Result<()> {
    use gio::prelude::FileExt;
    gio::File::for_path(p).trash(gio::Cancellable::NONE)?;
    Ok(())
}

#[cfg(all(windows, not(all(feature = "qa-runner", debug_assertions))))]
pub(super) fn recycle(p: &Path) -> Result<()> {
    use windows::{
        Win32::{
            System::Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
            UI::Shell::{
                BHID_Transfer, FOLDERID_RecycleBinFolder, IShellItem, ITransferSource,
                KF_FLAG_DEFAULT, SHCreateItemFromParsingName, SHGetKnownFolderItem, TSF_NORMAL,
            },
        },
        core::HSTRING,
    };
    let shell_path = dunce::simplified(p).to_str().context("文件路径编码无效")?;
    ensure!(
        !shell_path.starts_with(r"\\?\") && !shell_path.starts_with(r"\\.\"),
        "请用系统资源管理器回收此路径"
    );
    let path = HSTRING::from(shell_path);
    // The shell needs its own COM apartment. RecycleItem refuses unsupported
    // drives, unlike DeleteItem which can fall back to permanent deletion.
    std::thread::Builder::new()
        .spawn(move || -> windows::core::Result<()> {
            // SAFETY: all interfaces are created and dropped in this apartment;
            // the parsing name is an owned, terminated string with no embedded NUL.
            unsafe {
                CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()?;
                let result = (|| {
                    let item: IShellItem = SHCreateItemFromParsingName(&path, None)?;
                    let bin: IShellItem =
                        SHGetKnownFolderItem(&FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, None)?;
                    let source: ITransferSource =
                        item.GetParent()?.BindToHandler(None, &BHID_Transfer)?;
                    source.RecycleItem(&item, &bin, TSF_NORMAL.0 as u32)?;
                    Ok(())
                })();
                CoUninitialize();
                result
            }
        })?
        .join()
        .map_err(|_| anyhow::anyhow!("无法连接系统回收站"))??;
    Ok(())
}
