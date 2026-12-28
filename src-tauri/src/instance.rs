//! One desktop writer per local profile. OS file locks expire on process death.
//! A second launch can only request a window raise, never forward arguments.
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    fs::{self, File, TryLockError},
    io::{self, Write},
    path::Path,
    sync::Mutex,
};
use tauri::{AppHandle, Manager};

struct Instance {
    _watch: RecommendedWatcher,
    _lock: File,
}

fn claim(base: &Path, wake: impl Fn() + Send + 'static) -> io::Result<Option<Instance>> {
    let dir = base.join(".desktop-instance");
    fs::create_dir_all(&dir)?;
    let dir = dir.canonicalize()?;
    let request = dir.join("raise");
    let lock = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("owner.lock"))?;
    match lock.try_lock() {
        Err(TryLockError::WouldBlock) => {
            // Publish one bounded edge, replacing stale requests atomically.
            let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
            write!(tmp, "{}", std::process::id())?;
            tmp.persist(request).map_err(|e| e.error)?;
            return Ok(None);
        }
        Err(TryLockError::Error(e)) => return Err(e),
        Ok(()) => {}
    }
    let mut seen = fs::metadata(&request).and_then(|m| m.modified()).ok();
    let mut watch = notify::recommended_watcher(move |event: notify::Result<Event>| {
        let Ok(event) = event else { return };
        if event.kind.is_access() {
            return;
        }
        let Ok(stamp) = fs::metadata(&request).and_then(|m| m.modified()) else {
            return;
        };
        if seen != Some(stamp) {
            seen = Some(stamp);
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
        assert!(claim(&profile, || {}).unwrap().is_none());
        rx.recv_timeout(Duration::from_secs(8))
            .expect("missing native wake event");
        drop(first);
        assert!(claim(&profile, || {}).unwrap().is_some());
        drop(other);
    }
}
