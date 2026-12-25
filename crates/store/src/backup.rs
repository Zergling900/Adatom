use super::*;
use crate::objects::{checked_read, publish, valid_hash};
use std::collections::BTreeMap;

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

impl Store {
    /// Backups have independent bytes, even if the original disk is later lost.
    pub fn backup(&self, parent: &Path) -> Result<Value> {
        fs::create_dir_all(parent)?;
        let target = parent.canonicalize()?;
        ensure!(
            !target.starts_with(self.root.canonicalize()?),
            "请选择活动库之外的备份目录"
        );
        if let Some(folder) = self.preference("folder")? {
            let exchange = Path::new(&folder);
            ensure!(
                !target.starts_with(exchange),
                "备份为明文，请勿写入加密交换目录"
            );
        }
        self.check_backup_space(parent)?;
        let staging = tempfile::Builder::new()
            .prefix(".adatom-")
            .tempdir_in(parent)?;
        let path = staging.path().join("library.sqlite3");
        self.db
            .backup("main", &path, None::<fn(rusqlite::backup::Progress)>)?;
        let db = Connection::open(&path)?;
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
            missing_sources: snapshot.db.query_row("SELECT count(*) FROM current_docs r, json_each(r.data,'$.files') f WHERE json_extract(f.value,'$.hash')=''",[],|r|r.get(0))?,
        };
        for hash in snapshot.hashes(true)? {
            if snapshot.object(&hash).try_exists()? {
                let data = snapshot.read_pdf(&hash)?;
                publish(
                    &staging.path().join("objects").join(format!("{hash}.pdf")),
                    &data,
                )?;
                manifest.objects.insert(hash, data.len() as u64);
            } else {
                manifest.missing.push(hash);
            }
        }
        drop(snapshot);
        fs::File::open(&path)?.sync_all()?;
        manifest.db_hash = digest(&fs::read(path)?);
        publish(
            &staging.path().join("manifest.json"),
            &serde_json::to_vec_pretty(&manifest)?,
        )?;
        let final_dir = parent.join(format!("Adatom-{}-{}", now(), &uid()[..8]));
        fs::rename(staging.path(), &final_dir)?;
        Ok(
            json!({"path":final_dir,"available":manifest.objects.len(),"missing":manifest.missing.len(),"missingSources":manifest.missing_sources}),
        )
    }

    pub fn restore(source: &Path, dest: &Path) -> Result<()> {
        ensure!(!dest.try_exists()?, "目标必须是全新路径，禁止覆盖已有库");
        let parent = dest.parent().context("无效目标")?;
        fs::create_dir_all(parent)?;
        let tmp = tempfile::tempdir_in(parent)?;
        let manifest: Manifest = serde_json::from_slice(&checked_read(
            &source.join("manifest.json"),
            16 * 1024 * 1024,
        )?)?;
        ensure!(manifest.version == 1, "不兼容的备份版本");
        let need = manifest.objects.values().fold(
            fs::symlink_metadata(source.join("library.sqlite3"))?
                .len()
                .saturating_mul(2),
            |sum, n| sum.saturating_add(n.saturating_add(4096)),
        );
        capacity::check(parent, need)?;
        let db = checked_read(&source.join("library.sqlite3"), 2 * 1024 * 1024 * 1024)?;
        ensure!(digest(&db) == manifest.db_hash, "备份数据库校验失败");
        publish(&tmp.path().join("library.sqlite3"), &db)?;
        {
            let store = Store::open(tmp.path())?;
            ensure!(store.library_id()? == manifest.library, "库标识不一致");
            audit::validate_records(&store.db)?;
            let mut expected = store.hashes(true)?;
            for (hash, size) in &manifest.objects {
                ensure!(valid_hash(hash) && expected.remove(hash), "备份清单异常");
                let data =
                    checked_read(&source.join("objects").join(format!("{hash}.pdf")), MAX_PDF)?;
                ensure!(
                    data.len() as u64 == *size && digest(&data) == *hash,
                    "附件校验失败"
                );
                publish(&store.object(hash), &data)?;
            }
            ensure!(
                expected.into_iter().collect::<Vec<_>>() == manifest.missing,
                "附件清单不完整"
            );
            store
                .db
                .execute("UPDATE settings SET value=? WHERE name='device'", [uid()])?;
        }
        ensure!(!dest.try_exists()?, "目标已存在");
        fs::rename(tmp.path(), dest)?;
        Ok(())
    }
}
