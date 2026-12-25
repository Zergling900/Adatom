//! One-way import from a consistent, private snapshot. Never open Zotero itself
//! with a writable SQLite connection, even to discover tables.
use super::*;
use crate::objects::{check_pdf, checked_read};
use regex::Regex;
use rusqlite::OpenFlags;
use std::{
    collections::{BTreeMap, HashMap},
    io::Write,
    sync::LazyLock,
};

#[derive(Default, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub papers: usize,
    pub standalone: usize,
    pub attachments: usize,
    pub missing: usize,
    pub invalid: usize,
    pub notes: usize,
    pub marks: usize,
    pub skipped: usize,
    pub repaired: usize,
    pub changed_files: usize,
    pub unsupported: usize,
    pub duplicate_doi: usize,
}

fn read_snapshot(root: &Path) -> Result<(tempfile::NamedTempFile, Connection)> {
    let path = root.join("zotero.sqlite");
    let check = || -> Result<()> {
        for extra in ["-wal", "-journal"] {
            let sidecar = root.join(format!("zotero.sqlite{extra}"));
            if sidecar.try_exists()? {
                ensure!(
                    sidecar.metadata()?.len() == 0,
                    "检测到 Zotero 正在写入。请退出 Zotero 后重试。"
                );
            }
        }
        Ok(())
    };
    check()?;
    let data = checked_read(&path, 1024 * 1024 * 1024).context("没有找到可读取的 Zotero 数据库")?;
    let mut tmp = tempfile::NamedTempFile::new()?;
    tmp.write_all(&data)?;
    tmp.flush()?;
    ensure!(
        checked_read(&path, data.len())? == data,
        "复制期间 Zotero 库已变化，请稍后重试"
    );
    check()?;
    let db = Connection::open_with_flags(tmp.path(), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF")?;
    let check: String = db.query_row("PRAGMA quick_check", [], |r| r.get(0))?;
    ensure!(check == "ok", "Zotero 快照未通过一致性检查");
    Ok((tmp, db))
}

fn simple_note(html: &str) -> String {
    static BLOCK: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)</(?:p|div|li|h\d|tr|blockquote)>|<br\s*/?>").unwrap());
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)<[^>]+>").unwrap());
    let text = BLOCK.replace_all(html, "\n");
    let text = TAG.replace_all(&text, "");
    html_escape::decode_html_entities(&text).trim().to_owned()
}

fn normalize_doi(doi: &str) -> String {
    let mut s = doi.trim().to_lowercase();
    for prefix in [
        "https://doi.org/",
        "http://doi.org/",
        "https://dx.doi.org/",
        "doi:",
    ] {
        if let Some(value) = s.strip_prefix(prefix) {
            s = value.trim().to_owned();
            break;
        }
    }
    s
}

type Fields = HashMap<String, String>;

fn metadata(z: &Connection, id: i64, key: &str, kind: &str, added: &str) -> Result<Value> {
    static YEAR: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"\b(?:1[5-9]\d\d|20\d\d|21\d\d)\b").unwrap());
    let fields:Fields=z.prepare("SELECT fieldName,value FROM itemData JOIN fields USING(fieldID) JOIN itemDataValues USING(valueID) WHERE itemID=?")?
        .query_map([id],|r|Ok((r.get(0)?,r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
    let get = |name: &str| fields.get(name).map(String::as_str).unwrap_or("").trim();
    let string_list = |sql: &str| -> Result<Vec<String>> {
        Ok(z.prepare(sql)?
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    };
    let authors=string_list("SELECT CASE WHEN fieldMode=1 OR firstName='' THEN lastName ELSE lastName||', '||firstName END
        FROM itemCreators JOIN creators USING(creatorID) JOIN creatorTypes USING(creatorTypeID)
        WHERE itemID=? AND creatorType IN ('author','editor','bookAuthor') ORDER BY orderIndex")?;
    let tags = string_list(
        "SELECT name FROM itemTags JOIN tags USING(tagID) WHERE itemID=? ORDER BY name",
    )?;
    let collections=string_list("WITH RECURSIVE tree(id,path,depth) AS (
        SELECT collectionID,collectionName,1 FROM collections WHERE parentCollectionID IS NULL AND collectionID NOT IN(SELECT collectionID FROM deletedCollections)
        UNION ALL SELECT c.collectionID,t.path||' / '||c.collectionName,t.depth+1 FROM collections c JOIN tree t
        ON c.parentCollectionID=t.id WHERE t.depth<50 AND c.collectionID NOT IN(SELECT collectionID FROM deletedCollections))
        SELECT path FROM tree JOIN collectionItems ON collectionID=id WHERE itemID=? ORDER BY path")?;
    let journal = [
        "publicationTitle",
        "proceedingsTitle",
        "bookTitle",
        "websiteTitle",
        "repository",
    ]
    .iter()
    .map(|s| get(s))
    .find(|s| !s.is_empty())
    .unwrap_or("");
    let key_default = format!("zot{key}");
    let cite = if get("citationKey").is_empty() {
        &key_default
    } else {
        get("citationKey")
    };
    let title = if get("title").is_empty() {
        key
    } else {
        get("title")
    };
    let item_type = match kind {
        "book" => "book",
        "conferencePaper" => "paper-conference",
        "bookSection" => "chapter",
        "report" => "report",
        "preprint" => "article",
        "webpage" => "webpage",
        _ => "article-journal",
    };
    Ok(
        json!({"kind":"paper","type":item_type,"source":format!("zotero:{key}"),"title":title,"authors":authors,
        "year":YEAR.find(get("date")).map(|m|m.as_str()).unwrap_or(""),"journal":journal,"doi":normalize_doi(get("DOI")),
        "abstract":get("abstractNote"),"volume":get("volume"),"issue":get("issue"),"pages":get("pages"),
        "publisher":get("publisher"),"url":get("url"),"citeKey":cite,"added":added,
        "collections":collections,"tags":tags,"files":[],"status":"unread"}),
    )
}

fn safe_pdf(root: &Path, key: &str, name: &str) -> Result<Option<Vec<u8>>> {
    ensure!(
        !key.is_empty() && key.bytes().all(|c| c.is_ascii_alphanumeric()),
        "不安全的附件 ID"
    );
    ensure!(
        !name.is_empty()
            && !name.contains(['/', '\\', ':'])
            && name != "."
            && name != ".."
            && name.to_ascii_lowercase().ends_with(".pdf"),
        "不安全的附件名"
    );
    let storage = root.join("storage");
    let dir = storage.join(key);
    let path = dir.join(name);
    for folder in [storage, dir] {
        if folder.try_exists()? {
            ensure!(
                fs::symlink_metadata(folder)?.is_dir(),
                "拒绝跟随附件目录链接"
            );
        }
    }
    if !path.try_exists()? {
        return Ok(None);
    }
    let data = checked_read(&path, MAX_PDF)?;
    check_pdf(&data)?;
    Ok(Some(data))
}

impl Store {
    pub fn import_zotero(&mut self, root: &Path) -> Result<ImportReport> {
        let (_snapshot, z) = read_snapshot(root)?;
        let mut report = ImportReport::default();
        let original = self.heads()?;
        let mut existing = HashMap::new();
        let mut doi = std::collections::HashSet::new();
        for r in &original {
            if let Some(key) = r.data["source"].as_str() {
                existing.insert(key.to_owned(), r);
            }
            if let Some(d) = r.data["doi"].as_str() {
                doi.insert(normalize_doi(d));
            }
        }
        let mut papers = BTreeMap::new();
        let mut paper_ids = HashMap::new();
        let mut files = HashMap::new();
        let mut edits = vec![];
        let mut items=z.prepare("SELECT i.itemID,i.key,t.typeName,i.dateAdded FROM items i JOIN itemTypes t USING(itemTypeID)
            JOIN libraries l USING(libraryID) LEFT JOIN itemAttachments a ON i.itemID=a.itemID
            WHERE l.type='user' AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
            AND (t.typeName NOT IN ('note','attachment','annotation') OR
              (t.typeName='attachment' AND a.contentType='application/pdf' AND a.parentItemID IS NULL)) ORDER BY i.itemID")?;
        let mut rows = items.query([])?;
        while let Some(row) = rows.next()? {
            let id: i64 = row.get(0)?;
            let key: String = row.get(1)?;
            let kind: String = row.get(2)?;
            let edit = if let Some(prev) = existing.get(&format!("zotero:{key}")) {
                report.skipped += 1;
                Edit {
                    doc: prev.doc.clone(),
                    parents: vec![prev.rev.clone()],
                    data: prev.data.clone(),
                }
            } else {
                let data = metadata(&z, id, &key, &kind, &row.get::<_, String>(3)?)?;
                if let Some(d) = data["doi"].as_str()
                    && !d.is_empty()
                    && !doi.insert(d.to_owned())
                {
                    report.duplicate_doi += 1;
                }
                if kind == "attachment" {
                    report.standalone += 1;
                }
                report.papers += 1;
                Edit::new(data)
            };
            paper_ids.insert(id, edit.doc.clone());
            papers.insert(id, edit);
        }
        let mut attachments=z.prepare("SELECT itemID,key,coalesce(parentItemID,itemID),coalesce(path,''),linkMode,coalesce(contentType,'')
            FROM items JOIN itemAttachments USING(itemID) JOIN libraries USING(libraryID)
            WHERE type='user' AND itemID NOT IN (SELECT itemID FROM deletedItems) ORDER BY itemID")?;
        let mut rows = attachments.query([])?;
        while let Some(row) = rows.next()? {
            let id: i64 = row.get(0)?;
            let key: String = row.get(1)?;
            let parent: i64 = row.get(2)?;
            let Some(edit) = papers.get_mut(&parent) else {
                continue;
            };
            let path: String = row.get(3)?;
            if row.get::<_, String>(5)? != "application/pdf"
                || !matches!(row.get::<_, i64>(4)?, 0 | 1)
                || !path.starts_with("storage:")
            {
                report.unsupported += 1;
                continue;
            }
            let name = &path[8..];
            let src = format!("zotero:{key}");
            let list = edit.data["files"]
                .as_array_mut()
                .context("记录缺少附件列表")?;
            let prior = list.iter().position(|f| f["source"] == src);
            let (hash, size) = match safe_pdf(root, &key, name) {
                Ok(Some(data)) => {
                    report.attachments += 1;
                    (self.store_pdf(&data)?, data.len())
                }
                Ok(None) => {
                    report.missing += 1;
                    (String::new(), 0)
                }
                Err(_) => {
                    report.invalid += 1;
                    (String::new(), 0)
                }
            };
            let info = json!({"hash":hash,"size":size,"source":src,"name":name});
            if let Some(i) = prior {
                if list[i]["hash"] == "" && !hash.is_empty() {
                    list[i] = info;
                    objects::anchor_missing_marks(&mut edits, &original, &edit.doc, &src, &hash);
                    report.repaired += 1;
                } else if !hash.is_empty()
                    && !list.iter().any(|f| f["source"] == src && f["hash"] == hash)
                {
                    // New bytes at a known Zotero key are a new version.
                    // Keep every previous file and every existing hash anchor.
                    let mut version = info;
                    version["previousHash"] = list[i]["hash"].clone();
                    list.insert(i, version);
                    report.changed_files += 1;
                }
            } else {
                list.push(info);
            }
            files.insert(id, (edit.doc.clone(), hash, src));
        }
        for (_, edit) in papers {
            if edit.parents.is_empty()
                || existing[edit.data["source"].as_str().unwrap()].data != edit.data
            {
                edits.push(edit);
            }
        }
        let mut notes=z.prepare("SELECT key,parentItemID,note FROM itemNotes JOIN items USING(itemID)
            WHERE itemID NOT IN(SELECT itemID FROM deletedItems) AND parentItemID IS NOT NULL ORDER BY itemID")?;
        let mut rows = notes.query([])?;
        while let Some(row) = rows.next()? {
            let Some(paper) = paper_ids.get(&row.get::<_, i64>(1)?) else {
                continue;
            };
            let source = format!("zotero:{}", row.get::<_, String>(0)?);
            if existing.contains_key(&source) {
                report.skipped += 1;
                continue;
            }
            let text = simple_note(&row.get::<_, String>(2)?);
            edits.push(Edit::new(
                json!({"kind":"note","source":source,"paper":paper,"text":text}),
            ));
            report.notes += 1;
        }
        let mut marks=z.prepare("SELECT key,parentItemID,type,coalesce(text,''),coalesce(comment,''),color,position FROM itemAnnotations JOIN items USING(itemID)
            WHERE itemID NOT IN(SELECT itemID FROM deletedItems) ORDER BY itemID")?;
        let mut rows = marks.query([])?;
        while let Some(row) = rows.next()? {
            let Some((paper, hash, attachment)) = files.get(&row.get::<_, i64>(1)?) else {
                continue;
            };
            let source = format!("zotero:{}", row.get::<_, String>(0)?);
            if existing.contains_key(&source) {
                report.skipped += 1;
                continue;
            }
            let pos: Value = serde_json::from_str(&row.get::<_, String>(6)?).unwrap_or_default();
            if !pos["rects"].is_array() || !matches!(row.get::<_, i64>(2)?, 1 | 5) {
                report.unsupported += 1;
                continue;
            }
            edits.push(Edit::new(json!({"kind":"mark","source":source,"paper":paper,"hash":hash,"attachment":attachment,
                "style":if row.get::<_,i64>(2)?==5{"underline"}else{"highlight"},
                "page":pos["pageIndex"].as_u64().unwrap_or_default()+1,"rects":pos["rects"],
                "text":row.get::<_,String>(3)?,"comment":row.get::<_,String>(4)?,"color":row.get::<_,String>(5)?})));
            report.marks += 1;
        }
        self.edit(edits)?;
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn never_follow_external_attachment() {
        let dir = tempfile::tempdir().unwrap();
        for name in [
            "../paper.pdf",
            "/outside.pdf",
            "a\\b.pdf",
            "file:bad.pdf",
            "x.txt",
        ] {
            assert!(safe_pdf(dir.path(), "AB123", name).is_err());
        }
        assert!(safe_pdf(dir.path(), "..", "file.pdf").is_err());
        assert!(safe_pdf(dir.path(), "AB123", "论文.pdf").unwrap().is_none());
    }
    #[test]
    fn notes_are_inert_text() {
        assert_eq!(
            simple_note("<div><p>a &amp; b</p><p>c</p></div>"),
            "a & b\nc"
        );
        assert_eq!(normalize_doi(" https://doi.org/10.ABC/x "), "10.abc/x");
    }
}
