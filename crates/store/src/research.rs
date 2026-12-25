//! Narrow, detached dataset for external analysis. Never expose the live
//! library or copy its tables, API settings, other notes, or file paths.
use super::*;
use tempfile::NamedTempFile;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    pub intent_revision: String,
    pub paper_revision: String,
}

fn current(tx: &Connection, rev: &str, kind: &str) -> Result<Revision> {
    ensure!(valid_id(rev), "版本号无效");
    let row = load_rev(tx, rev)?.context("该版本不存在")?;
    ensure!(
        row.data["kind"] == kind && row.data["deleted"] != true && head_ids(tx, &row.doc)? == [rev],
        "记录已修改、删除或有冲突，请刷新核对"
    );
    row.validate()?;
    Ok(row)
}

impl Store {
    pub fn export_observations(&self, selections: &[Selection], path: &Path) -> Result<usize> {
        ensure!(
            !selections.is_empty() && selections.len() <= 100_000,
            "请选择有数据摘录的引用"
        );
        ensure!(
            path.extension().is_some_and(|x| x == "sqlite3") && !path.try_exists()?,
            "请使用全新的 .sqlite3 文件名"
        );
        let parent = path.parent().context("缺少目标目录")?.canonicalize()?;
        ensure!(
            !parent.starts_with(self.root.canonicalize()?),
            "请导出到文献库之外"
        );
        if let Some(folder) = self.preference("folder")? {
            ensure!(
                !parent.starts_with(folder),
                "请勿把明文数据写进加密交换目录"
            );
        }
        let stage = NamedTempFile::new_in(parent)?;
        let mut out = Connection::open(stage.path())?;
        let source = self.db.unchecked_transaction()?;
        let target = out.transaction()?;
        target.execute_batch(
            "PRAGMA user_version=1;
             CREATE TABLE observations(
                 intent_id TEXT NOT NULL, id TEXT NOT NULL, quantity TEXT NOT NULL,
                 value TEXT NOT NULL, unit TEXT NOT NULL, uncertainty TEXT NOT NULL,
                 origin TEXT NOT NULL, method TEXT NOT NULL, conditions TEXT NOT NULL, run_id TEXT NOT NULL,
                 paper_id TEXT NOT NULL, paper_revision TEXT NOT NULL, cite_key TEXT NOT NULL,
                 title TEXT NOT NULL, doi TEXT NOT NULL, year TEXT NOT NULL,
                 pdf_sha256 TEXT NOT NULL, page INTEGER, figure TEXT NOT NULL, excerpt TEXT NOT NULL,
                 intent_revision TEXT NOT NULL, project TEXT NOT NULL, manuscript TEXT NOT NULL, section TEXT NOT NULL,
                 PRIMARY KEY(intent_id,id)
             ) STRICT;
             CREATE INDEX by_run ON observations(run_id);
             CREATE INDEX by_paper ON observations(paper_id);
             CREATE INDEX by_quantity ON observations(quantity,unit);"
        )?;
        let mut count = 0;
        {
            let mut insert = target.prepare(
                "INSERT INTO observations VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            )?;
            for selected in selections {
                let intent = current(&source, &selected.intent_revision, "intent")?;
                let paper = current(&source, &selected.paper_revision, "paper")?;
                let d = &intent.data;
                ensure!(d["paper"] == paper.doc, "引用和文献不匹配");
                let data = d["observations"].as_array().context("引用没有数据")?;
                ensure!(!data.is_empty(), "引用没有摘录");
                let p = |k: &str| paper.data[k].as_str().unwrap_or("");
                let field = |k: &str| d[k].as_str().unwrap_or("");
                for observation in data {
                    let item = |k: &str| observation[k].as_str().unwrap_or("");
                    count += insert.execute(params![
                        intent.doc,
                        item("id"),
                        item("quantity"),
                        item("value"),
                        item("unit"),
                        item("uncertainty"),
                        item("origin"),
                        item("method"),
                        item("conditions"),
                        item("runId"),
                        paper.doc,
                        paper.rev,
                        p("citeKey"),
                        p("title"),
                        p("doi"),
                        p("year"),
                        field("hash"),
                        d["page"].as_i64(),
                        field("figure"),
                        field("text"),
                        intent.rev,
                        field("project"),
                        field("manuscript"),
                        field("section")
                    ])?;
                }
            }
        }
        target.commit()?;
        source.commit()?;
        out.close().map_err(|(_, e)| e)?;
        stage.as_file().sync_all()?;
        stage.persist_noclobber(path)?;
        Ok(count)
    }
}
