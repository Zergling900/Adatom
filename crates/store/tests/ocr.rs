use adatom_store::{Recognition, Store, digest};
use rusqlite::Connection;
use serde_json::json;
use tempfile::tempdir;

const PDF: &[u8] = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\nstartxref\n33\n%%EOF";

#[test]
fn derived_search_never_replaces_source_text_or_changes_records() {
    let tmp = tempdir().unwrap();
    let mut db = Store::open(tmp.path().join("live")).unwrap();
    db.import_pdf(PDF, "demo.pdf", json!({"title":"Sample"}), None)
        .unwrap();
    let hash = digest(PDF);
    let source = vec!["Original".to_owned(), String::new(), String::new()];
    db.index_text(&hash, &source).unwrap();
    assert_eq!(
        db.ocr_queue().unwrap(),
        vec![(hash.clone(), 2), (hash.clone(), 3)]
    );
    let mut item = Recognition {
        hash: hash.clone(),
        page: 1,
        engine: "Apple Vision".to_owned(),
        text: "Tungsten 缺陷".to_owned(),
    };
    assert!(db.save_recognition(&item).is_err());
    item.page = 2;
    db.save_recognition(&item).unwrap();
    assert!(db.save_recognition(&item).is_err());
    item.text.clear();
    item.page = 3;
    db.save_recognition(&item).unwrap();
    assert!(db.ocr_queue().unwrap().is_empty());
    assert_eq!(db.snapshot().unwrap()["pending"], 1);
    for search in ["tung", "缺陷"] {
        let hit = &db.search(search).unwrap()[0];
        assert_eq!(hit["page"], 2);
        assert_eq!(hit["ocr"], true);
    }
    db.index_text(&hash, &source).unwrap();
    assert_eq!(db.pages(&hash).unwrap(), source);
    assert_eq!(db.audit().unwrap().ocr_pages, 1);
    assert_eq!(db.audit().unwrap().empty_pages, 1);
    let copy = db.backup(tmp.path()).unwrap();
    let dest = tmp.path().join("restored");
    Store::restore(std::path::Path::new(copy["path"].as_str().unwrap()), &dest).unwrap();
    let mut restored = Store::open(&dest).unwrap();
    assert_eq!(
        restored.ocr_results(&hash).unwrap(),
        db.ocr_results(&hash).unwrap()
    );
    assert!(restored.reset_ocr(&hash, 1).is_err());
    restored.reset_ocr(&hash, 2).unwrap();
    assert!(restored.search("tung").unwrap().is_empty());
    assert_eq!(restored.ocr_queue().unwrap(), vec![(hash.clone(), 2)]);
    db.index_text(&hash, &["Original".into(), "Printed".into()])
        .unwrap();
    assert!(db.ocr_results(&hash).unwrap().is_empty());
    assert!(db.search("tung").unwrap().is_empty());
    assert_eq!(db.pages(&hash).unwrap()[1], "Printed");
    assert_eq!(db.read_pdf(&hash).unwrap(), PDF);
}

#[test]
fn upgrade_v1_is_atomic_including_when_ddl_fails() {
    let tmp = tempdir().unwrap();
    let root = tmp.path();
    let db = Store::open(root).unwrap();
    let id = db.library_id().unwrap();
    drop(db);
    let file = root.join("library.sqlite3");
    let old = Connection::open(&file).unwrap();
    old.execute_batch("PRAGMA user_version=1").unwrap();
    assert!(Store::open(root).is_err());
    assert_eq!(
        old.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        1
    );
    old.execute_batch("DROP TABLE page_ocr").unwrap();
    let db = Store::open(root).unwrap();
    assert_eq!(db.library_id().unwrap(), id);
    assert_eq!(
        old.query_row("PRAGMA user_version", [], |r| r.get::<_, u32>(0))
            .unwrap(),
        2
    );
    assert!(db.ocr_queue().unwrap().is_empty());
}
