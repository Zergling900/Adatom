//! model-pack.v1: share metadata only. Each installation issues fresh local IDs.
//! Session keys and budgets never enter the catalog, exports or IPC replies.
use anyhow::{Context, Result, bail, ensure};
use reqwest::{Url, blocking::Client, redirect::Policy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Duration,
};
const SCHEMA: &str = "model-pack.v1";
const MAX: usize = 128;
#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Protocol {
    Openai,
    Anthropic,
    Responses,
}
#[derive(Clone, Debug, Deserialize, Serialize, Eq, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Spec {
    name: String,
    protocol: Protocol,
    base_url: String,
    model: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Pack {
    schema: String,
    models: Vec<Spec>,
}
#[derive(Clone, Deserialize, Serialize, Eq, PartialEq)]
#[serde(deny_unknown_fields)]
struct Installed {
    id: String,
    spec: Spec,
}
#[derive(Clone, Default)]
struct Session {
    key: String,
    remaining: u16,
}
#[derive(Default)]
struct Catalog {
    rows: Vec<Installed>,
    sessions: HashMap<String, Session>,
}
static LOCATION: OnceLock<PathBuf> = OnceLock::new();
static STATE: OnceLock<Mutex<Option<Catalog>>> = OnceLock::new();
static TESTS_OFF: OnceLock<bool> = OnceLock::new();
pub fn init(base: &Path, disable_tests: bool) {
    let _ = TESTS_OFF.set(disable_tests);
    let _ = LOCATION.set(base.join("model-packs-v1.json"));
}
fn looks_secret(s: &str) -> bool {
    let s = s.to_ascii_lowercase();
    let token_like = s
        .match_indices("sk-")
        .any(|(i, _)| i == 0 || !s.as_bytes()[i - 1].is_ascii_alphanumeric());
    token_like
        || [
            "bearer ",
            "ghp_",
            "github_pat_",
            "aiza",
            "akia",
            "xoxb-",
            "token=",
            "api_key",
            "-----begin ",
        ]
        .iter()
        .any(|i| s.contains(i))
}
impl Spec {
    fn validate(&mut self) -> Result<()> {
        self.name = self.name.trim().to_owned();
        ensure!(
            !self.name.is_empty()
                && self.name.chars().count() <= 48
                && !self.name.chars().any(|c| c.is_control()
                    || matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')),
            "显示名应为 1 至 48 个可见字符"
        );
        ensure!(
            !self.model.is_empty()
                && self.model.len() <= 160
                && self
                    .model
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-/:@+".contains(&c)),
            "模型 ID 只能包含字母、数字和 . _ - / : @ +"
        );
        let raw = self.base_url.trim().trim_end_matches('/');
        ensure!(
            (raw.starts_with("http://") || raw.starts_with("https://"))
                && raw.len() <= 320
                && raw.is_ascii()
                && raw
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-.:_[]/".contains(&c))
                && !raw.contains("/.")
                && !raw.contains("///"),
            "地址不允许口令、查询参数或特殊字符"
        );
        ensure!(
            ![&self.name, &self.model, &self.base_url]
                .into_iter()
                .any(|s| looks_secret(s)),
            "请移除配置中可能的凭据，只在会话密钥栏填写"
        );
        let url = Url::parse(raw)
            .map_err(|_| anyhow::anyhow!("需要完整的服务地址，例如 http://127.0.0.1:11434/v1"))?;
        ensure!(
            url.username().is_empty()
                && url.password().is_none()
                && url.host_str().is_some()
                && url.query().is_none()
                && url.fragment().is_none()
                && url.port() != Some(0),
            "地址必须包含主机且不能携带凭据"
        );
        let local = matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"));
        ensure!(
            url.scheme() == "https" || (local && url.scheme() == "http"),
            "远程仅接受 HTTPS，明文 HTTP 只用于本机"
        );
        ensure!(
            !["/chat/completions", "/messages", "/responses"]
                .iter()
                .any(|s| raw.ends_with(s)),
            "请填写基础地址（通常到 /v1），程序会补全接口路径"
        );
        self.base_url = url.to_string().trim_end_matches('/').to_owned();
        Ok(())
    }
    fn local(&self) -> bool {
        Url::parse(&self.base_url)
            .ok()
            .is_some_and(|u| matches!(u.host_str(), Some("127.0.0.1" | "[::1]" | "localhost")))
    }
    fn send(&self, key: &str, text: &str) -> Result<String> {
        ensure!(
            !text.trim().is_empty() && text.len() <= 160 * 1024,
            "输入为空或过长"
        );
        let (path, body) = match self.protocol {
            Protocol::Anthropic => (
                "messages",
                json!({"model":self.model,"max_tokens":8192,"messages":[{"role":"user","content":text}]}),
            ),
            Protocol::Openai => (
                "chat/completions",
                json!({"model":self.model,"messages":[{"role":"user","content":text}],"stream":false}),
            ),
            Protocol::Responses => (
                "responses",
                json!({"model":self.model,"input":text,"store":false}),
            ),
        };
        let mut b = Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(150))
            .retry(reqwest::retry::never())
            .redirect(Policy::none());
        if self.local() {
            b = b.no_proxy()
        }
        let mut req = b
            .build()
            .context("无法创建模型连接")?
            .post(format!("{}/{}", self.base_url, path))
            .json(&body);
        if self.protocol == Protocol::Anthropic {
            req = req.header("anthropic-version", "2023-06-01");
            if !key.is_empty() {
                req = req.header("x-api-key", key)
            }
        } else if !key.is_empty() {
            req = req.bearer_auth(key)
        }
        let response = req.send().map_err(|e| {
            anyhow::anyhow!(if e.is_timeout() {
                "模型连接超时"
            } else {
                "模型连接失败，请检查地址、证书与服务状态"
            })
        })?;
        let status = response.status();
        ensure!(
            status.is_success(),
            "模型服务返回 HTTP {}，请检查协议、凭据及模型 ID",
            status.as_u16()
        );
        let mut data = vec![];
        response
            .take(4_194_305)
            .read_to_end(&mut data)
            .context("模型响应读取中断")?;
        ensure!(data.len() <= 4_194_304, "响应超过 4 MiB");
        let v: Value = serde_json::from_slice(&data).context("模型未返回有效 JSON")?;
        let reply = extract(&self.protocol, &v)?;
        ensure!(
            key.is_empty() || !reply.contains(key),
            "回复疑似包含本次凭据，已拦截"
        );
        Ok(reply)
    }
}
fn extract(kind: &Protocol, v: &Value) -> Result<String> {
    let mut lines = vec![];
    match kind {
        Protocol::Openai => {
            let c = &v["choices"][0];
            ensure!(
                c["message"]["tool_calls"]
                    .as_array()
                    .is_none_or(Vec::is_empty)
                    && c["message"]["function_call"].is_null(),
                "模型请求了工具，未执行任何操作"
            );
            ensure!(
                !matches!(
                    c["finish_reason"].as_str(),
                    Some("length" | "tool_calls" | "content_filter" | "function_call")
                ),
                "回答未完成或请求了工具，未执行任何操作"
            );
            if let Some(t) = c["message"]["content"].as_str() {
                lines.push(t)
            }
        }
        Protocol::Anthropic => {
            ensure!(
                !matches!(
                    v["stop_reason"].as_str(),
                    Some("max_tokens" | "tool_use" | "refusal")
                ),
                "回答未完成"
            );
            for part in v["content"].as_array().into_iter().flatten() {
                ensure!(
                    !matches!(part["type"].as_str(), Some("tool_use" | "server_tool_use")),
                    "模型请求了工具，未执行任何操作"
                );
                if part["type"] == "text"
                    && let Some(t) = part["text"].as_str()
                {
                    lines.push(t)
                }
            }
        }
        Protocol::Responses => {
            ensure!(v["status"] == "completed", "Responses 请求未完成");
            ensure!(
                !v["output"].as_array().is_some_and(|items| items
                    .iter()
                    .any(|i| i["type"].as_str().is_some_and(|s| s.ends_with("_call")))),
                "模型请求了工具，未执行任何操作"
            );
            for item in v["output"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|item| item["type"] == "message")
            {
                for part in item["content"].as_array().into_iter().flatten() {
                    if part["type"] == "output_text"
                        && let Some(t) = part["text"].as_str()
                    {
                        lines.push(t)
                    }
                }
            }
        }
    }
    let message = lines.join("\n");
    ensure!(
        !message.trim().is_empty() && message.len() <= 512 * 1024,
        "服务没有返回可用文字，或响应过长"
    );
    Ok(message)
}
// An explicitly entered port on the loopback interface. No URL, key or prompt is required.
fn local_models(port: u16) -> Result<Pack> {
    ensure!(port > 0, "请输入 1 至 65535 之间的本机端口");
    let base_url = format!("http://127.0.0.1:{port}/v1");
    let response = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(6))
        .redirect(Policy::none())
        .retry(reqwest::retry::never())
        .build()?
        .get(format!("{base_url}/models"))
        .send()
        .map_err(|_| anyhow::anyhow!("无法读取模型列表，请检查本机服务和端口"))?;
    ensure!(
        response.status().is_success(),
        "读取失败（HTTP {}）。如果服务需要密钥，请手动添加。",
        response.status().as_u16()
    );
    let mut raw = Vec::new();
    response.take(524289).read_to_end(&mut raw)?;
    ensure!(raw.len() <= 524288, "本机模型列表过长");
    let value: Value = serde_json::from_slice(&raw).context("请使用兼容 OpenAI 的本机服务")?;
    let rows = value["data"]
        .as_array()
        .context("没有找到服务返回的模型列表")?;
    let mut models = Vec::new();
    for item in rows {
        if let Some(id) = item["id"].as_str() {
            let mut spec = Spec {
                protocol: Protocol::Openai,
                base_url: base_url.clone(),
                name: id.chars().take(48).collect(),
                model: id.to_owned(),
            };
            if spec.validate().is_ok() && !models.contains(&spec) {
                models.push(spec);
            }
        }
    }
    ensure!(
        !models.is_empty(),
        "没有可导入的模型。请检查服务是否已加载模型。"
    );
    ensure!(models.len() <= MAX, "本机模型超过 128 项，请改为手动添加");
    Ok(Pack {
        schema: SCHEMA.into(),
        models,
    })
}
fn read_pack(text: &str) -> Result<Pack> {
    ensure!(text.len() <= 131072, "模型文件超过 128 KiB");
    let mut pack: Pack = serde_json::from_str(text)
        .map_err(|_| anyhow::anyhow!("需要 model-pack.v1 格式。密钥、脚本和未声明字段不能导入"))?;
    ensure!(
        pack.schema == SCHEMA && (1..=MAX).contains(&pack.models.len()),
        "文件格式或模型数量无效"
    );
    for spec in &mut pack.models {
        spec.validate()?;
    }
    Ok(pack)
}
impl Catalog {
    fn load(path: &Path) -> Result<Self> {
        if !path.try_exists()? {
            return Ok(Self::default());
        }
        let meta = path.symlink_metadata()?;
        ensure!(meta.is_file() && meta.len() < 256 * 1024, "配置文件不可用");
        let mut rows: Vec<Installed> = serde_json::from_slice(&fs::read(path)?)
            .map_err(|_| anyhow::anyhow!("本机模型目录无法解析，原文件已保留"))?;
        ensure!(rows.len() <= MAX, "模型过多");
        let mut seen = std::collections::HashSet::new();
        for r in &mut rows {
            ensure!(
                seen.insert(r.id.clone())
                    && r.id.len() == 32
                    && r.id.bytes().all(|b| b.is_ascii_hexdigit()),
                "配置编号无效"
            );
            r.spec.validate()?
        }
        Ok(Self {
            rows,
            ..Self::default()
        })
    }
    fn commit(&mut self, path: &Path, rows: Vec<Installed>) -> Result<()> {
        // The app can be open in two processes. Never replace a newer catalog
        // with a stale in-memory snapshot or silently rebind an existing ID.
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(path.with_extension("lock"))?;
        lock.try_lock()
            .map_err(|_| anyhow::anyhow!("模型目录正在更新，请稍后重试"))?;
        ensure!(
            Catalog::load(path)?.rows == self.rows,
            "另一窗口已更改模型目录。请重开应用后再修改"
        );
        let mut tmp = tempfile::NamedTempFile::new_in(path.parent().context("缺少模型目录")?)?;
        tmp.write_all(&serde_json::to_vec_pretty(&rows)?)?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)
            .map_err(|_| anyhow::anyhow!("无法保存本机模型目录"))?;
        self.rows = rows;
        Ok(())
    }
    fn list(&self) -> Value {
        let list = self.rows.iter().map(|r| {
            let session = self.sessions.get(&r.id);
            json!({
                "id": r.id, "spec": r.spec, "local": r.spec.local(),
                "hasKey": session.is_some_and(|s| !s.key.is_empty()),
                "remaining": session.map_or(0, |s| s.remaining)
            })
        });
        Value::Array(list.collect())
    }
    fn spec(&self, id: &str) -> Result<Spec> {
        self.rows
            .iter()
            .find(|r| r.id == id)
            .map(|r| r.spec.clone())
            .context("请选择已导入的模型，删除后须重新选择")
    }
    fn reserve(&mut self, id: &str) -> Result<(Spec, String)> {
        let spec = self.spec(id)?;
        let session = self.sessions.entry(id.into()).or_default();
        if !spec.local() {
            ensure!(
                session.remaining > 0,
                "该服务本次启动的次数为零，请在「导入模型」中设置会话额度"
            );
            session.remaining -= 1;
        }
        Ok((spec, session.key.clone()))
    }
}
fn access<T>(f: impl FnOnce(&mut Catalog, &Path) -> Result<T>) -> Result<T> {
    let path = LOCATION.get().context("模型目录尚未就绪")?;
    let mut g = STATE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| anyhow::anyhow!("模型目录忙"))?;
    if g.is_none() {
        *g = Some(Catalog::load(path)?)
    }
    f(g.as_mut().context("模型目录错误")?, path)
}
pub fn request(id: &str, text: &str) -> Result<String> {
    let (spec, key) = access(|cat, _| cat.reserve(id))?;
    spec.send(&key, text)
}
#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
pub enum Operation {
    List,
    LocalModels {
        port: u16,
    },
    Preview {
        text: String,
    },
    Add {
        text: String,
    },
    Remove {
        id: String,
    },
    Export {
        id: String,
    },
    Session {
        id: String,
        key: Option<String>,
        remaining: u16,
    },
    Test {
        id: String,
    },
}
fn do_op(op: Operation) -> Result<Value> {
    if let Operation::Preview { text } = op {
        return Ok(serde_json::to_value(read_pack(&text)?)?);
    }
    if let Operation::LocalModels { port } = op {
        ensure!(
            !TESTS_OFF.get().copied().unwrap_or(true),
            "诊断模式禁止连接"
        );
        return Ok(serde_json::to_value(local_models(port)?)?);
    }
    if let Operation::Test { id } = op {
        ensure!(
            !TESTS_OFF.get().copied().unwrap_or(true),
            "诊断模式禁止外发"
        );
        ensure!(
            request(&id, "Please reply with only OK.")?
                .trim()
                .eq_ignore_ascii_case("OK"),
            "模型已返回文字，但回复与测试期望的 OK 不一致"
        );
        return Ok(json!(true));
    }
    if let Operation::Export { id } = op {
        let spec = access(|cat, _| cat.spec(&id))?;
        let payload = serde_json::to_vec_pretty(&Pack {
            schema: SCHEMA.into(),
            models: vec![spec],
        })?;
        let Some(path) = rfd::FileDialog::new()
            .set_file_name("model-pack.json")
            .add_filter("JSON", &["json"])
            .save_file()
        else {
            return Ok(json!(false));
        };
        ensure!(
            path.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("json")),
            "请保存为 .json 文件"
        );
        let mut out = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .context("请另选一个未使用的文件名")?;
        out.write_all(&payload)?;
        out.sync_all()?;
        return Ok(json!(true));
    }
    access(|cat, path| {
        match op {
            Operation::List => {}
            Operation::Add { text } => {
                let pack = read_pack(&text)?;
                let mut rows = cat.rows.clone();
                for spec in pack.models {
                    if !rows.iter().any(|r| r.spec == spec) {
                        rows.push(Installed {
                            id: uuid::Uuid::new_v4().simple().to_string(),
                            spec,
                        })
                    }
                }
                ensure!(rows.len() <= MAX, "本机最多保存 128 个模型");
                cat.commit(path, rows)?;
            }
            Operation::Remove { id } => {
                cat.spec(&id)?;
                let rows = cat.rows.iter().filter(|r| r.id != id).cloned().collect();
                cat.commit(path, rows)?;
                cat.sessions.remove(&id);
            }
            Operation::Session { id, key, remaining } => {
                cat.spec(&id)?;
                ensure!(remaining <= 100, "每个模型最多设置 100 次");
                let s = cat.sessions.entry(id).or_default();
                if let Some(k) = key {
                    ensure!(
                        k.len() <= 4096 && k.bytes().all(|c| c.is_ascii_graphic()),
                        "密钥不可包含空格或控制字符"
                    );
                    s.key = k;
                }
                s.remaining = remaining
            }
            _ => bail!("不支持的操作"),
        }
        Ok(cat.list())
    })
}
#[tauri::command]
pub async fn pack_command(request: Operation) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || do_op(request).map_err(|e| e.to_string()))
        .await
        .map_err(|_| "模型管理请求意外结束".to_string())?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manual_sample_is_importable_without_a_server() {
        let source = include_str!("../../examples/local-model.json");
        let imported = read_pack(source).expect("published model pack");
        assert_eq!(imported.models.len(), 1);
        let item = &imported.models[0];
        assert!(item.local());
        assert_eq!(item.model, "demo-chat");
        assert_eq!(item.base_url, "http://127.0.0.1:11434/v1");
    }

    fn pack() -> Value {
        json!({"schema":"model-pack.v1","models":[{"protocol":"openai","baseUrl":"http://127.0.0.1:11434/v1","model":"local:1","name":"Local"}]})
    }
    #[test]
    fn restrict_inputs() {
        assert!(read_pack(&pack().to_string()).is_ok());
        for bad in [
            "http://foo.org",
            "https://a:b@some.host/v1",
            "file:///tmp/a",
            "https://host/v1?key=123",
            "https://host/../v1",
            "https://host/v1/chat/completions",
            "http://localhost.evil:443/v1",
        ] {
            let mut v = pack();
            v["models"][0]["baseUrl"] = json!(bad);
            assert!(read_pack(&v.to_string()).is_err(), "{bad}")
        }
        for bad in ["key", "apiKey", "script", "headers", "command"] {
            let mut v = pack();
            v["models"][0][bad] = json!("bad");
            assert!(read_pack(&v.to_string()).is_err())
        }
    }
    #[test]
    fn credentials_do_not_persist_or_follow_other_models() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("profiles.json");
        let mut spec = read_pack(&pack().to_string())?.models.remove(0);
        spec.base_url = "https://example.invalid/v1".into();
        let mut a = Catalog::default();
        let id = "a".repeat(32);
        a.commit(
            &path,
            vec![Installed {
                id: id.clone(),
                spec,
            }],
        )?;
        assert!(a.reserve(&id).is_err());
        a.sessions.insert(
            id.clone(),
            Session {
                key: "test-only-secret".into(),
                remaining: 1,
            },
        );
        assert!(!a.list().to_string().contains("test-only-secret"));
        assert!(!fs::read_to_string(&path)?.contains("test-only-secret"));
        assert!(a.reserve("absent").is_err());
        assert!(a.reserve(&id).is_ok());
        assert!(a.reserve(&id).is_err());
        assert!(Catalog::load(&path)?.reserve(&id).is_err());
        Ok(())
    }

    #[test]
    fn stale_process_cannot_erase_another_import() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("profiles.json");
        let mut a = Catalog::load(&path)?;
        let mut b = Catalog::load(&path)?;
        let row = Installed {
            id: "e".repeat(32),
            spec: read_pack(&pack().to_string())?.models.remove(0),
        };
        a.commit(&path, vec![row.clone()])?;
        assert!(b.commit(&path, vec![]).is_err());
        assert!(Catalog::load(&path)?.rows == vec![row]);
        Ok(())
    }

    #[test]
    fn pack_limits_and_names() -> Result<()> {
        let sample = include_str!("../../docs/MODEL_PACKS.md")
            .split_once("```json\n")
            .unwrap()
            .1
            .split_once("\n```")
            .unwrap()
            .0;
        assert_eq!(read_pack(sample)?.models.len(), 2);
        let mut v = pack();
        v["models"][0]["model"] = json!("team/task-router:4");
        assert!(read_pack(&v.to_string()).is_ok());
        v["models"][0]["name"] = json!("name \u{202e} reversed");
        assert!(read_pack(&v.to_string()).is_err());
        let mut v = pack();
        v["models"][0]["name"] = json!(format!("sk-{}", "x".repeat(24)));
        assert!(read_pack(&v.to_string()).is_err());
        v["models"] = json!(vec![pack()["models"][0].clone(); 129]);
        assert!(read_pack(&v.to_string()).is_err());
        let mut v = pack();
        v["schema"] = json!("wrong");
        assert!(read_pack(&v.to_string()).is_err());
        assert!(read_pack(&" ".repeat(131073)).is_err());
        assert!(
            extract(
                &Protocol::Openai,
                &json!({"choices":[{"message":{"content":"partial","tool_calls":[{}]}}]})
            )
            .is_err()
        );
        assert!(extract(&Protocol::Responses,&json!({"status":"completed","output":[{"type":"function_call"},{"type":"message","content":[{"type":"output_text","text":"no"}]}]})).is_err());
        assert!(
            extract(
                &Protocol::Anthropic,
                &json!({"content":[{"type":"tool_use"},{"type":"text","text":"partial"}]})
            )
            .is_err()
        );
        Ok(())
    }
    #[test]
    #[ignore = "requires permission to bind an ephemeral loopback port"]
    fn loopback_transport() -> Result<()> {
        use std::{
            io::{BufRead, BufReader},
            net::TcpListener,
            thread,
        };
        for (protocol, path, reply) in [
            (
                Protocol::Openai,
                "chat/completions",
                json!({"choices":[{"message":{"content":"OK"},"finish_reason":"stop"}]}),
            ),
            (
                Protocol::Responses,
                "responses",
                json!({"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"OK"}]}]}),
            ),
            (
                Protocol::Anthropic,
                "messages",
                json!({"stop_reason":"end_turn","content":[{"type":"text","text":"OK"}]}),
            ),
        ] {
            let server = TcpListener::bind("127.0.0.1:0")?;
            let url = format!("http://{}/v1", server.local_addr()?);
            let expected = protocol.clone();
            let server = thread::spawn(move || -> Result<()> {
                let (mut socket, _) = server.accept()?;
                socket.set_read_timeout(Some(Duration::from_secs(5)))?;
                let mut input = BufReader::new(&socket);
                let mut raw = String::new();
                while !raw.ends_with("\r\n\r\n") && raw.len() < 8192 {
                    ensure!(input.read_line(&mut raw)? > 0, "missing request")
                }
                assert!(raw.starts_with(&format!("POST /v1/{path} HTTP/1.1")));
                let headers = raw.to_ascii_lowercase();
                if expected == Protocol::Anthropic {
                    assert!(headers.contains("x-api-key: synthetic-header"));
                    assert!(headers.contains("anthropic-version: 2023-06-01"));
                    assert!(!headers.contains("authorization:"));
                } else {
                    assert!(headers.contains("authorization: bearer synthetic-header"));
                    assert!(!headers.contains("x-api-key:"));
                }
                let n = headers
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length: "))
                    .context("content-length")?
                    .parse::<usize>()?;
                assert!(n < 1024);
                let mut bytes = vec![0; n];
                input.read_exact(&mut bytes)?;
                let body: Value = serde_json::from_slice(&bytes)?;
                assert_eq!(body["model"], "local:1");
                if expected == Protocol::Responses {
                    assert_eq!(body["input"], "ping");
                    assert_eq!(body["store"], false);
                } else {
                    assert_eq!(body["messages"][0]["content"], "ping");
                }
                assert!(body.get("tools").is_none());
                assert!(!body.to_string().contains("synthetic-header"));
                let msg = reply.to_string();
                write!(
                    socket,
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    msg.len(),
                    msg
                )?;
                Ok(())
            });
            let mut spec = read_pack(&pack().to_string())?.models.remove(0);
            spec.protocol = protocol;
            spec.base_url = url;
            spec.validate()?;
            let answer = spec.send("synthetic-header", "ping")?;
            server.join().expect("loopback server exited")?;
            assert_eq!(answer, "OK");
        }
        Ok(())
    }

    #[test]
    #[ignore = "requires an ephemeral loopback port"]
    fn explicit_local_catalog() -> Result<()> {
        use std::{
            io::{BufRead, BufReader},
            net::TcpListener,
            thread,
        };
        let socket = TcpListener::bind("127.0.0.1:0")?;
        let port = socket.local_addr()?.port();
        let worker = thread::spawn(move || -> Result<()> {
            let (mut stream, _) = socket.accept()?;
            stream.set_read_timeout(Some(Duration::from_secs(5)))?;
            let mut lines = BufReader::new(&stream);
            let mut input = String::new();
            while !input.ends_with("\r\n\r\n") {
                ensure!(lines.read_line(&mut input)? > 0, "incomplete")
            }
            assert!(input.starts_with("GET /v1/models HTTP/1.1"));
            assert!(!input.to_ascii_lowercase().contains("authorization:"));
            let response=json!({"data":[{"id":"team/demo:7b","baseUrl":"https://example.invalid"},{"id":"team/demo:7b"},{"id":"outside field"},{"id":"task-a"}]}).to_string();
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                response.len(),
                response
            )?;
            Ok(())
        });
        let pack = local_models(port)?;
        worker.join().expect("test server")?;
        assert_eq!(pack.models.len(), 2);
        assert!(
            pack.models
                .iter()
                .all(|s| s.base_url == format!("http://127.0.0.1:{port}/v1"))
        );
        assert!(local_models(0).is_err());
        Ok(())
    }
    #[test]
    fn reply_types() -> Result<()> {
        assert_eq!(
            extract(
                &Protocol::Openai,
                &json!({"choices":[{"message":{"content":"ok"}}]})
            )?,
            "ok"
        );
        assert_eq!(
            extract(
                &Protocol::Anthropic,
                &json!({"content":[{"type":"thinking","text":"ignore"},{"type":"text","text":"ok"}]})
            )?,
            "ok"
        );
        assert_eq!(
            extract(
                &Protocol::Responses,
                &json!({"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]})
            )?,
            "ok"
        );
        assert!(
            extract(
                &Protocol::Openai,
                &json!({"choices":[{"message":{"content":"ok"},"finish_reason":"length"}]})
            )
            .is_err()
        );
        Ok(())
    }
}
