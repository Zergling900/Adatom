//! Optional, bounded snapshots. Each device only replaces its own encrypted
//! file. Never put transcripts in the append-only document history.
use super::*;
use flate2::{Compression, read::ZlibDecoder, write::ZlibEncoder};
use std::io::{Read, Write};

const SUB: &str = "personal-v1";
const PREF: &str = "personalSyncV1";
const MAX_SUM: usize = 24 * 1024 * 1024;
const TAG: usize = 40;
const MAX_SEQ: u64 = 9_007_199_254_740_991;

#[derive(Clone, Copy, Deserialize, Serialize, Default)]
#[serde(deny_unknown_fields)]
pub struct PersonalSync {
    pub chats: bool,
    pub terms: bool,
}
#[derive(Clone, Copy, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum PersonalKind {
    Chats,
    Terms,
}
impl PersonalKind {
    fn suffix(self) -> &'static str {
        match self {
            Self::Chats => ".chats.sealed",
            Self::Terms => ".terms.sealed",
        }
    }
    fn limits(self) -> (usize, usize, usize) {
        match self {
            Self::Chats => (32, 3 * 1024 * 1024, 1024 * 1024),
            Self::Terms => (512, 512 * 1024, 256 * 1024),
        }
    }
}

// Input and restored data go through the same closed schema. In particular,
// no attachment or operation, permission, path, provider token or draft field.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Reference {
    doc: String,
    rev: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    intent: Option<(String, String)>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Turn {
    question: String,
    answer: String,
    provider: String,
    history: bool,
    applied: bool,
    cancelled: bool,
    sources: Vec<Reference>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Chat {
    line: String,
    title: String,
    updated: u64,
    provider: String,
    items: Vec<Turn>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Term {
    source: String,
    translation: String,
}
#[derive(Serialize, Deserialize)]
#[serde(untagged)]
enum Item {
    Chat(Chat),
    Term(Term),
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cell {
    by: String,
    n: u64,
    value: Item,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
    v: u8,
    seen: BTreeMap<String, u64>,
    rows: Vec<Cell>,
}

fn short(text: &str, limit: usize) -> bool {
    !text.trim().is_empty() && text.encode_utf16().count() <= limit
}
impl Snapshot {
    fn parse(kind: PersonalKind, raw: &[u8]) -> Result<Self> {
        let (count, plain, _) = kind.limits();
        ensure!(raw.len() <= plain, "所选内容过长，请减少同步数量");
        let s: Self = serde_json::from_slice(raw)
            .map_err(|_| anyhow::anyhow!("个人数据格式无效，保留原内容"))?;
        ensure!(
            s.v == 1 && s.rows.len() <= count && s.seen.len() <= 64,
            "个人数据版本或数量超限"
        );
        ensure!(
            s.seen
                .iter()
                .all(|(id, n)| valid_id(id) && (1..=MAX_SEQ).contains(n)),
            "设备记录无效"
        );
        let mut unique = BTreeSet::new();
        for row in &s.rows {
            ensure!(
                row.n > 0
                    && s.seen.get(&row.by).is_some_and(|v| *v >= row.n)
                    && unique.insert((&row.by, row.n)),
                "重复或未知的个人记录"
            );
            match (&row.value, kind) {
                (Item::Chat(c), PersonalKind::Chats) => {
                    ensure!(
                        valid_id(&c.line)
                            && short(&c.title, 160)
                            && c.updated <= MAX_SEQ
                            && matches!(c.provider.as_str(), "codex" | "agy" | "claude" | "custom")
                            && (1..=24).contains(&c.items.len()),
                        "对话信息不完整"
                    );
                    for t in &c.items {
                        ensure!(
                            short(&t.question, 32768)
                                && short(&t.answer, 65536)
                                && matches!(
                                    t.provider.as_str(),
                                    "Codex"
                                        | "Gemini"
                                        | "Claude"
                                        | "Codex · 模拟"
                                        | "Gemini · 模拟"
                                        | "Claude · 模拟"
                                        | "自定义"
                                        | "自定义 · 模拟"
                                )
                                && t.sources.len() <= 256,
                            "对话内容超限"
                        );
                        ensure!(
                            t.sources.iter().all(|r| valid_id(&r.doc)
                                && valid_id(&r.rev)
                                && r.intent
                                    .as_ref()
                                    .is_none_or(|(a, b)| valid_id(a) && valid_id(b))),
                            "对话来源无效"
                        );
                    }
                }
                (Item::Term(t), PersonalKind::Terms) => ensure!(
                    short(&t.source, 96)
                        && short(&t.translation, 120)
                        && t.source
                            .chars()
                            .chain(t.translation.chars())
                            .all(|ch| !ch.is_control() && !"=<>".contains(ch)),
                    "词条格式无效"
                ),
                _ => bail!("同步类别不匹配"),
            }
        }
        Ok(s)
    }
}

fn pack(kind: PersonalKind, raw: &[u8]) -> Result<Vec<u8>> {
    let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
    z.write_all(raw)?;
    let out = z.finish()?;
    ensure!(
        out.len() + TAG <= kind.limits().2,
        "压缩后仍超出同步上限，请减少所选内容。本机记录已保留"
    );
    Ok(out)
}

impl Folder {
    fn read_personal(&self, kind: PersonalKind, name: &str) -> Result<(Vec<u8>, usize)> {
        let (_, plain, cap) = kind.limits();
        let packed = self.get(SUB, name, cap - TAG)?;
        let mut raw = Vec::new();
        ZlibDecoder::new(&packed[..])
            .take(plain as u64 + 1)
            .read_to_end(&mut raw)?;
        let clean = Snapshot::parse(kind, &raw)?;
        Ok((serde_json::to_vec(&clean)?, packed.len() + TAG))
    }
}

impl Store {
    pub fn personal_sync(&self) -> Result<PersonalSync> {
        Ok(self
            .preference(PREF)?
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default())
    }
    pub fn set_personal_sync(&self, flags: PersonalSync) -> Result<()> {
        let _lock = self.transfer_lock()?;
        ensure!(self.preference("folder")?.is_some(), "请先连接加密交换目录");
        self.set_preference(PREF, &serde_json::to_string(&flags)?)
    }
    fn personal_vault(&self, kind: PersonalKind) -> Result<Folder> {
        let f = self.personal_sync()?;
        ensure!(
            match kind {
                PersonalKind::Chats => f.chats,
                PersonalKind::Terms => f.terms,
            },
            "此设备没有开启这项同步"
        );
        self.folder()
    }
    pub fn personal_copies(&self, kind: PersonalKind) -> Result<Value> {
        let _lock = self.transfer_lock()?;
        let vault = self.personal_vault(kind)?;
        let dir = vault.path.join(SUB);
        let mut expected = None;
        let mut copies = Vec::new();
        let mut bytes = 0;
        let mut total = 0;
        let mut known = BTreeSet::new();
        if dir.try_exists()? {
            safe_folder(&dir)?;
            let me = self.device_id()?;
            let mut count = 0;
            for file in fs::read_dir(&dir)? {
                let name = file?.file_name().to_string_lossy().into_owned();
                let Some(device) = name.strip_suffix(kind.suffix()) else {
                    continue;
                };
                count += 1;
                ensure!(
                    valid_id(device) && count <= 64,
                    "检测到冲突副本或设备过多，已暂停这项同步"
                );
                let (raw, size) = vault.read_personal(kind, &name)?;
                total += raw.len();
                ensure!(total <= MAX_SUM, "设备副本总量过大，已暂停这项同步");
                let token = digest(&raw);
                if device == me {
                    expected = Some(token.clone());
                }
                bytes += size;
                if known.insert(token) {
                    copies.push(serde_json::from_slice::<Value>(&raw)?);
                }
            }
        }
        Ok(json!({"copies":copies,"expected":expected,"bytes":bytes,"library":vault.library}))
    }
    pub fn write_personal(
        &self,
        kind: PersonalKind,
        library: &str,
        expected: Option<&str>,
        state: Value,
    ) -> Result<Value> {
        let _lock = self.transfer_lock()?;
        let vault = self.personal_vault(kind)?;
        ensure!(vault.library == library, "文献库已变化，请重新同步");
        let input = Snapshot::parse(kind, &serde_json::to_vec(&state)?)?;
        ensure!(!input.seen.is_empty(), "没有可同步的个人记录");
        let raw = serde_json::to_vec(&input)?;
        let name = format!("{}{}", self.device_id()?, kind.suffix());
        let dir = vault.path.join(SUB);
        if !dir.try_exists()? {
            fs::create_dir(&dir)?;
        }
        safe_folder(&dir)?;
        let file = dir.join(&name);
        let mut previous = 0;
        if file.try_exists()? {
            let (old, bytes) = vault.read_personal(kind, &name)?;
            ensure!(
                Some(digest(&old).as_str()) == expected,
                "副本已更新，请重新同步"
            );
            if old == raw {
                return Ok(json!({"written":false,"bytes":bytes,"previous":bytes}));
            }
            let before = Snapshot::parse(kind, &old)?;
            ensure!(
                before
                    .seen
                    .iter()
                    .all(|(k, n)| input.seen.get(k).is_some_and(|next| next >= n)),
                "需要先接收现有副本"
            );
            previous = bytes;
        } else {
            ensure!(expected.is_none(), "本机副本尚未就绪，请重新同步");
        }
        let packed = pack(kind, &raw)?;
        let sealed = seal(
            &vault.cipher,
            &format!("{}/{SUB}/{name}", vault.library),
            &packed,
        )?;
        let mut temp = tempfile::NamedTempFile::new_in(&dir)?;
        temp.write_all(&sealed)?;
        temp.as_file().sync_all()?;
        if previous == 0 {
            temp.persist_noclobber(&file)?;
        } else {
            temp.persist(&file)?;
        }
        #[cfg(unix)]
        fs::File::open(&dir)?.sync_all()?;
        ensure!(
            vault.read_personal(kind, &name)?.0 == raw,
            "本机交换副本写入后核对失败"
        );
        Ok(json!({"written":true,"bytes":sealed.len(),"previous":previous}))
    }
}
