//! A rebuildable, device-local reading copy per paper. Sync, backup and
//! conflict resolution continue to use immutable objects and revisions.
use super::*;
use crate::objects::{checked_read, publish, valid_hash};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{ErrorKind, Write},
};
use tempfile::NamedTempFile;

fn inspect(path: &Path) -> Result<Option<fs::Metadata>> {
    let stat = match path.symlink_metadata() {
        Ok(m) => m,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(
            stat.file_attributes() & 0x400 == 0,
            "文献目录不能使用重解析点"
        );
    }
    ensure!(
        stat.is_dir() || stat.is_file(),
        "文献目录内存在链接或非普通文件"
    );
    Ok(Some(stat))
}
fn directory(path: &Path) -> Result<()> {
    if inspect(path)?.is_none() {
        fs::create_dir(path)?
    }
    ensure!(inspect(path)?.is_some_and(|m| m.is_dir()), "文献目录不可用");
    Ok(())
}
fn protect(path: &Path) -> Result<()> {
    let target = path.with_file_name(format!(
        "外部修改-{}-{}",
        uid(),
        path.file_name().unwrap().to_string_lossy()
    ));
    ensure!(inspect(&target)?.is_none(), "保留文件已存在");
    fs::rename(path, target)?;
    Ok(())
}
fn markdown(dir: &Path, name: &str, body: &str) -> Result<()> {
    let path = dir.join(name);
    let text = format!("<!-- Adatom v1 {} -->\n{}", digest(body.as_bytes()), body);
    if let Some(meta) = inspect(&path)? {
        ensure!(meta.is_file(), "文献说明文件异常");
        let old = checked_read(&path, 64 * 1024 * 1024)?;
        if old == text.as_bytes() {
            return Ok(());
        }
        let intact = std::str::from_utf8(&old)
            .ok()
            .and_then(|s| s.split_once('\n'))
            .is_some_and(|(first, tail)| {
                first == format!("<!-- Adatom v1 {} -->", digest(tail.as_bytes()))
            });
        if !intact {
            protect(&path)?
        }
    }
    let mut new = NamedTempFile::new_in(dir)?;
    new.write_all(text.as_bytes())?;
    new.as_file().sync_all()?;
    new.persist(path)?;
    Ok(())
}
fn text<'a>(r: &'a Revision, key: &str) -> &'a str {
    r.data[key].as_str().unwrap_or("").trim()
}
fn block(body: &mut String, title: &str, value: &str) {
    if !value.is_empty() {
        body.push_str(&format!("\n## {title}\n\n{value}\n"));
    }
}
fn summary_block(info: &mut String, r: &Revision, paper: &Revision) {
    let model = text(r, "model");
    let body = text(r, "text");
    if text(r, "version") != "adatom-reading-v1" || text(r, "scope") != "full" {
        block(info, &format!("AI 摘要 · {model}"), body);
        return;
    }
    let hash = text(r, "hash");
    let source = if valid_hash(hash)
        && paper.data["files"]
            .as_array()
            .is_some_and(|files| files.iter().any(|f| f["hash"] == hash))
    {
        format!("[对应 PDF](PDF-{hash}.pdf)")
    } else {
        "旧附件（不在当前条目）".into()
    };
    let pages = r.data["pageCount"].as_u64().unwrap_or(0);
    let empty = r.data["emptyPages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_u64)
        .map(|n| n.to_string())
        .collect::<Vec<_>>();
    let readable = pages.saturating_sub(empty.len() as u64);
    let mut note = format!(
        "{source} · {readable} / {pages} 页有可提取文字。文中 [p.数字] 表示 PDF 物理页，关键数据请核对原页。"
    );
    if !empty.is_empty() {
        note.push_str(&format!("第 {} 页未提取到文字。", empty.join("、")));
    }
    block(
        info,
        &format!("全文阅读摘要 · {model}"),
        &format!("{note}\n\n{body}"),
    );
}
fn paper_name(title: &str, doc: &str) -> String {
    let title = title
        .chars()
        .filter(|c| c.is_alphanumeric() || " -_".contains(*c))
        .take(40)
        .collect::<String>();
    format!("{} · {doc}", title.trim().trim_start_matches('-'))
}

impl Store {
    fn article_path(&self, r: &Revision) -> Result<PathBuf> {
        ensure!(valid_id(&r.doc) && r.data["kind"] == "paper", "无效文献");
        // Initial title makes the path stable across edits to the citation key,
        // translated title, or upstream catalogue.
        let title: String = self.db.query_row(
            "SELECT json_extract(data,'$.title') FROM revisions WHERE doc=? ORDER BY seq LIMIT 1",
            [&r.doc],
            |row| row.get(0),
        )?;
        let root = self.root.join("articles");
        directory(&root)?;
        let name = paper_name(&title, &r.doc);
        let dir = root.join(&name);
        let bin = self.root.join("articles-trash");
        directory(&bin)?;
        let trash = bin.join(&name);
        let (target, previous) = if r.data["deleted"] == true {
            (trash, dir)
        } else {
            (dir, trash)
        };
        if let Some(m) = inspect(&previous)? {
            ensure!(
                m.is_dir() && inspect(&target)?.is_none(),
                "文献文件夹有冲突，已保留两份"
            );
            fs::rename(previous, &target)?;
        }
        directory(&target)?;
        Ok(target)
    }

    fn materialize(&self, p: &Revision, related: &[&Revision], verify: bool) -> Result<PathBuf> {
        let dir = self.article_path(p)?;
        let mut info = format!("# {}\n\n{}\n", text(p, "title"), text(p, "titleZh"));
        let authors = p.data["authors"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<Vec<_>>()
            .join(" · ");
        let citation = [
            authors.as_str(),
            text(p, "journal"),
            text(p, "year"),
            text(p, "doi"),
            text(p, "citeKey"),
        ]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ");
        block(&mut info, "书目信息", &citation);
        block(&mut info, "作者摘要", text(p, "abstract"));
        block(&mut info, "作者摘要简述（中文）", text(p, "abstractZh"));
        block(&mut info, "中文书目整理", text(p, "zhModel"));
        let mut notes = format!("# {}\n", text(p, "title"));
        for v in related {
            match text(v, "kind") {
                "summary" => summary_block(&mut info, v, p),
                "note" => block(&mut notes, "笔记", text(v, "text")),
                "mark" => {
                    let excerpt = [text(v, "text"), text(v, "comment")]
                        .into_iter()
                        .filter(|s| !s.is_empty())
                        .collect::<Vec<_>>()
                        .join("\n\n");
                    block(
                        &mut notes,
                        &format!("批注 · 第 {} 页", v.data["page"]),
                        &excerpt,
                    );
                }
                _ => {}
            }
        }
        let mut keep = BTreeSet::new();
        let mut attachments = String::new();
        for f in p.data["files"].as_array().into_iter().flatten() {
            let Some(hash) = f["hash"].as_str().filter(|h| valid_hash(h)) else {
                continue;
            };
            let source = self.object(hash);
            let Some(original) = inspect(&source)? else {
                continue;
            };
            ensure!(original.is_file(), "附件源不可用");
            let name = format!("PDF-{hash}.pdf");
            if !keep.insert(name.clone()) {
                continue;
            }
            let path = dir.join(&name);
            let mut create = true;
            if let Some(m) = inspect(&path)? {
                ensure!(m.is_file(), "文献 PDF 路径异常");
                if m.len() != original.len()
                    || (verify && digest(&checked_read(&path, MAX_PDF)?) != hash)
                {
                    protect(&path)?;
                } else {
                    create = false
                }
            }
            if create {
                let bytes = self.read_pdf(hash)?;
                publish(&path, &bytes)?;
            }
            attachments.push_str(&format!("- [原文 {}]({name})\n", keep.len()));
        }
        // Release only exact generated bytes, never a user edit or a link.
        for entry in fs::read_dir(&dir)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if keep.contains(&name) {
                continue;
            }
            if let Some(hash) = name
                .strip_prefix("PDF-")
                .and_then(|v| v.strip_suffix(".pdf"))
                .filter(|v| valid_hash(v))
            {
                let path = entry.path();
                ensure!(inspect(&path)?.is_some_and(|m| m.is_file()), "附件副本异常");
                if digest(&checked_read(&path, MAX_PDF)?) == hash {
                    fs::remove_file(path)?
                } else {
                    protect(&path)?
                }
            }
        }
        block(&mut info, "本机附件", attachments.trim());
        let hint =
            "\n---\n\nAdatom 本机阅读副本。请在文献库中修改，手动编辑的副本不会写回文献库。\n";
        info.push_str(hint);
        notes.push_str(hint);
        markdown(&dir, "文献.md", &info)?;
        markdown(&dir, "笔记.md", &notes)?;
        Ok(dir)
    }

    /// Return only server-resolved paths. Exclude conflicted documents from
    /// replacement until their revisions agree.
    pub fn article_folders(&self, one: Option<&str>) -> Result<Vec<PathBuf>> {
        let heads = self.heads()?;
        let conflicts = heads
            .windows(2)
            .filter(|v| v[0].doc == v[1].doc)
            .map(|v| &v[0].doc)
            .collect::<BTreeSet<_>>();
        let mut related = BTreeMap::<&str, Vec<&Revision>>::new();
        let mut blocked = BTreeSet::new();
        for v in &heads {
            if !matches!(text(v, "kind"), "note" | "mark" | "summary") {
                continue;
            }
            let parent = text(v, "paper");
            if conflicts.contains(&v.doc) {
                blocked.insert(parent);
            }
            if v.data["deleted"] != true {
                related.entry(parent).or_default().push(v)
            }
        }
        let mut result = vec![];
        let mut failure = None;
        for p in heads
            .iter()
            .filter(|r| text(r, "kind") == "paper" && one.is_none_or(|id| id == r.doc))
        {
            if conflicts.contains(&p.doc) || blocked.contains(p.doc.as_str()) {
                continue;
            }
            let mut notes = related.remove(p.doc.as_str()).unwrap_or_default();
            notes.sort_by_key(|r| r.created);
            match self.materialize(p, &notes, one.is_some()) {
                Ok(path) => result.push(path),
                Err(e) => {
                    failure.get_or_insert(e);
                }
            }
        }
        if let Some(e) = failure {
            return Err(e.context("部分文献文件夹未更新，原始书目与附件仍由文献库管理"));
        }
        ensure!(
            one.is_none() || result.len() == 1,
            "文献不存在或版本有冲突，请先检查同步状态"
        );
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn folders_are_local_rebuildable_reversible_copies() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut db = Store::open(root.path())?;
        let pdf = b"%PDF-1.4\nstartxref\n1\n%%EOF";
        let hash = db.store_pdf(pdf)?;
        let paper = Edit::new(
            json!({"kind":"paper","title":"../../A","titleZh":"甲","abstract":"English","abstractZh":"中文","files":[{"hash":hash,"name":"../evil.pdf"}]}),
        );
        let note = Edit::new(json!({"kind":"note","paper":paper.doc,"text":"Test note"}));
        let prior =
            Edit::new(json!({"kind":"summary","paper":paper.doc,"text":"Earlier","model":"local"}));
        let reading = Edit::new(
            json!({"kind":"summary","paper":paper.doc,"hash":hash,"text":"实测 [p.1]","pageCount":3,"emptyPages":[2],"parts":1,"scope":"full","model":"Synthetic","version":"adatom-reading-v1","evidence":[{"page":1,"excerpt":"source"}],"unverifiedPages":[]}),
        );
        let mut saved = db.edit(vec![paper, note, prior, reading])?.remove(0);
        let dir = db.article_folders(Some(&saved.doc))?.remove(0);
        let copy = dir.join(format!("PDF-{hash}.pdf"));
        assert_eq!(fs::read(&copy)?, pdf);
        assert!(dir.starts_with(root.path().join("articles")));
        let info = fs::read_to_string(dir.join("文献.md"))?;
        for label in [
            "中文",
            "English",
            "Earlier",
            "全文阅读摘要 · Synthetic",
            "2 / 3 页",
            "第 2 页",
            "实测 [p.1]",
        ] {
            assert!(info.contains(label), "{label}");
        }
        assert!(info.contains(&format!("[对应 PDF](PDF-{hash}.pdf)")));
        let notes = dir.join("笔记.md");
        assert!(fs::read_to_string(&notes)?.contains("Test note"));
        let stamp = fs::metadata(&notes)?.modified()?;
        db.article_folders(None)?;
        assert_eq!(stamp, fs::metadata(&notes)?.modified()?);
        fs::write(&notes, "do not overwrite")?;
        fs::write(&copy, "retained")?;
        db.article_folders(Some(&saved.doc))?;
        assert_eq!(db.read_pdf(&hash)?, pdf);
        assert_eq!(fs::read(copy)?, pdf);
        assert_eq!(
            fs::read_dir(&dir)?
                .flatten()
                .filter(|v| v.file_name().to_string_lossy().starts_with("外部修改"))
                .count(),
            2
        );
        for flag in [true, false] {
            let mut data = saved.data.clone();
            data["deleted"] = json!(flag);
            data["title"] = json!("renamed");
            saved = db
                .edit(vec![Edit {
                    doc: saved.doc,
                    parents: vec![saved.rev],
                    data,
                }])?
                .remove(0);
            db.article_folders(None)?;
            assert_ne!(dir.exists(), flag);
        }
        #[cfg(unix)]
        {
            fs::remove_file(&notes)?;
            std::os::unix::fs::symlink(root.path(), &notes)?;
            assert!(db.article_folders(None).is_err());
        }
        Ok(())
    }
}
