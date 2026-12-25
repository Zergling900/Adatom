use adatom_store::{Edit, Selection, Store, uid};
use rusqlite::Connection;
use serde_json::json;
use tempfile::tempdir;

#[test]
fn scoped_export_preserves_units_precision_and_source_while_rejecting_stale_versions() {
    let tmp = tempdir().unwrap();
    let mut db = Store::open(tmp.path().join("live")).unwrap();
    let paper=db.edit(vec![Edit::new(json!({"kind":"paper","title":"synthetic","citeKey":"Demo2026","abstract":"private abstract"}))]).unwrap().remove(0);
    let measurement = json!({"id":uid(),"quantity":"势垒","value":"0.420","unit":"eV","uncertainty":"±0.015","origin":"reported","method":"DFT","conditions":"W(110)","runId":"demo-01"});
    let mut data = json!({"kind":"intent","paper":paper.doc,"section":"Methods","figure":"S1","page":4,"text":"example","observations":[measurement]});
    let intent = db
        .edit(vec![
            Edit::new(data.clone()),
            Edit::new(json!({"kind":"note","paper":paper.doc,"text":"never publish this note"})),
        ])
        .unwrap()
        .remove(0);
    let selected = [Selection {
        intent_revision: intent.rev.clone(),
        paper_revision: paper.rev.clone(),
    }];
    let path = tmp.path().join("data.sqlite3");
    assert_eq!(db.export_observations(&selected, &path).unwrap(), 1);
    let out = Connection::open(&path).unwrap();
    let n:i64=out.query_row("SELECT count(*) FROM observations WHERE value='0.420' AND unit='eV' AND page=4 AND run_id='demo-01' AND paper_revision=? AND intent_revision=?", [&paper.rev,&intent.rev],|r|r.get(0)).unwrap();
    assert_eq!(n, 1);
    let bytes = std::fs::read(&path).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains("private abstract"));
    assert!(!String::from_utf8_lossy(&bytes).contains("never publish this note"));
    assert!(db.export_observations(&selected, &path).is_err());
    let rejected = tmp.path().join("stale.sqlite3");
    db.edit(vec![Edit {
        doc: intent.doc,
        parents: vec![intent.rev],
        data: data.clone(),
    }])
    .unwrap();
    assert!(db.export_observations(&selected, &rejected).is_err());
    assert!(!rejected.exists());
    data["observations"][0]["origin"] = json!("untracked");
    assert!(db.edit(vec![Edit::new(data.clone())]).is_err());
    data["observations"] = json!([measurement, measurement]);
    assert!(db.edit(vec![Edit::new(data)]).is_err());
}
