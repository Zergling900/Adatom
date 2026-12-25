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

    /// A direct import deduplicates by content, never by title or DOI.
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
        WHERE json_extract(f.value,'$.hash')=? ORDER BY coalesce(json_extract(d.data,'$.deleted'),0),d.doc LIMIT 1",[&hash],|r|r.get(0)).optional()?;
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
        let tx = self.db.transaction()?;
        tx.execute("DELETE FROM fulltext WHERE hash=?", [hash])?;
        {
            let mut insert = tx.prepare("INSERT INTO fulltext(hash,page,content) VALUES(?,?,?)")?;
            for (i, page) in pages.iter().enumerate() {
                insert.execute(params![hash, i as i64 + 1, page])?;
            }
        }
        tx.execute(
            "INSERT OR REPLACE INTO indexed VALUES(?,?,1)",
            params![hash, pages.len() as i64],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn pages(&self, hash: &str) -> Result<Vec<String>> {
        ensure!(valid_hash(hash), "无效附件");
        Ok(self
            .db
            .prepare("SELECT content FROM fulltext WHERE hash=? ORDER BY page")?
            .query_map([hash], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?)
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
            .prepare("SELECT hash,page,content FROM fulltext WHERE instr(content,?)>0")?;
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
                json!({"hash":row.get::<_,String>(0)?,"page":row.get::<_,u32>(1)?,"text":shown}),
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
        let mut stmt=self.db.prepare("SELECT hash,page,snippet(fulltext,2,'【','】','…',22) FROM fulltext WHERE fulltext MATCH ? ORDER BY rank LIMIT 250")?;
        Ok(stmt.query_map([words.join(" AND ")],|r|Ok(json!({"hash":r.get::<_,String>(0)?,"page":r.get::<_,u32>(1)?,"text":r.get::<_,String>(2)?})))?.collect::<rusqlite::Result<_>>()?)
    }
}
