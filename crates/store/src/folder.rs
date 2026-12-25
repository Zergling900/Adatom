//! Encrypted, append-only folder transport. A successful pass means a
//! *local folder* commit; the provider is responsible for remote replication.
mod personal;
use super::*;
use crate::objects::{check_pdf, checked_read, publish, valid_hash};
use chacha20poly1305::{
    KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, AeadCore, OsRng, Payload},
};
pub use personal::{PersonalKind, PersonalSync};
use std::collections::{BTreeMap, BTreeSet};

const VAULT: &str = "Adatom-v1";
const KEY_FILE: &str = "sync-key-v1";
const MARKER: &str = "library.sealed";
const MAX_RECORD: usize = 5 * 1024 * 1024;
const SLICE: usize = 4 * 1024 * 1024;

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub imported: usize,
    pub published: usize,
    pub uploaded: usize,
    pub downloaded: usize,
    pub pending_files: usize,
    pub file_issue: Option<String>,
    pub conflicts: i64,
    pub deferred: usize,
    pub pending: i64,
    pub completed: i64,
}

impl SyncReport {
    fn defer_file(&mut self, hash: &str, direction: &str, error: anyhow::Error) {
        self.pending_files += 1;
        if self.file_issue.is_none() {
            self.file_issue = Some(format!("{direction}附件 {}… · {error}", &hash[..8]));
        }
    }
}

struct Folder {
    path: PathBuf,
    cipher: XChaCha20Poly1305,
    library: String,
}

fn cipher(key: &str) -> Result<XChaCha20Poly1305> {
    let bytes = hex::decode(key.trim()).context("请输入完整的同步密钥")?;
    XChaCha20Poly1305::new_from_slice(&bytes).map_err(|_| anyhow::anyhow!("同步密钥长度无效"))
}

fn seal(c: &XChaCha20Poly1305, name: &str, bytes: &[u8]) -> Result<Vec<u8>> {
    let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
    let payload = c
        .encrypt(
            &nonce,
            Payload {
                msg: bytes,
                aad: name.as_bytes(),
            },
        )
        .map_err(|_| anyhow::anyhow!("同步包加密失败"))?;
    Ok([nonce.as_slice(), &payload].concat())
}

fn unseal(c: &XChaCha20Poly1305, name: &str, path: &Path, max: usize) -> Result<Vec<u8>> {
    let bytes = checked_read(path, max + 40)?;
    ensure!(bytes.len() >= 40, "同步包不完整");
    c.decrypt(
        XNonce::from_slice(&bytes[..24]),
        Payload {
            msg: &bytes[24..],
            aad: name.as_bytes(),
        },
    )
    .map_err(|_| anyhow::anyhow!("同步密钥不匹配或文件校验失败，未应用该文件"))
}

fn safe_folder(path: &Path) -> Result<()> {
    ensure!(
        fs::symlink_metadata(path)
            .context("同步目录不可用，请检查网盘挂载")?
            .is_dir(),
        "同步目录无效，不能为符号链接"
    );
    Ok(())
}

impl Folder {
    fn load(path: PathBuf, key: &str) -> Result<Self> {
        safe_folder(&path)?;
        let cipher = cipher(key)?;
        let library = String::from_utf8(unseal(&cipher, MARKER, &path.join(MARKER), 128)?)?;
        ensure!(valid_id(&library), "无效同步库");
        for dir in ["changes", "pdf"] {
            safe_folder(&path.join(dir))?;
        }
        Ok(Self {
            path,
            cipher,
            library,
        })
    }

    fn put(&self, sub: &str, name: &str, bytes: &[u8]) -> Result<()> {
        let dir = self.path.join(sub);
        safe_folder(&dir)?;
        let file = dir.join(name);
        let aad = format!("{}/{sub}/{name}", self.library);
        if !file.try_exists()? {
            publish(&file, &seal(&self.cipher, &aad, bytes)?)?;
        }
        ensure!(
            unseal(&self.cipher, &aad, &file, bytes.len())? == bytes,
            "同步包与原件不一致"
        );
        Ok(())
    }
    fn get(&self, sub: &str, name: &str, max: usize) -> Result<Vec<u8>> {
        let parent = self.path.join(sub);
        safe_folder(&parent)?;
        unseal(
            &self.cipher,
            &format!("{}/{sub}/{name}", self.library),
            &parent.join(name),
            max,
        )
    }

    // Publish a small commit file last. A retry can reuse validated chunks.
    fn upload(&self, db: &Store, hash: &str) -> Result<bool> {
        let dir = self.path.join("pdf").join(hash);
        if !dir.try_exists()? {
            fs::create_dir_all(&dir)?;
        }
        safe_folder(&dir)?;
        let sub = format!("pdf/{hash}");
        if dir.join("size").try_exists()? {
            let data = self.get(&sub, "size", 8)?;
            ensure!(data.len() == 8, "附件清单不完整");
            let size = u64::from_le_bytes(data.try_into().unwrap()) as usize;
            ensure!(size > 0 && size <= MAX_PDF, "附件大小异常");
            if (0..size.div_ceil(SLICE)).all(|n| dir.join(format!("{n}.part")).is_file()) {
                return Ok(false);
            }
        }
        let bytes = db.read_pdf(hash)?;
        for (n, chunk) in bytes.chunks(SLICE).enumerate() {
            self.put(&sub, &format!("{n}.part"), chunk)?;
        }
        self.put(&sub, "size", &(bytes.len() as u64).to_le_bytes())?;
        Ok(true)
    }

    fn copy_bytes(&self, hash: &str) -> Result<Vec<u8>> {
        ensure!(valid_hash(hash), "无效附件编号");
        let sub = format!("pdf/{hash}");
        let size = self
            .get(&sub, "size", 8)
            .context("附件尚未到达本机网盘目录")?;
        let size = u64::from_le_bytes(
            size.try_into()
                .map_err(|_| anyhow::anyhow!("附件大小数据无效"))?,
        ) as usize;
        ensure!(size > 0 && size <= MAX_PDF, "附件超出限制");
        let mut data = Vec::with_capacity(size);
        for n in 0..size.div_ceil(SLICE) {
            let chunk = self
                .get(&sub, &format!("{n}.part"), SLICE)
                .context("缺少分片，请等待网盘同步完成")?;
            ensure!(chunk.len() == SLICE.min(size - data.len()), "分片长度异常");
            data.extend(chunk);
        }
        ensure!(digest(&data) == hash, "PDF 完整性验证失败");
        check_pdf(&data)?;
        Ok(data)
    }
    fn download(&self, db: &Store, hash: &str) -> Result<()> {
        if db.object(hash).try_exists()? {
            db.read_pdf(hash)?;
            return Ok(());
        }
        let data = self.copy_bytes(hash)?;
        capacity::check(&db.root, data.len() as u64)?;
        publish(&db.object(hash), &data)?;
        db.set_preference(&format!("cache/{hash}"), "download")
    }
}

impl Store {
    fn transfer_lock(&self) -> Result<fs::File> {
        let lock = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(false)
            .open(self.root.join("sync.lock"))?;
        lock.try_lock().context("其他进程正在同步或维护缓存")?;
        Ok(lock)
    }
    // Only explicitly downloaded, unpinned cache copies may be released.
    // Re-read every encrypted remote part and verify the PDF before removal.
    pub fn release_download(&mut self, hash: &str) -> Result<()> {
        let _lock = self.transfer_lock()?;
        ensure!(
            valid_hash(hash) && self.hashes(false)?.contains(hash),
            "无效附件"
        );
        let key = format!("cache/{hash}");
        ensure!(
            self.preference(&key)?.as_deref() == Some("download"),
            "仅能释放按需下载的副本"
        );
        let remote = self.folder()?.copy_bytes(hash)?;
        ensure!(self.read_pdf(hash)? == remote, "远端内容未通过验证");
        let path = self.object(hash);
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        ensure!(
            !tx.query_row(
                "SELECT EXISTS(SELECT 1 FROM pinned WHERE hash=?)",
                [hash],
                |r| r.get::<_, bool>(0)
            )?,
            "已固定，无法释放"
        );
        ensure!(!tx.query_row("SELECT EXISTS(SELECT 1 FROM outbox o JOIN revisions r ON o.rev=r.rev JOIN json_each(r.data,'$.files') f WHERE json_extract(r.data,'$.kind')='paper' AND json_extract(f.value,'$.hash')=?)",[hash],|r|r.get::<_,bool>(0))?,"此文献有尚未发布的修改");
        ensure!(
            tx.execute(
                "DELETE FROM preferences WHERE name=? AND value='download'",
                [&key]
            )? == 1,
            "副本状态已改变"
        );
        fs::remove_file(path)?;
        tx.commit()?;
        Ok(())
    }
    pub fn sync_key(&self) -> Result<String> {
        let key = String::from_utf8(checked_read(&self.root.join(KEY_FILE), 64)?)?;
        cipher(&key)?;
        Ok(key)
    }

    pub fn link_folder(&mut self, folder: &Path, input: Option<&str>) -> Result<()> {
        let _lock = self.transfer_lock()?;
        safe_folder(folder)?;
        let parent = folder.canonicalize()?;
        let root = self.root.canonicalize()?;
        let vault = parent.join(VAULT);
        ensure!(
            !root.starts_with(&parent) && !parent.starts_with(&root),
            "同步目录与本地文献库必须分离"
        );
        let keyfile = self.root.join(KEY_FILE);
        let previous = if keyfile.try_exists()? {
            Some(self.sync_key()?)
        } else {
            None
        };
        let key = if let Some(s) = input.filter(|s| !s.trim().is_empty()) {
            let key = s.trim().to_ascii_lowercase();
            ensure!(
                previous.as_ref().is_none_or(|p| p == &key),
                "当前库已绑定其他密钥"
            );
            key
        } else if let Some(p) = previous {
            p
        } else {
            ensure!(!vault.try_exists()?, "已有同步库，请输入首台设备的密钥");
            hex::encode(XChaCha20Poly1305::generate_key(&mut OsRng))
        };
        let c = cipher(&key)?;
        let new_vault = !vault.try_exists()?;
        if new_vault {
            ensure!(
                input.is_none_or(|s| s.trim().is_empty()),
                "此目录没有同步库，请先等待网盘下载目录"
            );
            let temp = tempfile::tempdir_in(&parent)?;
            fs::create_dir(temp.path().join("changes"))?;
            fs::create_dir(temp.path().join("pdf"))?;
            publish(
                &temp.path().join(MARKER),
                &seal(&c, MARKER, self.library_id()?.as_bytes())?,
            )?;
            publish(&keyfile, key.as_bytes())?;
            fs::rename(temp.path(), &vault)?;
        }
        let remote = Folder::load(vault.clone(), &key)?;
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        if remote.library != setting(&tx, "library")? {
            ensure!(
                tx.query_row("SELECT count(*) FROM revisions", [], |r| r.get::<_, i64>(0))? == 0,
                "仅空库可加入不同的远端库。请先备份本机文献。"
            );
            tx.execute(
                "UPDATE settings SET value=? WHERE name='library'",
                [remote.library],
            )?;
        }
        publish(&keyfile, key.as_bytes())?;
        tx.execute(
            "INSERT OR REPLACE INTO preferences VALUES('folder',?)",
            [vault.to_str().context("路径必须为 UTF-8")?],
        )?;
        tx.execute("INSERT OR IGNORE INTO outbox SELECT rev FROM revisions", [])?;
        tx.execute(
            "DELETE FROM preferences WHERE name IN ('lastsync','personalSyncV1')",
            [],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn disconnect(&self) -> Result<()> {
        let _lock = self.transfer_lock()?;
        self.db.execute(
            "DELETE FROM preferences WHERE name IN ('folder','lastsync','personalSyncV1')",
            [],
        )?;
        Ok(())
    }

    fn folder(&self) -> Result<Folder> {
        let path = self.preference("folder")?.context("尚未连接网盘交换目录")?;
        let f = Folder::load(PathBuf::from(path), &self.sync_key()?)?;
        ensure!(
            f.library == self.library_id()?,
            "目录中的文献库已改变，已停止同步"
        );
        Ok(f)
    }

    pub fn download_pdf(&self, hash: &str) -> Result<()> {
        let _lock = self.transfer_lock()?;
        ensure!(self.hashes(false)?.contains(hash), "无此附件");
        self.folder()?.download(self, hash)
    }

    pub fn sync_once(&mut self) -> Result<SyncReport> {
        let _lock = self.transfer_lock()?;
        let vault = self.folder()?;
        let mut stats = SyncReport::default();
        let mut incoming = BTreeMap::new();
        let mut known = self
            .db
            .prepare("SELECT rev FROM revisions")?
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<BTreeSet<_>>>()?;
        let local = known.clone();
        let mut present = BTreeSet::new();
        for obj in fs::read_dir(vault.path.join("changes"))? {
            let file = obj?.file_name().to_string_lossy().to_string();
            let Some(rev) = file.strip_suffix(".sealed") else {
                continue;
            };
            ensure!(valid_id(rev), "同步目录中发现未知版本或冲突副本，请核对");
            let bytes = vault.get("changes", &file, MAX_RECORD)?;
            let r: Revision = serde_json::from_slice(&bytes)?;
            ensure!(r.rev == rev, "变更编号不匹配");
            r.validate()?;
            if known.contains(rev) {
                ensure!(
                    load_rev(&self.db, rev)?.as_ref() == Some(&r),
                    "相同版本存在不同内容"
                );
            } else {
                incoming.insert(rev.to_owned(), r);
            }
            present.insert(rev.to_owned());
        }
        let tx = self
            .db
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        loop {
            let ready = incoming
                .iter()
                .filter(|(_, r)| r.parents.iter().all(|p| known.contains(p)))
                .map(|(k, _)| k.clone())
                .collect::<Vec<_>>();
            if ready.is_empty() {
                break;
            }
            for id in ready {
                let r = incoming.remove(&id).unwrap();
                apply(&tx, &r, false)?;
                known.insert(id);
                stats.imported += 1;
            }
        }
        stats.deferred = incoming.len();
        stats.conflicts = tx.query_row(
            "SELECT COUNT(*) FROM (SELECT doc FROM heads GROUP BY doc HAVING count(*)>1)",
            [],
            |r| r.get(0),
        )?;
        tx.commit()?;
        let hashes = self.hashes(true)?;
        for hash in hashes {
            // The outbox describes revisions. A missing or damaged PDF must not
            // prevent independent notes and metadata from reaching another device.
            let present_locally = match self.object(&hash).try_exists() {
                Ok(present) => present,
                Err(e) => {
                    stats.defer_file(&hash, "读取", e.into());
                    continue;
                }
            };
            if present_locally {
                match vault.upload(self, &hash) {
                    Ok(true) => stats.uploaded += 1,
                    Ok(false) => {}
                    Err(error) => stats.defer_file(&hash, "上传", error),
                }
            } else if self.db.query_row(
                "SELECT EXISTS(SELECT 1 FROM pinned WHERE hash=?)",
                [&hash],
                |r| r.get::<_, bool>(0),
            )? {
                match vault.download(self, &hash) {
                    Ok(()) => stats.downloaded += 1,
                    Err(error) => stats.defer_file(&hash, "下载", error),
                }
            }
        }
        for rev in &local {
            if !present.contains(rev) {
                let r = load_rev(&self.db, rev)?.context("本机变更缺失")?;
                vault.put(
                    "changes",
                    &format!("{rev}.sealed"),
                    &serde_json::to_vec(&r)?,
                )?;
                stats.published += 1;
            }
        }
        let tx = self.db.transaction()?;
        {
            let mut ack = tx.prepare("DELETE FROM outbox WHERE rev=?")?;
            for id in local {
                ack.execute([id])?;
            }
        }
        stats.pending = tx.query_row("SELECT count(*) FROM outbox", [], |r| r.get(0))?;
        stats.completed = now();
        tx.execute(
            "INSERT OR REPLACE INTO preferences VALUES('lastsync',?)",
            [serde_json::to_string(&stats)?],
        )?;
        tx.commit()?;
        Ok(stats)
    }
}
