//! A project run is scoped to one open folder and one explicit send. Never accept
//! a cwd, shell command or a blanket approval from the webview.
use super::{Library, Workspace, bookmark, digest, inspect, lock, selected, valid_path};
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::BTreeSet,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    id: String,
    identity: String,
    run: String,
    active: String,
    entry: String,
    // Only locally opened text buffers contribute fingerprints, never their contents.
    versions: Vec<(String, String)>,
}

struct Approval {
    key: String,
    detail: String,
    answer: mpsc::SyncSender<bool>,
}

struct State {
    phase: String,
    events: Vec<String>,
    question: Option<Approval>,
    contact: Instant,
}

pub struct Control {
    run: String,
    cancelled: AtomicBool,
    denied: AtomicBool,
    finished: AtomicBool,
    state: Mutex<State>,
}

/// Held by the calling thread until the child has stopped, including errors.
pub struct Lease {
    pub root: PathBuf,
    pub rules: Vec<String>,
    pub control: Arc<Control>,
}
impl Drop for Lease {
    fn drop(&mut self) {
        self.control.finished.store(true, Ordering::Release);
        if let Ok(mut s) = self.control.state.lock() {
            s.question = None;
            s.events.clear();
            s.phase.clear();
        }
    }
}

impl Control {
    pub(crate) fn new(run: String) -> Self {
        Self {
            run,
            cancelled: AtomicBool::new(false),
            denied: AtomicBool::new(false),
            finished: AtomicBool::new(false),
            state: Mutex::new(State {
                phase: "正在连接项目助手…".into(),
                events: vec![],
                question: None,
                contact: Instant::now(),
            }),
        }
    }

    pub fn denied(&self) -> bool {
        self.denied.load(Ordering::Acquire)
    }

    pub fn reject(&self, label: &str) {
        self.denied.store(true, Ordering::Release);
        self.progress(label);
    }

    pub fn stopped(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
            || self.finished.load(Ordering::Acquire)
            || self
                .state
                .lock()
                .map_or(true, |s| s.contact.elapsed() > Duration::from_secs(120))
    }

    // Only public tool labels. Never collect thoughts, file bodies or command output.
    pub fn progress(&self, event: &str) {
        if let Ok(mut s) = self.state.lock() {
            let short: String = event.chars().filter(|c| !c.is_control()).take(96).collect();
            if short.is_empty() || s.phase == short {
                return;
            }
            s.phase = short.clone();
            if s.events.len() >= 10 {
                s.events.remove(0);
            }
            s.events.push(short);
        }
    }

    pub fn ask(&self, detail: String) -> Result<bool> {
        // Never present truncated or visually reordered commands for approval.
        ensure!(
            !detail.is_empty()
                && detail.len() <= 16384
                && !detail
                    .chars()
                    .any(|c| (c.is_control() && !matches!(c, '\n' | '\t'))
                        || matches!(c, '\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')),
            "权限请求太长或包含不可见控制字符，未批准"
        );
        ensure!(!self.stopped(), "项目助手已停止");
        let (tx, rx) = mpsc::sync_channel(1);
        {
            let mut s = self.state.lock().map_err(|_| anyhow::anyhow!("无法审批"))?;
            ensure!(s.question.is_none(), "已有待答复的申请");
            s.question = Some(Approval {
                key: adatom_store::uid(),
                detail,
                answer: tx,
            });
        }
        let decision = rx.recv_timeout(Duration::from_secs(300)).unwrap_or(false);
        if let Ok(mut s) = self.state.lock() {
            s.question = None;
        }
        if !decision {
            self.reject("操作未获授权");
        }
        Ok(decision && !self.stopped())
    }

    pub(crate) fn snapshot(&self) -> Result<Value> {
        let mut s = self
            .state
            .lock()
            .map_err(|_| anyhow::anyhow!("无法读取进度"))?;
        s.contact = Instant::now();
        Ok(json!({"phase":s.phase,"events":s.events,
            "approval":s.question.as_ref().map(|q|json!({"key":q.key,"detail":q.detail}))}))
    }
    pub(crate) fn decide(&self, key: &str, allow: bool) -> Result<()> {
        ensure!(!self.stopped(), "此请求已结束");
        let mut s = self.state.lock().map_err(|_| anyhow::anyhow!("无法审批"))?;
        ensure!(
            s.question.as_ref().is_some_and(|q| q.key == key),
            "此申请已失效，请重新核对"
        );
        s.question
            .take()
            .context("此申请已结束")?
            .answer
            .try_send(allow)
            .context("此申请已结束")?;
        Ok(())
    }
    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Ok(mut s) = self.state.lock() {
            s.question = None;
        }
    }
}

impl Workspace {
    pub(super) fn agent_key(&self) -> Result<String> {
        Ok(digest(
            format!(
                "{}:{}",
                bookmark::key(&self.root),
                bookmark::identity(&self.root)?
            )
            .as_bytes(),
        ))
    }

    pub(super) fn running(&self) -> bool {
        self.assistant
            .as_ref()
            .is_some_and(|c| !c.finished.load(Ordering::Acquire))
    }

    // Check only open editors, with the same bounds as normal workspace reads.
    // Cloud providers sometimes preserve the original file's timestamp and size.
    // Never send unchanged text across the WebView boundary.
    pub(super) fn agent_drift<'a>(&self, versions: &'a [(String, String)]) -> Result<Vec<&'a str>> {
        ensure!(versions.len() <= 32, "请减少打开的文件");
        let mut drift = Vec::new();
        for (name, etag) in versions {
            ensure!(
                valid_path(name) && etag.len() == 64 && super::kind(name) == "text",
                "无效的文件版本"
            );
            let matches = self
                .target(name, false)
                .and_then(|p| super::read_file(&p, super::TEXT))
                .is_ok_and(|(bytes, _)| bytes.len() <= super::TEXT && digest(&bytes) == *etag);
            if !matches {
                drift.push(name.as_str());
            }
        }
        Ok(drift)
    }

    fn begin(&mut self, args: Selection) -> Result<Lease> {
        self.verify()?;
        ensure!(
            self.id == args.id && self.agent_key()? == args.identity,
            "项目已变化，请重新选择并信任此目录"
        );
        ensure!(!self.running(), "上一个项目助手仍在运行");
        ensure!(!self.dirty, "请先保存未提交的项目改动");
        ensure!(
            uuid::Uuid::try_parse(&args.run).is_ok()
                && self.cancelled.as_deref() != Some(&args.run)
                && self.assistant.as_ref().is_none_or(|v| v.run != args.run),
            "本轮请求已失效"
        );
        if let Some(name) = self.agent_drift(&args.versions)?.first() {
            anyhow::bail!("磁盘文件有变化或暂时不可用，请先比较 · {name}");
        }
        let mut seen = BTreeSet::new();
        let mut rules = vec![];
        for name in ["", args.entry.as_str(), args.active.as_str()] {
            ensure!(name.is_empty() || valid_path(name), "无效的当前文件");
            let mut dir = String::new();
            for part in name.split('/') {
                let path = format!("{dir}AGENTS.md");
                if seen.insert(path.clone())
                    && inspect(&self.target(&path, false)?)?.is_some_and(|m| m.is_file())
                {
                    rules.push(path);
                }
                dir.push_str(part);
                dir.push('/');
            }
        }
        let control = Arc::new(Control::new(args.run));
        self.assistant = Some(control.clone());
        Ok(Lease {
            root: self.root.clone(),
            rules,
            control,
        })
    }
}

pub fn start(lib: &Library, request: Option<Selection>) -> Result<Option<Lease>> {
    let Some(request) = request else {
        return Ok(None);
    };
    ensure!(!cfg!(feature = "qa-runner"), "桌面验收不运行外部项目助手");
    let mut guard = lock(lib)?;
    guard
        .as_mut()
        .context("请先打开项目文件夹")?
        .begin(request)
        .map(Some)
}

pub(super) fn status(lib: &Library, id: &str, run: &str) -> Result<Value> {
    let guard = lock(lib)?;
    let f = selected(&guard, id)?;
    match &f.assistant {
        Some(c) if c.run == run && f.running() => c.snapshot(),
        _ => Ok(Value::Null),
    }
}
pub(super) fn answer(lib: &Library, id: &str, run: &str, key: &str, allow: bool) -> Result<Value> {
    let guard = lock(lib)?;
    let f = selected(&guard, id)?;
    f.assistant
        .as_ref()
        .filter(|c| c.run == run)
        .context("审批会话已结束")?
        .decide(key, allow)?;
    Ok(Value::Null)
}
pub(super) fn cancel(lib: &Library, id: &str, run: String) -> Result<Value> {
    ensure!(uuid::Uuid::try_parse(&run).is_ok(), "无效的取消请求");
    let mut guard = lock(lib)?;
    let f = guard
        .as_mut()
        .filter(|f| f.id == id)
        .context("项目已切换")?;
    if let Some(c) = &f.assistant
        && c.run == run
    {
        c.cancel();
    }
    // Stop can overtake a send in the IPC thread pool.
    f.cancelled = Some(run);
    Ok(Value::Null)
}

#[cfg(test)]
mod tests {
    use super::*;
    use adatom_store::uid;
    use std::{fs, thread};

    fn request(f: &Workspace) -> Result<Selection> {
        Ok(Selection {
            id: f.id.clone(),
            identity: f.agent_key()?,
            run: uid(),
            active: "Write/English/tex/chapter.tex".into(),
            entry: "Write/English/tex/main.tex".into(),
            versions: vec![],
        })
    }

    fn fixture(root: &std::path::Path, a: &str, b: &str, c: &str) -> Result<Workspace> {
        fs::create_dir_all(root.join("Write/English/tex"))?;
        fs::create_dir_all(root.join("Write/中文初稿/第三章"))?;
        fs::write(
            root.join("Write/AGENTS.md"),
            format!("The report prefix is {a}. Use the prefix exactly."),
        )?;
        fs::write(
            root.join("Write/English/AGENTS.md"),
            format!("Use report suffix {b} exactly."),
        )?;
        fs::write(root.join("Write/English/tex/main.tex"), r"\input{chapter}")?;
        fs::write(root.join("Write/English/tex/chapter.tex"), "PLACEHOLDER\n")?;
        fs::write(
            root.join("Write/中文初稿/第三章/第3节.tex"),
            format!("三点三节，样品编码 {c}。"),
        )?;
        Workspace::open(root)
    }

    #[test]
    fn changes_including_same_size_and_missing_files_are_reported_without_contents() -> Result<()> {
        let root = tempfile::tempdir()?;
        let f = fixture(root.path(), "a", "b", "c")?;
        let mut args = request(&f)?;
        let version = f.read(&args.active)?["etag"].as_str().unwrap().to_string();
        args.versions.push((args.active.clone(), version));
        assert!(f.agent_drift(&args.versions)?.is_empty());
        fs::write(f.root.join(&args.active), "PLACEHOLDER!".as_bytes())?;
        assert_eq!(f.agent_drift(&args.versions)?, [&args.active]);
        fs::remove_file(f.root.join(&args.active))?;
        assert_eq!(f.agent_drift(&args.versions)?, [&args.active]);
        assert!(
            f.agent_drift(&[("../main.tex".into(), "1".repeat(64))])
                .is_err()
        );
        Ok(())
    }

    #[test]
    fn root_identity_versions_and_concurrent_mutation() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut f = fixture(root.path(), "a", "b", "c")?;
        f.lazy = true;
        let mut args = request(&f)?;
        args.id = uid();
        assert!(f.begin(args).is_err());
        let mut args = request(&f)?;
        args.identity = uid();
        assert!(f.begin(args).is_err());
        let mut args = request(&f)?;
        args.active = "../AGENTS.md".into();
        assert!(f.begin(args).is_err());
        let mut args = request(&f)?;
        args.versions.push((args.active.clone(), "a".repeat(64)));
        assert!(f.begin(args).is_err());
        f.dirty = true;
        assert!(f.begin(request(&f)?).is_err());
        f.dirty = false;
        let lease = f.begin(request(&f)?)?;
        assert_eq!(lease.rules, ["Write/AGENTS.md", "Write/English/AGENTS.md"]);
        assert!(f.begin(request(&f)?).is_err());
        let id = f.id.clone();
        let state = Some(f);
        assert!(super::super::idle(&state, &id).is_err());
        lease.control.cancel();
        assert!(super::super::idle(&state, &id).is_err());
        drop(lease);
        assert!(super::super::idle(&state, &id).is_ok());
        Ok(())
    }

    #[test]
    fn decisions_are_single_use_and_cannot_be_replayed() -> Result<()> {
        let c = Arc::new(Control::new(uid()));
        assert!(c.ask("bad\u{202E}command".into()).is_err());
        for grant in [true, false] {
            let other = c.clone();
            let join = thread::spawn(move || other.ask("specific command".into()));
            let deadline = Instant::now() + Duration::from_secs(3);
            let state = loop {
                ensure!(Instant::now() < deadline, "未收到审批请求");
                let state = c.snapshot()?;
                if !state["approval"].is_null() {
                    break state;
                }
                thread::sleep(Duration::from_millis(1));
            };
            assert!(c.decide("stale", true).is_err());
            let key = state["approval"]["key"].as_str().unwrap();
            c.decide(key, grant)?;
            assert_eq!(join.join().unwrap()?, grant);
            assert_eq!(c.denied(), !grant);
            assert!(c.decide(key, true).is_err());
        }
        Ok(())
    }

    #[cfg(all(target_os = "macos", not(feature = "qa-runner")))]
    #[test]
    #[ignore = "opt in to one real subscription call on a temporary synthetic project"]
    fn live_project() -> Result<()> {
        use crate::agents::{Choice, Provider, project_request};
        ensure!(
            std::env::var("ADATOM_PROJECT_LIVE").is_ok_and(|v| v == "synthetic"),
            "Explicit opt-in required"
        );
        let (provider, model, effort) = match std::env::var("ADATOM_PROJECT_PROVIDER")?.as_str() {
            "codex" => (Provider::Codex, "gpt-6.1-terra", "low"),
            "claude" => (Provider::Claude, "haiku", ""),
            "agy" => (Provider::Agy, "gemini-4-neon", "low"),
            _ => anyhow::bail!("Select codex, claude or agy"),
        };
        let dir = tempfile::Builder::new()
            .prefix("adatom-synthetic-")
            .tempdir_in("/private/tmp")?;
        let (a, b, c) = (&uid()[..8], &uid()[..8], &uid()[..8]);
        let mut f = fixture(dir.path(), a, b, c)?;
        f.lazy = true;
        let args = request(&f)?;
        let target = f.root.join(&args.active);
        let lease = f.begin(args)?;
        let handle = lease.control.clone();
        let check = thread::spawn(move || {
            let mut tools = BTreeSet::new();
            while !handle.finished.load(Ordering::Acquire) {
                let Ok(s) = handle.snapshot() else { break };
                if let Some(events) = s["events"].as_array() {
                    for event in events.iter().filter_map(Value::as_str) {
                        tools.insert(event.to_string());
                    }
                }
                if let Some(k) = s["approval"]["key"].as_str() {
                    // Never auto-authorize external or arbitrary command requests in tests.
                    use std::io::IsTerminal;
                    let mut answer = String::new();
                    if std::io::stdin().is_terminal() {
                        eprintln!(
                            "{}\nApprove this single synthetic operation? [yes/N]",
                            s["approval"]["detail"].as_str().unwrap_or("")
                        );
                        let _ = std::io::stdin().read_line(&mut answer);
                    }
                    let _ = handle.decide(k, answer.trim() == "yes");
                }
                thread::sleep(Duration::from_millis(100));
            }
            tools
        });
        let now = Instant::now();
        let request = if std::env::var("ADATOM_PROJECT_COMMAND").as_deref() == Ok("count") {
            r#"Adatom project agent. You have native project tools in the selected root. Use relevant project guidance and the actual files. Never change any other file.

{"task":"Find the sample code in section 3.3 of the Chinese draft under Write. In the active file only, replace PLACEHOLDER with the prefix, sample code and suffix, separated by hyphens. After editing, use the terminal tool to run exactly wc -c Write/English/tex/chapter.tex once to check its length. Respect a denial. Only use project file inspection, the requested edit and that check. No network. Return the byte count if available or explain why not.","active":"Write/English/tex/chapter.tex","main":"Write/English/tex/main.tex","recentConversation":[],"evidence":[]}"#
        } else {
            r#"Adatom project agent. Use native tools. Read applicable instructions, locate section 3.3 of the Chinese draft under Write and extract its sample code. In the current file only, replace PLACEHOLDER with the prefix, sample code, suffix separated by hyphens. No other changes. No networking. Return only OK when verified.

{"task":"Read project guidance and Chinese chapter, edit the active file, verify and reply OK.","active":"Write/English/tex/chapter.tex","main":"Write/English/tex/main.tex","evidence":[]}"#
        };
        let reply = project_request(
            provider,
            request.into(),
            Choice {
                model: model.into(),
                effort: effort.into(),
            },
            lease,
        );
        let tools = check.join().unwrap();
        eprintln!("Observed project tool categories {tools:?}");
        eprintln!(
            "{provider:?} {model} {effort} {:.1}s",
            now.elapsed().as_secs_f32()
        );
        let result = fs::read_to_string(target)?;
        let text = reply?;
        if std::env::var("ADATOM_PROJECT_COMMAND").as_deref() == Ok("count") {
            let count = result.len().to_string();
            ensure!(
                tools
                    .iter()
                    .any(|t| t.contains("终端") || t.contains("运行命令"))
                    && text
                        .split(|c: char| !c.is_ascii_digit())
                        .any(|v| v == count),
                "Assistant could not confirm the byte count from the requested terminal check"
            );
        }
        ensure!(
            result.trim() == format!("{a}-{c}-{b}"),
            "File does not contain all three fixture markers; reply length {}",
            text.len()
        );
        assert_eq!(
            fs::read_to_string(f.root.join("Write/中文初稿/第三章/第3节.tex"))?,
            format!("三点三节，样品编码 {c}。")
        );
        assert!(!f.running());
        Ok(())
    }
}
