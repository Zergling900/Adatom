//! One local bookmark per library. No project bytes, permissions for model
//! calls, previous IPC handles or user-supplied absolute paths cross the IPC.
use super::{Library, Workspace, inspect, read_file};
use adatom_store::digest;
use anyhow::{Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Bookmark {
    path: PathBuf,
    identity: String,
}
pub(super) fn key(root: &Path) -> String {
    digest(root.as_os_str().as_encoded_bytes())
}
pub(super) fn file(lib: &Library) -> Result<PathBuf> {
    let device = lib.lock()?.device_id()?;
    Ok(lib
        .base
        .join(format!("recent-project-{}.json", digest(device.as_bytes()))))
}
pub(super) fn identity(root: &Path) -> Result<String> {
    let meta = fs::symlink_metadata(root)?;
    ensure!(meta.is_dir() && super::ordinary(&meta), "原目录已变更");
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(format!(
            "{}:{}:{:?}",
            meta.dev(),
            meta.ino(),
            meta.created().ok()
        ))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Ok(format!(
            "{}:{}",
            meta.creation_time(),
            meta.file_attributes() & 0x400
        ))
    }
}
pub(super) fn save(path: &Path, project: &Workspace) -> Result<()> {
    project.verify()?;
    let data = Bookmark {
        path: project.root.clone(),
        identity: identity(&project.root)?,
    };
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().expect("internal bookmark path"))?;
    temp.write_all(&serde_json::to_vec(&data)?)?;
    temp.as_file().sync_all()?;
    temp.persist(path)?;
    Ok(())
}
pub(super) fn recover(path: &Path, expected: &str) -> Result<Option<Workspace>> {
    if inspect(path)?.is_none() {
        return Ok(None);
    }
    let (raw, _) = read_file(path, 65536)?;
    let bookmark: Bookmark = serde_json::from_slice(&raw)?;
    ensure!(
        bookmark.path.is_absolute() && key(&bookmark.path) == expected,
        "项目与当前文献库不匹配"
    );
    let project = Workspace::open(&bookmark.path)?;
    ensure!(
        project.root == bookmark.path && identity(&project.root)? == bookmark.identity,
        "项目已移动或更换，请重新选择"
    );
    Ok(Some(project))
}
pub(super) fn forget(path: &Path) -> Result<()> {
    if inspect(path)?.is_some() {
        fs::remove_file(path)?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resume_only_last_selection_and_never_reuse_handle() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let file = temp.path().join("bookmark.json");
        let dir = temp.path().join("writing");
        fs::create_dir(&dir)?;
        let project = Workspace::open(&dir)?;
        let id = key(&project.root);
        assert!(recover(&file, &id)?.is_none());
        save(&file, &project)?;
        fs::write(dir.join("chapter.tex"), "private chapter")?;
        let fresh = recover(&file, &id)?.unwrap();
        assert_eq!(fresh.root, project.root);
        assert_ne!(fresh.id, project.id);
        assert!(!fresh.dirty && !fs::read_to_string(&file)?.contains("private chapter"));
        assert!(recover(&file, "different").is_err());
        fs::rename(&dir, temp.path().join("moved"))?;
        assert!(recover(&file, &id).is_err());
        fs::create_dir(&dir)?;
        assert!(recover(&file, &id).is_err());
        forget(&file)?;
        assert!(recover(&file, &id)?.is_none());
        Ok(())
    }
    #[cfg(unix)]
    #[test]
    fn a_replaced_root_cannot_redirect_a_bookmark() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let file = temp.path().join("bookmark.json");
        let dir = temp.path().join("writing");
        fs::create_dir(&dir)?;
        let project = Workspace::open(&dir)?;
        save(&file, &project)?;
        let moved = temp.path().join("moved");
        fs::rename(&dir, &moved)?;
        std::os::unix::fs::symlink(&moved, &dir)?;
        assert!(recover(&file, &key(&project.root)).is_err());
        Ok(())
    }
}
