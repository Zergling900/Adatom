//! Minimal synthetic snapshot matching only the Zotero columns consumed by Adatom.
use adatom_store::{Edit, Store, digest};
use anyhow::Result;
use rusqlite::Connection;
use serde_json::json;
use std::{
    fs,
    path::{Path, PathBuf},
};

const V1: &[u8] = b"%PDF-1.4\nversion one\nstartxref\n20\n%%EOF";
const V2: &[u8] = b"%PDF-1.4\nversion two\nstartxref\n20\n%%EOF";

fn fixture(root: &Path) -> Result<PathBuf> {
    fs::create_dir_all(root.join("storage/ATT00001"))?;
    let db = Connection::open(root.join("zotero.sqlite"))?;
    db.execute_batch(r#"
        CREATE TABLE libraries(libraryID INTEGER,type TEXT);
        CREATE TABLE items(itemID INTEGER, key TEXT, itemTypeID INTEGER,libraryID INTEGER,dateAdded TEXT);
        CREATE TABLE itemTypes(itemTypeID INTEGER,typeName TEXT);
        CREATE TABLE deletedItems(itemID INTEGER);
        CREATE TABLE fields(fieldID INTEGER,fieldName TEXT);
        CREATE TABLE itemData(itemID INTEGER,fieldID INTEGER,valueID INTEGER);
        CREATE TABLE itemDataValues(valueID INTEGER,value TEXT);
        CREATE TABLE itemCreators(itemID INTEGER,creatorID INTEGER,creatorTypeID INTEGER,orderIndex INTEGER);
        CREATE TABLE creators(creatorID INTEGER,firstName TEXT,lastName TEXT,fieldMode INTEGER);
        CREATE TABLE creatorTypes(creatorTypeID INTEGER,creatorType TEXT);
        CREATE TABLE itemTags(itemID INTEGER,tagID INTEGER);
        CREATE TABLE tags(tagID INTEGER,name TEXT);
        CREATE TABLE collections(collectionID INTEGER,collectionName TEXT,parentCollectionID INTEGER);
        CREATE TABLE collectionItems(collectionID INTEGER,itemID INTEGER);
        CREATE TABLE deletedCollections(collectionID INTEGER);
        CREATE TABLE itemAttachments(itemID INTEGER,parentItemID INTEGER,path TEXT,linkMode INTEGER,contentType TEXT);
        CREATE TABLE itemNotes(itemID INTEGER,parentItemID INTEGER,note TEXT);
        CREATE TABLE itemAnnotations(itemID INTEGER,parentItemID INTEGER,type INTEGER,text TEXT,comment TEXT,color TEXT,position TEXT);
        INSERT INTO libraries VALUES(1,'user'),(2,'group');
        INSERT INTO itemTypes VALUES(1,'journalArticle'),(2,'attachment'),(3,'note'),(4,'annotation');
        INSERT INTO items VALUES
          (1,'PAPER001',1,1,'2024-01-01'),(2,'ATT00001',2,1,''),(3,'NOTE0001',3,1,''),(4,'MARK0001',4,1,''),
          (5,'GROUP001',1,2,''),(6,'TRASH001',1,1,''),(7,'LINK0001',2,1,'');
        INSERT INTO deletedItems VALUES(6);
        INSERT INTO fields VALUES(1,'title'),(2,'DOI'),(3,'date'),(4,'citationKey');
        INSERT INTO itemData VALUES(1,1,1),(1,2,2),(1,3,3),(1,4,4);
        INSERT INTO itemDataValues VALUES(1,'W(110) sample'),(2,'https://doi.org/10.1234/Example'),(3,'2024-02-01'),(4,'Demo:2024');
        INSERT INTO itemCreators VALUES(1,1,1,0);
        INSERT INTO creators VALUES(1,'Alex','Example',0);
        INSERT INTO creatorTypes VALUES(1,'author');
        INSERT INTO collections VALUES(1,'Science',NULL),(2,'Surface',1);
        INSERT INTO collectionItems VALUES(2,1);
        INSERT INTO itemTags VALUES(1,1);
        INSERT INTO tags VALUES(1,'model');
        INSERT INTO itemAttachments VALUES(2,1,'storage:demo.pdf',0,'application/pdf'),(7,1,'outside.pdf',2,'application/pdf');
        INSERT INTO itemNotes VALUES(3,1,'<p>hello &amp; stay</p>');
        INSERT INTO itemAnnotations VALUES(4,2,1,'phrase','example','#abcdef','{"pageIndex":1,"rects":[[10,10,40,30]]}');
    "#)?;
    Ok(root.join("storage/ATT00001/demo.pdf"))
}

#[test]
fn placeholder_repair_is_idempotent_and_new_bytes_keep_old_anchors() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let z = tmp.path().join("fixture");
    let file = fixture(&z)?;
    let original = fs::read(z.join("zotero.sqlite"))?;
    let mut store = Store::open(tmp.path().join("adatom"))?;
    let report = store.import_zotero(&z)?;
    assert_eq!(
        (
            report.papers,
            report.notes,
            report.marks,
            report.missing,
            report.unsupported
        ),
        (1, 1, 1, 1, 1)
    );
    let item = store
        .heads()?
        .into_iter()
        .find(|r| r.data["kind"] == "paper")
        .unwrap();
    assert_eq!(item.data["authors"], json!(["Example, Alex"]));
    assert_eq!(item.data["tags"], json!(["model"]));
    assert_eq!(item.data["collections"], json!(["Science / Surface"]));
    assert_eq!(item.data["doi"], "10.1234/example");
    assert_eq!(item.data["citeKey"], "Demo:2024");
    assert_eq!(item.data["files"][0]["hash"], "");
    let mut data = item.data;
    data["title"] = json!("my edit");
    store.edit(vec![Edit {
        doc: item.doc.clone(),
        parents: vec![item.rev.clone()],
        data,
    }])?;
    assert!(
        store
            .repair_source(&item.doc, &item.rev, "zotero:ATT00001", "manual.pdf", V1)
            .is_err()
    );
    fs::write(&file, V1)?;
    assert_eq!(store.import_zotero(&z)?.repaired, 1);
    let current = store
        .heads()?
        .into_iter()
        .find(|r| r.data["kind"] == "paper")
        .unwrap();
    let mark = store
        .heads()?
        .into_iter()
        .find(|r| r.data["kind"] == "mark")
        .unwrap();
    assert_eq!(mark.data["attachment"], "zotero:ATT00001");
    assert_eq!(mark.data["hash"], digest(V1));
    assert_eq!(current.data["title"], "my edit");
    assert_eq!(current.data["files"][0]["hash"], digest(V1));
    fs::write(&file, V2)?;
    assert_eq!(store.import_zotero(&z)?.changed_files, 1);
    let newest = store
        .heads()?
        .into_iter()
        .find(|r| r.data["kind"] == "paper")
        .unwrap();
    assert!(
        store
            .heads()?
            .iter()
            .any(|r| r.doc == mark.doc && r.data["hash"] == digest(V1))
    );
    assert_eq!(newest.data["files"][0]["previousHash"], digest(V1));
    assert_eq!(newest.data["files"][0]["hash"], digest(V2));
    assert_eq!(newest.data["files"][1]["hash"], digest(V1));
    assert_eq!(store.read_pdf(&digest(V1))?, V1);
    assert_eq!(store.read_pdf(&digest(V2))?, V2);
    let count = store.history(&item.doc)?.len();
    let repeat = store.import_zotero(&z)?;
    assert_eq!(
        (
            repeat.papers,
            repeat.notes,
            repeat.marks,
            repeat.changed_files
        ),
        (0, 0, 0, 0)
    );
    assert_eq!(store.history(&item.doc)?.len(), count);
    assert_eq!(fs::read(z.join("zotero.sqlite"))?, original);
    assert_eq!(fs::read(&file)?, V2);
    Ok(())
}

#[test]
fn choose_missing_copy_does_not_change_zotero_or_move_existing_copy() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let z = tmp.path().join("z");
    let file = fixture(&z)?;
    let mut store = Store::open(tmp.path().join("a"))?;
    fs::write(z.join("zotero.sqlite-wal"), b"busy")?;
    assert!(store.import_zotero(&z).is_err());
    assert!(store.heads()?.is_empty());
    fs::remove_file(z.join("zotero.sqlite-wal"))?;
    store.import_zotero(&z)?;
    let head = store
        .heads()?
        .into_iter()
        .find(|r| r.data["kind"] == "paper")
        .unwrap();
    let source = "zotero:ATT00001";
    assert!(
        store
            .repair_source(&head.doc, &head.rev, source, "bad.pdf", b"not pdf")
            .is_err()
    );
    store.repair_source(&head.doc, &head.rev, source, "manual.pdf", V1)?;
    let current = store
        .heads()?
        .into_iter()
        .find(|r| r.data["kind"] == "paper")
        .unwrap();
    assert_eq!(current.data["files"][0]["relinked"], true);
    assert!(
        store
            .heads()?
            .iter()
            .any(|r| r.data["kind"] == "mark" && r.data["hash"] == digest(V1))
    );
    assert!(
        store
            .repair_source(&head.doc, &current.rev, source, "oops.pdf", V2)
            .is_err()
    );
    assert_eq!(store.read_pdf(&digest(V1))?, V1);
    assert!(!file.exists());
    Ok(())
}
