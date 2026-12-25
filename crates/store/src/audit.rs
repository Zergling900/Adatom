//! Read-only verification. An absent remote placeholder is not a bad file.
//! Only hashes and aggregate counts are returned. Never delete untracked bytes.
use super::*;
use crate::objects::valid_hash;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Audit {
    pub revisions: usize,
    pub heads: usize,
    pub verified: usize,
    pub verified_bytes: u64,
    pub pages: i64,
    pub ocr_pages: i64,
    pub empty_pages: i64,
    pub missing_sources: i64,
    pub missing: Vec<String>,
    pub damaged: Vec<String>,
    pub untracked: usize,
    pub conflicts: i64,
    pub unavailable_pins: usize,
}

/// Check every revision, including history no longer visible in the shelf.
/// Replay only metadata about the DAG so long manuscripts and embeddings
/// are not kept in memory twice. Receivers append parents before children.
pub(super) fn validate_records(db: &Connection) -> Result<(usize, usize)> {
    let ok: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    ensure!(
        ok == "ok" && !db.prepare("PRAGMA foreign_key_check")?.exists([])?,
        "数据库一致性检查失败"
    );
    ensure!(!db.prepare("SELECT 1 FROM fulltext f LEFT JOIN indexed i ON i.hash=f.hash
        WHERE i.hash IS NULL OR f.page<1 OR f.page>i.pages OR typeof(f.page)<>'integer' OR typeof(f.content)<>'text' LIMIT 1")?.exists([])?,
        "索引含未知附件或无效页码");
    ensure!(!db.prepare("SELECT 1 FROM indexed i LEFT JOIN (SELECT hash,count(*) n,count(DISTINCT page) d FROM fulltext GROUP BY hash) f ON f.hash=i.hash
            WHERE f.hash IS NULL OR f.n<>i.pages OR f.d<>i.pages LIMIT 1")?.exists([])?,"索引页数有误");
    let count: i64 = db.query_row("SELECT count(*) FROM page_ocr", [], |r| r.get(0))?;
    if count > 0 {
        let matched: i64=db.query_row("SELECT count(*) FROM fulltext f CROSS JOIN page_ocr o WHERE o.hash=f.hash AND o.page=f.page AND o.content=f.content",[],|r| r.get(0))?;
        ensure!(matched == count, "识别文字与检索索引不一致");
    }
    let mut docs = BTreeMap::new();
    let mut owners = BTreeMap::new();
    let mut current = BTreeSet::new();
    let mut st = db.prepare(&format!("{SELECT} ORDER BY seq"))?;
    for row in st.query_map([], Revision::read)? {
        let row = row?;
        row.validate()?;
        let identity = (
            row.data["kind"].as_str().unwrap().to_owned(),
            row.data["paper"].as_str().map(String::from),
        );
        ensure!(
            docs.entry(row.doc.clone())
                .or_insert_with(|| identity.clone())
                == &identity,
            "同一记录出现不同数据类型或不同归属"
        );
        let mut unique = BTreeSet::new();
        for parent in &row.parents {
            ensure!(
                unique.insert(parent) && owners.get(parent) == Some(&row.doc),
                "历史版本重复、所属记录不一致或缺少父版本"
            );
            current.remove(parent);
        }
        current.insert(row.rev.clone());
        owners.insert(row.rev, row.doc);
    }
    let mut heads = db.prepare("SELECT rev,doc FROM heads")?;
    let count = current.len();
    for head in heads.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (rev, doc) = head?;
        ensure!(
            current.remove(&rev) && owners.get(&rev) == Some(&doc),
            "活动版本记录不一致"
        );
    }
    ensure!(current.is_empty(), "存在未展示的活动版本");
    Ok((owners.len(), count))
}

pub(crate) fn missing_sources(db: &Connection) -> Result<i64> {
    Ok(db.query_row(
        "SELECT count(*) FROM current_docs r, json_each(r.data,'$.files') f
        WHERE json_extract(r.data,'$.kind')='paper' AND json_extract(f.value,'$.hash')=''",
        [],
        |r| r.get(0),
    )?)
}

impl Store {
    pub fn audit(&self) -> Result<Audit> {
        let tx = self.db.unchecked_transaction()?;
        let (revisions, heads) = validate_records(&tx)?;
        let mut report = Audit {
            revisions,
            heads,
            ..Default::default()
        };
        report.missing_sources = missing_sources(&tx)?;
        report.conflicts = tx.query_row(
            "SELECT count(*) FROM (SELECT doc FROM heads GROUP BY doc HAVING count(*)>1)",
            [],
            |r| r.get(0),
        )?;
        report.pages = tx.query_row("SELECT coalesce(sum(pages),0) FROM indexed", [], |r| {
            r.get(0)
        })?;
        ensure!(
            report.pages
                == tx.query_row("SELECT count(*) FROM fulltext", [], |r| r.get::<_, i64>(0))?,
            "全文索引页数不一致，请重建索引"
        );
        report.ocr_pages =
            tx.query_row("SELECT count(*) FROM page_ocr WHERE content<>''", [], |r| {
                r.get(0)
            })?;
        report.empty_pages =
            tx.query_row("SELECT count(*) FROM fulltext WHERE content=''", [], |r| {
                r.get(0)
            })?;
        let known = self.hashes(true)?;
        let pins = tx
            .prepare("SELECT hash FROM pinned")?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<BTreeSet<String>>>()?;
        tx.commit()?;
        for hash in &known {
            if !self.object(hash).try_exists()? {
                report.missing.push(hash.clone());
            } else if let Ok(bytes) = self.read_pdf(hash) {
                report.verified += 1;
                report.verified_bytes += bytes.len() as u64;
                continue;
            } else {
                report.damaged.push(hash.clone());
            }
            if pins.contains(hash) {
                report.unavailable_pins += 1;
            }
        }
        for bucket in fs::read_dir(self.root.join("objects"))? {
            let entry = bucket?;
            if !entry.file_type()?.is_dir() {
                continue;
            }
            for item in fs::read_dir(entry.path())? {
                let file = item?;
                let name = file.file_name();
                let Some(hash) = name.to_str().and_then(|n| n.strip_suffix(".pdf")) else {
                    continue;
                };
                if !valid_hash(hash) || !known.contains(hash) || file.path() != self.object(hash) {
                    report.untracked += 1;
                }
            }
        }
        Ok(report)
    }
}
