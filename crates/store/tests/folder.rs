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
