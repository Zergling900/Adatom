use super::*;
use crate::objects::{checked_read, publish, valid_hash};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::{Read, Write},
};

mod portable;

const MANIFEST: &str = "manifest.json";
const DATABASE: &str = "library.sqlite3";
const MAX_DATABASE: u64 = 2 * 1024 * 1024 * 1024;
const MAX_MANIFEST: usize = 16 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u32,
    library: String,
    db_hash: String,
    objects: BTreeMap<String, u64>,
    missing: Vec<String>,
    #[serde(default)]
    missing_sources: i64,
}

impl Manifest {
    fn parse(bytes: &[u8]) -> Result<Self> {
        let m: Self = serde_json::from_slice(bytes)?;
        ensure!(m.version == 1, "不兼容的备份版本");
        ensure!(
            valid_id(&m.library)
                && valid_hash(&m.db_hash)
                && m.missing_sources >= 0
                && m.missing.iter().all(|h| valid_hash(h))
                && m.objects
                    .iter()
                    .all(|(h, n)| valid_hash(h) && (1..=MAX_PDF as u64).contains(n)),
            "备份清单异常"
        );
        Ok(m)
    }

    fn estimate(&self, db_len: u64) -> u64 {
        self.objects
            .values()
            .fold(db_len.saturating_mul(2), |sum, n| {
                sum.saturating_add(n.saturating_add(4096))
            })
    }

    fn encode(&self) -> Result<Vec<u8>> {
        let data = serde_json::to_vec_pretty(self)?;
        ensure!(data.len() <= MAX_MANIFEST, "备份清单超出当前版本的上限");
        Ok(data)
    }

    fn report(&self, path: &Path) -> Value {
        json!({"path":path,"available":self.objects.len(),"missing":self.missing.len(),"missingSources":self.missing_sources})
    }
}

fn regular(path: &Path, max: u64) -> Result<u64> {
    let meta = fs::symlink_metadata(path)?;
    ensure!(
        meta.is_file() && (1..=max).contains(&meta.len()),
        "备份文件类型或大小异常"
    );
    Ok(meta.len())
}

// The name on disk is derived from the validated content address, never from
// an untrusted path in a backup or from the original PDF filename.
fn target_object(root: &Path, hash: &str) -> PathBuf {
    root.join("objects")
        .join(&hash[..2])
        .join(format!("{hash}.pdf"))
}

fn transfer(mut input: impl Read, size: u64, dest: Option<&Path>) -> Result<String> {
    let mut output = if let Some(file) = dest {
        fs::create_dir_all(file.parent().context("无效路径")?)?;
        Some(fs::File::create_new(file)?)
    } else {
        None
    };
    let mut sha = Sha256::new();
    let mut buf = vec![0; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        ensure!(total <= size, "备份文件大小改变");
        sha.update(&buf[..n]);
        if let Some(file) = output.as_mut() {
            file.write_all(&buf[..n])?;
        }
    }
    ensure!(total == size, "备份文件不完整");
    if let Some(file) = output {
        file.sync_all()?;
    }
    Ok(hex::encode(sha.finalize()))
}

fn check_source(path: &Path, size: u64, expected: &str, to: &Path) -> Result<()> {
    ensure!(
        regular(path, size)? == size
            && transfer(fs::File::open(path)?, size, Some(to))? == expected,
        "备份文件校验失败"
    );
    Ok(())
}

fn private_stage(parent: &Path) -> Result<tempfile::TempDir> {
    let mut builder = tempfile::Builder::new();
    builder.prefix(".adatom-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    Ok(builder.tempdir_in(parent)?)
}

fn restore_dir(dest: &Path) -> Result<tempfile::TempDir> {
    ensure!(
        !dest.try_exists()? && !dest.is_symlink(),
        "目标必须是全新路径，禁止覆盖已有库"
    );
    let parent = dest.parent().context("无效目标")?;
    fs::create_dir_all(parent)?;
    private_stage(parent)
}

// Open only after verifying every byte. Never inherit the source device's
// authorizations, even from an older or independently prepared backup.
fn finish_restore(tmp: tempfile::TempDir, dest: &Path, manifest: Manifest) -> Result<()> {
    {
        let store = Store::open(tmp.path())?;
        ensure!(store.library_id()? == manifest.library, "库标识不一致");
        audit::validate_records(&store.db)?;
        let mut expected = store.hashes(true)?;
        for hash in manifest.objects.keys() {
            ensure!(expected.remove(hash), "备份清单异常");
        }
        ensure!(
            expected.into_iter().collect::<Vec<_>>() == manifest.missing,
            "附件清单不完整"
        );
        store.db.execute("DELETE FROM preferences", [])?;
        store
            .db
            .execute("UPDATE settings SET value=? WHERE name='device'", [uid()])?;
    }
    ensure!(!dest.try_exists()? && !dest.is_symlink(), "目标已存在");
    fs::rename(tmp.path(), dest)?;
    Ok(())
}

impl Store {
    fn backup_target(&self, parent: &Path) -> Result<()> {
        let target = parent.canonicalize()?;
        ensure!(
            !target.starts_with(self.root.canonicalize()?),
            "请选择活动库之外的备份目录"
        );
        if let Some(folder) = self.preference("folder")? {
            ensure!(!target.starts_with(folder), "请勿把备份写入加密交换目录");
        }
        Ok(())
    }

    fn snapshot_manifest(&self, path: &Path) -> Result<Manifest> {
        self.db
            .backup("main", path, None::<fn(rusqlite::backup::Progress)>)?;
        let db = Connection::open(path)?;
        db.execute("DELETE FROM preferences", [])?;
        db.execute_batch("VACUUM")?;
        audit::validate_records(&db)?;
        let snapshot = Store {
            db,
            root: self.root.clone(),
        };
        let mut manifest = Manifest {
            version: 1,
            library: snapshot.library_id()?,
            db_hash: String::new(),
            objects: BTreeMap::new(),
            missing: vec![],
            missing_sources: audit::missing_sources(&snapshot.db)?,
        };
        for hash in snapshot.hashes(true)? {
            let file = snapshot.object(&hash);
            if file.try_exists()? {
                manifest
                    .objects
                    .insert(hash, regular(&file, MAX_PDF as u64)?);
            } else {
                manifest.missing.push(hash);
            }
        }
        drop(snapshot);
        // Windows FlushFileBuffers requires a write-capable handle. This is the
        // freshly created snapshot inside private_stage, never the live library.
        // Do not recreate or truncate a missing snapshot before hashing it.
        let db_file = fs::OpenOptions::new().read(true).write(true).open(path)?;
        db_file.sync_all().context("刷新数据库备份副本失败")?;
        manifest.db_hash = transfer(db_file, regular(path, MAX_DATABASE)?, None)?;
        Ok(manifest)
    }

    /// Backups have independent bytes, even if the original disk is later lost.
    pub fn backup(&self, parent: &Path) -> Result<Value> {
        fs::create_dir_all(parent)?;
        self.backup_target(parent)?;
        self.check_backup_space(parent)?;
        let staging = private_stage(parent)?;
        let manifest = self.snapshot_manifest(&staging.path().join(DATABASE))?;
        for (hash, size) in &manifest.objects {
            let data = self.read_pdf(hash)?;
            ensure!(data.len() as u64 == *size, "附件大小改变");
            publish(
                &staging.path().join("objects").join(format!("{hash}.pdf")),
                &data,
            )?;
        }
        publish(&staging.path().join(MANIFEST), &manifest.encode()?)?;
        let final_dir = parent.join(format!("Adatom-{}-{}", now(), &uid()[..8]));
        fs::rename(staging.path(), &final_dir)?;
        Ok(manifest.report(&final_dir))
    }

    pub fn restore(source: &Path, dest: &Path) -> Result<()> {
        let tmp = restore_dir(dest)?;
        ensure!(fs::symlink_metadata(source)?.is_dir(), "请选择完整备份目录");
        let manifest = Manifest::parse(&checked_read(&source.join(MANIFEST), MAX_MANIFEST)?)?;
        let db = source.join(DATABASE);
        let size = regular(&db, MAX_DATABASE)?;
        capacity::check(tmp.path(), manifest.estimate(size))?;
        check_source(&db, size, &manifest.db_hash, &tmp.path().join(DATABASE))?;
        if !manifest.objects.is_empty() {
            ensure!(
                fs::symlink_metadata(source.join("objects"))?.is_dir(),
                "附件目录无效"
            );
        }
        for (hash, size) in &manifest.objects {
            check_source(
                &source.join("objects").join(format!("{hash}.pdf")),
                *size,
                hash,
                &target_object(tmp.path(), hash),
            )?;
        }
        finish_restore(tmp, dest, manifest)
    }
}
