//! One explicit build in a fresh directory. No user-supplied command lines,
//! latexmkrc, shell escape, automatic compilation or PDF viewer subprocess.
use crate::Library;
use adatom_store::uid;
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    env, fs,
    io::{Read, Seek},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
use tempfile::TempDir;
use wait_timeout::ChildExt;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    tex: String,
    bib: String,
    engine: String,
}
pub struct Preview {
    pub id: String,
    pub warnings: Vec<String>,
    work: TempDir,
}
#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Position {
    Source { line: u32 },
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
    candidates
        .into_iter()
        .map(PathBuf::from)
        .chain(env::split_paths(&path))
        .filter(|p| p.is_absolute())
        .map(|p| p.join(&filename))
        .find(|p| p.is_file())
}

pub fn tools() -> Value {
    let mut v = json!({});
    for cmd in ["pdflatex", "xelatex", "bibtex", "latexmk", "synctex", "git"] {
        v[cmd] = json!(executable(cmd).is_some());
    }
    v
}
fn validate(p: &Project) -> Result<()> {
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
    let paths = env::join_paths([
        exe.parent().unwrap(),
        Path::new("/usr/bin"),
        Path::new("/bin"),
    ])?;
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
    let mut child = cmd.spawn().with_context(|| format!("启动 {tool} 失败"))?;
    let Some(status) = child.wait_timeout(Duration::from_secs(35))? else {
        #[cfg(unix)]
        // SAFETY: a new process group was created for this child above.
        unsafe {
            libc::kill(-(child.id() as i32), libc::SIGKILL);
        }
        let _ = child.kill();
        let _ = child.wait();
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
pub fn compile(p: &Project) -> Result<Preview> {
    validate(p)?;
    let work = tempfile::Builder::new().prefix("adatom-tex-").tempdir()?;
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
    if aux.contains("\\bibdata{") && aux.contains("\\citation{") {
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
    ensure!(
        read_limited(root, "main.pdf", 128 * 1024 * 1024)?.starts_with(b"%PDF-"),
        "没有生成有效 PDF"
    );
    Ok(Preview {
        id: uid(),
        warnings,
        work,
    })
}

fn with_preview<T>(lib: &Library, id: &str, job: impl FnOnce(&Path) -> Result<T>) -> Result<T> {
    let guard = lib
        .preview
        .lock()
        .map_err(|_| anyhow::anyhow!("预览不可用"))?;
    let p = guard
        .as_ref()
        .filter(|v| v.id == id)
        .context("预览已改变，请重新编译")?;
    job(p.work.path())
}
pub fn read_preview(lib: &Library, id: &str, check: Option<&Project>) -> Result<Vec<u8>> {
    with_preview(lib, id, |root| {
        if let Some(project) = check {
            ensure!(
                read_limited(root, "main.tex", 2 * 1024 * 1024)? == project.tex.as_bytes()
                    && read_limited(root, "references.bib", 16 * 1024 * 1024)?
                        == project.bib.as_bytes(),
                "正文或引用已更新，请重新编译"
            );
        }
        read_limited(root, "main.pdf", 128 * 1024 * 1024)
    })
}

pub fn locate(lib: &Library, id: &str, position: Position) -> Result<Value> {
    with_preview(lib, id, |root| sync_position(root, position))
}
fn sync_position(root: &Path, position: Position) -> Result<Value> {
    let result = match position {
        Position::Source { line } => {
            ensure!((1..=2_100_000).contains(&line), "无效行号");
            run(
                root,
                "synctex",
                &[
                    "view",
                    "-i",
                    &format!("{line}:0:main.tex"),
                    "-o",
                    "main.pdf",
                ],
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
            ensure!(
                Path::new(field("Input:")?)
                    .file_name()
                    .is_some_and(|s| s == "main.tex"),
                "此处来自参考文献或模板"
            );
            Ok(json!({"line":field("Line:")?.parse::<u32>()?}))
        }
    }
}
pub fn export(parent: &Path, p: &Project, git: bool, pdf: Option<&[u8]>) -> Result<PathBuf> {
    validate(p)?;
    let work = tempfile::Builder::new()
        .prefix("Adatom-")
        .rand_bytes(10)
        .tempdir_in(parent)?;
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
        "main.*\n!main.tex\nmainNotes.bib\n",
    )?;
    if git {
        run(root, "git", &["init", "-q", "--template=", "-b", "main"])?;
        run(
            root,
            "git",
            &[
                "add",
                "--",
                "main.tex",
                "references.bib",
                "README.md",
                ".gitignore",
            ],
        )?;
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
        Project{engine:"pdflatex".into(),tex:r#"\documentclass{article}
\begin{document}
Research draft with citation \cite{example}.
\newpage
Second page for the test.
\bibliographystyle{plain}
\bibliography{references}
\end{document}"#.into(),bib:"@article{example, author={Test, Ada}, title={Example article}, journal={Journal}, year={2024}}".into()}
    }
    #[test]
    fn rejects_unknown_engines() {
        let mut p = sample();
        p.engine = "other".into();
        assert!(compile(&p).is_err());
    }
    #[test]
    fn export_creates_separate_snapshots() -> Result<()> {
        let t = tempfile::tempdir()?;
        let a = export(t.path(), &sample(), false, None)?;
        let b = export(t.path(), &sample(), false, None)?;
        assert_ne!(a, b);
        assert_eq!(fs::read_to_string(a.join("main.tex"))?, sample().tex);
        assert!(!b.join("main.pdf").exists());
        Ok(())
    }
    #[test]
    #[ignore = "requires TeX Live and Git"]
    fn installed_tools() -> Result<()> {
        let mut p = sample();
        let preview = compile(&p)?;
        let root = preview.work.path();
        let f = sync_position(root, Position::Source { line: 5 })?;
        assert_eq!(f["page"], 2);
        let b = sync_position(
            root,
            Position::Output {
                page: 2,
                x: f["x"].as_f64().unwrap(),
                y: f["y"].as_f64().unwrap(),
            },
        )?;
        assert_eq!(b["line"], 5);
        ensure!(
            fs::read_to_string(root.join("main.bbl"))?.contains("Example article"),
            "missing bibliography"
        );
        let t = tempfile::tempdir()?;
        let folder = export(t.path(), &p, true, None)?;
        assert!(folder.join(".git/refs/heads/main").is_file());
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
