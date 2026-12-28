//! Explicit native sessions. The renderer never supplies a filesystem path or URL.
//! Only link metadata is kept by the UI. Replayed messages are inert display text.
use super::{Choice, Provider, Source, check_sources, run};
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};

/// Separate native stores. Engine selection, temporary jobs and the renderer
/// cannot supply arbitrary directories or turn on desktop storage implicitly.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    Codex,
    Agy,
    AgyDesktop,
}

impl Origin {
    fn engine(self) -> Provider {
        match self {
            Self::Codex => Provider::Codex,
            Self::Agy | Self::AgyDesktop => Provider::Agy,
        }
    }

    fn namespace(self) -> &'static str {
        match self {
            Self::Codex => "codex",
            Self::Agy => "agy",
            Self::AgyDesktop => "agy-desktop",
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Request {
    List {
        provider: Origin,
        cursor: Option<String>,
        query: Option<String>,
    },
    Read {
        provider: Origin,
        id: String,
        cursor: Option<String>,
    },
    CliCommand {
        id: String,
    },
    OpenCodex {
        id: String,
    },
    Turn {
        provider: Origin,
        id: Option<String>,
        revision: Option<String>,
        title: String,
        choice: Choice,
        sources: Vec<Source>,
        text: String,
        consent: bool,
        project: Option<Box<crate::workspace::assistant::Selection>>,
    },
}

#[derive(Default)]
pub(super) enum Mode {
    #[default]
    Temporary,
    Paper,
    Models,
    List {
        origin: Origin,
        cursor: Option<String>,
        query: Option<String>,
    },
    Read {
        origin: Origin,
        id: String,
        cursor: Option<String>,
        base: PathBuf,
    },
    Turn {
        id: Option<String>,
        revision: Option<String>,
        title: String,
        guard: Guards,
    },
}

impl Mode {
    pub(super) fn desktop(&self) -> bool {
        match self {
            Self::Read { origin, .. } | Self::List { origin, .. } => *origin == Origin::AgyDesktop,
            Self::Turn { guard, .. } => guard.origin == Origin::AgyDesktop,
            Self::Temporary | Self::Paper | Self::Models => false,
        }
    }
    pub(super) fn check_revision(&self, transcript: &Transcript) -> Result<()> {
        if self.desktop()
            && let Self::Turn {
                id: Some(_),
                revision,
                ..
            } = self
        {
            ensure!(
                revision.as_deref() == Some(&transcript.revision()?),
                "桌面会话已更新，请刷新原生记录，核对后再发送。本次未发送"
            );
        }
        Ok(())
    }
    pub(super) fn browsing(&self) -> bool {
        matches!(self, Self::List { .. } | Self::Read { .. })
    }
    pub(super) fn persistent(&self) -> bool {
        matches!(self, Self::Turn { .. })
    }
    pub(super) fn resumed(&self) -> Option<&str> {
        match self {
            Self::Turn { id, .. } => id.as_deref(),
            _ => None,
        }
    }
    pub(super) fn stable_root(&self) -> Option<&Path> {
        match self {
            Self::Turn { guard, .. } => Some(&guard.base),
            Self::Read { base, .. } => Some(base),
            _ => None,
        }
    }
    pub(super) fn authorize(&self, session: &str) -> Result<()> {
        if let Self::Turn { id, guard, .. } = self {
            check_id(session)?;
            ensure!(
                id.as_deref().is_none_or(|v| v == session),
                "助手返回了不同的会话，未发送内容"
            );
            guard.save(session)?;
        }
        Ok(())
    }
}

pub(super) fn check_desktop_profile() -> Result<()> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .context("无法定位本机 Antigravity 桌面版")?;
    let root = home.join(".gemini");
    ensure!(
        root.symlink_metadata().is_ok_and(|m| m.is_dir())
            && root
                .join("antigravity")
                .symlink_metadata()
                .is_ok_and(|m| m.is_dir()),
        "未找到本机 Antigravity 桌面会话目录。请先打开桌面版并登录，再刷新列表"
    );
    Ok(())
}

pub(super) fn check_id(id: &str) -> Result<()> {
    ensure!(
        id.len() == 36
            && id
                .bytes()
                .enumerate()
                .all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) {
                    c == b'-'
                } else {
                    c.is_ascii_hexdigit()
                }),
        "原生会话编号无效"
    );
    Ok(())
}

fn page(cursor: &Option<String>) -> Result<()> {
    ensure!(
        cursor
            .as_ref()
            .is_none_or(|s| !s.is_empty() && s.len() <= 4096 && !s.chars().any(char::is_control)),
        "请刷新会话列表"
    );
    Ok(())
}

pub(super) struct Guards {
    base: PathBuf,
    origin: Origin,
    sources: Vec<Source>,
}
impl Guards {
    fn path(&self, id: &str) -> Result<PathBuf> {
        check_id(id)?;
        let namespace = self.origin.namespace();
        Ok(self
            .base
            .join(format!("{namespace}-{}.json", id.to_ascii_lowercase())))
    }

    // Native history may exceed Adatom's last 24 turns. Persist the complete set
    // of local references before each send, including a failed/abandoned turn.
    fn merge(&mut self, id: &str) -> Result<()> {
        let path = self.path(id)?;
        if path.try_exists()? {
            ensure!(
                path.symlink_metadata()?.is_file() && path.metadata()?.len() < 512 * 1024,
                "无法核对历史来源"
            );
            let previous: Vec<Source> = serde_json::from_slice(&fs::read(&path)?)
                .context("无法核对原生历史来源，请新建对话")?;
            for item in previous {
                if !self.sources.contains(&item) {
                    self.sources.push(item);
                }
            }
        }
        Ok(())
    }
    fn save(&self, id: &str) -> Result<()> {
        if self.sources.is_empty() {
            return Ok(());
        }
        let mut f = tempfile::NamedTempFile::new_in(&self.base)?;
        serde_json::to_writer(&mut f, &self.sources)?;
        f.flush()?;
        f.as_file().sync_all()?;
        f.persist(self.path(id)?)?;
        Ok(())
    }
}

fn open_codex(id: &str) -> Result<Value> {
    check_id(id)?;
    let url = format!("codex://threads/{id}");
    #[cfg(target_os = "macos")]
    let mut cmd = Command::new("/usr/bin/open");
    #[cfg(target_os = "windows")]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let system = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .filter(|p| p.is_absolute())
            .context("无法确认 Windows 系统目录")?;
        let mut c = Command::new(system.join("System32/rundll32.exe"));
        c.creation_flags(0x08000000)
            .arg("url.dll,FileProtocolHandler");
        c
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = Command::new("xdg-open");
    ensure!(
        cmd.arg(url).status().is_ok_and(|s| s.success()),
        "系统无法打开 Codex，请检查客户端是否已安装"
    );
    Ok(Value::Null)
}

pub fn handle(lib: &crate::Library, request: Request) -> Result<Value> {
    ensure!(!cfg!(feature = "qa-runner"), "桌面验收不连接真实会话");
    let (provider, mode) = match request {
        Request::OpenCodex { id } => return open_codex(&id),
        Request::CliCommand { id } => {
            check_id(&id)?;
            let path = super::installed(Provider::Agy).context("未安装 Antigravity CLI")?;
            let exe = path.to_str().context("无法表示程序路径")?;
            ensure!(
                path.is_absolute() && !exe.chars().any(char::is_control),
                "程序路径异常"
            );
            #[cfg(windows)]
            let command = format!("& '{}' --conversation {id}", exe.replace('\'', "''"));
            #[cfg(not(windows))]
            let command = format!("'{}' --conversation {id}", exe.replace('\'', "'\\''"));
            return Ok(json!(command));
        }
        Request::List {
            provider,
            cursor,
            query,
        } => {
            page(&cursor)?;
            ensure!(
                query.as_deref().unwrap_or_default().len() <= 512,
                "搜索词太长"
            );
            (
                provider,
                Mode::List {
                    origin: provider,
                    cursor,
                    query,
                },
            )
        }
        Request::Read {
            provider,
            id,
            cursor,
        } => {
            check_id(&id)?;
            page(&cursor)?;
            (
                provider,
                Mode::Read {
                    origin: provider,
                    id,
                    cursor,
                    base: lib.base.join("native-sessions"),
                },
            )
        }
        Request::Turn {
            provider,
            id,
            revision,
            title,
            choice,
            sources,
            text,
            consent,
            project,
        } => {
            ensure!(consent, "未确认向原生会话发送");
            if provider == Origin::AgyDesktop && id.is_some() {
                ensure!(
                    revision
                        .as_ref()
                        .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit())),
                    "请刷新桌面原生记录再发送"
                );
            } else {
                ensure!(revision.is_none(), "会话类型与记录不符，请重新打开");
            }
            // Never race a stopped request still draining in the background.
            static ACTIVE: Mutex<()> = Mutex::new(());
            let _lock = ACTIVE
                .try_lock()
                .map_err(|_| anyhow::anyhow!("上次原生请求仍在结束，请稍后再试"))?;
            let base = lib.base.join("native-sessions");
            fs::create_dir_all(&base)?;
            ensure!(base.symlink_metadata()?.is_dir(), "原生会话目录不可用");
            let mut guard = Guards {
                base,
                origin: provider,
                sources,
            };
            if let Some(ref id) = id {
                guard.merge(id)?;
            }
            check_sources(&*lib.lock()?, &guard.sources)
                .context("原生历史关联的文献已更新、撤回或不可用。请新建对话")?;
            let title = caption(&title);
            let mode = Mode::Turn {
                id,
                revision,
                title,
                guard,
            };
            let lease = crate::workspace::assistant::start(lib, project.map(|p| *p))?;
            return Ok(serde_json::from_str(&super::run_project(
                provider.engine(),
                Some(text),
                true,
                choice,
                mode,
                lease,
            )?)?);
        }
    };
    Ok(serde_json::from_str(&run(
        provider.engine(),
        None,
        false,
        Choice::default(),
        mode,
    )?)?)
}

// A desktop client may derive the list title from the first line. Use only
// the already-approved task, never the imported title or document contents.
pub(super) fn heading(request: &str) -> String {
    if let Some(task) = task_text(request) {
        return format!("Adatom · {}\n", caption(&task));
    }
    String::new()
}

fn caption(s: &str) -> String {
    let title = s.trim().strip_prefix("/plan ").unwrap_or(s).trim();
    let s = title
        .strip_prefix("Adatom · ")
        .and_then(|t| t.lines().next())
        .unwrap_or(s);
    s.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .filter(|c| !c.is_control())
        .take(96)
        .collect()
}

pub(super) fn request(
    mode: &Mode,
    acp: bool,
    cwd: &Path,
    cap: &Value,
) -> Result<(&'static str, Value)> {
    Ok(match mode {
        Mode::List { cursor, query, .. } if !acp => {
            let mut p = json!({"limit":40,"cursor":cursor,"sortKey":"updated_at","sourceKinds":["cli","vscode","appServer"],"modelProviders":["openai"],"useStateDbOnly":true});
            if let Some(q) = query.as_deref().filter(|q| !q.trim().is_empty()) {
                p["searchTerm"] = json!(q);
            }
            ("thread/list", p)
        }
        Mode::List { cursor, .. } => {
            ensure!(
                cap["sessionCapabilities"]["list"].is_object(),
                "请更新 Antigravity CLI 后重试"
            );
            (
                "session/list",
                if cursor.is_some() {
                    json!({"cursor":cursor})
                } else {
                    json!({})
                },
            )
        }
        Mode::Read { id, cursor, .. } if !acp => (
            "thread/turns/list",
            json!({"threadId":id,"cursor":cursor,"limit":10,"sortDirection":"desc","itemsView":"full"}),
        ),
        Mode::Read { id, .. } => {
            ensure!(
                cap["loadSession"] == true,
                "当前 Antigravity CLI 不支持查看会话"
            );
            (
                "session/load",
                json!({"sessionId":id,"cwd":cwd,"mcpServers":[]}),
            )
        }
        _ => bail!("未知会话操作"),
    })
}
fn listing(acp: bool, value: &Value) -> Result<Value> {
    let entries = value[if acp { "sessions" } else { "data" }]
        .as_array()
        .context("助手没有返回会话列表")?;
    let items = entries
        .iter()
        .filter_map(|v| {
            let id = v[if acp { "sessionId" } else { "id" }].as_str()?;
            check_id(id).ok()?;
            if !acp && (v["ephemeral"] == true || v["modelProvider"] != "openai") {
                return None;
            }
            let title = v[if acp { "title" } else { "name" }]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| v["preview"].as_str())
                .unwrap_or("");
            let updated = if let Some(sec) = v["updatedAt"].as_u64() {
                json!(sec.saturating_mul(1000))
            } else {
                json!(v["updatedAt"].as_str().unwrap_or(""))
            };
            Some(json!({"id":id,"title":caption(title),"updated":updated}))
        })
        .collect::<Vec<_>>();
    Ok(json!({"entries":items,"cursor":value["nextCursor"]}))
}

#[derive(Default)]
pub(super) struct Transcript {
    lines: Vec<Value>,
    bytes: usize,
    clipped: bool,
}

impl Transcript {
    // A view-specific revision, never stored in the conversation or local shortcuts.
    // The ACP replay may include extra leading/trailing spaces around a text block.
    pub(super) fn revision(&self) -> Result<String> {
        let visible: Vec<_> = self
            .lines
            .iter()
            .map(|v| {
                (
                    v["role"].as_str().unwrap_or_default(),
                    v["text"].as_str().unwrap_or_default().trim(),
                )
            })
            .collect();
        Ok(adatom_store::digest(&serde_json::to_vec(&visible)?))
    }

    pub(super) fn push(&mut self, role: &str, text: &str) {
        if text.is_empty() {
            return;
        }
        let s = display(role, text);
        if s.trim().is_empty() {
            return;
        }
        let bounded = if s.len() > 128 * 1024 {
            self.clipped = true;
            &s[..s.floor_char_boundary(128 * 1024)]
        } else {
            &s
        };
        self.bytes += bounded.len();
        self.lines.push(json!({"role":role,"text":bounded}));
        while self.lines.len() > 2000 || self.bytes > 3 * 1024 * 1024 {
            self.bytes -= self.lines.remove(0)["text"].as_str().unwrap_or("").len();
            self.clipped = true;
        }
    }

    pub(super) fn update(&mut self, mode: &Mode, p: &Value) {
        let id = match mode {
            Mode::Read { id, .. } => id,
            Mode::Turn { id: Some(id), .. } if mode.desktop() => id,
            _ => return,
        };
        if p["sessionId"] != *id {
            return;
        }
        let u = &p["update"];
        let role = match u["sessionUpdate"].as_str() {
            Some("user_message_chunk") => "user",
            Some("agent_message_chunk") => "assistant",
            _ => return,
        };
        if u["content"]["type"] == "text" {
            let text = u["content"]["text"].as_str().unwrap_or("");
            if role == "user" && text.trim() == "/plan" {
                return;
            }
            self.push(role, text);
        }
    }

    pub(super) fn finish(&mut self, mode: &Mode, acp: bool, v: &Value) -> Result<String> {
        if matches!(mode, Mode::List { .. }) {
            return Ok(serde_json::to_string(&listing(acp, v)?)?);
        }
        let Mode::Read { id, .. } = mode else {
            bail!("未知浏览请求")
        };
        if acp {
            ensure!(
                v.get("sessionId").map_or(!mode.desktop(), |s| s == id),
                "返回了不同的会话"
            );
        } else {
            for turn in v["data"]
                .as_array()
                .context("无法读取会话记录")?
                .iter()
                .rev()
            {
                for item in turn["items"].as_array().context("无法读取问答")? {
                    match item["type"].as_str() {
                        Some("userMessage") => {
                            for c in item["content"].as_array().into_iter().flatten() {
                                if c["type"] == "text" {
                                    self.push("user", c["text"].as_str().unwrap_or(""))
                                }
                            }
                        }
                        Some("agentMessage") if item["phase"] != "commentary" => {
                            self.push("assistant", item["text"].as_str().unwrap_or(""))
                        }
                        _ => {}
                    }
                }
            }
        }
        let mut page =
            json!({"id":id,"lines":self.lines,"clipped":self.clipped,"cursor":v["nextCursor"]});
        if mode.desktop() {
            page["revision"] = json!(self.revision()?);
        }
        Ok(serde_json::to_string(&page)?)
    }
}

// Only decode known display fields. Never replay instructions, attachments,
// patches, client requests or structured actions from the provider's archive.
fn task_text(text: &str) -> Option<String> {
    if (text.contains("Reply as JSON") || text.contains("Adatom project agent"))
        && let Some((_, payload)) = text.rsplit_once("\n\n")
        && let Ok(data) = serde_json::from_str::<Value>(payload)
        && data["evidence"].is_array()
        && let Some(t) = data["task"].as_str()
    {
        return Some(t.to_owned());
    }
    None
}

fn display(role: &str, text: &str) -> String {
    if role == "user"
        && let Some(task) = task_text(text)
    {
        return task;
    }
    if role == "assistant"
        && let Ok(data) = serde_json::from_str::<Value>(
            text.trim()
                .strip_prefix("```json")
                .and_then(|t| t.strip_suffix("```"))
                .unwrap_or(text)
                .trim(),
        )
        && data["actions"].is_array()
        && let Some(m) = data["message"].as_str()
    {
        return m.to_owned();
    }
    text.to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::{Exchange, exchange_session};
    use std::sync::OnceLock;
    const ID: &str = "11111111-2222-4333-8444-555555555555";
    const OTHER: &str = "aaaaaaab-2222-4333-8444-555555555555";
    fn guard(path: &Path, provider: Provider) -> Guards {
        Guards {
            base: path.to_owned(),
            origin: if provider == Provider::Codex {
                Origin::Codex
            } else {
                Origin::Agy
            },
            sources: vec![],
        }
    }
    fn transact(
        provider: Provider,
        mode: Mode,
        lines: &[Value],
    ) -> (Result<String>, Vec<Value>, Option<String>) {
        let raw = lines
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join("\n");
        let mut sent = vec![];
        let disposable = OnceLock::new();
        let text = (!mode.browsing()).then_some("NEW_TEXT");
        let result = exchange_session(
            Exchange {
                choice: &Choice::default(),
                mode: &mode,
                provider,
                root: &std::env::temp_dir(),
                text,
                disposable: &disposable,
                project: None,
            },
            raw.as_bytes(),
            &mut sent,
        );
        let sent = serde_json::Deserializer::from_slice(&sent)
            .into_iter()
            .map(Result::unwrap)
            .collect();
        (result, sent, disposable.into_inner())
    }
    fn codex() -> Vec<Value> {
        vec![
            json!({"id":1,"result":{"userAgent":"synthetic"}}),
            json!({"id":2,"result":{"account":{"type":"chatgpt"}}}),
            json!({"id":3,"result":{"modelProvider":"openai","sandbox":{"type":"readOnly","networkAccess":false},"approvalPolicy":"never","thread":{"id":ID,"ephemeral":false}}}),
            json!({"id":4,"result":{}}),
            json!({"method":"item/completed","params":{"threadId":ID,"item":{"type":"agentMessage","text":"response"}}}),
            json!({"method":"turn/completed","params":{"threadId":ID,"turn":{"status":"completed"}}}),
        ]
    }
    fn agy() -> Vec<Value> {
        vec![
            json!({"id":1,"result":{"protocolVersion":1,"agentCapabilities":{"sessionCapabilities":{"resume":{},"list":{}},"loadSession":true}}}),
            json!({"id":2,"result":{"sessionId":ID,"configOptions":[{"id":"model","currentValue":"x","options":[{"name":"Gemini Pro","value":"x"}]}]}}),
            json!({"id":3,"result":{}}),
            json!({"id":4,"result":{"configOptions":[{"id":"mode","currentValue":"plan"},{"id":"model","currentValue":"x"}]}}),
            json!({"method":"session/update","params":{"sessionId":ID,"update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"response"}}}}),
            json!({"id":5,"result":{"stopReason":"end_turn"}}),
        ]
    }
    #[test]
    fn both_providers_keep_and_resume_only_the_expected_session() -> Result<()> {
        let dir = tempfile::tempdir()?;
        for (p, history) in [(Provider::Codex, codex()), (Provider::Agy, agy())] {
            let run = |id: Option<&str>| {
                transact(
                    p,
                    Mode::Turn {
                        id: id.map(str::to_owned),
                        revision: None,
                        title: "Example".into(),
                        guard: guard(dir.path(), p),
                    },
                    &history,
                )
            };
            for existing in [false, true] {
                let (reply, sent, disposable) = run(existing.then_some(ID));
                let result: Value = serde_json::from_str(&reply?)?;
                assert_eq!(result, json!({"id":ID,"answer":"response"}));
                assert!(disposable.is_none());
                let method = match (p, existing) {
                    (Provider::Codex, true) => "thread/resume",
                    (Provider::Codex, false) => "thread/start",
                    (_, true) => "session/resume",
                    _ => "session/new",
                };
                let command = sent.iter().find(|x| x["method"] == method).unwrap();
                if existing {
                    assert!(command["params"].to_string().contains(ID));
                    assert!(!sent.iter().any(|x| x["method"] == "thread/name/set"))
                } else if p == Provider::Codex {
                    assert_eq!(command["params"]["ephemeral"], false);
                    assert!(sent.iter().any(|x| x["method"] == "thread/name/set"))
                }
                assert_eq!(
                    sent.iter()
                        .filter(|v| v.to_string().contains("NEW_TEXT"))
                        .count(),
                    1
                );
            }
            let (reply, sent, disposable) = run(Some(OTHER));
            assert!(reply.is_err() && disposable.is_none());
            assert!(!json!(sent).to_string().contains("NEW_TEXT"));
        }
        Ok(())
    }
    fn desktop_turn(id: Option<&str>, revision: Option<String>) -> Mode {
        Mode::Turn {
            id: id.map(str::to_owned),
            revision,
            title: "Example".into(),
            guard: Guards {
                origin: Origin::AgyDesktop,
                ..guard(&std::env::temp_dir(), Provider::Agy)
            },
        }
    }

    #[test]
    fn only_explicit_desktop_modes_select_the_shared_store() -> Result<()> {
        let list = |origin| Mode::List {
            origin,
            cursor: None,
            query: None,
        };
        let read = |origin| Mode::Read {
            origin,
            id: ID.into(),
            base: std::env::temp_dir(),
            cursor: None,
        };
        for (mode, want) in [
            (Mode::Temporary, false),
            (Mode::Paper, false),
            (Mode::Models, false),
            (list(Origin::Agy), false),
            (read(Origin::Agy), false),
            (list(Origin::AgyDesktop), true),
            (read(Origin::AgyDesktop), true),
            (desktop_turn(None, None), true),
            (desktop_turn(Some(ID), None), true),
            (
                Mode::Turn {
                    id: Some(ID.into()),
                    revision: None,
                    title: "CLI".into(),
                    guard: guard(&std::env::temp_dir(), Provider::Agy),
                },
                false,
            ),
        ] {
            let mut cmd = Command::new("agy");
            super::super::agy_args(&mut cmd, &mode);
            let args = cmd.get_args().collect::<Vec<_>>();
            assert!(args.iter().any(|x| *x == "--sandbox"));
            assert_eq!(
                args.iter().any(|x| *x == "--app-data-dir=antigravity"),
                want
            );
            assert_eq!(args.len(), 5 + usize::from(want));
        }
        let valid = json!({"kind":"list","provider":"agyDesktop"});
        assert!(serde_json::from_value::<Request>(valid).is_ok());
        for bad in [
            json!({"kind":"list","provider":"agyDesktop","appDataDir":"other"}),
            json!({"kind":"list","provider":"claude"}),
            json!({"kind":"list","provider":"other"}),
            json!({"kind":"read","provider":"agyDesktop","id":ID,"cwd":"/other"}),
        ] {
            assert!(serde_json::from_value::<Request>(bad).is_err())
        }
        assert!(serde_json::from_value::<Provider>(json!("agyDesktop")).is_err());
        let mut guards = guard(&std::env::temp_dir(), Provider::Agy);
        let cli = guards.path(ID)?;
        guards.origin = Origin::AgyDesktop;
        assert_ne!(cli, guards.path(ID)?);
        Ok(())
    }

    #[test]
    fn desktop_loads_same_history_before_send_and_rejects_stale_views() -> Result<()> {
        let read = || Mode::Read {
            origin: Origin::AgyDesktop,
            id: ID.into(),
            base: std::env::temp_dir(),
            cursor: None,
        };
        let frame = |kind: &str, body: &str| json!({"method":"session/update","params":{"sessionId":ID,"update":{"sessionUpdate":kind,"content":{"type":"text","text":body}}}});
        let mut replay = agy();
        replay.splice(
            1..1,
            [
                frame("user_message_chunk", "Earlier"),
                frame("agent_thought_chunk", "private"),
                frame("tool_call", "not executed"),
                frame("agent_message_chunk", "Earlier answer"),
            ],
        );
        let (page, sent, tmp) = transact(Provider::Agy, read(), &replay);
        assert!(tmp.is_none() && sent.len() == 2 && sent[1]["method"] == "session/load");
        let page: Value = serde_json::from_str(&page?)?;
        assert_eq!(page["lines"].as_array().unwrap().len(), 2);
        let rev = page["revision"].as_str().unwrap();
        assert_eq!(rev.len(), 64);
        let turn = || desktop_turn(Some(ID), Some(rev.to_owned()));
        let (result, sent, tmp) = transact(Provider::Agy, turn(), &replay);
        let reply: Value = serde_json::from_str(&result?)?;
        assert!(tmp.is_none() && sent[1]["method"] == "session/load");
        assert_eq!(reply["answer"], "response");
        assert_ne!(reply["revision"], rev);
        let prompt = &sent.last().unwrap()["params"]["prompt"][0]["text"];
        assert!(!prompt.as_str().unwrap().contains("Earlier"));
        let mut newer = replay.clone();
        newer.splice(
            5..5,
            [
                frame("user_message_chunk", "/plan"),
                frame(
                    "user_message_chunk",
                    &format!(" {} ", prompt.as_str().unwrap()),
                ),
                frame("agent_message_chunk", "response\n"),
            ],
        );
        let (page, _, _) = transact(Provider::Agy, read(), &newer);
        let page: Value = serde_json::from_str(&page?)?;
        assert_eq!(reply["revision"], page["revision"]);
        for mode in [turn(), desktop_turn(Some(ID), None)] {
            let (err, sent, tmp) = transact(Provider::Agy, mode, &newer);
            assert!(err.unwrap_err().to_string().contains("未发送"));
            assert!(sent.len() == 2 && tmp.is_none());
        }
        let mut mismatch = replay.clone();
        mismatch[5]["result"]["sessionId"] = json!(OTHER);
        for mode in [read(), turn()] {
            let (err, sent, tmp) = transact(Provider::Agy, mode, &mismatch);
            assert!(err.is_err() && sent.len() == 2 && tmp.is_none());
        }
        let mut unsupported = replay;
        unsupported[0]["result"]["agentCapabilities"]["loadSession"] = json!(false);
        let (err, sent, tmp) = transact(Provider::Agy, turn(), &unsupported);
        assert!(err.is_err() && sent.len() == 1 && tmp.is_none());
        let (result, sent, tmp) = transact(Provider::Agy, desktop_turn(None, None), &agy());
        assert!(result.is_ok() && sent[1]["method"] == "session/new" && tmp.is_none());
        Ok(())
    }

    #[test]
    fn desktop_list_caption_comes_only_from_the_approved_task() {
        let request = format!(
            "Reply as JSON\n\n{}",
            json!({"task":"A question\nin two lines","evidence":["private"]})
        );
        assert_eq!(heading(&request), "Adatom · A question in two lines\n");
        assert_eq!(
            caption(&format!("/plan {}{}", heading(&request), request)),
            "A question in two lines"
        );
        assert!(heading("no task").is_empty());
    }

    #[test]
    fn background_has_no_route_into_existing_chats() {
        for mode in [Mode::Temporary, Mode::Paper] {
            let (reply, sent, disposable) = transact(Provider::Codex, mode, &codex());
            assert_eq!(reply.unwrap(), "response");
            assert!(
                sent.iter()
                    .any(|v| v["method"] == "thread/start" && v["params"]["ephemeral"] == true)
            );
            assert!(disposable.is_none());
        }
        let (reply, sent, disposable) = transact(Provider::Agy, Mode::Temporary, &agy());
        assert_eq!(reply.unwrap(), "response");
        assert_eq!(disposable.as_deref(), Some(ID));
        assert!(sent.iter().any(|v| v["method"] == "session/new"));
        assert!(!sent.iter().any(|v| v["method"] == "session/resume"));
    }

    #[test]
    fn inspection_filters_protocol_frames_and_never_sends_or_cleans() -> Result<()> {
        let read = || Mode::Read {
            origin: Origin::Agy,
            id: ID.into(),
            cursor: None,
            base: std::env::temp_dir(),
        };
        let mut t = agy();
        let mut history = vec![t.remove(0)];
        for (id, kind, body) in [
            (ID, "agent_thought_chunk", "hidden"),
            (ID, "tool_call", "malicious"),
            (OTHER, "user_message_chunk", "cross-thread"),
            (ID, "user_message_chunk", "/plan"),
            (ID, "user_message_chunk", "prompt"),
            (ID, "agent_message_chunk", "reply"),
        ] {
            history.push(json!({"method":"session/update","params":{"sessionId":id,"update":{"sessionUpdate":kind,"content":{"type":"text","text":body}}}}));
        }
        history.push(t.remove(0));
        let (result, sent, tmp) = transact(Provider::Agy, read(), &history);
        let parsed: Value = serde_json::from_str(&result?)?;
        assert_eq!(
            parsed["lines"],
            json!([{"role":"user","text":"prompt"},{"role":"assistant","text":"reply"}])
        );
        assert!(tmp.is_none() && sent.len() == 2 && sent[1]["method"] == "session/load");
        let mut history = codex();
        history.truncate(1);
        let prompt = format!(
            "Reply as JSON\n\n{}",
            json!({"task":"show prompt","evidence":["hidden"]})
        );
        let reply = json!({"message":"show reply","actions":[{"op":"undo"}]}).to_string();
        history.push(
            json!({"id":2,"result":{"nextCursor":"older","data":[{"items":[
                {"type":"userMessage","content":[{"type":"text","text":prompt}]},
                {"type":"reasoning","text":"private"},
                {"type":"agentMessage","phase":"commentary","text":"not final"},
                {"type":"commandExecution","text":"secret"},
                {"type":"agentMessage","text":reply}
            ]}]}}),
        );
        let (result, sent, _) = transact(Provider::Codex, read(), &history);
        let parsed: Value = serde_json::from_str(&result?)?;
        assert_eq!(
            parsed["lines"],
            json!([{"role":"user","text":"show prompt"},{"role":"assistant","text":"show reply"}])
        );
        assert_eq!(parsed["cursor"], "older");
        assert_eq!(sent.last().unwrap()["method"], "thread/turns/list");
        Ok(())
    }
    #[test]
    fn listing_keeps_no_paths_or_unrelated_provider_metadata() -> Result<()> {
        let v = listing(
            false,
            &json!({"nextCursor":"more","data":[{"id":ID,"modelProvider":"openai","updatedAt":123,"name":"Research","cwd":"private","preview":"secret"},{"id":OTHER,"ephemeral":true,"modelProvider":"openai"},{"id":"bad","modelProvider":"openai"},{"id":OTHER,"modelProvider":"external"}]}),
        )?;
        assert_eq!(
            v,
            json!({"entries":[{"id":ID,"updated":123000,"title":"Research"}],"cursor":"more"})
        );
        for value in [
            "--all",
            "../unsafe",
            "url:scheme",
            "x",
            &format!("{ID}?redirect"),
        ] {
            assert!(check_id(value).is_err())
        }
        let bad = json!({"kind":"openCodex","id":ID,"url":"https://invalid.example"});
        assert!(serde_json::from_value::<Request>(bad).is_err());
        Ok(())
    }
    #[test]
    fn earlier_references_survive_restart_and_cannot_be_dropped() -> Result<()> {
        use adatom_store::{Edit, Store};
        let tmp = tempfile::tempdir()?;
        let mut db = Store::open(tmp.path().join("db"))?;
        let v = db
            .edit(vec![Edit::new(
                json!({"kind":"paper","title":"Sample","localOnly":false}),
            )])?
            .remove(0);
        let mut first = guard(tmp.path(), Provider::Agy);
        first.sources.push(Source {
            doc: v.doc.clone(),
            rev: v.rev.clone(),
            intent: None,
        });
        first.save(ID)?;
        let mut second = guard(tmp.path(), Provider::Agy);
        second.merge(ID)?;
        second.merge(ID)?;
        assert_eq!(second.sources.len(), 1);
        check_sources(&db, &second.sources)?;
        let mut data = v.data;
        data["localOnly"] = json!(true);
        db.edit(vec![Edit {
            doc: v.doc,
            parents: vec![v.rev],
            data,
        }])?;
        assert!(check_sources(&db, &second.sources).is_err());
        let mut other = guard(tmp.path(), Provider::Codex);
        other.merge(ID)?;
        assert!(other.sources.is_empty());
        fs::write(second.path(ID)?, "corrupt")?;
        assert!(second.merge(ID).is_err());
        Ok(())
    }
}
