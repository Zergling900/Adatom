#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agents;
mod ai;
mod desktop;
mod instance;
mod literature;
mod model_packs;
mod ocr;
mod paper_ai;
mod profiles;
#[cfg(all(debug_assertions, feature = "qa-views", target_os = "macos"))]
mod qa;
mod scheduler;
#[cfg(feature = "qa-runner")]
mod selftest;
mod translation;
mod typography;
mod updates;
#[cfg(any(windows, test))]
mod win_cli;
mod workspace;
mod writing;
use adatom_store::{Edit, MAX_PDF, PersonalKind, PersonalSync, Store};
use anyhow::{Context, Result, ensure};
use scheduler::Scheduler;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{
    Manager, State,
    ipc::{InvokeBody, Request, Response},
};

#[derive(Clone)]
struct Library {
    store: Arc<Mutex<Store>>,
    home: PathBuf,
    base: PathBuf,
    root: PathBuf,
    scheduler: Arc<Mutex<Scheduler>>,
    workspace: Arc<Mutex<Option<workspace::Workspace>>>,
    preview: Arc<Mutex<Option<writing::Preview>>>,
    allowance: Arc<ai::Allowance>,
}

impl Library {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Store>> {
        self.store
            .lock()
            .map_err(|_| anyhow::anyhow!("文献库锁定失败，请重新启动"))
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    Workspace {
        request: workspace::Request,
    },
    Snapshot,
    Audit,
    Profiles,
    RenameLibrary {
        name: String,
    },
    NewLibrary {
        name: String,
        restore: bool,
    },
    WriteTools,
    PaperAiStatus,
    LiteratureStatus {
        job: literature::Job,
    },
    ConfigureLiterature {
        job: literature::Job,
        settings: paper_ai::Settings,
        consent: bool,
    },
    RunLiterature {
        job: literature::Job,
        settings: paper_ai::Settings,
    },
    ArticleFolders {
        doc: Option<String>,
    },
    SetPaperAi {
        settings: paper_ai::Settings,
        consent: bool,
    },
    RunPaperAi {
        settings: paper_ai::Settings,
        consent: bool,
        doc: Option<String>,
    },
    NativeSession {
        request: agents::native::Request,
    },
    AgentModels {
        provider: agents::Provider,
    },
    WritingAgent {
        #[serde(default)]
        choice: agents::Choice,
        provider: agents::Provider,
        sources: Vec<agents::Source>,
        text: Option<String>,
        consent: bool,
        project: Option<workspace::assistant::Selection>,
    },
    Typeset {
        project: writing::Project,
    },
    Locate {
        id: String,
        position: writing::Position,
    },
    ExportProject {
        project: writing::Project,
        git: bool,
        preview: Option<String>,
    },
    Enabled,
    Enable {
        rev: String,
        on: bool,
    },
    Discover {
        manual: bool,
    },
    ModelAllowance {
        remaining: Option<u32>,
    },
    Model {
        request: Value,
    },
    TranslateApple {
        request: translation::Selection,
    },
    TranslateGoogle {
        request: translation::Google,
    },
    OcrQueue,
    OcrResults {
        hash: String,
    },
    RecognizePage {
        hash: String,
        page: u32,
        image: String,
    },
    ResetOcr {
        hash: String,
        page: u32,
    },
    Pages {
        hash: String,
    },
    MatchingPages {
        hash: String,
        query: String,
        skip: Vec<u32>,
    },
    LinkFolder {
        secret: Option<String>,
    },
    Sync {
        signal: String,
    },
    SyncKey,
    SetPersonalSync {
        flags: PersonalSync,
    },
    PersonalCopies {
        kind: PersonalKind,
    },
    WritePersonal {
        kind: PersonalKind,
        library: String,
        expected: Option<String>,
        state: Value,
    },
    SetIdle {
        minutes: u32,
    },
    Disconnect,
    ReleaseDownload {
        hash: String,
    },
    Download {
        hash: String,
    },
    Save {
        edits: Vec<Edit>,
    },
    History {
        doc: String,
    },
    Progress {
        hash: String,
        page: u32,
        zoom: u32,
        position: f64,
    },
    Pin {
        hash: String,
        keep: bool,
    },
    Search {
        query: String,
    },
    Index {
        hash: String,
        pages: Vec<String>,
    },
    Zotero,
    ZoteroFrom,
    Backup,
    BackupTo,
    BackupEncrypted {
        pass: String,
    },
    VerifyEncrypted {
        pass: String,
    },
    RestoreEncrypted {
        name: String,
        pass: String,
    },
    ExportData {
        selections: Vec<adatom_store::Selection>,
    },
    Export {
        name: String,
        text: String,
    },
    Lookup {
        doi: String,
    },
}

impl Library {
    fn authorize_external(&self, doc: &str, revision: &str) -> Result<()> {
        ensure!(
            self.lock()?.permits_model(doc, revision)?,
            "该文献仅限本机、已删除或版本有变，请重新检查"
        );
        self.allowance.consume()
    }

    fn run(&self, action: Action) -> Result<Value> {
        match action {
            Action::Profiles => profiles::list(&self.base, &self.root),
            Action::RenameLibrary { name } => {
                profiles::rename(&self.root, &name)?;
                Ok(Value::Null)
            }
            Action::NewLibrary { name, restore } => {
                let source = if restore {
                    let Some(path) = rfd::FileDialog::new()
                        .set_title("选择包含 manifest.json 的 Adatom 备份目录")
                        .pick_folder()
                    else {
                        return Ok(Value::Null);
                    };
                    Some(path)
                } else {
                    None
                };
                Ok(json!(profiles::make(&self.base, &name, source.as_deref())?))
            }
            Action::LinkFolder { secret } => {
                #[cfg(feature = "qa-runner")]
                let folder = {
                    let dir = self.base.join("synthetic-exchange");
                    fs::create_dir_all(&dir)?;
                    dir
                };
                #[cfg(not(feature = "qa-runner"))]
                let Some(folder) = rfd::FileDialog::new()
                    .set_title("选择交换目录的父文件夹")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                self.lock()?.link_folder(&folder, secret.as_deref())?;
                Ok(Value::Null)
            }
            Action::SyncKey => Ok(json!(self.lock()?.sync_key()?)),
            Action::SetPersonalSync { flags } => {
                self.lock()?.set_personal_sync(flags)?;
                Ok(Value::Null)
            }
            Action::PersonalCopies { kind } => Store::open(&self.root)?.personal_copies(kind),
            Action::WritePersonal {
                kind,
                library,
                expected,
                state,
            } => {
                Store::open(&self.root)?.write_personal(kind, &library, expected.as_deref(), state)
            }
            Action::SetIdle { minutes } => {
                ensure!((1..=60).contains(&minutes), "无效闲置时长");
                self.lock()?.set_preference("idle", &minutes.to_string())?;
                self.scheduler
                    .lock()
                    .map_err(|_| anyhow::anyhow!("同步调度不可用"))?
                    .set_idle(minutes);
                Ok(Value::Null)
            }
            Action::Disconnect => {
                self.lock()?.disconnect()?;
                Ok(Value::Null)
            }
            Action::ReleaseDownload { hash } => {
                Store::open(&self.root)?.release_download(&hash)?;
                Ok(Value::Null)
            }
            Action::Download { hash } => {
                Store::open(&self.root)?.download_pdf(&hash)?;
                Ok(Value::Null)
            }
            Action::Sync { signal } => self.sync(&signal),
            Action::ModelAllowance { remaining } => {
                Ok(json!(self.allowance.set_or_read(remaining)?))
            }
            Action::Model { request } => {
                if request["provider"] == "https" || request["provider"] == "pack" {
                    ensure!(request["consent"] == true, "未确认本次请求");
                    let doc = request["paper"]
                        .as_str()
                        .context("请在当前文献中确认外部请求")?;
                    let rev = request["revision"].as_str().context("请确认文献版本")?;
                    if request["provider"] == "pack" {
                        ensure!(
                            self.lock()?.permits_model(doc, rev)?,
                            "该文献仅限本机、已删除或版本有变，请重新检查"
                        );
                    } else {
                        self.authorize_external(doc, rev)?;
                    }
                }
                ai::model(request)
            }
            Action::TranslateApple { request } => request.translate(),
            Action::TranslateGoogle { request } => {
                ensure!(
                    !cfg!(feature = "qa-runner"),
                    "诊断版本禁止向 Google 发送文本"
                );
                request.translate(|doc, rev| self.authorize_external(doc, rev))
            }
            Action::OcrQueue => {
                Ok(json!({"engine":ocr::engine(), "pages":self.lock()?.ocr_queue()?}))
            }
            Action::OcrResults { hash } => Ok(json!(self.lock()?.ocr_results(&hash)?)),
            Action::RecognizePage { hash, page, image } => {
                let output = ocr::recognize(&image)?;
                let result = adatom_store::Recognition {
                    hash,
                    page,
                    text: output["text"]
                        .as_str()
                        .context("无识别结果")?
                        .trim()
                        .to_owned(),
                    engine: ocr::engine().context("本机识别暂不可用")?.to_string(),
                };
                self.lock()?.save_recognition(&result)?;
                Ok(json!(result.text.chars().count()))
            }
            Action::ResetOcr { hash, page } => {
                self.lock()?.reset_ocr(&hash, page)?;
                Ok(Value::Null)
            }
            Action::Pages { hash } => Ok(json!(self.lock()?.pages(&hash)?)),
            Action::MatchingPages { hash, query, skip } => {
                Ok(json!(self.lock()?.matching_pages(&hash, &query, &skip)?))
            }
            Action::Enabled => Ok(json!(adatom_station::enabled(&*self.lock()?)?)),
            Action::Enable { rev, on } => {
                adatom_station::enable(&*self.lock()?, &rev, on)?;
                Ok(Value::Null)
            }
            Action::Discover { manual } => {
                let mut store = Store::open(&self.root)?;
                let r = adatom_station::discover(&mut store, manual)?;
                if r.new_items > 0 && store.preference("folder")?.is_some() {
                    // Discovery must not consume the device's next idle pass.
                    // Failed publishes remain in the durable outbox for retry.
                    if let Err(e) = store.sync_once() {
                        let mut r = r;
                        r.errors.push(format!("已保存到本机，发布待重试 · {e}"));
                        return Ok(json!(r));
                    }
                }
                Ok(json!(r))
            }
            Action::Workspace { request } => workspace::run(self, request),
            Action::ArticleFolders { doc } => {
                static FOLDERS: Mutex<()> = Mutex::new(());
                let _guard = FOLDERS
                    .lock()
                    .map_err(|_| anyhow::anyhow!("文献目录暂不可用"))?;
                let paths = Store::open(&self.root)?.article_folders(doc.as_deref())?;
                if doc.is_some() && !cfg!(feature = "qa-runner") {
                    let program = if cfg!(target_os = "macos") {
                        "/usr/bin/open"
                    } else if cfg!(target_os = "windows") {
                        "explorer.exe"
                    } else {
                        "xdg-open"
                    };
                    let _child = std::process::Command::new(program)
                        .arg(&paths[0])
                        .spawn()
                        .context("无法打开文献目录")?;
                    std::thread::spawn(move || {
                        let mut child = _child;
                        let _ = child.wait();
                    });
                }
                Ok(json!(paths.len()))
            }
            Action::LiteratureStatus { job } => literature::status(&*self.lock()?, job),
            Action::ConfigureLiterature {
                job,
                settings,
                consent,
            } => {
                literature::configure(&*self.lock()?, job, &settings, consent)?;
                Ok(Value::Null)
            }
            Action::RunLiterature { job, settings } => {
                static RUNNING: Mutex<()> = Mutex::new(());
                let _guard = RUNNING
                    .try_lock()
                    .map_err(|_| anyhow::anyhow!("正在处理另一条文献"))?;
                Ok(json!(literature::step(
                    &mut Store::open(&self.root)?,
                    job,
                    &settings
                )?))
            }
            Action::PaperAiStatus => paper_ai::status(&*self.lock()?),
            Action::SetPaperAi { settings, consent } => {
                paper_ai::configure(&*self.lock()?, &settings, consent)?;
                Ok(Value::Null)
            }
            Action::RunPaperAi {
                settings,
                consent,
                doc,
            } => {
                static RUNNING: Mutex<()> = Mutex::new(());
                let _guard = RUNNING
                    .try_lock()
                    .map_err(|_| anyhow::anyhow!("当前正在整理文献"))?;
                Ok(json!(paper_ai::step(
                    &mut Store::open(&self.root)?,
                    consent,
                    doc.as_deref(),
                    &settings
                )?))
            }
            Action::WriteTools => {
                let mut tools = writing::tools();
                tools["codex"] = json!(agents::installed(agents::Provider::Codex).is_some());
                tools["claude"] = json!(agents::installed(agents::Provider::Claude).is_some());
                let agy = agents::installed(agents::Provider::Agy);
                tools["agyScoped"] = json!(agy.is_some() && agy == agents::local_agy_path());
                tools["agy"] = json!(agy.is_some());
                Ok(tools)
            }
            Action::NativeSession { request } => agents::native::handle(self, request),
            Action::AgentModels { provider } => {
                if cfg!(feature = "qa-runner") {
                    return Ok(json!([]));
                }
                agents::models(provider)
            }
            Action::WritingAgent {
                choice,
                provider,
                sources,
                text,
                consent,
                project,
            } => {
                #[cfg(feature = "qa-runner")]
                if text.is_some() {
                    anyhow::bail!("桌面验收禁止向订阅助手发送内容");
                }
                if !sources.is_empty() {
                    agents::check_sources(&*self.lock()?, &sources)?;
                }
                if project.is_some() {
                    ensure!(
                        consent && text.is_some() && provider != agents::Provider::Custom,
                        "仅限明确发送的订阅助手请求"
                    );
                    let lease =
                        workspace::assistant::start(self, project)?.context("未取得项目授权")?;
                    return Ok(json!(agents::project_request(
                        provider,
                        text.context("缺少问题")?,
                        choice,
                        lease
                    )?));
                }
                Ok(json!(agents::request(provider, text, consent, choice)?))
            }
            Action::Typeset { mut project } => {
                project.hydrate(self)?;
                let preview = writing::compile(&project)?;
                let result = json!({"id":preview.id, "warnings": preview.warnings});
                *self
                    .preview
                    .lock()
                    .map_err(|_| anyhow::anyhow!("预览不可用"))? = Some(preview);
                Ok(result)
            }
            Action::Locate { id, position } => writing::locate(self, &id, position),
            Action::ExportProject {
                mut project,
                git,
                preview,
            } => {
                let Some(parent) = rfd::FileDialog::new()
                    .set_title("导出 LaTeX 工程到新文件夹")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                project.hydrate(self)?;
                let pdf = preview
                    .map(|id| writing::read_preview(self, &id, Some(&project)))
                    .transpose()?;
                Ok(json!(writing::export(
                    &parent,
                    &project,
                    git,
                    pdf.as_deref()
                )?))
            }
            Action::Snapshot => {
                let mut snapshot = self.lock()?.snapshot()?;
                snapshot["appleTranslation"] = json!(translation::available());
                Ok(snapshot)
            }
            Action::Audit => Ok(json!(Store::open(&self.root)?.audit()?)),
            Action::Save { edits } => Ok(json!(self.lock()?.edit(edits)?)),
            Action::History { doc } => Ok(json!(self.lock()?.history(&doc)?)),
            Action::Progress {
                hash,
                page,
                zoom,
                position,
            } => {
                self.lock()?.progress(&hash, page, zoom, position)?;
                Ok(Value::Null)
            }
            Action::Pin { hash, keep } => {
                self.lock()?.pin(&hash, keep)?;
                Ok(Value::Null)
            }
            Action::Search { query } => Ok(json!(self.lock()?.search(&query)?)),
            Action::Index { hash, pages } => {
                self.lock()?.index_text(&hash, &pages)?;
                Ok(Value::Null)
            }
            Action::Zotero | Action::ZoteroFrom => {
                let path = if matches!(action, Action::ZoteroFrom) {
                    let Some(folder) = rfd::FileDialog::new()
                        .set_title("选择包含 zotero.sqlite 的数据目录")
                        .pick_folder()
                    else {
                        return Ok(Value::Null);
                    };
                    folder
                } else {
                    self.home.join("Zotero")
                };
                Ok(json!(Store::open(&self.root)?.import_zotero(&path)?))
            }
            Action::BackupEncrypted { pass } => {
                let Some(path) = rfd::FileDialog::new()
                    .set_title("保存到新的 .tar.age 加密备份文件")
                    .set_file_name(format!("Adatom-{}.tar.age", adatom_store::now()))
                    .save_file()
                else {
                    return Ok(Value::Null);
                };
                self.lock()?.backup_encrypted(&path, pass)
            }
            Action::VerifyEncrypted { pass } => {
                let Some(path) = pick_encrypted("选择要校验的加密备份") else {
                    return Ok(Value::Null);
                };
                Store::verify_encrypted(&path, pass)
            }
            Action::RestoreEncrypted { name, pass } => {
                let Some(path) = pick_encrypted("选择要恢复的加密备份") else {
                    return Ok(Value::Null);
                };
                Ok(json!(profiles::from_encrypted(
                    &self.base, &name, &path, pass
                )?))
            }
            Action::Backup => self.lock()?.backup(&self.base.join("backups")),
            Action::BackupTo => {
                let Some(parent) = rfd::FileDialog::new()
                    .set_title("选择备份存放目录")
                    .pick_folder()
                else {
                    return Ok(Value::Null);
                };
                self.lock()?.backup(&parent)
            }
            Action::ExportData { selections } => {
                let Some(path) = rfd::FileDialog::new()
                    .set_file_name("Adatom-observations.sqlite3")
                    .save_file()
                else {
                    return Ok(Value::Null);
                };
                Store::open(&self.root)?.export_observations(&selections, &path)?;
                Ok(json!(path))
            }
            Action::Export { name, text } => {
                ensure!(
                    !name.is_empty() && !name.contains(['/', '\\', ':']) && !name.starts_with('.'),
                    "无效文件名"
                );
                let Some(path) = rfd::FileDialog::new().set_file_name(&name).save_file() else {
                    return Ok(Value::Null);
                };
                ensure!(
                    matches!(
                        path.extension().and_then(|x| x.to_str()),
                        Some("bib" | "ris" | "json" | "txt" | "md" | "tex" | "csv")
                    ),
                    "请保留导出文件的扩展名"
                );
                let parent = path.parent().context("无效路径")?;
                let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
                use std::io::Write;
                tmp.write_all(text.as_bytes())?;
                tmp.as_file().sync_all()?;
                tmp.persist(&path)?;
                Ok(json!(path))
            }
            Action::Lookup { doi } => lookup(&doi),
        }
    }
}

fn lookup(doi: &str) -> Result<Value> {
    use std::{io::Read, time::Duration};
    ensure!(
        doi.starts_with("10.")
            && doi.contains('/')
            && doi.len() < 512
            && !doi.contains(char::is_whitespace),
        "请输入有效 DOI"
    );
    let mut url = reqwest::Url::parse("https://api.crossref.org/works")?;
    url.path_segments_mut().unwrap().push(doi);
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(18))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("Adatom/0.1")
        .build()?;
    let res = client.get(url).send().context("无法连接 Crossref")?;
    ensure!(
        res.status().is_success(),
        "Crossref 查询失败（{}）",
        res.status()
    );
    let mut response: Value = serde_json::from_reader(res.take(4 * 1024 * 1024))?;
    ensure!(
        response["message"]["DOI"]
            .as_str()
            .is_some_and(|s| s.eq_ignore_ascii_case(doi)),
        "Crossref 返回的 DOI 不匹配"
    );
    Ok(response["message"].take())
}

fn pick_encrypted(title: &str) -> Option<PathBuf> {
    rfd::FileDialog::new()
        .set_title(title)
        .add_filter("Adatom 加密备份", &["age"])
        .pick_file()
}

type Reply<T> = std::result::Result<T, String>;
async fn background<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Reply<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
async fn library(state: State<'_, Library>, action: Action) -> Reply<Value> {
    let lib = state.inner().clone();
    background(move || lib.run(action)).await
}

#[tauri::command]
async fn workspace_binary(state: State<'_, Library>, id: String, path: String) -> Reply<Response> {
    let lib = state.inner().clone();
    background(move || Ok(Response::new(workspace::binary(&lib, &id, &path)?))).await
}

#[tauri::command]
async fn preview_pdf(state: State<'_, Library>, id: String) -> Reply<Response> {
    let lib = state.inner().clone();
    background(move || Ok(Response::new(writing::read_preview(&lib, &id, None)?))).await
}

#[tauri::command]
async fn read_pdf(state: State<'_, Library>, hash: String) -> Reply<Response> {
    let lib = state.inner().clone();
    background(move || Ok(Response::new(lib.lock()?.read_pdf(&hash)?))).await
}

#[tauri::command]
async fn arxiv_pdf(
    state: State<'_, Library>,
    request: adatom_station::OpenPaper,
) -> Reply<Response> {
    let lib = state.inner().clone();
    background(move || {
        ensure!(!cfg!(feature = "qa-runner"), "桌面验收不访问外部文献服务");
        static FETCHING: Mutex<()> = Mutex::new(());
        let _guard = FETCHING
            .try_lock()
            .map_err(|_| anyhow::anyhow!("请等待上一份 PDF 下载完成"))?;
        Ok(Response::new(adatom_station::download_arxiv(
            &Store::open(&lib.root)?,
            &request,
        )?))
    })
    .await
}

#[derive(Deserialize)]
struct Upload {
    name: String,
    metadata: Value,
    target: Option<String>,
    repair: Option<Repair>,
    first_rev: Option<String>,
}
#[derive(Deserialize)]
struct Repair {
    rev: String,
    source: String,
}

#[tauri::command]
async fn import_pdf(state: State<'_, Library>, request: Request<'_>) -> Reply<Value> {
    let lib = state.inner().clone();
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("缺少 PDF 数据".into());
    };
    if bytes.len() < 4 || bytes.len() > MAX_PDF + 65540 {
        return Err("文件太大或无效".into());
    }
    let n = u32::from_le_bytes(bytes[..4].try_into().unwrap()) as usize;
    if n > 65536 || 4 + n >= bytes.len() {
        return Err("文献信息无效".into());
    }
    let meta: Upload = serde_json::from_slice(&bytes[4..4 + n]).map_err(|e| e.to_string())?;
    let data = bytes[4 + n..].to_vec();
    background(move || {
        if let Some(repair) = meta.repair {
            lib.lock()?.repair_source(
                meta.target.as_deref().context("缺少文献")?,
                &repair.rev,
                &repair.source,
                &meta.name,
                &data,
            )
        } else if let Some(rev) = meta.first_rev {
            lib.lock()?.attach_first_pdf(
                meta.target.as_deref().context("缺少已收藏文献")?,
                &rev,
                &meta.name,
                &data,
            )
        } else {
            lib.lock()?
                .import_pdf(&data, &meta.name, meta.metadata, meta.target.as_deref())
        }
    })
    .await
}

#[tauri::command]
async fn switch_library(app: tauri::AppHandle, state: State<'_, Library>, id: String) -> Reply<()> {
    let lib = state.inner().clone();
    background(move || {
        let _guard = lib.lock()?;
        ensure!(
            !workspace::pending(&lib),
            "请先回到写作区保存项目，或关闭文件夹"
        );
        profiles::activate(&lib.base, &id)
    })
    .await?;
    app.request_restart();
    Ok(())
}

#[tauri::command]
async fn diagnostic(app: tauri::AppHandle, message: String) -> Reply<String> {
    if !cfg!(debug_assertions)
        || app.config().identifier != "io.github.zergling900.adatom.qa"
        || std::env::var_os("ADATOM_TEST_HOME").is_none()
    {
        return Err("diagnostics disabled".into());
    }
    let phase =
        std::env::var("ADATOM_DIAGNOSTIC").map_err(|_| "diagnostics disabled".to_string())?;
    #[cfg(all(debug_assertions, feature = "qa-runner"))]
    if phase == "restart" && message == "focus synthetic editor" {
        instance::show(&app);
    }
    #[cfg(all(debug_assertions, feature = "qa-views", target_os = "macos"))]
    if phase == "restart" && message.starts_with("capture ") {
        qa::snapshot(&app, &message[8..]).await?;
    }
    #[cfg(feature = "qa-runner")]
    if message.starts_with("QA OK ")
        && let Some(bytes) = selftest::peak_bytes()
    {
        eprintln!("diagnostic metric app_peak_bytes={bytes}");
    }
    eprintln!("diagnostic {message}");
    if message.starts_with("QA OK ") {
        app.exit(0);
    }
    if message.starts_with("QA ERROR ") {
        if let Ok(mut folder) = app.state::<Library>().workspace.lock() {
            *folder = None;
        }
        app.exit(1);
    }
    Ok(phase)
}

fn show_pending(app: &tauri::AppHandle) {
    instance::show(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.set_focus();
        let _ = window.eval("window.dispatchEvent(new Event('adatom-close-blocked'))");
    }
}
fn profile(app: &tauri::AppHandle) -> tauri::Result<PathBuf> {
    if cfg!(debug_assertions)
        && let Some(root) = std::env::var_os("ADATOM_TEST_HOME")
    {
        return Ok(PathBuf::from(root));
    }
    app.path().app_data_dir()
}

fn main() {
    let context = tauri::generate_context!();
    #[cfg(feature = "qa-runner")]
    {
        if !cfg!(debug_assertions) || context.config().identifier != selftest::ID {
            eprintln!("Self-check requires a separate Adatom QA debug bundle.");
            std::process::exit(2);
        }
        if !std::env::args_os().any(|a| a == "--adatom-fixture-window") {
            selftest::start();
        }
        if std::env::var_os("ADATOM_TEST_HOME").is_none()
            || std::env::var_os("ADATOM_DIAGNOSTIC").is_none()
        {
            eprintln!("Missing temporary test directory or check phase.");
            std::process::exit(2);
        }
    }
    tauri::Builder::default()
        .plugin(
            tauri::plugin::Builder::<tauri::Wry, ()>::new("desktop-instance")
                .setup(|app, _| {
                    if !cfg!(feature = "qa-runner") {
                        instance::install(app, &profile(app)?)?;
                    }
                    Ok(())
                })
                .build(),
        )
        .setup(|app| {
            let base = profile(app.handle())?;
            fs::create_dir_all(&base)?;
            let (root, store) = profiles::initialize(&base)?;
            model_packs::init(&base, cfg!(feature = "qa-runner"));
            app.manage(typography::Fonts::new(&base, cfg!(feature = "qa-runner")));
            let idle = store
                .preference("idle")?
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(5);
            app.manage(Library {
                workspace: Arc::new(Mutex::new(None)),
                preview: Arc::new(Mutex::new(None)),
                allowance: Arc::new(ai::Allowance::default()),
                scheduler: Arc::new(Mutex::new(Scheduler::new(idle))),
                store: Arc::new(Mutex::new(store)),
                home: if cfg!(feature = "qa-runner") {
                    base.clone()
                } else {
                    app.path().home_dir()?
                },
                root,
                base,
            });
            desktop::install(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop::ready,
            desktop::confirm_exit,
            desktop::ask_exit,
            updates::check_update,
            updates::open_release,
            typography::font_catalog,
            typography::font_settings,
            typography::font_stage,
            typography::font_data,
            typography::font_apply,
            typography::font_discard,
            model_packs::pack_command,
            library,
            switch_library,
            read_pdf,
            arxiv_pdf,
            workspace_binary,
            preview_pdf,
            import_pdf,
            diagnostic
        ])
        .build(context)
        .expect("could not start Adatom")
        .run(|app, event| {
            desktop::event(app, &event);
            if matches!(event, tauri::RunEvent::Exit) {
                writing::shutdown();
            }
        });
}
