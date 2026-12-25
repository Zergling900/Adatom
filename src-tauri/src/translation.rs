//! The selection translator has two distinct entry points. Automatic selection
//! may use only the bundled helper. Google is an explicit, per-paper action.
use anyhow::{Context, Result, bail, ensure};
use reqwest::blocking::{Client, Request};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{io::Read, time::Duration};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Span {
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    replacement: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    target: String,
    spans: Vec<Span>,
}

// Capability of the local installation, never a property of the synced library.
// This check neither starts the helper nor requests any language downloads.
pub fn available() -> bool {
    #[cfg(target_os = "macos")]
    {
        objc2::available!(macos = 26.0)
            && std::env::current_exe().is_ok_and(|exe| exe.with_file_name("adatom-apple").is_file())
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

impl Selection {
    fn validate(&self) -> Result<()> {
        ensure!(
            matches!(self.target.as_str(), "zh-Hans" | "en" | "ja"),
            "翻译目标无效"
        );
        ensure!(
            !self.spans.is_empty() && self.spans.len() <= 512,
            "选段过于复杂"
        );
        let mut len = 0;
        let mut expanded = 0;
        for span in &self.spans {
            ensure!(!span.text.is_empty(), "无效的空选段");
            len += span.text.chars().count();
            expanded += span
                .replacement
                .as_ref()
                .unwrap_or(&span.text)
                .chars()
                .count();
        }
        ensure!(
            len <= 8000
                && expanded <= 16000
                && self.spans.iter().any(|s| !s.text.trim().is_empty()),
            "请选择 1 到 8000 字符的文本"
        );
        Ok(())
    }

    pub fn translate(self) -> Result<Value> {
        self.validate()?;
        #[cfg(target_os = "macos")]
        {
            ensure!(
                available(),
                "本机缺少 macOS 26 翻译组件，可继续使用本机词典。"
            );
            apple::translate(serde_json::to_vec(&self)?)
        }
        #[cfg(not(target_os = "macos"))]
        bail!("系统翻译需要 macOS 26 或以上版本。")
    }
}

#[cfg(target_os = "macos")]
mod apple {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        os::{fd::OwnedFd, unix::net::UnixStream},
        process::{Child, Command, Stdio},
        sync::{
            OnceLock,
            mpsc::{self, SyncSender},
        },
    };

    const IDLE: Duration = Duration::from_secs(90);
    const TIMEOUT: Duration = Duration::from_secs(45);
    struct Worker {
        process: Child,
        lines: BufReader<UnixStream>,
    }

    impl Worker {
        fn open() -> Result<Self> {
            // An unnamed socket pair gives us bounded reads/writes and EOF on
            // application exit, without temporary files or a listening port.
            let (stream, peer) = UnixStream::pair()?;
            stream.set_read_timeout(Some(TIMEOUT))?;
            stream.set_write_timeout(Some(TIMEOUT))?;
            let process = Command::new(std::env::current_exe()?.with_file_name("adatom-apple"))
                .arg("--translate")
                .stdin(Stdio::from(OwnedFd::from(peer.try_clone()?)))
                .stdout(Stdio::from(OwnedFd::from(peer)))
                .stderr(Stdio::null())
                .spawn()
                .context("无法打开本机翻译组件")?;
            Ok(Self {
                process,
                lines: BufReader::new(stream),
            })
        }

        fn exchange(&mut self, data: &[u8]) -> Result<Value> {
            self.lines.get_mut().write_all(data)?;
            self.lines.get_mut().write_all(b"\n")?;
            let mut line = Vec::new();
            self.lines
                .by_ref()
                .take(1024 * 1024)
                .read_until(b'\n', &mut line)?;
            ensure!(line.last() == Some(&b'\n'), "本机翻译中断");
            Ok(serde_json::from_slice(&line)?)
        }
    }

    impl Drop for Worker {
        fn drop(&mut self) {
            let _ = self.process.kill();
            let _ = self.process.wait();
        }
    }

    type Job = (Vec<u8>, SyncSender<Result<Value>>);
    static JOBS: OnceLock<SyncSender<Job>> = OnceLock::new();

    pub fn translate(data: Vec<u8>) -> Result<Value> {
        let jobs = JOBS.get_or_init(|| {
            let (tx, rx) = mpsc::sync_channel::<Job>(2);
            std::thread::spawn(move || {
                while let Ok(first) = rx.recv() {
                    let mut next = Some(first);
                    let mut worker = None;
                    while let Some((input, reply)) = next {
                        let response = (|| {
                            if worker.is_none() {
                                worker = Some(Worker::open()?);
                            }
                            worker.as_mut().unwrap().exchange(&input)
                        })();
                        if response.is_err() {
                            worker = None;
                        }
                        let _ = reply.send(response);
                        next = rx.recv_timeout(IDLE).ok();
                    }
                }
            });
            tx
        });
        let (tx, rx) = mpsc::sync_channel(1);
        jobs.try_send((data, tx))
            .map_err(|_| anyhow::anyhow!("本机翻译繁忙，稍后重试"))?;
        let result = rx
            .recv_timeout(TIMEOUT + Duration::from_secs(2))
            .context("本机翻译超时")??;
        if let Some(message) = result["error"].as_str() {
            bail!("{message}")
        }
        ensure!(
            result["text"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty()),
            "未收到本机译文"
        );
        Ok(result)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Google {
    project: String,
    token: String,
    text: String,
    target: String,
    paper: String,
    revision: String,
    consent: bool,
}

impl Google {
    fn request(&self, client: &Client) -> Result<Request> {
        ensure!(self.consent, "未确认发送选段至 Google");
        let project = &self.project;
        ensure!(
            ((6..=30).contains(&project.len())
                && project.as_bytes()[0].is_ascii_lowercase()
                && !project.ends_with('-')
                && project
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
                || ((1..=20).contains(&project.len())
                    && project.bytes().all(|b| b.is_ascii_digit())),
            "请填写有效的 Google Cloud 项目 ID 或编号"
        );
        ensure!(
            !self.token.is_empty()
                && self.token.len() <= 8192
                && self.token.bytes().all(|b| b.is_ascii_graphic()),
            "请填写有效的 Google Cloud OAuth 访问令牌"
        );
        ensure!(
            !self.text.trim().is_empty() && self.text.chars().count() <= 8000,
            "请选择 1 到 8000 字符的文本"
        );
        let target = match self.target.as_str() {
            "zh-Hans" => "zh-CN",
            "en" | "ja" => &self.target,
            _ => bail!("翻译目标无效"),
        };
        let endpoint = format!(
            "https://translation.googleapis.com/v3/projects/{project}/locations/global:translateText"
        );
        client.post(endpoint)
            .bearer_auth(&self.token)
            .header("x-goog-user-project", project)
            .json(&json!({"contents":[self.text],"mimeType":"text/plain","targetLanguageCode":target}))
            .build().map_err(|_| anyhow::anyhow!("请检查 Google 翻译设置"))
    }

    pub fn translate(self, authorize: impl FnOnce(&str, &str) -> Result<()>) -> Result<Value> {
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(8))
            .retry(reqwest::retry::never())
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| anyhow::anyhow!("无法初始化 Google 翻译"))?;
        let request = self.request(&client)?;
        authorize(&self.paper, &self.revision)?;
        let response = client
            .execute(request)
            .map_err(|_| anyhow::anyhow!("Google 翻译未能连接，请检查网络"))?;
        google_result(response.status().as_u16(), response)
    }
}

fn google_result(status: u16, data: impl Read) -> Result<Value> {
    match status {
        200 => {}
        401 => bail!("Google 访问令牌无效或已过期，请更新本次会话的令牌"),
        403 => bail!("请检查 Google Cloud 项目的翻译 API、权限与结算设置"),
        429 => bail!("已达到 Google 翻译配额或速率限制"),
        _ => bail!("Google 翻译请求失败（HTTP {status}）"),
    }
    let response: Value = serde_json::from_reader(data.take(1024 * 1024))
        .map_err(|_| anyhow::anyhow!("Google 翻译未返回有效结果"))?;
    let text = response["translations"][0]["translatedText"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .context("Google 未返回译文")?;
    Ok(json!({"text":text, "model":"Google 翻译", "version":"v3 NMT"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> Google {
        Google {
            project: "sample-project".to_owned(),
            token: "session-only".to_owned(),
            text: "Only the selection\n0.15 eV".to_owned(),
            target: "zh-Hans".to_owned(),
            paper: "local-id".to_owned(),
            revision: "local-revision".to_owned(),
            consent: true,
        }
    }

    #[test]
    fn google_body_excludes_paper_and_private_settings() {
        let request = example().request(&Client::new()).unwrap();
        assert_eq!(request.method(), reqwest::Method::POST);
        assert_eq!(
            request.url().as_str(),
            "https://translation.googleapis.com/v3/projects/sample-project/locations/global:translateText"
        );
        assert_eq!(request.headers()["x-goog-user-project"], "sample-project");
        assert_eq!(request.headers()["authorization"], "Bearer session-only");
        let actual: Value =
            serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(
            actual,
            json!({"contents":["Only the selection\n0.15 eV"],"targetLanguageCode":"zh-CN","mimeType":"text/plain"})
        );
    }

    #[test]
    fn google_needs_explicit_consent_valid_settings_and_current_permission() {
        let mut g = example();
        g.consent = false;
        assert!(g.translate(|_, _| panic!("must not debit")).is_err());
        let client = Client::new();
        for id in [
            "",
            "a",
            "abcde-",
            "ABCDEF",
            "test?key=x",
            "try/../redirect",
            "sample\nheader",
        ] {
            let mut g = example();
            g.project = id.into();
            assert!(g.request(&client).is_err());
        }
        let mut g = example();
        g.token = "x\nheader".into();
        assert!(g.request(&client).is_err());
        let mut g = example();
        g.text = "a".repeat(8001);
        assert!(g.request(&client).is_err());
        let mut g = example();
        g.target = "other".into();
        assert!(g.request(&client).is_err());
        let error = example()
            .translate(|doc, rev| {
                assert_eq!((doc, rev), ("local-id", "local-revision"));
                bail!("protected")
            })
            .unwrap_err();
        assert_eq!(error.to_string(), "protected");
    }

    #[test]
    fn google_errors_never_reflect_response_or_token() {
        for code in [200, 302, 400, 401, 403, 429, 500] {
            let error = google_result(code, b"private content".as_slice()).unwrap_err();
            assert!(!format!("{error:#}").contains("private content"));
        }
        let sample = json!({"translations":[{"translatedText":"功函数 4.5 eV"}]}).to_string();
        assert_eq!(
            google_result(200, sample.as_bytes()).unwrap()["text"],
            "功函数 4.5 eV"
        );
        assert!(google_result(200, b"{}".as_slice()).is_err());
    }

    #[test]
    fn apple_request_is_local_bounded_and_typed() {
        let input = |spans: Value| {
            serde_json::from_value::<Selection>(json!({"target":"zh-Hans","spans":spans})).unwrap()
        };
        assert!(input(json!([])).validate().is_err());
        assert!(input(json!([{"text":" "}])).validate().is_err());
        assert!(
            input(json!([{"text":"a".repeat(8001)}]))
                .validate()
                .is_err()
        );
        assert!(
            input(json!([{"text":"a","replacement":"b".repeat(16001)}]))
                .validate()
                .is_err()
        );
        assert!(
            input(json!([{"text":"work function","replacement":"功函数"}]))
                .validate()
                .is_ok()
        );
        assert!(
            serde_json::from_value::<Selection>(
                json!({"target":"en","spans":[{"text":"ok"}],"token":"example"})
            )
            .is_err()
        );
    }
}
