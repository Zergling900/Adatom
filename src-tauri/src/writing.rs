//! One explicit build in a fresh directory. No user-supplied command lines,
//! latexmkrc, shell escape, automatic compilation or PDF viewer subprocess.
use crate::Library;
use adatom_store::{digest, uid};
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{
        RwLock, RwLockReadGuard,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tempfile::TempDir;
use wait_timeout::ChildExt;

// Only background jobs that own temporary directories enter this gate. They
// must not call into a UI dialog: the event loop waits for them on final exit.
struct Jobs {
    closing: AtomicBool,
    active: RwLock<()>,
}

impl Jobs {
    const fn new() -> Self {
        Self {
            closing: AtomicBool::new(false),
            active: RwLock::new(()),
        }
    }

    fn enter(&self) -> Result<RwLockReadGuard<'_, ()>> {
        let guard = self.active.read().unwrap_or_else(|e| e.into_inner());
        ensure!(!self.closing.load(Ordering::Acquire), "应用正在退出");
        Ok(guard)
    }

    fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        // Acquiring the exclusive guard means all named workspaces are closed.
        drop(self.active.write().unwrap_or_else(|e| e.into_inner()));
    }
}

static JOBS: Jobs = Jobs::new();

pub fn shutdown() {
    JOBS.shutdown();
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Linked {
    id: String,
    path: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    #[serde(default)]
    files: BTreeMap<String, String>,
    #[serde(default)]
    linked: BTreeMap<String, Linked>,
    #[serde(skip)]
    media: BTreeMap<String, Vec<u8>>,
    tex: String,
    bib: String,
    engine: String,
}
pub struct Preview {
    pub id: String,
    pub warnings: Vec<String>,
    pdf: fs::File,
    sync: Option<Vec<u8>>,
    inputs: Inputs,
}

#[derive(PartialEq)]
struct Inputs {
    extra: BTreeMap<String, String>,
    tex_hash: String,
    bib_hash: String,
    engine: String,
}

impl Project {
    pub fn hydrate(&mut self, lib: &Library) -> Result<()> {
        ensure!(self.linked.len() <= 64, "最多引用 64 幅本地插图");
        let mut size = 0;
        for (name, link) in &self.linked {
            ensure!(
                crate::workspace::valid_path(name)
                    && matches!(extension(name).as_str(), "png" | "jpg" | "jpeg" | "pdf")
                    && extension(name) == extension(&link.path),
                "插图类型或路径无效"
            );
            let bytes = crate::workspace::binary(lib, &link.id, &link.path)
                .with_context(|| format!("无法读取插图 {}", link.path))?;
            size += bytes.len();
            ensure!(size <= 128 * 1024 * 1024, "插图总量超过 128 MiB");
            self.media.insert(name.clone(), bytes);
        }
        Ok(())
    }
    fn inputs(&self) -> Inputs {
        Inputs {
            extra: self
                .files
                .iter()
                .map(|(k, v)| (k.clone(), digest(v.as_bytes())))
                .chain(self.media.iter().map(|(k, v)| (k.clone(), digest(v))))
                .collect(),
            tex_hash: digest(self.tex.as_bytes()),
            bib_hash: digest(self.bib.as_bytes()),
            engine: self.engine.clone(),
        }
    }
}

fn private_dir(prefix: &'static str) -> tempfile::Builder<'static, 'static> {
    let mut dir = tempfile::Builder::new();
    dir.prefix(prefix).rand_bytes(10);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        dir.permissions(fs::Permissions::from_mode(0o700));
    }
    dir
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Position {
    Source { line: u32, path: Option<String> },
    Output { page: u32, x: f64, y: f64 },
}

// Only known tools are resolved. Do not search the document directory.
pub fn executable(name: &str) -> Option<PathBuf> {
    let filename = format!("{name}{}", env::consts::EXE_SUFFIX);
    let path = env::var_os("PATH").unwrap_or_default();
    let candidates = [
        "/Library/TeX/texbin",
        "/usr/bin",
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ];
    // A GUI launch can inherit a user's TeX tree. Its configuration is not
    // readable inside the build sandbox. Prefer the dedicated installation
    // for TeX tools only, without modifying PATH or expanding the sandbox.
    let private_tex = (cfg!(target_os = "macos")
        && matches!(
            name,
            "pdflatex" | "xelatex" | "latexmk" | "bibtex" | "biber" | "synctex"
        ))
    .then_some("/opt/homebrew/share/adatom-tinytex/bin/universal-darwin");
    private_tex
        .into_iter()
        .chain(candidates)
        .map(PathBuf::from)
        .chain(env::split_paths(&path))
        .filter(|p| p.is_absolute())
        .map(|p| p.join(&filename))
        .find(|p| p.is_file())
}

pub fn tools() -> Value {
    let mut v = json!({});
    for cmd in [
        "pdflatex", "xelatex", "bibtex", "biber", "latexmk", "synctex", "git",
    ] {
        v[cmd] = json!(executable(cmd).is_some());
    }
    v
}
fn extension(s: &str) -> String {
    s.rsplit_once('.')
        .map(|(_, v)| v.to_ascii_lowercase())
        .unwrap_or_default()
}
fn validate(p: &Project) -> Result<()> {
    ensure!(
        p.files.len() <= 256
            && p.files.values().map(|v| v.len()).sum::<usize>() <= 32 * 1024 * 1024,
        "附加文件过多或过大"
    );
    ensure!(p.media.keys().eq(p.linked.keys()), "插图尚未载入");
    let mut names = BTreeSet::from([
        "main.tex".to_owned(),
        "main.pdf".to_owned(),
        "references.bib".to_owned(),
        "readme.md".to_owned(),
    ]);
    for path in p.files.keys().chain(p.media.keys()) {
        ensure!(
            crate::workspace::valid_path(path) && names.insert(path.to_lowercase()),
            "排版文件名无效或重名"
        );
        let ext = extension(path);
        ensure!(
            if p.files.contains_key(path) {
                matches!(
                    ext.as_str(),
                    "tex"
                        | "ltx"
                        | "bib"
                        | "cls"
                        | "sty"
                        | "tikz"
                        | "pgf"
                        | "def"
                        | "bst"
                        | "txt"
                        | "csv"
                        | "tsv"
                        | "dat"
                        | "table"
                )
            } else {
                matches!(ext.as_str(), "pdf" | "png" | "jpg" | "jpeg")
            },
            "不允许的排版文件类型"
        );
    }
    ensure!(
        matches!(p.engine.as_str(), "pdflatex" | "xelatex"),
        "不支持的排版引擎"
    );
    ensure!(
        !p.tex.trim().is_empty()
            && p.tex.len() <= 2 * 1024 * 1024
            && p.bib.len() <= 16 * 1024 * 1024,
        "请检查稿件与参考文献大小"
    );
    Ok(())
}
fn write_source(root: &Path, p: &Project) -> Result<()> {
    fs::write(root.join("main.tex"), p.tex.as_bytes())?;
    fs::write(root.join("references.bib"), p.bib.as_bytes())?;
    for (name, bytes) in p
        .files
        .iter()
        .map(|(n, v)| (n, v.as_bytes()))
        .chain(p.media.iter().map(|(n, v)| (n, v.as_slice())))
    {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap())?;
        let mut file = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(path)?;
        file.write_all(bytes)?;
    }
    Ok(())
}
fn read_limited(root: &Path, name: &str, limit: u64) -> Result<Vec<u8>> {
    let path = root.join(name);
    let m = path.symlink_metadata()?;
    ensure!(
        m.is_file() && m.len() <= limit,
        "编译输出超出限制或文件类型错误"
    );
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= limit, "文件过大");
    Ok(bytes)
}

#[cfg(target_os = "macos")]
fn restricted(exe: &Path, root: &Path) -> Result<Command> {
    // Deny personal directories and networking to TeX and its helpers.
    const POLICY: &str = r#"(version 1)
(allow default)
(deny network*)
(deny file-write*)
(deny file-read-data (require-all (require-not (subpath (param "DOC"))) (require-any (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))))
(allow file-read-data file-write* (subpath (param "DOC")) (literal "/dev/null"))
"#;
    let mut cmd = Command::new("/usr/bin/sandbox-exec");
    cmd.args([
        "-D",
        &format!("DOC={}", root.canonicalize()?.display()),
        "-p",
        POLICY,
    ])
    .arg(exe);
    Ok(cmd)
}
fn run(root: &Path, tool: &str, args: &[&str]) -> Result<String> {
    let exe =
        executable(tool).with_context(|| format!("找不到 {tool}，请安装 TeX Live 或相应工具"))?;
    #[cfg(target_os = "macos")]
    let mut cmd = if tool == "git" {
        Command::new(&exe)
    } else {
        restricted(&exe, root)?
    };
    #[cfg(not(target_os = "macos"))]
    let mut cmd = Command::new(&exe);
    let mut out = tempfile::tempfile()?;
    #[cfg(not(windows))]
    let paths = env::join_paths([
        exe.parent().unwrap(),
        Path::new("/usr/bin"),
        Path::new("/bin"),
    ])?;
    #[cfg(windows)]
    let paths = {
        let system = env::var_os("SystemRoot")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .context("无法确认 Windows 系统目录")?;
        env::join_paths([exe.parent().unwrap(), &system.join("System32"), &system])?
    };
    cmd.env_clear()
        .current_dir(root)
        .args(args)
        .env("PATH", paths)
        .env("LANG", "en_US.UTF-8")
        .env("HOME", root)
        .env("TMPDIR", root)
        .env("TEXMFVAR", root.join("texmf-var"))
        .env("TEXMFCONFIG", root.join("texmf-config"))
        .env("openin_any", "p")
        .env("openout_any", "p")
        .env("shell_escape", "f")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_AUTHOR_NAME", "Adatom")
        .env("GIT_AUTHOR_EMAIL", "adatom@localhost")
        .env("GIT_COMMITTER_NAME", "Adatom")
        .env("GIT_COMMITTER_EMAIL", "adatom@localhost")
        .stdin(Stdio::null())
        .stdout(out.try_clone()?)
        .stderr(out.try_clone()?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
        for k in ["SystemRoot", "WINDIR", "SystemDrive"] {
            if let Some(v) = env::var_os(k) {
                cmd.env(k, v);
            }
        }
        for k in ["USERPROFILE", "TEMP", "TMP"] {
            cmd.env(k, root);
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
        // SAFETY: setrlimit is the only system call before exec here.
        unsafe {
            cmd.pre_exec(|| {
                for (resource, n) in [
                    (libc::RLIMIT_CPU, 30),
                    (libc::RLIMIT_FSIZE, 128 * 1024 * 1024),
                ] {
                    let limit = libc::rlimit {
                        rlim_cur: n,
                        rlim_max: n,
                    };
                    if libc::setrlimit(resource, &limit) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                Ok(())
            });
        }
    }
    ensure!(!JOBS.closing.load(Ordering::Acquire), "应用正在退出");
    let mut child = cmd.spawn().with_context(|| format!("启动 {tool} 失败"))?;
    let start = Instant::now();
    let outcome = loop {
        if JOBS.closing.load(Ordering::Acquire) || start.elapsed() >= Duration::from_secs(35) {
            break Ok(None);
        }
        match child.wait_timeout(Duration::from_millis(150)) {
            Ok(None) => continue,
            result => break result,
        }
    };
    let Ok(Some(status)) = outcome else {
        #[cfg(unix)]
        // SAFETY: a new process group was created for this child above.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
        let _ = child.kill();
        let _ = child.wait();
        outcome.with_context(|| format!("等待 {tool} 失败"))?;
        ensure!(!JOBS.closing.load(Ordering::Acquire), "应用正在退出");
        bail!("{tool} 超时，已停止");
    };
    let mut bytes = Vec::new();
    out.seek(std::io::SeekFrom::Start(
        out.metadata()?.len().saturating_sub(64 * 1024),
    ))?;
    out.take(64 * 1024).read_to_end(&mut bytes)?;
    let text = String::from_utf8_lossy(&bytes).replace(root.to_string_lossy().as_ref(), ".");
    if !status.success() {
        let last: Vec<_> = text.lines().rev().take(20).collect();
        let detail = last.into_iter().rev().collect::<Vec<_>>().join("\n");
        bail!(
            "{tool} 编译失败\n{}",
            detail.chars().take(2400).collect::<String>()
        );
    }
    Ok(text)
}
fn typeset(p: &Project) -> Result<(TempDir, Vec<String>)> {
    validate(p)?;
    let work = private_dir("adatom-tex-").tempdir()?;
    let root = work.path();
    write_source(root, p)?;
    let typeset = || {
        run(
            root,
            &p.engine,
            &[
                "-no-shell-escape",
                "-synctex=1",
                "-interaction=nonstopmode",
                "-halt-on-error",
                "-file-line-error",
                "main.tex",
            ],
        )
    };
    let mut log = typeset()?;
    let aux =
        String::from_utf8_lossy(&read_limited(root, "main.aux", 8 * 1024 * 1024)?).into_owned();
    let mut warnings = Vec::new();
    let chapter_citations = p
        .files
        .keys()
        .filter(|name| matches!(extension(name).as_str(), "tex" | "ltx"))
        .any(|name| {
            let aux = Path::new(name).with_extension("aux");
            read_limited(root, &aux.to_string_lossy(), 2 * 1024 * 1024)
                .is_ok_and(|bytes| String::from_utf8_lossy(&bytes).contains("\\citation{"))
        });
    if root.join("main.bcf").try_exists()? {
        // BibLaTeX with backend=biber writes a control file on the first
        // pass. Like BibTeX, Biber runs only inside the isolated build.
        read_limited(root, "main.bcf", 16 * 1024 * 1024)?;
        let biblog = run(root, "biber", &["main"])?;
        warnings.extend(
            biblog
                .lines()
                .filter(|line| line.starts_with("WARN -"))
                .map(str::to_owned)
                .take(18),
        );
        typeset()?;
        log = typeset()?;
    } else if aux.contains("\\bibdata{") && (aux.contains("\\citation{") || chapter_citations) {
        let biblog = run(root, "bibtex", &["main"])?;
        warnings.extend(
            biblog
                .lines()
                .filter(|l| l.contains("Warning--"))
                .map(str::to_owned)
                .take(18),
        );
        typeset()?;
        log = typeset()?;
    } else if log.contains("Rerun") || aux.contains("\\newlabel") {
        log = typeset()?;
    }
    warnings.extend(
        log.lines()
            .filter(|l| {
                l.contains("Warning:") || l.contains("Overfull") || l.contains("Missing character")
            })
            .map(str::to_owned)
            .take(18),
    );
    Ok((work, warnings))
}

pub fn compile(p: &Project) -> Result<Preview> {
    let _job = JOBS.enter()?;
    let (work, warnings) = typeset(p)?;
    Preview::capture(p, work, warnings)
}

impl Preview {
    // The desktop event loop can exit without running managed-state destructors.
    // Never keep the named TeX workspace alive for the lifetime of a preview.
    fn capture(p: &Project, work: TempDir, mut warnings: Vec<String>) -> Result<Self> {
        let mut pdf = tempfile::tempfile()?;
        {
            let bytes = read_limited(work.path(), "main.pdf", 128 * 1024 * 1024)?;
            ensure!(bytes.starts_with(b"%PDF-"), "没有生成有效 PDF");
            pdf.write_all(&bytes)?;
        }
        let sync = read_limited(work.path(), "main.synctex.gz", 32 * 1024 * 1024).ok();
        if sync.is_none() {
            warnings.push("SyncTeX 索引缺失、不可读取或超过 32 MiB，此预览无法双向定位".into());
        }
        work.close().context("无法清理临时排版文件")?;
        Ok(Preview {
            id: uid(),
            warnings,
            pdf,
            sync,
            inputs: p.inputs(),
        })
    }

    // The preview lock serializes reads of the anonymous file and its offset.
    fn bytes(&self, check: Option<&Project>) -> Result<Vec<u8>> {
        if let Some(project) = check {
            ensure!(
                self.inputs == project.inputs(),
                "正文、引用或排版引擎已更新，请重新编译"
            );
        }
        let mut file = &self.pdf;
        file.rewind()?;
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes)?;
        Ok(bytes)
    }

    fn locate(&self, position: Position) -> Result<Value> {
        let _job = JOBS.enter()?;
        let sync = self
            .sync
            .as_deref()
            .context("此预览没有可用的 SyncTeX 索引")?;
        let work = private_dir("adatom-tex-").tempdir()?;
        // SyncTeX only needs the compressed index, even for inverse searches.
        fs::write(work.path().join("main.synctex.gz"), sync)?;
        let result = sync_position(work.path(), position, &self.inputs.extra);
        work.close().context("无法清理临时定位索引")?;
        result
    }
}

fn with_preview<T>(lib: &Library, id: &str, job: impl FnOnce(&Preview) -> Result<T>) -> Result<T> {
    let guard = lib
        .preview
        .lock()
        .map_err(|_| anyhow::anyhow!("预览不可用"))?;
    let p = guard
        .as_ref()
        .filter(|v| v.id == id)
        .context("预览已改变，请重新编译")?;
    job(p)
}
pub fn read_preview(lib: &Library, id: &str, check: Option<&Project>) -> Result<Vec<u8>> {
    with_preview(lib, id, |preview| preview.bytes(check))
}

pub fn locate(lib: &Library, id: &str, position: Position) -> Result<Value> {
    with_preview(lib, id, |preview| preview.locate(position))
}
fn sync_position(
    root: &Path,
    position: Position,
    extra: &BTreeMap<String, String>,
) -> Result<Value> {
    let sources = || {
        std::iter::once("main.tex").chain(
            extra
                .keys()
                .map(String::as_str)
                .filter(|v| matches!(extension(v).as_str(), "tex" | "ltx")),
        )
    };
    let result = match position {
        Position::Source { line, ref path } => {
            let path = path.as_deref().unwrap_or("main.tex");
            ensure!(sources().any(|s| s == path), "该文件不在本次排版中");
            ensure!((1..=2_100_000).contains(&line), "无效行号");
            run(
                root,
                "synctex",
                &["view", "-i", &format!("{line}:0:{path}"), "-o", "main.pdf"],
            )?
        }
        Position::Output { page, x, y } => {
            ensure!(
                (1..100_000).contains(&page) && (0.0..1e6).contains(&x) && (0.0..1e6).contains(&y),
                "无效位置"
            );
            run(
                root,
                "synctex",
                &["edit", "-o", &format!("{page}:{x:.3}:{y:.3}:main.pdf")],
            )?
        }
    };
    let field = |label: &str| {
        result
            .lines()
            .find_map(|l| l.strip_prefix(label))
            .map(str::trim)
            .context("未找到该位置对应的正文")
    };
    match position {
        Position::Source { .. } => Ok(
            json!({"page":field("Page:")?.parse::<u32>()?, "x":field("x:")?.parse::<f64>()?,"y":field("y:")?.parse::<f64>()?}),
        ),
        Position::Output { .. } => {
            let source = field("Input:")?.replace('\\', "/");
            let path = sources()
                .filter(|v| Path::new(&source).ends_with(v))
                .max_by_key(|v| v.len())
                .context("此处来自参考文献或模板")?;
            Ok(json!({"line":field("Line:")?.parse::<u32>()?,"path":path}))
        }
    }
}
pub fn export(parent: &Path, p: &Project, git: bool, pdf: Option<&[u8]>) -> Result<PathBuf> {
    let _job = JOBS.enter()?;
    validate(p)?;
    let work = private_dir("Adatom-").tempdir_in(parent)?;
    let root = work.path();
    write_source(root, p)?;
    if let Some(bytes) = pdf {
        fs::write(root.join("main.pdf"), bytes)?;
    }
    let flag = if p.engine == "xelatex" {
        "-xelatex"
    } else {
        "-pdf"
    };
    fs::write(
        root.join("README.md"),
        format!(
            "# Adatom\n\nBuild from this folder with TeX Live.\n\n    latexmk -norc {flag} -synctex=1 -no-shell-escape main.tex\n\nCheck references and warnings before submission.\n"
        ),
    )?;
    fs::write(
        root.join(".gitignore"),
        "# Track manuscript sources only. Review data separately before sharing.\n*\n!*/\n!*.[tT][eE][xX]\n!*.[lL][tT][xX]\n!/references.bib\n!/README.md\n!/.gitignore\n*.sqlite*\n*.db*\nbackups/\nlibraries/\nobjects/\n",
    )?;
    if git {
        run(root, "git", &["init", "-q", "--template=", "-b", "main"])?;
        let mut add = vec![
            "--literal-pathspecs",
            "add",
            "--",
            "main.tex",
            "references.bib",
            "README.md",
            ".gitignore",
        ];
        // Only the manuscript sources enter this optional, local Git commit.
        add.extend(
            p.files
                .keys()
                .filter(|n| matches!(extension(n).as_str(), "tex" | "ltx"))
                .map(String::as_str),
        );
        run(root, "git", &add)?;
        run(
            root,
            "git",
            &[
                "commit",
                "--quiet",
                "--no-gpg-sign",
                "-m",
                "Export manuscript snapshot from Adatom",
            ],
        )?;
    }
    Ok(work.keep())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Project {
        Project{files:BTreeMap::new(),linked:BTreeMap::new(),media:BTreeMap::new(),engine:"pdflatex".into(),tex:r#"\documentclass{article}
\begin{document}
Research draft with citation \cite{example}.
\newpage
Second page for the test.
\bibliographystyle{plain}
\bibliography{references}
\end{document}"#.into(),bib:"@article{example, author={Test, Ada}, title={Example article}, journal={Journal}, year={2024}}".into()}
    }
    #[test]
    fn extra_files_cannot_shadow_the_build_or_escape() -> Result<()> {
        for name in [
            "main.tex",
            "MAIN.tex",
            "references.bib",
            "../x.tex",
            "/a.tex",
            "a/.git/x.tex",
            "tools/x.exe",
            "objects/a.sqlite",
        ] {
            let mut p = sample();
            p.files.insert(name.into(), "sample".into());
            assert!(validate(&p).is_err(), "{}", name);
        }
        let mut p = sample();
        p.files.insert("text/one.tex".into(), "Before".into());
        let inputs = p.inputs();
        p.files.insert("text/one.tex".into(), "After".into());
        assert!(inputs != p.inputs());
        let t = tempfile::tempdir()?;
        let path = export(t.path(), &p, false, None)?;
        assert_eq!(fs::read_to_string(path.join("text/one.tex"))?, "After");
        Ok(())
    }
    #[test]
    #[ignore = "requires TeX Live and Git"]
    fn chapter_sync_and_local_git() -> Result<()> {
        let mut p = sample();
        p.tex = p.tex.replace(
            "Research draft with citation \\cite{example}.",
            "\\include{chapters/intro}",
        );
        let name = "chapters/intro.tex";
        p.files.insert(
            name.into(),
            "\\section{Introduction}\nThis is a chapter with a citation \\cite{example}.\n".into(),
        );
        p.files
            .insert("data/energy.csv".into(), "x,y\n1,2\n".into());
        let (work, warnings) = typeset(&p)?;
        assert!(fs::read_to_string(work.path().join("main.bbl"))?.contains("Example article"));
        let preview = Preview::capture(&p, work, warnings)?;
        let f = preview.locate(Position::Source {
            path: Some(name.into()),
            line: 2,
        })?;
        assert_eq!(f["page"], 1);
        let b = preview.locate(Position::Output {
            page: 1,
            x: f["x"].as_f64().unwrap(),
            y: f["y"].as_f64().unwrap(),
        })?;
        assert_eq!(b["path"], name);
        assert_eq!(b["line"], 2);
        assert!(
            preview
                .locate(Position::Source {
                    path: Some("absent.tex".into()),
                    line: 1
                })
                .is_err()
        );
        let t = tempfile::tempdir()?;
        let path = export(t.path(), &p, true, None)?;
        let tracked = run(&path, "git", &["ls-files"])?;
        assert!(tracked.contains(name));
        assert!(!tracked.contains("energy.csv"));
        assert!(path.join("data/energy.csv").is_file());
        // A subsequent user-initiated 'git add .' must still omit copied data.
        fs::write(path.join("data/measurements.xlsx"), "synthetic")?;
        fs::write(path.join("data/synthetic.sqlite3"), "synthetic")?;
        fs::write(path.join("data/model.png"), "synthetic")?;
        fs::write(path.join("chapters/next.tex"), "next")?;
        run(&path, "git", &["add", "."])?;
        let staged = run(&path, "git", &["diff", "--cached", "--name-only"])?;
        assert_eq!(staged.trim(), "chapters/next.tex");
        p.files.insert(name.into(), "new version".into());
        assert!(preview.bytes(Some(&p)).is_err());
        Ok(())
    }
    #[test]
    fn rejects_unknown_engines() {
        let mut p = sample();
        p.engine = "other".into();
        assert!(compile(&p).is_err());
    }
    #[test]
    fn normal_exit_waits_for_cleanup_and_rejects_late_jobs() {
        let jobs = Jobs::new();
        let (ready, path) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                let _job = jobs.enter().unwrap();
                let work = private_dir("adatom-tex-").tempdir().unwrap();
                write_source(work.path(), &sample()).unwrap();
                ready.send(work.path().to_owned()).unwrap();
                while !jobs.closing.load(Ordering::Acquire) {
                    std::thread::yield_now();
                }
            });
            let root = path.recv_timeout(Duration::from_secs(5)).unwrap();
            jobs.shutdown();
            assert!(!root.exists());
            assert!(jobs.enter().is_err());
        });
    }
    #[test]
    fn preview_survives_cleanup_and_checks_every_input() -> Result<()> {
        let p = sample();
        let work = private_dir("adatom-tex-").tempdir()?;
        let root = work.path().to_owned();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(root.metadata()?.permissions().mode() & 0o777, 0o700);
        }
        write_source(&root, &p)?;
        let pdf = b"%PDF-1.7 synthetic";
        fs::write(root.join("main.pdf"), pdf)?;
        let preview = Preview::capture(&p, work, Vec::new())?;
        assert!(!root.exists());
        assert_eq!(preview.bytes(None)?, pdf);
        assert_eq!(preview.bytes(Some(&p))?, pdf);
        assert!(preview.warnings.iter().any(|s| s.contains("SyncTeX")));
        assert!(
            preview
                .locate(Position::Source {
                    line: 1,
                    path: None
                })
                .is_err()
        );
        let mut changed = sample();
        changed.tex.push(' ');
        assert!(preview.bytes(Some(&changed)).is_err());
        changed = sample();
        changed.bib.push(' ');
        assert!(preview.bytes(Some(&changed)).is_err());
        changed = sample();
        changed.engine = "xelatex".into();
        assert!(preview.bytes(Some(&changed)).is_err());
        Ok(())
    }
    #[test]
    fn failed_preview_removes_source_and_outputs() -> Result<()> {
        let p = sample();
        let work = private_dir("adatom-tex-").tempdir()?;
        let root = work.path().to_owned();
        write_source(&root, &p)?;
        fs::write(root.join("main.pdf"), b"invalid output")?;
        assert!(Preview::capture(&p, work, Vec::new()).is_err());
        assert!(!root.exists());
        Ok(())
    }
    #[test]
    fn export_creates_separate_snapshots() -> Result<()> {
        let t = tempfile::tempdir()?;
        let a = export(t.path(), &sample(), false, None)?;
        let b = export(t.path(), &sample(), false, None)?;
        assert_ne!(a, b);
        assert_eq!(fs::read_to_string(a.join("main.tex"))?, sample().tex);
        assert!(!b.join("main.pdf").exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(b.metadata()?.permissions().mode() & 0o777, 0o700);
        }
        Ok(())
    }
    #[test]
    #[ignore = "requires XeLaTeX and Biber"]
    fn installed_xelatex_biber() -> Result<()> {
        let mut p = sample();
        p.engine = "xelatex".into();
        p.tex = r#"\documentclass{article}
\usepackage[backend=biber,style=numeric]{biblatex}
\addbibresource{references/refs.bib}
\begin{document}
\input{chapters/intro}
\printbibliography
\end{document}"#
            .into();
        p.files
            .insert("references/refs.bib".into(), std::mem::take(&mut p.bib));
        p.files
            .insert("chapters/intro.tex".into(), r"Test \cite{example}.".into());
        let (work, warnings) = typeset(&p)?;
        ensure!(
            fs::read_to_string(work.path().join("main.bbl"))?.contains("Example article"),
            "Biber did not resolve the cited paper"
        );
        ensure!(
            !warnings
                .iter()
                .any(|line| line.contains("undefined") || line.contains("rerun Biber")),
            "Biber unresolved"
        );
        Ok(())
    }
    #[test]
    #[ignore = "requires TeX Live and Git"]
    fn installed_tools() -> Result<()> {
        let mut p = sample();
        let (work, warnings) = typeset(&p)?;
        let root = work.path().to_owned();
        ensure!(
            fs::read_to_string(root.join("main.bbl"))?.contains("Example article"),
            "missing bibliography"
        );
        let preview = Preview::capture(&p, work, warnings)?;
        assert!(!root.exists());
        let f = preview.locate(Position::Source {
            line: 5,
            path: None,
        })?;
        assert_eq!(f["page"], 2);
        let b = preview.locate(Position::Output {
            page: 2,
            x: f["x"].as_f64().unwrap(),
            y: f["y"].as_f64().unwrap(),
        })?;
        assert_eq!(b["line"], 5);
        let t = tempfile::tempdir()?;
        let pdf = preview.bytes(Some(&p))?;
        let folder = export(t.path(), &p, true, Some(&pdf))?;
        assert!(folder.join(".git/refs/heads/main").is_file());
        assert_eq!(fs::read(folder.join("main.pdf"))?, pdf);
        assert_eq!(
            run(&folder, "git", &["ls-files"])?
                .lines()
                .collect::<Vec<_>>(),
            [".gitignore", "README.md", "main.tex", "references.bib"]
        );
        for excluded in [
            "main.pdf",
            "data.sqlite-wal",
            "copy.db",
            "backup.tar.age",
            "objects/sample",
            "sync-key-v1",
        ] {
            run(&folder, "git", &["check-ignore", "-q", "--", excluded])?;
        }
        p.tex = r#"\documentclass[UTF8,fontset=fandol]{ctexart}
\begin{document}
吸附原子的扩散势垒
\end{document}"#
            .into();
        p.engine = "xelatex".into();
        compile(&p)?;
        p.tex = r#"\documentclass{article}
\begin{document}
\input{/etc/hosts}
\end{document}"#
            .into();
        ensure!(compile(&p).is_err(), "absolute input should not compile");
        Ok(())
    }
}
