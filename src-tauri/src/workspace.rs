//! The native picker can remember the last folder. Each opening, including a
//! resume, issues a new session-scoped capability. The UI never
//! supplies an absolute path. Listing a cloud folder reads metadata only.
use crate::Library;
use adatom_store::{digest, uid};
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeSet, VecDeque},
    fs::{self, Metadata, OpenOptions},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};

const TEXT: usize = 2 * 1024 * 1024;
const SAMPLE: usize = 512 * 1024;
const BINARY: usize = 64 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
const BATCH: usize = 16 * 1024 * 1024;

pub mod assistant;
mod bookmark;
mod files;
use files::{Expected, stamp};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    AgentStatus {
        id: String,
        run: String,
    },
    AgentDecision {
        id: String,
        run: String,
        key: String,
        allow: bool,
    },
    AgentCancel {
        id: String,
        run: String,
    },
    Open,
    Resume {
        key: String,
    },
    List {
        id: String,
        #[serde(default)]
        versions: Vec<(String, String)>,
    },
    Expand {
        id: String,
        path: String,
    },
    Read {
        id: String,
        path: String,
    },
    Compare {
        id: String,
        path: String,
    },
    CopyPath {
        id: String,
        path: String,
        directory: bool,
    },
    Rename {
        id: String,
        path: String,
        name: String,
        expected: Expected,
    },
    Trash {
        id: String,
        path: String,
        expected: Expected,
    },
    Save {
        id: String,
        changes: Vec<Change>,
    },
    Dirty {
        id: String,
        dirty: bool,
    },
    Close {
        id: String,
    },
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    path: String,
    text: String,
    // Absent only for a brand new file. Never silently overwrite on create.
    etag: Option<String>,
}

pub struct Workspace {
    root: PathBuf,
    id: String,
    #[cfg(unix)]
    inode: (u64, u64),
    pub dirty: bool,
    assistant: Option<std::sync::Arc<assistant::Control>>,
    cancelled: Option<String>,
    lazy: bool,
    expanded: BTreeSet<String>,
}

pub use adatom_store::valid_project_path as valid_path;

fn kind(name: &str) -> &'static str {
    let last = name.rsplit('/').next().unwrap_or("");
    if matches!(
        last,
        "POSCAR"
            | "CONTCAR"
            | "KPOINTS"
            | "INCAR"
            | "OUTCAR"
            | "OSZICAR"
            | "XDATCAR"
            | "EIGENVAL"
            | "DOSCAR"
    ) {
        return "data";
    }
    match last
        .rsplit_once('.')
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("tex" | "bib" | "md" | "txt" | "ltx") => "text",
        Some(
            "csv" | "tsv" | "dat" | "xyz" | "json" | "jsonl" | "cif" | "pdb" | "mol" | "sdf"
            | "vasp" | "in" | "out" | "log" | "xvg" | "xy" | "xsf" | "inp" | "cube" | "res" | "xml"
            | "yaml" | "yml" | "toml" | "ipynb" | "py" | "r" | "jl" | "m" | "cls" | "sty" | "bst"
            | "bbl" | "tikz" | "pgf" | "def" | "table",
        ) => "data",
        Some("png" | "jpg" | "jpeg" | "webp" | "gif") => "image",
        Some("pdf") => "pdf",
        Some("xlsx") => "sheet",
        _ => "other",
    }
}

fn ordinary(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Reject reparse links and junctions, including aliases into other roots.
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if meta.is_file() && meta.nlink() != 1 {
            return false;
        }
    }
    meta.is_file() || meta.is_dir()
}

fn inspect(path: &Path) -> Result<Option<Metadata>> {
    match path.symlink_metadata() {
        Ok(m) => {
            ensure!(ordinary(&m), "不能使用链接或特殊文件");
            Ok(Some(m))
        }
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}
fn read_file(path: &Path, limit: usize) -> Result<(Vec<u8>, Metadata)> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let reader = opts.open(path).context("请确认文件存在并已在本机可用")?;
    let m = reader.metadata()?;
    ensure!(ordinary(&m) && m.is_file(), "不能打开链接或特殊文件");
    let mut bytes = Vec::new();
    reader
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .context("请检查网盘同步状态或将文件设为离线可用")?;
    Ok((bytes, m))
}
fn decode(bytes: &[u8], partial: bool) -> Result<String> {
    let bytes = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    ensure!(!bytes.contains(&0), "二进制文件无法作为文本打开");
    let text = match std::str::from_utf8(bytes) {
        Ok(s) => s,
        Err(e) if partial && e.error_len().is_none() => {
            std::str::from_utf8(&bytes[..e.valid_up_to()])?
        }
        _ => bail!("请先将文本转换成 UTF-8 编码"),
    };
    Ok(text.replace("\r\n", "\n").replace('\r', "\n"))
}
fn encode(text: &str, original: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    if original.starts_with(b"\xef\xbb\xbf") {
        out.extend_from_slice(b"\xef\xbb\xbf");
    }
    let eol = if original.windows(2).any(|s| s == b"\r\n") {
        "\r\n"
    } else if original.contains(&b'\r') && !original.contains(&b'\n') {
        "\r"
    } else {
        "\n"
    };
    out.extend_from_slice(
        text.replace("\r\n", "\n")
            .replace('\r', "\n")
            .replace('\n', eol)
            .as_bytes(),
    );
    out
}

impl Workspace {
    fn open(path: &Path) -> Result<Self> {
        let root = path.canonicalize()?;
        ensure!(
            root.parent().is_some() && inspect(&root)?.is_some_and(|m| m.is_dir()),
            "请选择具体的项目文件夹"
        );
        #[cfg(unix)]
        let inode = {
            use std::os::unix::fs::MetadataExt;
            let m = root.metadata()?;
            (m.dev(), m.ino())
        };
        Ok(Self {
            id: uid(),
            root,
            dirty: false,
            assistant: None,
            cancelled: None,
            lazy: false,
            expanded: BTreeSet::new(),
            #[cfg(unix)]
            inode,
        })
    }
    fn verify(&self) -> Result<()> {
        ensure!(
            self.root.canonicalize()? == self.root,
            "项目路径已经改变，请重新打开"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            let m = self.root.metadata()?;
            ensure!(
                (m.dev(), m.ino()) == self.inode,
                "项目文件夹已被替换，请重新打开"
            );
        }
        Ok(())
    }
    // Walk every component. Never create directories during preflight.
    fn target(&self, name: &str, mkdir: bool) -> Result<PathBuf> {
        self.resolve(name, mkdir, false)
    }
    fn resolve(&self, name: &str, mkdir: bool, directory: bool) -> Result<PathBuf> {
        self.verify()?;
        ensure!(valid_path(name), "文件名或项目相对路径无效");
        let mut p = self.root.clone();
        let mut parts = name.split('/').peekable();
        while let Some(part) = parts.next() {
            p.push(part);
            if let Some(meta) = inspect(&p)? {
                ensure!(p.canonicalize()?.starts_with(&self.root), "路径超出项目");
                ensure!(
                    meta.is_dir() == (directory || parts.peek().is_some()),
                    "同名路径类型不符"
                );
            } else if parts.peek().is_some() && mkdir {
                fs::create_dir(&p)?;
                ensure!(
                    inspect(&p)?.is_some_and(|m| m.is_dir())
                        && p.canonicalize()?.starts_with(&self.root),
                    "无法安全创建目录"
                );
            }
        }
        Ok(p)
    }

    fn initial(&mut self) -> Result<Value> {
        let first = self.scan(640)?;
        if first["limited"] == true {
            self.lazy = true;
            self.list()
        } else {
            Ok(first)
        }
    }
    fn expand(&mut self, path: &str) -> Result<Value> {
        ensure!(valid_path(path), "目录不在项目内");
        self.verify()?;
        let mut dir = self.root.clone();
        let mut paths = vec![];
        for component in path.split('/') {
            dir.push(component);
            ensure!(
                inspect(&dir)?.is_some_and(|m| m.is_dir())
                    && dir.canonicalize()?.starts_with(&self.root),
                "目录已改变或不安全"
            );
            paths.push(
                dir.strip_prefix(&self.root)?
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
        }
        let old = self.expanded.clone();
        self.expanded.extend(paths);
        match self.list() {
            Ok(list) if list["limited"] != true => Ok(list),
            result => {
                self.expanded = old;
                result?;
                bail!("一次展开的项目文件过多，请重新打开项目，或选择更小的工作目录")
            }
        }
    }
    fn list(&self) -> Result<Value> {
        self.scan(MAX_ENTRIES)
    }
    fn scan(&self, limit: usize) -> Result<Value> {
        self.verify()?;
        let mut entries = vec![];
        let mut skipped = 0;
        let mut limited = false;
        let mut todo = VecDeque::from([(self.root.clone(), String::new())]);
        'tree: while let Some((dir, prefix)) = todo.pop_front() {
            if !inspect(&dir).ok().flatten().is_some_and(|m| m.is_dir())
                || !dir.canonicalize().is_ok_and(|p| p.starts_with(&self.root))
            {
                skipped += 1;
                continue;
            }
            let items = match fs::read_dir(&dir) {
                Ok(v) => v,
                Err(e) if prefix.is_empty() => return Err(e.into()),
                Err(_) => {
                    skipped += 1;
                    continue;
                }
            };
            for item in items {
                if entries.len() >= limit {
                    limited = true;
                    break 'tree;
                }
                let Ok(item) = item else {
                    skipped += 1;
                    continue;
                };
                let Ok(name) = item.file_name().into_string() else {
                    skipped += 1;
                    continue;
                };
                let path = format!("{prefix}{name}");
                if !valid_path(&path) || name.starts_with('~') || name.ends_with(".app") {
                    continue;
                }
                let Some(m) = inspect(&item.path()).ok().flatten() else {
                    skipped += 1;
                    continue;
                };
                let k = if m.is_dir() {
                    if !self.lazy || self.expanded.contains(&path) {
                        todo.push_back((item.path(), format!("{path}/")));
                    }
                    "dir"
                } else {
                    kind(&name)
                };
                let stamp = stamp(&m);
                entries.push(json!({"path":path,"kind":k,"lazy":m.is_dir() && self.lazy && !self.expanded.contains(&path),"size":if m.is_dir(){0}else{m.len()},"stamp":stamp}));
            }
        }
        Ok(
            json!({"id":self.id, "projectKey":bookmark::key(&self.root),"agentKey":self.agent_key().ok(),"lazy":self.lazy, "title":self.root.file_name().unwrap_or_default().to_string_lossy(), "entries":entries, "limited":limited, "skipped":skipped}),
        )
    }
    fn compare(&self, name: &str) -> Result<Value> {
        // Only a confirmed missing target is eligible for create-new restoration.
        // Permission errors, links and unexpected target types remain errors.
        if inspect(&self.target(name, false)?)?.is_none() {
            return Ok(Value::Null);
        }
        self.read(name)
    }
    fn read(&self, name: &str) -> Result<Value> {
        let k = kind(name);
        ensure!(k == "text" || k == "data", "不支持读取此类型的文本");
        let p = self.target(name, false)?;
        let limit = if k == "text" { TEXT } else { SAMPLE };
        let (mut bytes, m) = read_file(&p, limit)?;
        let truncated = bytes.len() > limit;
        bytes.truncate(limit);
        let text = decode(&bytes, truncated)?;
        Ok(
            json!({"text":text,"size":m.len(),"truncated":truncated,"etag":if k=="text"&&!truncated{Some(digest(&bytes))}else{None}}),
        )
    }
    fn binary(&self, name: &str) -> Result<Vec<u8>> {
        ensure!(
            matches!(kind(name), "pdf" | "image" | "sheet"),
            "无法预览此类型的文件"
        );
        let p = self.target(name, false)?;
        ensure!(p.metadata()?.len() <= BINARY as u64, "预览限制为 64 MiB");
        let (bytes, _) = read_file(&p, BINARY)?;
        ensure!(bytes.len() <= BINARY, "预览限制为 64 MiB");
        let valid = match name
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_ascii_lowercase()
            .as_str()
        {
            "xlsx" => bytes.starts_with(b"PK\x03\x04"),
            "pdf" => bytes.starts_with(b"%PDF-"),
            "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "jpg" | "jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
            "gif" => bytes.starts_with(b"GIF8"),
            "webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
            _ => false,
        };
        ensure!(valid, "文件内容与扩展名不符");
        Ok(bytes)
    }
    fn baseline(&self, change: &Change) -> Result<(Vec<u8>, Option<fs::Permissions>)> {
        let p = self.target(&change.path, false)?;
        let Some(m) = inspect(&p)? else {
            ensure!(change.etag.is_none(), "文件已被移动或删除，未覆盖");
            return Ok((Vec::new(), None));
        };
        let etag = change.etag.as_ref().context("同名文件已经存在")?;
        ensure!(!m.permissions().readonly(), "文件为只读");
        let (bytes, meta) = read_file(&p, TEXT)?;
        ensure!(
            bytes.len() <= TEXT && digest(&bytes) == *etag,
            "文件已在其他地方修改，未覆盖。请比较磁盘版本"
        );
        decode(&bytes, false)?;
        Ok((bytes, Some(meta.permissions())))
    }
    fn save(&self, changes: &[Change]) -> Result<Value> {
        ensure!(
            !changes.is_empty()
                && changes.len() <= 256
                && changes.iter().map(|c| c.text.len()).sum::<usize>() <= BATCH,
            "每次最多保存 256 个文件、16 MiB 文本"
        );
        let mut names = BTreeSet::new();
        // First validate the entire batch, then write temporary siblings. If
        // another app changes a later file, report exactly which files committed.
        let mut staged = vec![];
        for c in changes {
            ensure!(
                kind(&c.path) == "text"
                    && !c.text.contains('\0')
                    && names.insert(c.path.to_lowercase()),
                "文件不能写入或重名"
            );
            let (old, perm) = self.baseline(c).with_context(|| c.path.clone())?;
            let bytes = encode(&c.text, &old);
            ensure!(bytes.len() <= TEXT, "每个可编辑文件最多 2 MiB");
            staged.push((c, bytes, perm));
        }
        let mut ready = vec![];
        for (c, bytes, perm) in staged {
            let p = self.target(&c.path, true)?;
            let mut tmp = tempfile::Builder::new()
                .prefix(".adatom-save-")
                .tempfile_in(p.parent().unwrap())?;
            tmp.write_all(&bytes)?;
            if let Some(perm) = perm {
                tmp.as_file().set_permissions(perm)?;
            }
            tmp.as_file().sync_all()?;
            ready.push((c, p, digest(&bytes), tmp));
        }
        let mut written = vec![];
        for (c, p, etag, tmp) in ready {
            let apply = || -> Result<()> {
                self.baseline(c)?;
                if c.etag.is_some() {
                    tmp.persist(&p)?;
                } else {
                    tmp.persist_noclobber(&p)?;
                }
                #[cfg(unix)]
                if let Ok(dir) = fs::File::open(p.parent().unwrap()) {
                    let _ = dir.sync_all();
                }
                Ok(())
            };
            if let Err(e) = apply() {
                return Ok(json!({"written":written, "error":format!("{} · {e:#}",c.path)}));
            }
            written.push(json!({"path":c.path,"etag":etag}));
        }
        Ok(json!({"written":written}))
    }
}

fn lock(lib: &Library) -> Result<std::sync::MutexGuard<'_, Option<Workspace>>> {
    lib.workspace
        .lock()
        .map_err(|_| anyhow::anyhow!("请重新打开项目文件夹"))
}
fn selected<'a>(guard: &'a Option<Workspace>, id: &str) -> Result<&'a Workspace> {
    guard
        .as_ref()
        .filter(|v| v.id == id)
        .context("文件夹已切换，请重新打开文件")
}
fn idle<'a>(guard: &'a Option<Workspace>, id: &str) -> Result<&'a Workspace> {
    let f = selected(guard, id)?;
    ensure!(!f.running(), "请等待项目助手结束或先停止助手");
    Ok(f)
}
pub fn binary(lib: &Library, id: &str, name: &str) -> Result<Vec<u8>> {
    selected(&*lock(lib)?, id)?.binary(name)
}
pub fn pending(lib: &Library) -> bool {
    lib.workspace
        .try_lock()
        .map(|w| w.as_ref().is_some_and(|v| v.dirty || v.running()))
        .unwrap_or(true)
}
pub fn run(lib: &Library, request: Request) -> Result<Value> {
    match request {
        Request::AgentStatus { id, run } => assistant::status(lib, &id, &run),
        Request::AgentDecision {
            id,
            run,
            key,
            allow,
        } => assistant::answer(lib, &id, &run, &key, allow),
        Request::AgentCancel { id, run } => assistant::cancel(lib, &id, run),
        Request::Open | Request::Resume { .. } => {
            let saved = bookmark::file(lib)?;
            let restoring = matches!(request, Request::Resume { .. });
            let mut folder = if let Request::Resume { key } = request {
                let Some(project) = bookmark::recover(&saved, &key)? else {
                    return Ok(Value::Null);
                };
                #[cfg(all(feature = "qa-runner", debug_assertions))]
                ensure!(
                    project.root == lib.base.join("Surface study").canonicalize()?,
                    "非测试项目"
                );
                project
            } else {
                #[cfg(all(feature = "qa-runner", debug_assertions))]
                let path = fixture(&lib.base)?;
                #[cfg(not(all(feature = "qa-runner", debug_assertions)))]
                let Some(path) = rfd::FileDialog::new()
                    .set_title("打开写作与研究数据所在的项目文件夹")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                Workspace::open(&path)?
            };
            #[cfg(not(all(feature = "qa-runner", debug_assertions)))]
            {
                let base = lib.base.canonicalize()?;
                ensure!(
                    !folder.root.starts_with(&base)
                        && !base.starts_with(&folder.root)
                        && folder.root != lib.home.canonicalize()?,
                    "请单独选择研究项目，不能打开整个用户目录或文献库"
                );
            }
            let mut listing = folder.initial()?;
            let mut guard = lock(lib)?;
            ensure!(
                guard.is_none()
                    || (!restoring && guard.as_ref().is_some_and(|v| !v.dirty && !v.running())),
                "请先保存或关闭当前项目"
            );
            if !restoring && bookmark::save(&saved, &folder).is_err() {
                listing["resumeUnavailable"] = Value::Bool(true);
            }
            *guard = Some(folder);
            Ok(listing)
        }
        Request::List { id, versions } => {
            let guard = lock(lib)?;
            let folder = selected(&guard, &id)?;
            let mut listing = folder.list()?;
            if !versions.is_empty() {
                listing["drift"] = json!(folder.agent_drift(&versions)?);
            }
            Ok(listing)
        }
        Request::Expand { id, path } => {
            let mut guard = lock(lib)?;
            selected(&guard, &id)?;
            guard.as_mut().context("项目已关闭")?.expand(&path)
        }
        Request::Read { id, path } => selected(&*lock(lib)?, &id)?.read(&path),
        Request::Compare { id, path } => selected(&*lock(lib)?, &id)?.compare(&path),
        Request::CopyPath {
            id,
            path,
            directory,
        } => selected(&*lock(lib)?, &id)?.copy_path(&path, directory),
        Request::Rename {
            id,
            path,
            name,
            expected,
        } => idle(&*lock(lib)?, &id)?.rename(&path, &name, &expected),
        Request::Trash { id, path, expected } => {
            idle(&*lock(lib)?, &id)?.trash(&path, &expected, files::recycle)
        }
        Request::Save { id, changes } => idle(&*lock(lib)?, &id)?.save(&changes),
        Request::Dirty { id, dirty } => {
            let mut g = lock(lib)?;
            selected(&g, &id)?;
            if let Some(folder) = g.as_mut() {
                folder.dirty = dirty;
            }
            Ok(Value::Null)
        }
        Request::Close { id } => {
            let saved = bookmark::file(lib)?;
            let mut g = lock(lib)?;
            idle(&g, &id)?;
            bookmark::forget(&saved)?;
            *g = None;
            Ok(Value::Null)
        }
    }
}

// Never open a system picker or touch user projects in the isolated test app.
#[cfg(all(feature = "qa-runner", debug_assertions))]
fn fixture(base: &Path) -> Result<PathBuf> {
    let root = base.join("Surface study");
    if !root.exists() {
        fs::create_dir(&root)?;
        fs::create_dir(root.join("writing"))?;
        fs::write(
            root.join("writing/menu-test.txt"),
            "Synthetic file for the project menu.\n",
        )?;
        fs::create_dir(root.join("data"))?;
        for example in ["measurements.xlsx", "example.png", "notes.pdf"] {
            let source = base.join(example);
            if inspect(&source)?.is_some_and(|m| m.is_file() && m.len() < 1024 * 1024) {
                fs::copy(source, root.join("data").join(example))?;
            }
        }
        fs::write(
            root.join("writing/main.tex"),
            r#"\documentclass{article}
\usepackage{amsmath,graphicx}
\title{Adsorption on a model surface}
\author{Research group}
\begin{document}
\maketitle

\section{Introduction}
% 中文注释只在源码中保留，测试显隐和保存。
We examine how the surface energy changes with distance.
For $x = 2$, see Eq.~\eqref{eq:energy}.
The relative change is 5\%. % 行尾注释
\begin{equation}
  E(x) = \frac{1}{2} k x^2 \label{eq:energy}
\end{equation}

\section{Methods}
Each configuration was relaxed before sampling the energy.

\section{Results and discussion}
The energy minimum occurs near equilibrium.

\section{Conclusions}
We compare the trend with a reference calculation.

\end{document}
"#,
        )?;
        let mut csv = String::from("Distance (Å),Energy (eV),Force (eV/Å)\n");
        for i in 0..33 {
            let x = 1.5 + i as f64 / 10.;
            let y = (-1.6 * (x - 2.37)).exp();
            csv.push_str(&format!(
                "{x:.2},{:.5},{:.5}\n",
                1.25 * (y * y - 2. * y),
                4. * (y * y - y)
            ));
        }
        fs::write(root.join("data/energy.csv"), csv)?;
        fs::write(
            root.join("README.md"),
            "# Surface study\n\nSynthetic example for the editor.\n",
        )?;
    }
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn edit(path: &str, text: &str, base: Option<&str>) -> Change {
        Change {
            path: path.into(),
            text: text.into(),
            etag: base.map(|s| digest(s.as_bytes())),
        }
    }
    #[test]
    fn relative_paths_only() {
        for bad in [
            "",
            ".",
            "..",
            "/a",
            "a/",
            "a//b",
            "a/../b",
            "./x",
            "x/.git/config",
            "a\\b",
            "x:stream",
            "C:/a",
            "con.tex",
            "Lpt1.txt",
            "AUX .tex",
            "a/db.sqlite.bak",
            "a/.env",
            "a/.hidden/data.txt",
            "x\nx",
            "a./x",
            "name\u{202e}.tex",
            "dir/secret.pem",
        ] {
            assert!(!valid_path(bad), "{bad:?}");
        }
        assert!(valid_path("论文/第 1 章.tex"));
    }
    #[test]
    fn compare_missing_does_not_create_or_clobber() -> Result<()> {
        let t = tempfile::tempdir()?;
        let w = Workspace::open(t.path())?;
        assert!(w.compare("draft/one.tex")?.is_null());
        assert!(!t.path().join("draft").exists());
        assert!(w.compare("../one.tex").is_err());
        fs::write(t.path().join("one.tex"), "restored elsewhere")?;
        assert!(w.save(&[edit("one.tex", "local", None)]).is_err());
        assert_eq!(w.compare("one.tex")?["text"], "restored elsewhere");
        Ok(())
    }
    #[test]
    fn save_preserves_encoding_and_rejects_stale_batch() -> Result<()> {
        let t = tempfile::tempdir()?;
        let w = Workspace::open(t.path())?;
        let old = "\u{feff}one\r\ntwo\r\n";
        fs::write(t.path().join("main.tex"), old)?;
        let r = w.read("main.tex")?;
        assert_eq!(r["text"], "one\ntwo\n");
        assert_eq!(r["etag"], digest(old.as_bytes()));
        let batch = [
            edit("chapters/01.tex", "a\n", None),
            edit("main.tex", "three\n", Some(old)),
        ];
        fs::write(t.path().join("main.tex"), "remote")?;
        assert!(w.save(&batch).is_err());
        assert!(!t.path().join("chapters").exists());
        assert_eq!(fs::read_to_string(t.path().join("main.tex"))?, "remote");
        fs::write(t.path().join("main.tex"), old)?;
        assert_eq!(w.save(&batch)?["written"].as_array().unwrap().len(), 2);
        assert_eq!(
            fs::read_to_string(t.path().join("main.tex"))?,
            "\u{feff}three\r\n"
        );
        assert_eq!(w.read("chapters/01.tex")?["text"], "a\n");
        assert!(w.save(&batch).is_err());
        assert!(w.save(&[edit("data.csv", "overwrite", None)]).is_err());
        assert!(
            w.save(&[
                edit("other/01.tex", "a", None),
                edit("OTHER/01.tex", "b", None)
            ])
            .is_err()
        );
        Ok(())
    }
    #[test]
    fn large_research_tree_can_reach_a_nested_manuscript_without_enumerating_data() -> Result<()> {
        let root = tempfile::tempdir()?;
        let data = root.path().join("01_data");
        let writing = root.path().join("Write/English/tex");
        fs::create_dir_all(&data)?;
        fs::create_dir_all(&writing)?;
        for i in 0..650 {
            fs::write(data.join(format!("{i}.dat")), b"x")?;
        }
        fs::write(writing.join("main.tex"), "sample")?;
        let mut w = Workspace::open(root.path())?;
        let initial = w.initial()?;
        assert_eq!(initial["lazy"], true);
        assert_eq!(initial["entries"].as_array().unwrap().len(), 2);
        let shown = w.expand("Write/English/tex")?;
        let entries = shown["entries"].as_array().unwrap();
        assert!(
            entries
                .iter()
                .any(|e| e["path"] == "Write/English/tex/main.tex")
        );
        assert!(
            entries
                .iter()
                .any(|e| e["path"] == "01_data" && e["lazy"] == true)
        );
        assert_eq!(shown["entries"], w.list()?["entries"]);
        assert!(w.expand("../").is_err());
        assert!(w.expand("missing").is_err());
        assert_eq!(w.read("Write/English/tex/main.tex")?["text"], "sample");
        Ok(())
    }
    #[test]
    fn listing_is_metadata_only_and_data_is_bounded() -> Result<()> {
        let t = tempfile::tempdir()?;
        let w = Workspace::open(t.path())?;
        fs::write(t.path().join("data.csv"), "値".repeat(SAMPLE))?;
        fs::write(t.path().join(".env"), "test")?;
        fs::write(t.path().join("private.db"), "test")?;
        fs::write(t.path().join("image.png"), "test")?;
        fs::write(t.path().join("raw.any"), [0u8; 10])?;
        assert_eq!(w.list()?["entries"].as_array().unwrap().len(), 3);
        let r = w.read("data.csv")?;
        assert_eq!(r["truncated"], true);
        assert!(r["etag"].is_null());
        assert!(r["text"].as_str().unwrap().len() <= SAMPLE);
        assert!(w.read("raw.any").is_err());
        assert!(w.read(".env").is_err());
        assert!(w.binary("image.png").is_err());
        Ok(())
    }
    #[test]
    #[cfg(unix)]
    fn forbids_linked_paths_and_replaced_root() -> Result<()> {
        let t = tempfile::tempdir()?;
        let p = t.path().join("project");
        fs::create_dir(&p)?;
        let w = Workspace::open(&p)?;
        fs::write(t.path().join("secret.txt"), "private")?;
        std::os::unix::fs::symlink(t.path(), p.join("alias"))?;
        fs::hard_link(t.path().join("secret.txt"), p.join("hard.txt"))?;
        assert!(w.read("alias/secret.txt").is_err());
        assert!(w.read("hard.txt").is_err());
        assert!(w.save(&[edit("alias/created.tex", "x", None)]).is_err());
        assert!(w.list()?["entries"].as_array().unwrap().is_empty());
        fs::rename(&p, t.path().join("old"))?;
        fs::create_dir(&p)?;
        assert!(w.list().is_err());
        Ok(())
    }
}
