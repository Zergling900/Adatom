//! Local, opt-in typography. No system installation, font URLs or paths supplied by WebView.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
    time::Duration,
};

type Result<T> = std::result::Result<T, String>;
const MIB: usize = 1 << 20;
const FILE_MAX: usize = 48 * MIB;
const LIB_MAX: usize = 128 * MIB;
const FILE_COUNT: usize = 32;
const INVALID: &str = "字体文件无效或不支持该格式";
const QUOTA: &str = "每个字体文件最多 48 MiB，最多 32 个文件、共 128 MiB。";
const STALE: &str = "字体设置已变化，请重新打开字体窗口。";
const MISSING: &str = "找不到完整的字体副本，请重新导入或恢复默认字体。";
const PREFS: &str = "selection.json";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Family {
    name: String,
    index: u32,
    mono: bool,
    han: bool,
    aliases: Vec<String>,
}

fn valid_name(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 240 && !s.chars().any(char::is_control)
}

fn families(db: &fontdb::Database) -> Vec<Family> {
    let mut best = BTreeMap::new();
    for face in db.faces() {
        let Some((family, _)) = face.families.first() else {
            continue;
        };
        if !valid_name(family) || family.starts_with(['.', '@']) {
            continue;
        }
        let rank = (
            face.style != fontdb::Style::Normal,
            face.weight.0.abs_diff(400),
        );
        let entry = best.entry(family).or_insert((rank, face));
        if rank < entry.0 {
            *entry = (rank, face)
        }
    }
    best.into_iter()
        .map(|(name, (_, face))| {
            let han = db
                .with_face_data(face.id, |data, idx| {
                    ttf_parser::Face::parse(data, idx)
                        .is_ok_and(|font| font.glyph_index('中').is_some())
                })
                .unwrap_or(false);
            Family {
                name: name.clone(),
                index: face.index,
                mono: face.monospaced,
                han,
                aliases: face
                    .families
                    .iter()
                    .skip(1)
                    .map(|(n, _)| n.clone())
                    .filter(|s| valid_name(s))
                    .take(32)
                    .collect(),
            }
        })
        .collect()
}

#[tauri::command]
pub async fn font_catalog() -> Result<Vec<Family>> {
    static SYSTEM: OnceLock<Vec<Family>> = OnceLock::new();
    tauri::async_runtime::spawn_blocking(|| {
        SYSTEM
            .get_or_init(|| {
                // Keep the (potentially large) native index out of memory after enumeration.
                let mut db = fontdb::Database::new();
                db.load_system_fonts();
                families(&db)
            })
            .clone()
    })
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
struct Choice {
    family: String,
    file: String,
    size: u8,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Asset {
    id: String,
    bytes: usize,
    families: Vec<Family>,
}
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Library {
    revision: u64,
    ui: Choice,
    code: Choice,
    files: Vec<Asset>,
}
impl Default for Library {
    fn default() -> Self {
        Self {
            revision: 0,
            ui: Choice {
                size: 14,
                ..Default::default()
            },
            code: Choice {
                size: 13,
                ..Default::default()
            },
            files: vec![],
        }
    }
}

fn check_id(id: &str) -> bool {
    id.len() == 64
        && id
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
fn check_quota(files: &[Asset]) -> Result<()> {
    if files.len() > FILE_COUNT
        || files.iter().any(|f| f.bytes == 0 || f.bytes > FILE_MAX)
        || files.iter().map(|f| f.bytes).sum::<usize>() > LIB_MAX
    {
        return Err(QUOTA.into());
    }
    Ok(())
}

impl Library {
    fn validate(&self) -> Result<()> {
        check_quota(&self.files)?;
        let mut seen = HashSet::new();
        for f in &self.files {
            if !check_id(&f.id)
                || !seen.insert(&f.id)
                || f.families.is_empty()
                || f.families.len() > 128
                || f.families
                    .iter()
                    .any(|p| !valid_name(&p.name) || p.index >= 128)
            {
                return Err(INVALID.into());
            }
        }
        for (role, range) in [(&self.ui, 12..=18), (&self.code, 11..=22)] {
            if !range.contains(&role.size) || (!role.family.is_empty() && !valid_name(&role.family))
            {
                return Err("请检查字体和字号".into());
            }
            if !role.file.is_empty()
                && !self
                    .files
                    .iter()
                    .any(|f| f.id == role.file && f.families.iter().any(|p| p.name == role.family))
            {
                return Err(MISSING.into());
            }
        }
        Ok(())
    }
}

fn digest(data: &[u8]) -> String {
    use std::fmt::Write;
    let mut value = String::with_capacity(64);
    for byte in Sha256::digest(data) {
        write!(value, "{byte:02x}").expect("writing to String");
    }
    value
}
fn inspect(data: &[u8]) -> Result<Asset> {
    if data.is_empty() || data.len() > FILE_MAX {
        return Err(QUOTA.into());
    }
    let count = ttf_parser::fonts_in_collection(data).unwrap_or(1);
    if count == 0 || count > 128 || ttf_parser::Face::parse(data, 0).is_err() {
        return Err(INVALID.into());
    }
    let mut db = fontdb::Database::new();
    db.load_font_data(data.to_vec());
    let families = families(&db);
    if families.is_empty() {
        return Err(INVALID.into());
    }
    Ok(Asset {
        id: digest(data),
        bytes: data.len(),
        families,
    })
}

#[derive(Deserialize)]
struct Catalog {
    revision: String,
    sources: Vec<Source>,
}
#[derive(Deserialize)]
struct Source {
    file: String,
    size: usize,
    hash: String,
}
fn catalog() -> Catalog {
    serde_json::from_str(include_str!("../../src/font-sources.json"))
        .expect("invalid embedded font manifest")
}
fn download(index: usize) -> Result<Vec<u8>> {
    let catalog = catalog();
    let source = catalog.sources.get(index).ok_or("未收录该字体")?;
    let url = format!(
        "https://raw.githubusercontent.com/google/fonts/{}/ofl/{}",
        catalog.revision, source.file
    );
    let mut bytes = Vec::new();
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(75))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "无法建立字体下载连接")?;
    let response = client
        .get(url)
        .send()
        .map_err(|_| "下载失败，请检查网络或导入本机字体。")?;
    if !response.status().is_success() || source.size > FILE_MAX {
        return Err("字体暂不可下载，请稍后重试。".into());
    }
    response
        .take(source.size as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "字体下载中断")?;
    if bytes.len() != source.size || digest(&bytes) != source.hash {
        return Err("文件不完整或 SHA-256 校验失败，未载入。".into());
    }
    Ok(bytes)
}

fn read_bounded(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let stat = fs::symlink_metadata(path).map_err(|_| MISSING)?;
    if !stat.is_file() || stat.len() > limit as u64 {
        return Err(QUOTA.into());
    }
    let mut data = Vec::with_capacity(stat.len() as usize);
    fs::File::open(path)
        .map_err(|_| MISSING)?
        .take(limit as u64 + 1)
        .read_to_end(&mut data)
        .map_err(|_| MISSING)?;
    if data.len() > limit {
        return Err(QUOTA.into());
    }
    Ok(data)
}

fn atomic(path: &Path, data: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or(INVALID)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|_| "无法创建临时字体文件")?;
    temp.write_all(data)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "无法写入字体，请检查磁盘空间。")?;
    temp.persist(path).map_err(|_| "无法保存字体设置")?;
    Ok(())
}

// A WebView cannot select faces in a TTC/OTC portably. Repack only the chosen
// SFNT into memory, retaining shared tables and recomputing checkSumAdjustment.
// The library always stores the original unmodified file.
fn web_face(data: Vec<u8>, index: u32) -> Result<Vec<u8>> {
    ttf_parser::Face::parse(&data, index).map_err(|_| INVALID)?;
    if !data.starts_with(b"ttcf") {
        return Ok(data);
    }
    fn word(data: &[u8], pos: usize) -> Result<usize> {
        let slice = data.get(pos..pos + 4).ok_or(INVALID)?;
        Ok(u32::from_be_bytes(slice.try_into().map_err(|_| INVALID)?) as usize)
    }
    if index >= 128 {
        return Err(INVALID.into());
    }
    let offset = word(&data, 12 + index as usize * 4)?;
    let num = word(&data, offset + 4)? >> 16;
    if num == 0 || num > 256 {
        return Err(INVALID.into());
    }
    let end = offset + 12 + num * 16;
    let mut out = data.get(offset..end).ok_or(INVALID)?.to_vec();
    let mut adj = None;
    for n in 0..num {
        let pos = 12 + n * 16;
        let start = word(&out, pos + 8)?;
        let len = word(&out, pos + 12)?;
        let src = data.get(start..start + len).ok_or(INVALID)?;
        if out.len() + len > FILE_MAX {
            return Err(QUOTA.into());
        }
        let dest = out.len() as u32;
        out[pos + 8..pos + 12].copy_from_slice(&dest.to_be_bytes());
        if &out[pos..pos + 4] == b"head" && len >= 12 {
            adj = Some(out.len() + 8)
        }
        out.extend_from_slice(src);
        out.resize(out.len().next_multiple_of(4), 0);
    }
    let pos = adj.ok_or(INVALID)?;
    out[pos..pos + 4].fill(0);
    let check = out.as_chunks::<4>().0.iter().fold(0u32, |acc, bytes| {
        acc.wrapping_add(u32::from_be_bytes(*bytes))
    });
    out[pos..pos + 4].copy_from_slice(&0xb1b0_afba_u32.wrapping_sub(check).to_be_bytes());
    ttf_parser::Face::parse(&out, 0).map_err(|_| INVALID)?;
    Ok(out)
}

#[derive(Default)]
struct Pending {
    staged: HashMap<String, (Asset, Vec<u8>)>,
}
#[derive(Clone)]
pub struct Fonts {
    dir: PathBuf,
    offline: bool,
    inner: Arc<Mutex<Pending>>,
}

impl Fonts {
    pub fn new(base: &Path, offline: bool) -> Self {
        Self {
            dir: base.join("Typography"),
            offline,
            inner: Arc::default(),
        }
    }
    fn library(&self) -> Result<Library> {
        let path = self.dir.join(PREFS);
        if !path.try_exists().map_err(|_| MISSING)? {
            return Ok(Library::default());
        }
        let lib: Library = serde_json::from_slice(&read_bounded(&path, 4 * MIB)?)
            .map_err(|_| "字体设置无法读取，继续使用系统字体。")?;
        lib.validate()?;
        Ok(lib)
    }
    fn private_file(&self, id: &str) -> Result<PathBuf> {
        if !check_id(id) {
            return Err(INVALID.into());
        }
        Ok(self.dir.join(format!("{id}.font")))
    }
    fn stage(&self, data: Vec<u8>) -> Result<Asset> {
        let asset = inspect(&data)?;
        let mut held = self.inner.lock().map_err(|_| STALE)?;
        let pending = &mut held.staged;
        if !pending.contains_key(&asset.id)
            && (pending.len() >= FILE_COUNT
                || pending
                    .values()
                    .map(|(_, bytes)| bytes.len())
                    .sum::<usize>()
                    + data.len()
                    > LIB_MAX)
        {
            return Err(QUOTA.into());
        }
        pending.insert(asset.id.clone(), (asset.clone(), data));
        Ok(asset)
    }
    fn face(&self, id: &str, idx: u32) -> Result<Vec<u8>> {
        let path = self.private_file(id)?;
        let bytes = {
            let held = self.inner.lock().map_err(|_| STALE)?;
            let has = |item: &Asset| item.families.iter().any(|p| p.index == idx);
            if let Some((_, data)) = held.staged.get(id).filter(|(item, _)| has(item)) {
                data.clone()
            } else {
                if !self
                    .library()?
                    .files
                    .iter()
                    .any(|item| item.id == id && has(item))
                {
                    return Err(MISSING.into());
                }
                let data = read_bounded(&path, FILE_MAX)?;
                if digest(&data) != id {
                    return Err(MISSING.into());
                }
                data
            }
        };
        web_face(bytes, idx)
    }
    fn commit(&self, mut next: Library) -> Result<Library> {
        let mut held = self.inner.lock().map_err(|_| STALE)?;
        let old = self.library()?;
        if old.revision != next.revision {
            return Err(STALE.into());
        }
        next.validate()?;
        for item in &next.files {
            if !old.files.contains(item)
                && held
                    .staged
                    .get(&item.id)
                    .is_none_or(|(real, _)| real != item)
            {
                return Err(STALE.into());
            }
        }
        next.revision = old.revision.checked_add(1).ok_or(STALE)?;
        let encoded = serde_json::to_vec(&next).map_err(|_| INVALID)?;
        if encoded.len() > 4 * MIB {
            return Err(QUOTA.into());
        }
        fs::create_dir_all(&self.dir).map_err(|_| "无法创建本机字体目录")?;
        if fs::symlink_metadata(&self.dir)
            .map_err(|_| MISSING)?
            .is_symlink()
        {
            return Err("字体目录不能是链接".into());
        }
        for item in &next.files {
            if let Some((_, data)) = held.staged.get(&item.id) {
                atomic(&self.private_file(&item.id)?, data)?;
            }
        }
        atomic(&self.dir.join(PREFS), &encoded)?;
        // Clean up only app copies explicitly removed from this saved selection.
        for item in old.files {
            if !next.files.iter().any(|a| a.id == item.id) {
                // If the file was replaced outside the app, forget it without deleting it.
                let path = self.private_file(&item.id)?;
                if read_bounded(&path, FILE_MAX).is_ok_and(|bytes| digest(&bytes) == item.id) {
                    let _ = fs::remove_file(path);
                }
            }
        }
        held.staged.clear();
        Ok(next)
    }
}

#[tauri::command]
pub async fn font_settings(state: tauri::State<'_, Fonts>) -> Result<Library> {
    state.library()
}
#[tauri::command]
pub async fn font_stage(
    state: tauri::State<'_, Fonts>,
    download_index: Option<usize>,
) -> Result<Option<Asset>> {
    if state.offline {
        return Err("验收模式不访问外部字体。".into());
    }
    let app = state.inner().clone();
    let path = if download_index.is_none() {
        rfd::AsyncFileDialog::new()
            .set_title("添加本机字体")
            .add_filter("字体文件", &["ttf", "otf", "ttc", "otc"])
            .pick_file()
            .await
            .map(|f| f.path().to_owned())
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let data = if let Some(index) = download_index {
            download(index)?
        } else if let Some(path) = path {
            let suffix = path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            if !matches!(suffix.as_str(), "ttf" | "otf" | "ttc" | "otc") {
                return Err(INVALID.into());
            }
            read_bounded(&path, FILE_MAX)?
        } else {
            return Ok(None);
        };
        app.stage(data).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn font_data(
    state: tauri::State<'_, Fonts>,
    id: String,
    index: u32,
) -> Result<tauri::ipc::Response> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.face(&id, index).map(tauri::ipc::Response::new)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn font_apply(state: tauri::State<'_, Fonts>, next: Library) -> Result<Library> {
    let app = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || app.commit(next))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn font_discard(state: tauri::State<'_, Fonts>) -> Result<()> {
    state.inner.lock().map_err(|_| STALE)?.staged.clear();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_paths_and_stale_writers() {
        let temp = tempfile::tempdir().unwrap();
        let fonts = Fonts::new(temp.path(), true);
        let start = fonts.library().unwrap();
        assert!(!fonts.dir.exists());
        assert!(fonts.private_file("../anything").is_err());
        assert!(fonts.face(&"0".repeat(64), 0).is_err());
        assert!(fonts.stage(b"not a font".to_vec()).is_err());
        assert!(
            fonts
                .stage(b"ttcf\0\x01\0\0\xff\xff\xff\xff".to_vec())
                .is_err()
        );
        let mut changed = start.clone();
        changed.code.family = "Menlo".into();
        changed.code.size = 23;
        assert!(fonts.commit(changed.clone()).is_err());
        changed.code.size = 15;
        let saved = fonts.commit(changed).unwrap();
        assert_eq!(saved, Fonts::new(temp.path(), true).library().unwrap());
        assert!(fonts.commit(start).is_err());
        let mut changed = saved;
        changed.ui.file = "a".repeat(64);
        assert!(fonts.commit(changed).is_err());
        assert!(
            check_quota(&vec![
                Asset {
                    id: "".into(),
                    bytes: FILE_MAX,
                    families: vec![]
                };
                3
            ])
            .is_err()
        );
    }

    #[test]
    fn verified_sources_only() {
        let source = catalog();
        assert_eq!(source.revision.len(), 40);
        assert_eq!(source.sources.len(), 3);
        for item in source.sources {
            assert!(check_id(&item.hash) && item.size <= FILE_MAX && item.file.ends_with(".ttf"));
            assert!(!item.file.contains("..") && !item.file.contains(':'));
        }
        assert!(download(99).is_err());
    }

    #[test]
    #[ignore = "downloads only the three pinned open fonts, never run in offline CI"]
    fn online_catalog_integrity_and_parsing() {
        for (idx, source) in catalog().sources.iter().enumerate() {
            let bytes = download(idx).unwrap();
            let info = inspect(&bytes).unwrap();
            assert_eq!(info.id, source.hash);
            assert!(!info.families.is_empty());
            assert!(info.families.iter().all(|face| face.index == 0));
        }
    }

    #[test]
    fn installed_fonts_stage_roundtrip_and_remove_private_copy_only() {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        let names = families(&db);
        #[cfg(any(target_os = "macos", windows))]
        assert!(names.len() > 5 && names.iter().any(|f| f.mono));
        let temp = tempfile::tempdir().unwrap();
        let fonts = Fonts::new(temp.path(), true);
        let mut tested = 0;
        for collection in [false, true] {
            let Some(data) = db.faces().find_map(|f| {
                if f.index != 0 {
                    return None;
                }
                db.with_face_data(f.id, |bytes, _| {
                    if bytes.len() > FILE_MAX || bytes.starts_with(b"ttcf") != collection {
                        return None;
                    }
                    ttf_parser::Face::parse(bytes, 0).ok()?;
                    if inspect(bytes).is_err() {
                        return None;
                    }
                    Some(bytes.to_vec())
                })
                .flatten()
            }) else {
                continue;
            };
            let asset = fonts.stage(data.clone()).unwrap();
            let original = data;
            let face = asset.families.last().unwrap();
            let idx = face.index;
            let data = fonts.face(&asset.id, idx).unwrap();
            assert!(!data.starts_with(b"ttcf"));
            assert!(ttf_parser::Face::parse(&data, 0).is_ok());
            let mut next = fonts.library().unwrap();
            let local = fonts.private_file(&asset.id).unwrap();
            assert!(!local.exists());
            next.ui.family = face.name.clone();
            next.ui.file = asset.id.clone();
            next.files.push(asset.clone());
            let saved = fonts.commit(next).unwrap();
            assert!(local.is_file());
            assert_eq!(fonts.face(&asset.id, idx).unwrap(), data);
            fs::write(&local, "invalid").unwrap();
            assert!(fonts.face(&asset.id, idx).is_err());
            fonts
                .commit(Library {
                    revision: saved.revision,
                    ..Library::default()
                })
                .unwrap();
            assert_eq!(fs::read(&local).unwrap(), b"invalid");
            // A second, unmodified copy is removed normally on request.
            let kept = fonts.library().unwrap();
            let mut restored = kept;
            restored.files.push(asset.clone());
            let staged = fonts.stage(original).unwrap();
            assert_eq!(staged, asset);
            let revision = fonts.commit(restored).unwrap().revision;
            fonts
                .commit(Library {
                    revision,
                    ..Library::default()
                })
                .unwrap();
            assert!(!local.exists());
            tested += 1;
        }
        if !names.is_empty() {
            assert!(tested > 0)
        }
    }
}
