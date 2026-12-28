use super::*;
use std::fs;

fn snapshot(w: &Workspace, name: &str) -> Result<Expected> {
    let listing = w.list()?;
    let entry = listing["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["path"] == name)
        .unwrap();
    Ok(Expected {
        size: entry["size"].as_u64().unwrap(),
        stamp: entry["stamp"].as_str().unwrap().to_owned(),
        etag: None,
    })
}

#[test]
fn rename_only_within_the_parent_and_never_overwrite() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let w = Workspace::open(tmp.path())?;
    let dir = w.root.join("notes");
    fs::create_dir(&dir)?;
    fs::write(dir.join("first.tex"), b"\xef\xbb\xbfexample\r\n")?;
    fs::write(dir.join("used.tex"), "other")?;
    fs::create_dir(dir.join("directory"))?;
    let path = "notes/first.tex";
    let mut expected = snapshot(&w, path)?;
    expected.etag = Some(w.read(path)?["etag"].as_str().unwrap().to_owned());
    for name in [
        "",
        "../new.tex",
        "outside/a",
        r"..\evil.tex",
        ".env",
        "token.txt",
        "used.tex",
        "directory",
        "first.tex",
        "CON",
        "a.app",
        "~temp",
        "bad:stream",
        "x.",
    ] {
        assert!(w.rename(path, name, &expected).is_err(), "{name}");
    }
    assert_eq!(fs::read_to_string(dir.join("used.tex"))?, "other");
    let new = w.rename(path, "结果 v2.tex", &expected)?;
    assert_eq!(new["path"], "notes/结果 v2.tex");
    assert_eq!(new["kind"], "text");
    assert!(!dir.join("first.tex").exists());
    assert_eq!(
        fs::read(dir.join("结果 v2.tex"))?,
        b"\xef\xbb\xbfexample\r\n"
    );
    Ok(())
}

#[test]
fn case_only_rename_preserves_contents() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let w = Workspace::open(tmp.path())?;
    fs::write(w.root.join("Main.tex"), "body")?;
    w.rename("Main.tex", "main.tex", &snapshot(&w, "Main.tex")?)?;
    assert!(
        w.list()?["entries"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["path"] == "main.tex")
    );
    assert_eq!(fs::read_to_string(w.root.join("main.tex"))?, "body");
    Ok(())
}

#[test]
fn copy_only_existing_project_paths_and_never_mutate_directories() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let w = Workspace::open(tmp.path())?;
    fs::create_dir(w.root.join("drafts"))?;
    let p = w.root.join("drafts/file 1.pdf");
    fs::write(&p, "sample")?;
    #[cfg(windows)]
    let p = dunce::simplified(&p);
    assert_eq!(
        w.file_path("drafts/file 1.pdf", false)?,
        p.to_str().unwrap()
    );
    assert_eq!(
        w.file_path("drafts", true)?,
        p.parent().unwrap().to_str().unwrap()
    );
    for bad in ["/etc/hosts", "../file.txt", "missing", ".git", "drafts"] {
        assert!(w.file_path(bad, false).is_err());
    }
    let d = snapshot(&w, "drafts")?;
    assert!(w.rename("drafts", "new", &d).is_err());
    assert!(w.trash("drafts", &d, |_| panic!("folder")).is_err());
    Ok(())
}

#[test]
fn refuse_stale_actions_and_keep_files_when_recycling_fails() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let w = Workspace::open(tmp.path())?;
    let path = "abstract.md";
    let p = w.root.join(path);
    fs::write(&p, "old")?;
    let stale = snapshot(&w, path)?;
    fs::write(&p, "changed")?;
    assert!(w.rename(path, "new.md", &stale).is_err());
    assert!(w.trash(path, &stale, |_| panic!("stale")).is_err());
    let mut version = snapshot(&w, path)?;
    version.etag = Some(digest(b"another"));
    assert!(w.trash(path, &version, |_| panic!("wrong digest")).is_err());
    version.etag = Some(digest(b"changed"));
    assert!(
        w.trash(path, &version, |_| anyhow::bail!("unsupported drive"))
            .is_err()
    );
    assert_eq!(fs::read_to_string(&p)?, "changed");
    let recycled = w.root.join(".recycled");
    w.trash(path, &version, |file| {
        assert_eq!(file, p);
        rename_exclusive(file, &recycled)
    })?;
    assert!(!p.exists());
    assert_eq!(fs::read_to_string(recycled)?, "changed");
    assert!(w.trash(path, &version, |_| panic!("gone")).is_err());
    Ok(())
}

#[cfg(unix)]
#[test]
fn reject_replaced_files_and_links_even_with_matching_lengths_and_times() -> Result<()> {
    use std::os::unix::fs::symlink;
    let tmp = tempfile::tempdir()?;
    let w = Workspace::open(tmp.path())?;
    let file = w.root.join("a.csv");
    fs::write(&file, "123")?;
    let version = snapshot(&w, "a.csv")?;
    let old = w.root.join("other.csv");
    fs::rename(&file, &old)?;
    fs::write(&file, "456")?;
    fs::File::open(&file)?.set_modified(old.metadata()?.modified()?)?;
    assert!(
        w.trash("a.csv", &version, |_| panic!("replacement"))
            .is_err()
    );
    symlink(&file, w.root.join("alias.csv"))?;
    assert!(w.file_path("alias.csv", false).is_err());
    assert!(
        w.rename("a.csv", "alias.csv", &snapshot(&w, "a.csv")?)
            .is_err()
    );
    let current = snapshot(&w, "a.csv")?;
    fs::hard_link(&file, w.root.join("hard.csv"))?;
    assert!(w.trash("a.csv", &current, |_| panic!("hardlink")).is_err());
    assert_eq!(fs::read_to_string(file)?, "456");
    Ok(())
}
