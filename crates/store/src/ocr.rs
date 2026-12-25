//! Local OCR supplements an empty text layer. We keep it separate from
//! original quotations and model input, including after a PDF re-index.
use super::*;
use crate::objects::valid_hash;

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Recognition {
    pub hash: String,
    pub page: u32,
    pub engine: String,
    pub text: String,
}

impl Store {
    /// Only include objects that are present. A completed blank page is not
    /// retried on every run. The caller can explicitly reset it.
    pub fn ocr_queue(&self) -> Result<Vec<(String, u32)>> {
        let mut statement = self.db.prepare(
            "SELECT f.hash,f.page FROM fulltext f WHERE f.content=''
             AND NOT EXISTS (SELECT 1 FROM page_ocr o WHERE o.hash=f.hash AND o.page=f.page)
             ORDER BY f.hash,f.page LIMIT 100001",
        )?;
        let mut missing = Vec::new();
        for row in statement.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, u32>(1)?)))? {
            let (hash, page) = row?;
            ensure!(valid_hash(&hash) && page > 0, "全文索引格式有误");
            if self.object(&hash).is_file() {
                missing.push((hash, page));
            }
        }
        ensure!(missing.len() <= 100_000, "待识别页数过多");
        Ok(missing)
    }
    pub fn ocr_results(&self, hash: &str) -> Result<Vec<Recognition>> {
        ensure!(valid_hash(hash), "无效附件");
        let mut stmt = self
            .db
            .prepare("SELECT page,engine,content FROM page_ocr WHERE hash=? ORDER BY page")?;
        Ok(stmt
            .query_map([hash], |r| {
                Ok(Recognition {
                    hash: hash.to_owned(),
                    page: r.get(0)?,
                    engine: r.get(1)?,
                    text: r.get(2)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?)
    }
    pub fn save_recognition(&mut self, item: &Recognition) -> Result<()> {
        ensure!(
            valid_hash(&item.hash) && self.object(&item.hash).is_file(),
            "附件已不可用"
        );
        ensure!(
            matches!(item.engine.as_str(), "Apple Vision" | "Tesseract")
                && item.page > 0
                && item.text.len() <= 128 * 1024
                && !item.text.contains('\0'),
            "识别文本不符合要求"
        );
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let text = item.text.trim();
        let changed = tx.execute(
            "UPDATE fulltext SET content=?1 WHERE hash=?2 AND page=?3 AND content=''
             AND NOT EXISTS (SELECT 1 FROM page_ocr WHERE hash=?2 AND page=?3)",
            params![text, item.hash, item.page],
        )?;
        ensure!(changed == 1, "该页已有文字、已识别或未建立索引");
        tx.execute(
            "INSERT INTO page_ocr(hash,page,engine,content) VALUES(?,?,?,?)",
            params![item.hash, item.page, item.engine, text],
        )?;
        tx.commit()?;
        Ok(())
    }
    /// Reset only derived OCR text. Keep imported page text, marks, and PDF bytes.
    pub fn reset_ocr(&mut self, hash: &str, page: u32) -> Result<()> {
        ensure!(valid_hash(hash) && page > 0, "无效附件或页码");
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        ensure!(tx.execute("UPDATE fulltext SET content='' WHERE hash=?1 AND page=?2 AND content=(SELECT content FROM page_ocr WHERE hash=?1 AND page=?2)",
                           params![hash,page])?==1,"未找到匹配的识别记录");
        tx.execute(
            "DELETE FROM page_ocr WHERE hash=? AND page=?",
            params![hash, page],
        )?;
        tx.commit()?;
        Ok(())
    }
}
