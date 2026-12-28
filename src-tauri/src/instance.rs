//! One desktop writer per local profile. OS file locks expire on process death.
//! A second launch can only request a window raise, never forward arguments.
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    fs::{self, File, TryLockError},
    io,
    path::Path,
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

struct Instance {
    _watch: RecommendedWatcher,
    _lock: File,
}

fn context(step: &'static str) -> impl Fn(io::Error) -> io::Error {
    move |e| io::Error::new(e.kind(), format!("{step}: {e}"))
}

// On Windows, replacing a previous marker can fail with ERROR_ACCESS_DENIED
// while another handle lacks FILE_SHARE_DELETE. ReadDirectoryChangesW reports
// FILE_ACTION_ADDED even after this fresh, empty marker has gone away.
#[cfg(windows)]
fn signal(dir: &Path) -> io::Result<()> {
    let _edge = tempfile::Builder::new().prefix("wake-").tempfile_in(dir)?;
    Ok(())
}

#[cfg(not(windows))]
fn signal(dir: &Path) -> io::Result<()> {
    use std::io::Write;
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    write!(tmp, "{}", std::process::id())?;
    tmp.persist(dir.join("raise")).map_err(|e| e.error)?;
    Ok(())
}

#[cfg(windows)]
fn filter(_dir: &Path) -> impl FnMut(&Event) -> bool + Send + 'static {
    |event| {
        event.kind.is_create()
            && event.paths.iter().any(|p| {
                p.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("wake-"))
            })
    }
}

#[cfg(not(windows))]
fn filter(dir: &Path) -> impl FnMut(&Event) -> bool + Send + 'static {
    // kqueue may coalesce a create + removal, so keep a single bounded marker.
    let request = dir.join("raise");
    let mut seen = fs::metadata(&request).and_then(|m| m.modified()).ok();
    move |event| {
        if event.kind.is_access() {
            return false;
        }
        let Ok(stamp) = fs::metadata(&request).and_then(|m| m.modified()) else {
            return false;
        };
        if seen == Some(stamp) {
            return false;
        }
        seen = Some(stamp);
        true
    }
}

fn claim(base: &Path, wake: impl Fn() + Send + 'static) -> io::Result<Option<Instance>> {
    let dir = base.join(".desktop-instance");
    fs::create_dir_all(&dir).map_err(context("create activation directory"))?;
    let dir = dir
        .canonicalize()
        .map_err(context("resolve activation directory"))?;
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("owner.lock"))
        .map_err(context("open writer lock"))?;
    match lock.try_lock() {
        Err(TryLockError::WouldBlock) => {
            signal(&dir).map_err(context("signal resident window"))?;
            return Ok(None);
        }
        Err(TryLockError::Error(e)) => return Err(context("acquire writer lock")(e)),
        Ok(()) => {}
    }
    let mut is_wake = filter(&dir);
    let mut watch = notify::recommended_watcher(move |event: notify::Result<Event>| {
        let Ok(event) = event else { return };
        if is_wake(&event) {
            wake();
        }
    })
    .map_err(io::Error::other)?;
    watch
        .watch(&dir, RecursiveMode::NonRecursive)
        .map_err(io::Error::other)?;
    Ok(Some(Instance {
        _watch: watch,
        _lock: lock,
    }))
}

pub fn show(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

pub fn install(app: &AppHandle, base: &Path) -> io::Result<()> {
    let handle = app.clone();
    let Some(instance) = claim(base, move || {
        let h = handle.clone();
        let _ = handle.run_on_main_thread(move || show(&h));
    })?
    else {
        // No database, model client, or user document has been opened yet.
        app.cleanup_before_exit();
        std::process::exit(0)
    };
    app.manage(Mutex::new(instance));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, time::Duration};

    #[test]
    fn secondary_wakes_original_without_opening_another_writer() {
        let root = tempfile::tempdir().unwrap();
        let profile = root.path().join("one");
        let (tx, rx) = mpsc::channel();
        let first = claim(&profile, move || {
            let _ = tx.send(());
        })
        .unwrap()
        .unwrap();
        let other = claim(&root.path().join("two"), || {}).unwrap().unwrap();
        #[cfg(windows)]
        let _open_marker = {
            use std::os::windows::fs::OpenOptionsExt;
            // Hold an old marker open without delete sharing, as a scanner
            // or a previous app copy could. The existing file must survive.
            File::options()
                .write(true)
                .create_new(true)
                .share_mode(0)
                .open(profile.join(".desktop-instance/raise"))
                .unwrap()
        };
        for _ in 0..4 {
            assert!(claim(&profile, || {}).unwrap().is_none());
            rx.recv_timeout(Duration::from_secs(8))
                .expect("missing native wake event");
        }
        drop(first);
        assert!(claim(&profile, || {}).unwrap().is_some());
        drop(other);
    }
}
