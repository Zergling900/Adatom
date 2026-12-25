//! Separate, device-local library roots. No renderer-provided file paths.
//! A switch takes effect on restart; workers cannot spill into a different DB.
use adatom_store::{Store, uid};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
const DEFAULT: &str = "local-v1";
const ACTIVE: &str = "active-library";
fn valid(id: &str) -> bool {
    id == DEFAULT
        || id.strip_prefix("lib-").is_some_and(|s| {
            s.len() == 36
                && s.bytes().enumerate().all(|(i, b)| {
                    if matches!(i, 8 | 13 | 18 | 23) {
                        b == b'-'
                    } else {
                        b.is_ascii_hexdigit()
                    }
                })
        })
}
fn path(base: &Path, id: &str) -> Result<PathBuf> {
    ensure!(valid(id), "无效的资料库标识");
    let root = base.join("libraries").join(id);
    ensure!(
        root.symlink_metadata()?.is_dir()
            && root.join("library.sqlite3").symlink_metadata()?.is_file(),
        "文献库不可用，已保留原目录"
    );
    Ok(root)
}
fn write_setting(base: &Path, name: &str, s: &str) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(base)?;
    tmp.write_all(s.as_bytes())?;
    tmp.as_file().sync_all()?;
    tmp.persist(base.join(name))?;
    #[cfg(unix)]
    fs::File::open(base)?.sync_all()?;
    Ok(())
}
fn validate(name: &str) -> Result<&str> {
    let text = name.trim();
    ensure!(
        !text.is_empty() && text.chars().count() <= 64 && !text.chars().any(char::is_control),
        "请输入 1 到 64 个字符的库名"
    );
    Ok(text)
}
fn label(root: &Path) -> String {
    fs::read_to_string(root.join("label.txt"))
        .ok()
        .and_then(|n| validate(&n).ok().map(str::to_string))
        .unwrap_or_else(|| {
            if root.file_name().is_some_and(|n| n == DEFAULT) {
                "个人文献库".into()
            } else {
                "独立文献库".into()
            }
        })
}
pub fn initialize(base: &Path) -> Result<(PathBuf, Store)> {
    fs::create_dir_all(base.join("libraries"))?;
    let root = if base.join(ACTIVE).try_exists()? {
        let id = fs::read_to_string(base.join(ACTIVE))?;
        path(base, &id).context("上次选择的文献库不可用，未创建替代空库")?
    } else {
        let d = base.join("libraries").join(DEFAULT);
        if d.try_exists()? {
            path(base, DEFAULT)?;
        }
        d
    };
    let store = Store::open(&root)?;
    Ok((root, store))
}
pub fn list(base: &Path, current: &Path) -> Result<Value> {
    let mut profiles = vec![];
    for entry in fs::read_dir(base.join("libraries"))? {
        let entry = entry?;
        let id = entry.file_name().to_string_lossy().into_owned();
        if let Ok(root) = path(base, &id) {
            profiles.push(json!({"id":id,"name":label(&root),"current":root==current}));
        }
    }
    profiles.sort_by_key(|v| (v["current"] != true, v["name"].to_string()));
    Ok(json!(profiles))
}
pub fn make(base: &Path, name: &str, source: Option<&Path>) -> Result<String> {
    build_profile(base, name, |root| {
        if let Some(src) = source {
            Store::restore(src, root)
        } else {
            Store::open(root).map(drop)
        }
    })
}

pub fn from_encrypted(base: &Path, name: &str, source: &Path, pass: String) -> Result<String> {
    build_profile(base, name, |root| {
        Store::restore_encrypted(source, root, pass)
    })
}

fn build_profile(
    base: &Path,
    name: &str,
    load: impl FnOnce(&Path) -> Result<()>,
) -> Result<String> {
    let name = validate(name)?;
    let parent = base.join("libraries");
    let work = tempfile::tempdir_in(&parent)?;
    let root = work.path().join("db");
    load(&root)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?;
    }
    write_setting(&root, "label.txt", name)?;
    let id = format!("lib-{}", uid());
    let dest = parent.join(&id);
    ensure!(!dest.try_exists()?, "库目录已存在");
    fs::rename(root, dest)?;
    Ok(id)
}
pub fn rename(root: &Path, name: &str) -> Result<()> {
    write_setting(root, "label.txt", validate(name)?)
}
pub fn activate(base: &Path, id: &str) -> Result<()> {
    let root = path(base, id)?;
    let _store = Store::open(root)?;
    write_setting(base, ACTIVE, id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn new_and_restored_libraries_remain_isolated() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let base = dir.path();
        let (original, store) = initialize(base)?;
        let initial_id = store.library_id()?;
        store.set_preference("private", "only here")?;
        rename(&original, "Local")?;
        let blank = make(base, "New", None)?;
        let archive = store.backup(&base.join("backups"))?;
        let restored = make(
            base,
            "Restored",
            Some(Path::new(archive["path"].as_str().unwrap())),
        )?;
        assert_eq!(list(base, &original)?.as_array().unwrap().len(), 3);
        activate(base, &restored)?;
        let (_, restored_store) = initialize(base)?;
        assert_eq!(restored_store.library_id()?, initial_id);
        assert_ne!(restored_store.device_id()?, store.device_id()?);
        assert!(restored_store.preference("private")?.is_none());
        activate(base, &blank)?;
        assert_ne!(initialize(base)?.1.library_id()?, initial_id);
        assert!(activate(base, "../../invalid").is_err());
        assert!(make(base, "Bad restore", Some(base)).is_err());
        assert_eq!(list(base, &original)?.as_array().unwrap().len(), 3);
        activate(base, DEFAULT)?;
        assert_eq!(
            initialize(base)?.1.preference("private")?.as_deref(),
            Some("only here")
        );
        Ok(())
    }
}
