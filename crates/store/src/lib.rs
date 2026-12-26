//! Offline library. Files are immutable and revisions use optimistic concurrency.
mod articles;
mod audit;
pub use audit::Audit;
mod backup;
mod capacity;
mod folder;
pub use folder::{PersonalKind, PersonalSync, SyncReport};
mod objects;
mod ocr;
mod project_path;
mod research;
pub use ocr::Recognition;
pub use project_path::valid_project_path;
pub use research::Selection;
mod zotero;

pub use objects::{MAX_PDF, digest};
pub use zotero::ImportReport;

use anyhow::{Context, Result, bail, ensure};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub struct Store {
    db: Connection,
    root: PathBuf,
}

pub fn uid() -> String {
    Uuid::new_v4().to_string()
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn valid_id(s: &str) -> bool {
    s.len() == 36 && Uuid::parse_str(s).is_ok_and(|id| id.to_string() == s)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Revision {
    pub rev: String,
    pub doc: String,
    pub device: String,
    pub created: i64,
    pub parents: Vec<String>,
    pub data: Value,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    pub doc: String,
    pub parents: Vec<String>,
    pub data: Value,
}

impl Edit {
    pub fn new(data: Value) -> Self {
        Self {
            doc: uid(),
            parents: vec![],
            data,
        }
    }
}

impl Revision {
    fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Self> {
        let parse = |index: usize| -> rusqlite::Result<Value> {
            serde_json::from_str(&row.get::<_, String>(index)?).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    index,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })
        };
        Ok(Self {
            rev: row.get(0)?,
            doc: row.get(1)?,
            device: row.get(2)?,
            created: row.get(3)?,
            parents: serde_json::from_value(parse(4)?).map_err(|e| {
                rusqlite::Error::FromSqlConversionFailure(
                    4,
                    rusqlite::types::Type::Text,
                    Box::new(e),
                )
            })?,
            data: parse(5)?,
        })
    }

    fn validate(&self) -> Result<()> {
        ensure!(
            [&self.rev, &self.doc, &self.device]
                .iter()
                .all(|s| valid_id(s)),
            "记录 ID 无效"
        );
        ensure!(
            self.created >= 0
                && self.parents.len() < 256
                && self
                    .parents
                    .iter()
                    .collect::<std::collections::HashSet<_>>()
                    .len()
                    == self.parents.len()
                && self.parents.iter().all(|p| valid_id(p) && p != &self.rev),
            "无效版本关系"
        );
        let d = &self.data;
        ensure!(
            serde_json::to_vec(d)?.len() <= 4 * 1024 * 1024,
            "单条记录超过 4 MiB"
        );
        if let Some(deleted) = d.get("deleted") {
            ensure!(deleted.is_boolean(), "删除状态无效");
        }
        let string = |k: &str| d[k].as_str().context("缺少必要文本字段");
        match string("kind")? {
            "paper" => {
                ensure!(!string("title")?.trim().is_empty(), "请输入题名");
                for k in ["tags", "collections", "authors"] {
                    if let Some(v) = d.get(k) {
                        ensure!(
                            v.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
                            "作者、标签和集合必须为文本列表"
                        );
                    }
                }
                for k in [
                    "doi",
                    "year",
                    "journal",
                    "status",
                    "abstract",
                    "titleZh",
                    "abstractZh",
                    "zhSource",
                    "zhModel",
                    "citeKey",
                    "volume",
                    "issue",
                    "pages",
                    "publisher",
                    "url",
                    "type",
                    "source",
                    "added",
                ] {
                    ensure!(d.get(k).is_none_or(Value::is_string), "无效书目信息 {k}");
                }
                if let Some(arr) = d.get("files") {
                    for file in arr.as_array().context("附件列表无效")? {
                        ensure!(file["name"].is_string(), "附件名无效");
                        ensure!(
                            file["hash"].as_str().is_some_and(|h| objects::valid_hash(h)
                                || (h.is_empty() && file["source"].is_string())),
                            "无效附件指纹"
                        );
                    }
                }
            }
            "note" | "intent" | "mark" | "summary" | "vector" => {
                ensure!(valid_id(string("paper")?), "文献 ID 无效");
                if let Some(hash) = d.get("hash") {
                    ensure!(
                        hash.as_str()
                            .is_some_and(|h| h.is_empty() || objects::valid_hash(h)),
                        "附件指纹无效"
                    );
                }
                if let Some(items) = d.get("observations") {
                    let list = items.as_array().context("摘录不是列表")?;
                    ensure!(
                        d["kind"] == "intent" && list.len() <= 128,
                        "每条引用最多 128 条摘录"
                    );
                    let mut seen = std::collections::HashSet::new();
                    for item in list {
                        let id = item["id"].as_str().context("摘录缺少 ID")?;
                        ensure!(valid_id(id) && seen.insert(id), "摘录 ID 无效或重复");
                        ensure!(
                            matches!(
                                item["origin"].as_str(),
                                Some("reported" | "estimated" | "calculated")
                            ),
                            "摘录来源无效"
                        );
                        for field in [
                            "quantity",
                            "value",
                            "unit",
                            "uncertainty",
                            "conditions",
                            "runId",
                            "method",
                        ] {
                            let v = item[field].as_str().context("摘录缺少必要文本字段")?;
                            ensure!(
                                v.chars().count() <= 1024
                                    && (!matches!(field, "quantity" | "value")
                                        || !v.trim().is_empty()),
                                "摘录字段为空或过长"
                            );
                        }
                    }
                }
                if d["kind"] == "summary" && d["version"] == "adatom-reading-v1" {
                    validate_reading(d)?;
                }
                if d["kind"] == "vector" {
                    let n = d["dimension"].as_u64().context("向量未标注维度")?;
                    ensure!(
                        (1..=16384).contains(&n)
                            && d["dtype"] == "float32"
                            && d["metric"] == "cosine"
                            && d["normalization"] == "l2",
                        "向量空间无效"
                    );
                    ensure!(
                        !string("model")?.is_empty()
                            && !string("version")?.is_empty()
                            && objects::valid_hash(string("summaryHash")?),
                        "向量来源无效"
                    );
                    let values = d["values"].as_array().context("缺少向量")?;
                    ensure!(
                        values.len() == n as usize && values.iter().all(Value::is_number),
                        "向量维度不匹配"
                    );
                    let norm = values
                        .iter()
                        .map(|v| v.as_f64().unwrap_or(f64::NAN).powi(2))
                        .sum::<f64>();
                    ensure!((norm - 1.0).abs() < 1e-4, "向量归一化异常");
                }
                if d["kind"] == "mark" {
                    ensure!(
                        d["page"].as_u64().is_some_and(|n| n > 0 && n < 1_000_000),
                        "批注页码无效"
                    );
                    for rect in d["rects"].as_array().context("批注位置无效")? {
                        ensure!(
                            rect.as_array()
                                .is_some_and(|r| r.len() == 4 && r.iter().all(Value::is_number)),
                            "批注坐标无效"
                        );
                    }
                }
            }
            "manuscript" => {
                ensure!(
                    matches!(string("engine")?, "pdflatex" | "xelatex"),
                    "无效排版引擎"
                );
                ensure!(string("tex")?.len() <= 2 * 1024 * 1024, "稿件太大");
                if let Some(extra) = d.get("sources") {
                    let files = extra.as_object().context("稿件文件列表无效")?;
                    ensure!(files.len() <= 256, "稿件文件过多");
                    let mut names = std::collections::BTreeSet::from(["main.tex".to_owned()]);
                    for (path, text) in files {
                        let name = path.to_lowercase();
                        ensure!(
                            valid_project_path(path)
                                && name.rsplit_once('.').is_some_and(|(_, ext)| matches!(
                                    ext,
                                    "tex" | "ltx" | "bib" | "md" | "txt"
                                ))
                                && names.insert(name)
                                && text.as_str().is_some_and(
                                    |v| v.len() <= 2 * 1024 * 1024 && !v.contains('\0')
                                ),
                            "稿件文件路径、类型或大小不符合要求"
                        );
                    }
                    for name in &names {
                        ensure!(
                            !name
                                .match_indices('/')
                                .any(|(index, _)| names.contains(&name[..index])),
                            "稿件文件与目录同名"
                        );
                    }
                }
                for k in ["project", "title", "template"] {
                    string(k)?;
                }
            }
            "candidate" => {
                if let Some(review) = d.get("valueReview") {
                    ensure!(
                        review["priority"].is_boolean()
                            && matches!(review["basis"].as_str(), Some("title" | "abstract"))
                            && ["model", "why", "check"].iter().all(|k| review[*k]
                                .as_str()
                                .is_some_and(|s| !s.trim().is_empty() && s.len() <= 4096)),
                        "候选价值评估格式无效"
                    );
                }
                ensure!(
                    d.get("reminder")
                        .is_none_or(|v| v == "keep" || v == "dismissed")
                        && d.get("remindAfter")
                            .is_none_or(|v| v.as_u64().is_some_and(|n| n <= 8_640_000_000_000_000)),
                    "提醒时间或状态无效"
                );
            }
            "subscription" => {}
            _ => bail!("不支持的记录类型"),
        }
        Ok(())
    }
}

fn validate_reading(data: &Value) -> Result<()> {
    let count = data["pageCount"].as_u64().context("摘要页数无效")?;
    ensure!(
        (1..100_000).contains(&count)
            && data["scope"] == "full"
            && data["parts"].as_u64().is_some_and(|n| n > 0)
            && data["hash"].as_str().is_some_and(objects::valid_hash)
            && ["model", "text"]
                .iter()
                .all(|k| data[*k].as_str().is_some_and(|s| !s.trim().is_empty())),
        "全文阅读记录不完整"
    );
    let mut empty = std::collections::HashSet::new();
    for item in data["emptyPages"].as_array().context("缺少空白页清单")? {
        let page = item.as_u64().context("空白页码无效")?;
        ensure!(
            (1..=count).contains(&page) && empty.insert(page),
            "空白页码重复或越界"
        );
    }
    ensure!(
        data["unverifiedPages"]
            .as_array()
            .is_some_and(|a| a.iter().all(Value::is_u64)),
        "待核对页码无效"
    );
    let mut pages = std::collections::HashSet::new();
    for item in data["evidence"].as_array().context("缺少摘要来源页")? {
        let page = item["page"].as_u64().context("来源页码无效")?;
        ensure!(
            (1..=count).contains(&page)
                && !empty.contains(&page)
                && pages.insert(page)
                && item["excerpt"]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty()),
            "摘要来源页重复、空白或越界"
        );
    }
    ensure!(!pages.is_empty(), "缺少摘要来源页");
    Ok(())
}

const SELECT: &str = "SELECT rev,doc,device,created,parents,data FROM revisions";
fn setting(db: &Connection, name: &str) -> Result<String> {
    Ok(
        db.query_row("SELECT value FROM settings WHERE name=?", [name], |r| {
            r.get(0)
        })?,
    )
}

fn head_ids(db: &Connection, doc: &str) -> Result<Vec<String>> {
    Ok(db
        .prepare("SELECT rev FROM heads WHERE doc=? ORDER BY rev")?
        .query_map([doc], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

fn load_rev(db: &Connection, rev: &str) -> Result<Option<Revision>> {
    Ok(db
        .query_row(&format!("{SELECT} WHERE rev=?"), [rev], Revision::read)
        .optional()?)
}

// Call only inside an immediate transaction. A remote revision consumes just its
// parents. Other heads survive until the user explicitly resolves the conflict.
fn apply(db: &Connection, r: &Revision, local: bool) -> Result<()> {
    r.validate()?;
    if r.parents.is_empty()
        && let Some(id) = head_ids(db, &r.doc)?.first()
    {
        let prev = load_rev(db, id)?.context("活动记录缺失")?;
        ensure!(
            prev.data["kind"] == r.data["kind"] && prev.data["paper"] == r.data["paper"],
            "同一记录类型或归属不一致"
        );
    }
    for p in &r.parents {
        let prev = load_rev(db, p)?.context("缺少父版本")?;
        ensure!(
            prev.doc == r.doc
                && prev.data["kind"] == r.data["kind"]
                && prev.data["paper"] == r.data["paper"],
            "版本所属记录不一致"
        );
    }
    db.execute(
        "INSERT INTO revisions(rev,doc,device,created,parents,data) VALUES(?,?,?,?,?,?)",
        params![
            r.rev,
            r.doc,
            r.device,
            r.created,
            serde_json::to_string(&r.parents)?,
            r.data.to_string()
        ],
    )?;
    for parent in &r.parents {
        db.execute("DELETE FROM heads WHERE rev=?", [parent])?;
    }
    db.execute(
        "INSERT INTO heads(rev,doc) VALUES(?,?)",
        params![r.rev, r.doc],
    )?;
    if local {
        db.execute("INSERT INTO outbox(rev) VALUES(?)", [&r.rev])?;
    }
    Ok(())
}

fn save(db: &Connection, mut edit: Edit) -> Result<Revision> {
    edit.parents.sort();
    ensure!(
        head_ids(db, &edit.doc)? == edit.parents,
        "记录已更新或存在冲突，请刷新后再保存"
    );
    if let Some(paper) = edit.data.get("paper") {
        ensure!(db.query_row("SELECT EXISTS(SELECT 1 FROM current_docs WHERE doc=? AND json_extract(data,'$.kind')='paper')",[paper.as_str().unwrap_or("")],|r|r.get::<_,bool>(0))?,"关联文献不存在");
    }
    let r = Revision {
        rev: uid(),
        doc: edit.doc,
        created: now(),
        device: setting(db, "device")?,
        data: edit.data,
        parents: edit.parents,
    };
    apply(db, &r, true)?;
    Ok(r)
}

impl Store {
    /// Refuse to migrate, initialize, or modify a mismatched archive disk.
    pub fn open_archive(dir: &Path, identity: &str, pair: bool) -> Result<Self> {
        ensure!(
            !identity.trim().is_empty() && identity.len() <= 1024,
            "归档卷标记无效"
        );
        let file = dir.join("library.sqlite3");
        if dir.try_exists()? {
            ensure!(
                fs::symlink_metadata(dir)?.is_dir(),
                "归档目录不是本地文件夹"
            );
        }
        if file.try_exists()? {
            ensure!(fs::symlink_metadata(&file)?.is_file(), "归档数据库类型异常");
            let db =
                Connection::open_with_flags(&file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
            db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
            let expected: Option<String> = db
                .query_row(
                    "SELECT value FROM preferences WHERE name='volume'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            ensure!(
                expected.as_deref().map_or(pair, |v| v == identity),
                "归档卷不匹配"
            );
        } else {
            ensure!(pair, "请先配对");
        }
        Self::open(dir)
    }

    pub fn open(dir: impl AsRef<Path>) -> Result<Self> {
        let root = dir.as_ref().to_owned();
        fs::create_dir_all(root.join("objects"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if root.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
                n == "local-v1"
                    || n == "station-library"
                    || n.strip_prefix("lib-").is_some_and(valid_id)
            }) {
                fs::set_permissions(&root, fs::Permissions::from_mode(0o700))?;
            }
        }
        let mut db = Connection::open(root.join("library.sqlite3"))?;
        db.busy_timeout(Duration::from_secs(5))?;
        db.execute_batch(
            "PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;",
        )?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: i64 = tx.pragma_query_value(None, "user_version", |r| r.get(0))?;
        match version {
            0 => {
                ensure!(
                    tx.query_row("SELECT count(*) FROM sqlite_master", [], |r| r
                        .get::<_, i64>(0))?
                        == 0,
                    "非空数据库未识别，已停止初始化"
                );
                tx.execute_batch(include_str!("schema.sql"))?;
                for name in ["library", "device"] {
                    tx.execute("INSERT INTO settings VALUES(?,?)", params![name, uid()])?;
                }
            }
            1 | 2 => {}
            _ => bail!("库版本 {version} 超出当前支持范围。已停止写入。"),
        }
        if version < 2 {
            tx.execute_batch(include_str!("v2.sql"))?;
        }
        for name in ["library", "device"] {
            ensure!(valid_id(&setting(&tx, name)?), "库标识异常");
        }
        tx.commit()?;
        Ok(Self { db, root })
    }

    pub fn library_id(&self) -> Result<String> {
        setting(&self.db, "library")
    }
    pub fn device_id(&self) -> Result<String> {
        setting(&self.db, "device")
    }

    pub fn heads(&self) -> Result<Vec<Revision>> {
        Ok(self
            .db
            .prepare(&format!(
                "{SELECT} WHERE rev IN (SELECT rev FROM heads) ORDER BY doc,rev"
            ))?
            .query_map([], Revision::read)?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn current_revision(&self, doc: &str, rev: &str) -> Result<bool> {
        Ok(head_ids(&self.db, doc)? == [rev])
    }

    /// External model requests are opt-in on the exact, current paper revision.
    pub fn permits_model(&self, doc: &str, rev: &str) -> Result<bool> {
        if !self.current_revision(doc, rev)? {
            return Ok(false);
        }
        let r = load_rev(&self.db, rev)?.context("文献版本不存在")?;
        Ok(r.data["kind"] == "paper" && r.data["deleted"] != true && r.data["localOnly"] == false)
    }
    pub fn history(&self, doc: &str) -> Result<Vec<Revision>> {
        Ok(self
            .db
            .prepare(&format!("{SELECT} WHERE doc=? ORDER BY seq DESC"))?
            .query_map([doc], Revision::read)?
            .collect::<rusqlite::Result<_>>()?)
    }

    pub fn edit(&mut self, edits: Vec<Edit>) -> Result<Vec<Revision>> {
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let saved = edits
            .into_iter()
            .map(|e| save(&tx, e))
            .collect::<Result<Vec<_>>>()?;
        tx.commit()?;
        Ok(saved)
    }

    pub fn snapshot(&self) -> Result<Value> {
        let progress=self.db.prepare("SELECT hash,page,zoom,position,last_read FROM progress")?.query_map([],|r|Ok(json!({"hash":r.get::<_,String>(0)?,"page":r.get::<_,u32>(1)?,"zoom":r.get::<_,u32>(2)?,"position":r.get::<_,f64>(3)?,"lastRead":r.get::<_,i64>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
        let strings = |sql: &str| -> Result<Vec<String>> {
            Ok(self
                .db
                .prepare(sql)?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?)
        };
        let hashes = self.hashes(false)?;
        let available = hashes
            .iter()
            .filter(|h| self.object(h).is_file())
            .collect::<Vec<_>>();
        Ok(
            json!({"library":self.library_id()?,"device":self.device_id()?,"revisions":self.heads()?,
            "personalSync":self.personal_sync()?,"folder":self.preference("folder")?,"idleMinutes":self.preference("idle")?.and_then(|s|s.parse::<u32>().ok()).unwrap_or(5),
            "lastSync":self.preference("lastsync")?.and_then(|v|serde_json::from_str::<Value>(&v).ok()),
            "pending":self.db.query_row("SELECT count(*) FROM outbox",[],|r|r.get::<_,i64>(0))?,
            "progress":progress,"available":available,"indexed":strings("SELECT hash FROM indexed WHERE version=1")?,
            "downloaded":strings("SELECT substr(name,7) FROM preferences WHERE name LIKE 'cache/%' AND value='download'")?,
            "pinned":strings("SELECT hash FROM pinned")?}),
        )
    }

    pub fn progress(&self, hash: &str, page: u32, zoom: u32, position: f64) -> Result<()> {
        ensure!(
            objects::valid_hash(hash)
                && page > 0
                && (25..=400).contains(&zoom)
                && (0.0..=1.0).contains(&position),
            "阅读位置无效"
        );
        self.db.execute(
            "INSERT OR REPLACE INTO progress VALUES(?,?,?,?,?)",
            params![hash, page, zoom, position, now()],
        )?;
        Ok(())
    }

    pub fn preference(&self, name: &str) -> Result<Option<String>> {
        Ok(self
            .db
            .query_row("SELECT value FROM preferences WHERE name=?", [name], |r| {
                r.get(0)
            })
            .optional()?)
    }
    pub fn set_preference(&self, name: &str, value: &str) -> Result<()> {
        self.db.execute(
            "INSERT OR REPLACE INTO preferences VALUES(?,?)",
            params![name, value],
        )?;
        Ok(())
    }
}
