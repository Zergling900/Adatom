use adatom_store::{Edit, Store, digest};
use serde_json::json;
use std::fs;
use tempfile::tempdir;
const PDF: &[u8] = b"%PDF-1.4\nsecret content\nstartxref\n33\n%%EOF";
fn update(r: &adatom_store::Revision, text: &str) -> Edit {
    let mut data = r.data.clone();
    data["text"] = json!(text);
    Edit {
        doc: r.doc.clone(),
        parents: vec![r.rev.clone()],
        data,
    }
}
#[test]
fn encrypted_round_trip_on_demand_and_conflict() {
    let dir = tempdir().unwrap();
    let shared = dir.path().join("cloud");
    fs::create_dir(&shared).unwrap();
    let mut a = Store::open(dir.path().join("a")).unwrap();
    let mut b = Store::open(dir.path().join("b")).unwrap();
    let doc = a
        .import_pdf(PDF, "demo.pdf", json!({"title":"classified"}), None)
        .unwrap();
    let note = a
        .edit(vec![Edit::new(
            json!({"paper":doc["doc"],"kind":"note","text":"before"}),
        )])
        .unwrap()
        .remove(0);
    a.link_folder(&shared, None).unwrap();
    let secret = a.sync_key().unwrap();
    assert!(b.link_folder(&shared, Some(&"f".repeat(64))).is_err());
    b.link_folder(&shared, Some(&secret)).unwrap();
    let s = a.sync_once().unwrap();
    assert_eq!(s.published, 2);
    assert_eq!(s.uploaded, 1);
    for entry in fs::read_dir(shared.join("Adatom-v1/changes")).unwrap() {
        let bytes = fs::read(entry.unwrap().path()).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("classified"));
    }
    assert_eq!(b.sync_once().unwrap().imported, 2);
    let h = digest(PDF);
    assert!(b.read_pdf(&h).is_err());
    b.pin(&h, true).unwrap();
    assert_eq!(b.sync_once().unwrap().downloaded, 1);
    assert_eq!(b.read_pdf(&h).unwrap(), PDF);
    assert_eq!(b.sync_once().unwrap().published, 0);
    a.edit(vec![update(&note, "local A")]).unwrap();
    b.edit(vec![update(&note, "local B")]).unwrap();
    a.sync_once().unwrap();
    assert_eq!(b.sync_once().unwrap().conflicts, 1);
    assert_eq!(a.sync_once().unwrap().conflicts, 1);
    assert_eq!(a.heads().unwrap(), b.heads().unwrap());
    let mut merge = update(&note, "A + B");
    merge.parents = a
        .heads()
        .unwrap()
        .into_iter()
        .filter(|r| r.doc == note.doc)
        .map(|r| r.rev)
        .collect();
    a.edit(vec![merge]).unwrap();
    a.sync_once().unwrap();
    assert_eq!(b.sync_once().unwrap().conflicts, 0);
    assert_eq!(a.heads().unwrap(), b.heads().unwrap());
    assert_eq!(a.history(&note.doc).unwrap().len(), 4);
    b.disconnect().unwrap();
    assert!(b.sync_once().is_err());
    assert_eq!(b.read_pdf(&h).unwrap(), PDF);
}

#[test]
fn defer_missing_parent_and_preserve_outbox_after_corruption() {
    let dir = tempdir().unwrap();
    let cloud = dir.path().join("cloud");
    fs::create_dir(&cloud).unwrap();
    let mut a = Store::open(dir.path().join("a")).unwrap();
    let mut b = Store::open(dir.path().join("b")).unwrap();
    let paper = a
        .edit(vec![Edit::new(json!({"kind":"paper","title":"A"}))])
        .unwrap()
        .remove(0);
    a.edit(vec![Edit {
        doc: paper.doc.clone(),
        parents: vec![paper.rev.clone()],
        data: json!({"kind":"paper","title":"B"}),
    }])
    .unwrap();
    a.link_folder(&cloud, None).unwrap();
    a.sync_once().unwrap();
    b.link_folder(&cloud, Some(&a.sync_key().unwrap())).unwrap();
    let path = cloud
        .join("Adatom-v1/changes")
        .join(format!("{}.sealed", paper.rev));
    let tmp = dir.path().join("paused");
    fs::rename(&path, &tmp).unwrap();
    assert_eq!(b.sync_once().unwrap().deferred, 1);
    assert!(b.heads().unwrap().is_empty());
    fs::rename(tmp, &path).unwrap();
    assert_eq!(b.sync_once().unwrap().imported, 2);
    a.edit(vec![Edit::new(json!({"kind":"paper","title":"C"}))])
        .unwrap();
    fs::write(path, b"corruption").unwrap();
    assert!(a.sync_once().is_err());
    assert_eq!(a.snapshot().unwrap()["pending"], 1);
    assert_eq!(b.heads().unwrap()[0].data["title"], "B");
}

#[test]
fn incomplete_parts_do_not_block_edits_and_cache_release_requires_verified_remote() {
    let dir = tempdir().unwrap();
    let shared = dir.path().join("shared");
    fs::create_dir(&shared).unwrap();
    let mut a = Store::open(dir.path().join("a")).unwrap();
    let mut b = Store::open(dir.path().join("b")).unwrap();
    let mut data = b"%PDF-1.7\n".to_vec();
    data.resize(4 * 1024 * 1024 + 19, b'0');
    data.extend_from_slice(b"\nstartxref\n33\n%%EOF");
    let hash = digest(&data);
    let paper = a
        .import_pdf(&data, "multi.pdf", json!({"title":"source"}), None)
        .unwrap();
    a.link_folder(&shared, None).unwrap();
    b.link_folder(&shared, Some(&a.sync_key().unwrap()))
        .unwrap();
    assert_eq!(a.sync_once().unwrap().uploaded, 1);
    assert!(a.release_download(&hash).is_err());
    assert_eq!(a.read_pdf(&hash).unwrap().len(), data.len());
    let part = shared.join("Adatom-v1/pdf").join(&hash).join("1.part");
    let bytes = fs::read(&part).unwrap();
    fs::remove_file(&part).unwrap();
    assert_eq!(b.sync_once().unwrap().imported, 1);
    b.pin(&hash, true).unwrap();
    b.edit(vec![Edit::new(
        json!({"paper":paper["doc"],"kind":"note","text":"offline note"}),
    )])
    .unwrap();
    let pending = b.sync_once().unwrap();
    assert_eq!(
        (pending.published, pending.pending_files, pending.pending),
        (1, 1, 0)
    );
    assert!(pending.file_issue.is_some());
    assert!(b.read_pdf(&hash).is_err());
    // An incomplete upload can be retried without rewriting valid parts.
    let first = part.with_file_name("0.part");
    let fingerprint = digest(&fs::read(&first).unwrap());
    let retry = a.sync_once().unwrap();
    assert_eq!((retry.imported, retry.uploaded), (1, 1));
    assert_eq!(fingerprint, digest(&fs::read(&first).unwrap()));
    assert_eq!(b.sync_once().unwrap().downloaded, 1);
    assert_eq!(b.snapshot().unwrap()["downloaded"], json!([hash]));
    b.index_text(&hash, &["local searchable text".to_owned()])
        .unwrap();
    assert!(b.release_download(&hash).is_err());
    b.pin(&hash, false).unwrap();
    fs::write(&part, b"bad bytes").unwrap();
    assert!(b.release_download(&hash).is_err());
    assert!(b.read_pdf(&hash).is_ok());
    fs::write(&part, bytes).unwrap();
    let paper = b
        .heads()
        .unwrap()
        .into_iter()
        .find(|r| r.data["kind"] == "paper")
        .unwrap();
    let mut changed = paper.data.clone();
    changed["title"] = json!("changed locally");
    b.edit(vec![Edit {
        doc: paper.doc,
        parents: vec![paper.rev],
        data: changed,
    }])
    .unwrap();
    assert!(b.release_download(&hash).is_err());
    b.sync_once().unwrap();
    b.release_download(&hash).unwrap();
    assert!(b.read_pdf(&hash).is_err());
    assert_eq!(b.snapshot().unwrap()["downloaded"], json!([]));
    assert_eq!(b.snapshot().unwrap()["indexed"], json!([hash]));
    b.download_pdf(&hash).unwrap();
    assert_eq!(b.read_pdf(&hash).unwrap(), data);
    b.import_pdf(&data, "local.pdf", json!({}), None).unwrap();
    assert!(b.release_download(&hash).is_err());
}

#[test]
fn delete_then_restore_survives_multiple_sync_rounds() {
    let dir = tempdir().unwrap();
    let cloud = dir.path().join("mirror");
    fs::create_dir(&cloud).unwrap();
    let mut a = Store::open(dir.path().join("a")).unwrap();
    let mut b = Store::open(dir.path().join("b")).unwrap();
    a.import_pdf(PDF, "test.pdf", json!({"title":"Test"}), None)
        .unwrap();
    a.link_folder(&cloud, None).unwrap();
    b.link_folder(&cloud, Some(&a.sync_key().unwrap())).unwrap();
    for deleted in [true, false] {
        a.sync_once().unwrap();
        b.sync_once().unwrap();
        let paper = b.heads().unwrap().remove(0);
        let mut next = paper.data;
        next["deleted"] = json!(deleted);
        b.edit(vec![Edit {
            doc: paper.doc,
            parents: vec![paper.rev],
            data: next,
        }])
        .unwrap();
        b.sync_once().unwrap();
        assert_eq!(a.sync_once().unwrap().imported, 1);
        assert_eq!(a.sync_once().unwrap().imported, 0);
        assert_eq!(a.heads().unwrap(), b.heads().unwrap());
        assert_eq!(a.heads().unwrap()[0].data["deleted"], deleted);
    }
    b.download_pdf(&digest(PDF)).unwrap();
    assert_eq!(b.read_pdf(&digest(PDF)).unwrap(), PDF);
}

#[test]
fn damaged_upload_does_not_hold_back_notes_and_can_recover() {
    let tmp = tempdir().unwrap();
    let shared = tmp.path().join("shared");
    fs::create_dir(&shared).unwrap();
    let source = tmp.path().join("a");
    let mut a = Store::open(&source).unwrap();
    let mut b = Store::open(tmp.path().join("b")).unwrap();
    let doc = a
        .import_pdf(PDF, "demo.pdf", json!({"title":"Private"}), None)
        .unwrap();
    a.edit(vec![Edit::new(
        json!({"kind":"note","paper":doc["doc"],"text":"independent note"}),
    )])
    .unwrap();
    a.link_folder(&shared, None).unwrap();
    b.link_folder(&shared, Some(&a.sync_key().unwrap()))
        .unwrap();
    let hash = digest(PDF);
    let path = source
        .join("objects")
        .join(&hash[..2])
        .join(format!("{hash}.pdf"));
    fs::write(&path, b"broken").unwrap();
    let failed = a.sync_once().unwrap();
    assert_eq!(
        (failed.published, failed.pending_files, failed.pending),
        (2, 1, 0)
    );
    assert!(failed.file_issue.unwrap().contains("上传"));
    assert_eq!(b.sync_once().unwrap().imported, 2);
    b.pin(&hash, true).unwrap();
    assert_eq!(b.sync_once().unwrap().pending_files, 1);
    fs::write(&path, PDF).unwrap();
    assert_eq!(a.sync_once().unwrap().uploaded, 1);
    assert_eq!(b.sync_once().unwrap().downloaded, 1);
    assert_eq!(b.read_pdf(&hash).unwrap(), PDF);
    assert_eq!(a.heads().unwrap(), b.heads().unwrap());
}

// Emulate two independent desktop client mirrors. Real cloud accounts,
// networking and OAuth never enter this contract test.
#[test]
fn two_independent_mirrors_survive_partial_arrival_and_local_unmount() {
    fn replicate(a: &std::path::Path, b: &std::path::Path) {
        fs::create_dir_all(b).unwrap();
        for file in fs::read_dir(a).unwrap() {
            let file = file.unwrap();
            let to = b.join(file.file_name());
            if file.file_type().unwrap().is_dir() {
                replicate(&file.path(), &to);
            } else if !to.exists() {
                fs::copy(file.path(), to).unwrap();
            }
        }
    }
    let tmp = tempdir().unwrap();
    let x = tmp.path().join("本机 甲");
    let y = tmp.path().join("本机 乙");
    fs::create_dir(&x).unwrap();
    let mut a = Store::open(tmp.path().join("a")).unwrap();
    let mut b = Store::open(tmp.path().join("b")).unwrap();
    let hash = digest(PDF);
    let doc = a
        .import_pdf(PDF, "demo.pdf", json!({"title":"Initial"}), None)
        .unwrap();
    a.link_folder(&x, None).unwrap();
    let key = a.sync_key().unwrap();
    a.sync_once().unwrap();
    replicate(&x, &y);
    let part = std::path::Path::new("Adatom-v1/pdf")
        .join(&hash)
        .join("0.part");
    fs::remove_file(y.join(&part)).unwrap();
    b.link_folder(&y, Some(&key)).unwrap();
    assert_eq!(b.sync_once().unwrap().imported, 1);
    assert!(b.download_pdf(&hash).is_err());
    b.pin(&hash, true).unwrap();
    let offline = tmp.path().join("unmounted");
    fs::rename(&y, &offline).unwrap();
    b.edit(vec![Edit::new(
        json!({"kind":"note","paper":doc["doc"],"text":"Second device"}),
    )])
    .unwrap();
    assert!(b.sync_once().is_err());
    assert!(!y.exists());
    assert_eq!(b.snapshot().unwrap()["pending"], 1);
    fs::rename(&offline, &y).unwrap();
    replicate(&x, &y);
    let recovered = b.sync_once().unwrap();
    assert_eq!((recovered.published, recovered.downloaded), (1, 1));
    replicate(&y, &x);
    assert_eq!(a.sync_once().unwrap().imported, 1);
    assert_eq!(a.heads().unwrap(), b.heads().unwrap());
    assert_eq!(b.read_pdf(&hash).unwrap(), PDF);
    b.disconnect().unwrap();
    assert!(b.sync_once().is_err());
    assert_eq!(b.read_pdf(&hash).unwrap(), PDF);
}
