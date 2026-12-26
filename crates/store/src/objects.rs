use super::*;
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, io::Write};
use tempfile::NamedTempFile;

pub const MAX_PDF: usize = 256 * 1024 * 1024;

pub fn digest(data: &[u8]) -> String {
    use std::fmt::Write;
    let mut s = String::with_capacity(64);
    for b in Sha256::digest(data) {
        write!(s, "{b:02x}").unwrap();
    }
    s
}

pub(crate) fn valid_hash(h: &str) -> bool {
    h.len() == 64
        && h.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

pub(crate) fn check_pdf(data: &[u8]) -> Result<()> {
    ensure!(data.len() <= MAX_PDF, "PDF 大于 256 MiB");
    ensure!(
        data[..data.len().min(1024)]
            .windows(5)
            .any(|x| x == b"%PDF-")
            && data[data.len().saturating_sub(65536)..]
                .windows(5)
                .any(|x| x == b"%%EOF")
            && data.windows(9).any(|x| x == b"startxref"),
        "文件不是完整的 PDF"
    );
    Ok(())
}

pub(crate) fn checked_read(path: &Path, max: usize) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    ensure!(
        meta.is_file() && meta.len() <= max as u64,
        "文件类型或大小不符合要求"
    );
    let data = fs::read(path)?;
    ensure!(data.len() == meta.len() as usize, "读取时文件已改变");
    Ok(data)
}

pub(crate) fn publish(path: &Path, data: &[u8]) -> Result<()> {
    let dir = path.parent().context("无效路径")?;
    fs::create_dir_all(dir)?;
    if !path.exists() {
        let mut tmp = NamedTempFile::new_in(dir)?;
        tmp.write_all(data)?;
        tmp.as_file().sync_all()?;
        match tmp.persist_noclobber(path) {
            Ok(_) => {
                #[cfg(unix)]
                fs::File::open(dir)?.sync_all()?;
                return Ok(());
            }
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.into()),
        }
    }
    ensure!(
        checked_read(path, data.len())? == data,
        "已有同名文件内容不一致，已保留原文件"
    );
    Ok(())
}

/// Missing Zotero attachments have no hash at first. Bind those annotations
/// once, in the very transaction that supplies the first verified bytes.
pub(crate) fn anchor_missing_marks(
    edits: &mut Vec<Edit>,
    rows: &[Revision],
    doc: &str,
    source: &str,
    hash: &str,
) {
    for r in rows.iter().filter(|r| {
        r.data["kind"] == "mark"
            && r.data["paper"] == doc
            && r.data["attachment"] == source
            && r.data["hash"] == ""
    }) {
        let mut data = r.data.clone();
        data["hash"] = json!(hash);
        edits.push(Edit {
            doc: r.doc.clone(),
            parents: vec![r.rev.clone()],
            data,
        });
    }
}

impl Store {
    pub(crate) fn object(&self, hash: &str) -> PathBuf {
        assert!(valid_hash(hash));
        self.root
            .join("objects")
            .join(&hash[..2])
            .join(format!("{hash}.pdf"))
    }

    pub(crate) fn hashes(&self, history: bool) -> Result<BTreeSet<String>> {
        let table = if history { "revisions" } else { "current_docs" };
        let hashes: BTreeSet<String> = self
            .db
            .prepare(&format!(
                "SELECT DISTINCT json_extract(f.value,'$.hash')
        FROM {table} d, json_each(d.data,'$.files') f WHERE json_extract(d.data,'$.kind')='paper'
        AND json_extract(f.value,'$.hash')!=''"
            ))?
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        ensure!(hashes.iter().all(|s| valid_hash(s)), "附件 ID 无效");
        Ok(hashes)
    }

    pub fn read_pdf(&self, hash: &str) -> Result<Vec<u8>> {
        ensure!(valid_hash(hash), "附件 ID 无效");
        let data = checked_read(&self.object(hash), MAX_PDF)
            .context("本机没有此附件，请先下载或重新关联")?;
        ensure!(digest(&data) == hash, "PDF 与已记录的指纹不一致");
        Ok(data)
    }

    pub(crate) fn store_pdf(&self, data: &[u8]) -> Result<String> {
        check_pdf(data)?;
        let hash = digest(data);
        publish(&self.object(&hash), data)?;
        self.db.execute(
            "DELETE FROM preferences WHERE name=?",
            [format!("cache/{hash}")],
        )?;
        Ok(hash)
    }

    /// Attach an explicitly chosen local copy to one missing source reference.
    /// Require the original document revision. Never replace existing bytes.
    pub fn repair_source(
        &mut self,
        doc: &str,
        rev: &str,
        source: &str,
        name: &str,
        bytes: &[u8],
    ) -> Result<Value> {
        ensure!(
            source.starts_with("zotero:") && !source[7..].is_empty(),
            "无效来源"
        );
        let mut r = load_rev(&self.db, rev)?.context("原记录不可用")?;
        ensure!(
            r.doc == doc
                && self.current_revision(doc, rev)?
                && r.data["kind"] == "paper"
                && r.data["deleted"] != true,
            "文献信息已改变，请刷新后重新选择"
        );
        let f = r.data["files"]
            .as_array_mut()
            .context("附件列表不可用")?
            .iter_mut()
            .find(|v| v["source"] == source && v["hash"] == "")
            .context("此缺件已被补齐")?;
        let hash = self.store_pdf(bytes)?;
        f["hash"] = json!(hash);
        f["size"] = json!(bytes.len());
        f["localName"] = json!(name);
        f["relinked"] = json!(true);
        let mut edits = vec![Edit {
            doc: r.doc,
            parents: vec![r.rev],
            data: r.data,
        }];
        anchor_missing_marks(&mut edits, &self.heads()?, doc, source, &hash);
        self.edit(edits)?;
        Ok(json!({"doc":doc,"hash":hash,"duplicate":false}))
    }

    /// A direct import deduplicates by content, never by title or DOI.
    /// A saved candidate may have changed while a PDF was being validated.
    /// Attach only to its exact revision, without replacing another attachment.
    pub fn attach_first_pdf(
        &mut self,
        doc: &str,
        rev: &str,
        name: &str,
        data: &[u8],
    ) -> Result<Value> {
        ensure!(
            self.current_revision(doc, rev)?,
            "文献已变化，请刷新后再添加"
        );
        let mut row = load_rev(&self.db, rev)?.context("未找到已收藏文献")?;
        ensure!(
            row.doc == doc
                && row.data["kind"] == "paper"
                && row.data["deleted"] != true
                && row.data["files"].as_array().is_some_and(Vec::is_empty),
            "文献已移除或已有附件"
        );
        let hash = self.store_pdf(data)?;
        row.data["files"] = json!([{"hash":hash,"name":name,"size":data.len()}]);
        self.edit(vec![Edit {
            doc: doc.to_owned(),
            parents: vec![rev.to_owned()],
            data: row.data,
        }])?;
        Ok(json!({"doc":doc,"hash":hash,"duplicate":false}))
    }

    /// An explicit attachment can share the same bytes across several records.
    pub fn import_pdf(
        &mut self,
        data: &[u8],
        name: &str,
        metadata: Value,
        target: Option<&str>,
    ) -> Result<Value> {
        let hash = self.store_pdf(data)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let existing:Option<String>=tx.query_row("SELECT d.doc FROM current_docs d,json_each(d.data,'$.files') f
        WHERE json_extract(d.data,'$.kind')='paper' AND json_extract(f.value,'$.hash')=? ORDER BY coalesce(json_extract(d.data,'$.deleted'),0),d.doc LIMIT 1",[&hash],|r|r.get(0)).optional()?;
        if target.is_none()
            && let Some(doc) = existing
        {
            return Ok(json!({"doc":doc,"duplicate":true,"hash":hash}));
        }
        let mut edit = if let Some(doc) = target {
            let parents = head_ids(&tx, doc)?;
            ensure!(parents.len() == 1, "请先解决版本冲突");
            let r = load_rev(&tx, &parents[0])?.context("未找到书目")?;
            ensure!(r.data["kind"] == "paper", "仅可为文献添加附件");
            Edit {
                doc: doc.to_owned(),
                parents,
                data: r.data,
            }
        } else {
            ensure!(metadata.is_object(), "缺少文献信息");
            let mut edit = Edit::new(metadata);
            edit.data["kind"] = json!("paper");
            edit.data["files"] = json!([]);
            edit.data["citeKey"] = json!(format!("adatom{}", &edit.doc[..8]));
            edit
        };
        if edit.data["files"].is_null() {
            edit.data["files"] = json!([]);
        }
        let files = edit.data["files"].as_array_mut().context("附件列表无效")?;
        if files.iter().any(|f| f["hash"] == hash) {
            return Ok(json!({"doc":edit.doc,"duplicate":true,"hash":hash}));
        }
        files.push(json!({"hash":hash,"name":name,"size":data.len()}));
        let rev = save(&tx, edit)?;
        tx.commit()?;
        Ok(json!({"doc":rev.doc,"duplicate":false,"hash":hash}))
    }

    pub fn pin_all(&self) -> Result<()> {
        for hash in self.hashes(false)? {
            self.pin(&hash, true)?;
        }
        Ok(())
    }

    pub fn pin(&self, hash: &str, keep: bool) -> Result<()> {
        ensure!(valid_hash(hash), "无效附件");
        if keep {
            self.db
                .execute("INSERT OR IGNORE INTO pinned VALUES(?)", [hash])?;
        } else {
            self.db.execute("DELETE FROM pinned WHERE hash=?", [hash])?;
        }
        Ok(())
    }

    pub fn index_text(&mut self, hash: &str, pages: &[String]) -> Result<()> {
        ensure!(valid_hash(hash) && self.object(hash).is_file(), "缺少原件");
        ensure!(
            !pages.is_empty()
                && pages.len() < 100_000
                && pages.iter().map(String::len).sum::<usize>() < 32 * 1024 * 1024,
            "文本索引超出限制"
        );
        let previous = self.ocr_results(hash)?;
        let tx = self.db.transaction()?;
        tx.execute("DELETE FROM fulltext WHERE hash=?", [hash])?;
        {
            let mut insert = tx.prepare("INSERT INTO fulltext(hash,page,content) VALUES(?,?,?)")?;
            for (i, page) in pages.iter().enumerate() {
                insert.execute(params![hash, i as i64 + 1, page])?;
            }
        }
        for old in previous {
            if pages
                .get(old.page as usize - 1)
                .is_some_and(String::is_empty)
            {
                tx.execute(
                    "UPDATE fulltext SET content=? WHERE hash=? AND page=?",
                    params![old.text, hash, old.page],
                )?;
            } else {
                tx.execute(
                    "DELETE FROM page_ocr WHERE hash=? AND page=?",
                    params![hash, old.page],
                )?;
            }
        }
        tx.execute(
            "INSERT OR REPLACE INTO indexed VALUES(?,?,1)",
            params![hash, pages.len() as i64],
        )?;
        let empty_key = format!("no-pdf-text-v1/{hash}");
        if pages.iter().all(|page| page.trim().is_empty()) {
            tx.execute(
                "INSERT OR REPLACE INTO preferences VALUES(?,'1')",
                [&empty_key],
            )?;
        } else {
            tx.execute("DELETE FROM preferences WHERE name=?", [&empty_key])?;
        }
        tx.commit()?;
        Ok(())
    }

    /// The reading queue should not load every PDF or FTS row to count work.
    pub fn readable_attachments(&self) -> Result<std::collections::HashSet<String>> {
        let hashes = self
            .db
            .prepare("SELECT hash FROM indexed WHERE version=1 AND pages>0 AND NOT EXISTS (SELECT 1 FROM preferences WHERE name='no-pdf-text-v1/' || indexed.hash)")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(hashes
            .into_iter()
            .filter(|h| valid_hash(h) && self.object(h).is_file())
            .collect())
    }

    pub fn pages(&self, hash: &str) -> Result<Vec<String>> {
        ensure!(valid_hash(hash), "无效附件");
        Ok(self
            .db
            .prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM page_ocr o WHERE o.hash=f.hash AND o.page=f.page) THEN '' ELSE f.content END FROM fulltext f WHERE f.hash=? ORDER BY f.page")?
            .query_map([hash], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?)
    }

    // Search a single already indexed attachment, including recognized text.
    // Return only page numbers. The caller will preview bounded excerpts
    // from that same open PDF before asking to send them.
    pub fn matching_pages(&self, hash: &str, query: &str, skip: &[u32]) -> Result<Vec<u32>> {
        ensure!(valid_hash(hash) && skip.len() <= 7, "文献或已读页码无效");
        ensure!(query.chars().count() <= 120, "请缩短文内检索词");
        let words: BTreeSet<_> = query.split_whitespace().map(str::to_lowercase).collect();
        ensure!(
            !words.is_empty() && words.len() <= 6 && query.chars().any(char::is_alphanumeric),
            "请提供 1 到 6 个文内关键词"
        );
        let mut stmt = self
            .db
            .prepare("SELECT page,content FROM fulltext WHERE hash=?")?;
        let mut rows = stmt.query([hash])?;
        let mut hits = Vec::new();
        while let Some(row) = rows.next()? {
            let page: u32 = row.get(0)?;
            if skip.contains(&page) {
                continue;
            }
            let text: String = row.get(1)?;
            let folded = text
                .chars()
                .filter(|ch| !ch.is_whitespace() && *ch != '\u{00ad}')
                .flat_map(char::to_lowercase)
                .collect::<String>();
            if !words.iter().all(|w| folded.contains(w)) {
                continue;
            }
            let count: usize = words
                .iter()
                .map(|w| folded.matches(w).take(20).count())
                .sum();
            hits.push((std::cmp::Reverse(count), page));
        }
        hits.sort_unstable();
        Ok(hits.into_iter().take(3).map(|(_, page)| page).collect())
    }

    // unicode61 treats a continuous run of CJK characters as a single token.
    // Use a literal character prefilter on the already indexed pages, then
    // compare across arbitrary PDF text-run boundaries. No OCR or network.
    fn search_cjk(&self, query: &str, anchor: char) -> Result<Vec<Value>> {
        let words = query
            .split_whitespace()
            .take(10)
            .map(|s| s.to_lowercase())
            .collect::<Vec<_>>();
        let focus = words
            .iter()
            .find(|s| s.contains(anchor))
            .context("缺少查询词")?;
        let mut stmt = self
            .db
            .prepare("SELECT hash,page,content,EXISTS(SELECT 1 FROM page_ocr o WHERE o.hash=f.hash AND o.page=f.page) FROM fulltext f WHERE instr(content,?)>0")?;
        let mut rows = stmt.query([anchor.to_string()])?;
        let mut hits = Vec::new();
        while let Some(row) = rows.next()? {
            let raw: String = row.get(2)?;
            let text = raw
                .chars()
                .filter(|ch| !ch.is_whitespace() && *ch != '\u{00ad}')
                .collect::<String>();
            let folded = text.to_lowercase();
            if !words.iter().all(|s| folded.contains(s)) {
                continue;
            }
            let start = folded.find(focus).unwrap();
            let end = start + focus.len();
            let mut before = folded[..start].chars().rev().take(24).collect::<Vec<_>>();
            before.reverse();
            let shown = format!(
                "{}【{}】{}",
                before.into_iter().collect::<String>(),
                &folded[start..end],
                folded[end..].chars().take(42).collect::<String>()
            );
            hits.push(
                json!({"hash":row.get::<_,String>(0)?,"page":row.get::<_,u32>(1)?,"text":shown,"ocr":row.get::<_,bool>(3)?}),
            );
            if hits.len() == 250 {
                break;
            }
        }
        Ok(hits)
    }

    pub fn search(&self, query: &str) -> Result<Vec<Value>> {
        ensure!(
            query.chars().count() <= 1024,
            "全文查询请限制在 1024 字之内"
        );
        if let Some(anchor)=query.split_whitespace().take(10).flat_map(str::chars).find(|c|matches!(*c as u32,
            0x3040..=0x30ff | 0x3400..=0x4dbf | 0x4e00..=0x9fff | 0xac00..=0xd7af | 0x20000..=0x323af)){
            return self.search_cjk(query,anchor)
        }
        let words = query
            .split_whitespace()
            .take(10)
            .map(|s| format!("\"{}\"*", s.replace('"', "\"\"")))
            .collect::<Vec<_>>();
        if words.is_empty() {
            return Ok(vec![]);
        }
        let mut stmt=self.db.prepare("SELECT hash,page,snippet(fulltext,2,'【','】','…',22),EXISTS(SELECT 1 FROM page_ocr o WHERE o.hash=fulltext.hash AND o.page=fulltext.page) FROM fulltext WHERE fulltext MATCH ? ORDER BY rank LIMIT 250")?;
        Ok(stmt.query_map([words.join(" AND ")],|r|Ok(json!({"hash":r.get::<_,String>(0)?,"page":r.get::<_,u32>(1)?,"text":r.get::<_,String>(2)?,"ocr":r.get::<_,bool>(3)?})))?.collect::<rusqlite::Result<_>>()?)
    }
}
