use adatom_store::{Edit, Store, digest, uid};
use serde_json::json;
use std::fs;
use tempfile::tempdir;

const PDF: &[u8] = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\nstartxref\n33\n%%EOF";

#[test]
fn reopen_and_recover_after_invalid_transaction() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    let library = db.library_id().unwrap();
    let device = db.device_id().unwrap();
    let paper = Edit::new(json!({"kind":"paper","title":"A"}));
    let id = paper.doc.clone();
    let invalid = Edit::new(json!({"kind":"intent","paper":uid()}));
    assert!(db.edit(vec![paper, invalid]).is_err());
    assert!(db.heads().unwrap().is_empty());
    assert_eq!(db.snapshot().unwrap()["pending"], 0);
    db.edit(vec![
        Edit {
            doc: id.clone(),
            parents: vec![],
            data: json!({"kind":"paper","title":"A"}),
        },
        Edit::new(json!({"kind":"intent","paper":id,"project":"A","page":1})),
        Edit::new(json!({"kind":"intent","paper":id,"project":"B","page":2})),
    ])
    .unwrap();
    drop(db);
    let db = Store::open(dir.path()).unwrap();
    assert_eq!(db.library_id().unwrap(), library);
    assert_eq!(db.device_id().unwrap(), device);
    assert_eq!(db.heads().unwrap().len(), 3);
    assert_eq!(db.snapshot().unwrap()["pending"], 3);
}

#[test]
fn manuscript_chapters_survive_restart_history_and_backup() {
    let dir = tempdir().unwrap();
    let root = dir.path().join("library");
    let mut db = Store::open(&root).unwrap();
    let old = json!({"kind":"manuscript","engine":"pdflatex","project":"Test","title":"Example","template":"article","tex":"Single file","private":true});
    let legacy = db.edit(vec![Edit::new(old.clone())]).unwrap().remove(0);
    let mut project = old.clone();
    project["tex"] = json!("\\input{chapters/结果.tex}");
    project["sources"] = json!({"chapters/结果.tex":"\\section{Results}\nSample.","references.bib":"@misc{Example,title={Demo}}"});
    let edit = |data| Edit {
        doc: legacy.doc.clone(),
        parents: vec![legacy.rev.clone()],
        data,
    };
    for files in [
        json!({"MAIN.TEX":"duplicate"}),
        json!({"a.tex":"one","A.TeX":"two"}),
        json!({"../escape.tex":"outside"}),
        json!({"data/run.csv":"raw"}),
        json!({"token.txt":"example"}),
        json!({"node_modules/one.md":"example"}),
        json!({"a.tex":"one","a.tex/b.tex":"two"}),
        json!({"main.tex/sub.tex":"nested"}),
        json!({"empty.tex":null}),
        json!({"a.tex":"a\0b"}),
    ] {
        let mut bad = project.clone();
        bad["sources"] = files;
        assert!(db.edit(vec![Edit::new(old.clone()), edit(bad)]).is_err());
        assert_eq!(db.heads().unwrap().len(), 1);
        assert_eq!(db.history(&legacy.doc).unwrap().len(), 1);
    }
    db.edit(vec![edit(project.clone())]).unwrap();
    drop(db);
    let db = Store::open(&root).unwrap();
    assert_eq!(db.heads().unwrap()[0].data, project);
    let mut db = db;
    let pdf = db
        .import_pdf(PDF, "sample.pdf", json!({"title":"Test"}), None)
        .unwrap();
    assert_eq!(
        db.import_pdf(PDF, "same.pdf", json!({}), None).unwrap()["doc"],
        pdf["doc"]
    );
    assert_eq!(db.audit().unwrap().missing_sources, 0);
    db.check_archive_space().unwrap();
    let hist = db.history(&legacy.doc).unwrap();
    assert_eq!(hist.len(), 2);
    assert!(hist.iter().any(|r| r.data == old));
    let backup = db.backup(dir.path()).unwrap();
    let dest = dir.path().join("restored");
    Store::restore(
        std::path::Path::new(backup["path"].as_str().unwrap()),
        &dest,
    )
    .unwrap();
    let copy = Store::open(&dest).unwrap();
    assert_eq!(copy.history(&legacy.doc).unwrap(), hist);
    assert_eq!(copy.heads().unwrap(), db.heads().unwrap());
}

#[test]
fn stale_edit_does_not_override_newer_data() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    let r = db
        .edit(vec![Edit::new(json!({"kind":"paper","title":"Initial"}))])
        .unwrap()
        .remove(0);
    let edit = |name: &str| Edit {
        doc: r.doc.clone(),
        parents: vec![r.rev.clone()],
        data: json!({"kind":"paper","title":name}),
    };
    db.edit(vec![edit("new")]).unwrap();
    assert!(db.edit(vec![edit("stale")]).is_err());
    assert_eq!(db.heads().unwrap()[0].data["title"], "new");
    assert_eq!(db.history(&r.doc).unwrap().len(), 2);
}

#[test]
fn object_integrity_dedup_index_and_progress() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    let data = json!({"title":"Test","kind":"paper"});
    assert!(db.import_pdf(b"not pdf", "x", data.clone(), None).is_err());
    assert!(db.heads().unwrap().is_empty());
    let a = db.import_pdf(PDF, "a.pdf", data.clone(), None).unwrap();
    let b = db.import_pdf(PDF, "b.pdf", data, None).unwrap();
    assert_eq!(b["duplicate"], true);
    assert_eq!(a["doc"], b["doc"]);
    assert_eq!(db.heads().unwrap().len(), 1);
    let h = digest(PDF);
    assert!(db.read_pdf("../../file").is_err());
    assert_eq!(db.read_pdf(&h).unwrap(), PDF);
    db.progress(&h, 3, 125, 0.33).unwrap();
    db.index_text(&h, &["Test".into(), "Tungsten diffusion".into()])
        .unwrap();
    assert_eq!(db.search("tung diff").unwrap()[0]["page"], 2);
    assert!(db.search("\" or 1=1 --").unwrap().is_empty());
    assert_eq!(db.snapshot().unwrap()["progress"][0]["page"], 3);
    fs::write(
        dir.path()
            .join("objects")
            .join(&h[..2])
            .join(format!("{h}.pdf")),
        b"bad",
    )
    .unwrap();
    assert!(db.read_pdf(&h).is_err());
    assert!(
        db.import_pdf(PDF, "new", json!({"title":"x"}), None)
            .is_err()
    );
}

#[test]
fn cjk_search_finds_interior_terms_across_pdf_runs() {
    let dir = tempdir().unwrap();
    let mut store = Store::open(dir.path()).unwrap();
    let id = store
        .import_pdf(PDF, "example.pdf", json!({"title":"demo"}), None)
        .unwrap();
    let h = id["hash"].as_str().unwrap();
    store
        .index_text(
            h,
            &[
                "钨表面氦 气\n泡形成 W(110)".into(),
                "薄膜表面の拡 散と欠陥".into(),
                "結晶粒界".into(),
            ],
        )
        .unwrap();
    assert_eq!(store.search("氦气泡 W(110)").unwrap()[0]["page"], 1);
    assert_eq!(store.search("拡散").unwrap()[0]["page"], 2);
    assert_eq!(store.search("粒").unwrap()[0]["page"], 3);
    assert_eq!(store.search("表面").unwrap().len(), 2);
    assert!(store.search("表面 粒界").unwrap().is_empty());
    assert!(store.search(&"A".repeat(1025)).is_err());
}

#[test]
fn page_lookup_is_local_to_one_document_and_returns_three_new_pages_at_most() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    let a = db
        .import_pdf(PDF, "first.pdf", json!({"title":"First"}), None)
        .unwrap();
    let other = [PDF, &b"\n"[..]].concat();
    let b = db
        .import_pdf(&other, "second.pdf", json!({"title":"Second"}), None)
        .unwrap();
    let hash = a["hash"].as_str().unwrap();
    db.index_text(
        hash,
        &[
            "first page".into(),
            "surface Energy by DFT".into(),
            "surface energy and surface energy".into(),
            "SURFACE ENERGY".into(),
            "表面功\n函数".into(),
            "other surface energy".into(),
        ],
    )
    .unwrap();
    db.index_text(b["hash"].as_str().unwrap(), &["surface energy".into()])
        .unwrap();
    assert_eq!(
        db.matching_pages(hash, "surface energy", &[]).unwrap(),
        vec![3, 2, 4]
    );
    assert_eq!(
        db.matching_pages(hash, "SURFACE energy", &[3, 4]).unwrap(),
        vec![2, 6]
    );
    assert_eq!(db.matching_pages(hash, "功函数", &[]).unwrap(), vec![5]);
    assert!(db.matching_pages(hash, "***", &[]).is_err());
    assert!(db.matching_pages(hash, "first", &[0; 8]).is_err());
    assert!(db.matching_pages(hash, "a b c d e f g", &[]).is_err());
    assert!(db.matching_pages(hash, "first", &[1]).unwrap().is_empty());
}

#[test]
fn disk_error_does_not_publish_record() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    fs::write(
        dir.path().join("objects").join(&digest(PDF)[..2]),
        b"not a directory",
    )
    .unwrap();
    assert!(
        db.import_pdf(PDF, "file", json!({"title":"x"}), None)
            .is_err()
    );
    assert!(db.heads().unwrap().is_empty());
}

#[test]
fn unknown_schema_is_never_downgraded() {
    let dir = tempdir().unwrap();
    let path = dir.path().join("library.sqlite3");
    let db = rusqlite::Connection::open(&path).unwrap();
    db.execute_batch("PRAGMA user_version=44;").unwrap();
    drop(db);
    let original = fs::read(&path).unwrap();
    assert!(Store::open(dir.path()).is_err());
    assert_eq!(fs::read(path).unwrap(), original);
}

#[test]
fn private_papers_and_stale_permissions_never_leave_the_library() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    let mut e = Edit::new(json!({"kind":"paper","title":"Demo"}));
    let doc = e.doc.clone();
    let first = db.edit(vec![e]).unwrap().remove(0);
    assert!(!db.permits_model(&doc, &first.rev).unwrap());
    e = Edit {
        doc: doc.clone(),
        parents: vec![first.rev],
        data: json!({"kind":"paper","title":"Demo","localOnly":false}),
    };
    let next = db.edit(vec![e]).unwrap().remove(0);
    assert!(db.permits_model(&doc, &next.rev).unwrap());
    db.edit(vec![Edit {
        doc: doc.clone(),
        parents: vec![next.rev.clone()],
        data: json!({"kind":"paper","title":"Demo","localOnly":true}),
    }])
    .unwrap();
    assert!(!db.permits_model(&doc, &next.rev).unwrap());
}
#[test]
fn backup_reports_zotero_placeholders_separately() {
    let dir = tempdir().unwrap();
    let mut store = Store::open(dir.path().join("a")).unwrap();
    store.edit(vec![Edit::new(json!({"kind":"paper","title":"placeholder","files":[{"hash":"","source":"zotero:PLACEHOLDER","name":"missing.pdf"}]}))]).unwrap();
    let r = store.backup(dir.path()).unwrap();
    assert_eq!(r["missingSources"], 1);
    assert_eq!(r["missing"], 0);
    assert_eq!(r["available"], 0);
}

#[test]
fn snapshot_flush_and_reopen_from_unicode_path() -> anyhow::Result<()> {
    let dir = tempdir()?;
    let mut db = Store::open(dir.path().join("来源 01"))?;
    db.edit(vec![Edit::new(json!({"kind":"paper","title":"封存时刻"}))])?;
    let exported = db.backup(&dir.path().join("导出 02"))?;
    db.edit(vec![Edit::new(
        json!({"kind":"paper","title":"之后的写入"}),
    )])?;
    let copy = dir.path().join("重新打开 03");
    Store::restore(
        std::path::Path::new(exported["path"].as_str().unwrap()),
        &copy,
    )?;
    let copy = Store::open(copy)?;
    let restored = copy.heads()?;
    assert_eq!(restored.len(), 1);
    assert_eq!(restored[0].data["title"], "封存时刻");
    assert_eq!(db.heads()?.len(), 2);
    Ok(())
}

#[test]
fn backup_restore_changes_device_and_rejects_damage() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path().join("a")).unwrap();
    let doc = db
        .import_pdf(PDF, "a.pdf", json!({"title":"Test"}), None)
        .unwrap();
    db.edit(vec![Edit::new(
        json!({"kind":"note","paper":doc["doc"],"text":"hello"}),
    )])
    .unwrap();
    db.set_preference("local", "device-specific").unwrap();
    let backup = db.backup(dir.path()).unwrap();
    let source = std::path::Path::new(backup["path"].as_str().unwrap());
    let dest = dir.path().join("b");
    Store::restore(source, &dest).unwrap();
    let copy = Store::open(&dest).unwrap();
    assert_eq!(copy.library_id().unwrap(), db.library_id().unwrap());
    assert_ne!(copy.device_id().unwrap(), db.device_id().unwrap());
    assert_eq!(copy.heads().unwrap(), db.heads().unwrap());
    assert_eq!(copy.read_pdf(&digest(PDF)).unwrap(), PDF);
    assert!(copy.preference("local").unwrap().is_none());
    assert!(Store::restore(source, &dest).is_err());
    fs::write(
        source.join("objects").join(format!("{}.pdf", digest(PDF))),
        b"x",
    )
    .unwrap();
    let bad = dir.path().join("bad");
    assert!(Store::restore(source, &bad).is_err());
    assert!(!bad.exists());
    assert_eq!(db.read_pdf(&digest(PDF)).unwrap(), PDF);
}
#[test]
fn audit_identifies_untracked_damaged_and_missing_bytes_without_removing_any() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    db.import_pdf(PDF, "file.pdf", json!({"title":"Sample"}), None)
        .unwrap();
    let hash = digest(PDF);
    db.pin(&hash, true).unwrap();
    db.index_text(&hash, &["text".into()]).unwrap();
    let clean = db.audit().unwrap();
    assert_eq!((clean.verified, clean.pages, clean.untracked), (1, 1, 0));
    let bucket = dir.path().join("objects").join(&hash[..2]);
    let path = bucket.join(format!("{hash}.pdf"));
    let loose = bucket.join("loose.pdf");
    fs::write(&loose, b"untracked").unwrap();
    fs::write(&path, b"bad").unwrap();
    let audit = db.audit().unwrap();
    assert_eq!(audit.damaged.as_slice(), std::slice::from_ref(&hash));
    assert_eq!((audit.untracked, audit.unavailable_pins), (1, 1));
    assert!(db.backup(dir.path()).is_err());
    assert_eq!(fs::read(&loose).unwrap(), b"untracked");
    assert_eq!(fs::read(&path).unwrap(), b"bad");
    fs::remove_file(path).unwrap();
    assert_eq!(db.audit().unwrap().missing, [hash]);
}
#[test]
fn earlier_revision_damage_blocks_audit_and_backup() {
    let dir = tempdir().unwrap();
    let mut db = Store::open(dir.path()).unwrap();
    let v = db
        .edit(vec![Edit::new(json!({"kind":"paper","title":"A"}))])
        .unwrap()
        .remove(0);
    db.edit(vec![Edit {
        doc: v.doc,
        parents: vec![v.rev.clone()],
        data: json!({"kind":"paper","title":"B"}),
    }])
    .unwrap();
    assert_eq!(db.audit().unwrap().revisions, 2);
    let conn = rusqlite::Connection::open(dir.path().join("library.sqlite3")).unwrap();
    conn.execute("UPDATE revisions SET data='{}' WHERE rev=?", [v.rev])
        .unwrap();
    assert_eq!(db.heads().unwrap()[0].data["title"], "B");
    assert!(db.audit().is_err());
    assert!(db.backup(dir.path()).is_err());
}
