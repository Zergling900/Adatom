//! One standard passphrase-protected age file containing a deterministic
//! sequence of regular ustar entries. No archive-provided path is unpacked.
use super::*;
use age::secrecy::{ExposeSecret, SecretString};
use std::{
    io::{BufReader, Seek},
    iter,
};
use tar::{Archive, Builder, EntryType, Header};
use tempfile::NamedTempFile;

// Use a predictable resource budget for moving between a desktop and a
// smaller Linux host. A file cannot ask the reader for an arbitrary cost.
const LOG_N: u8 = 18;

fn password(value: String, creating: bool) -> Result<SecretString> {
    let secret = SecretString::from(value);
    let text = secret.expose_secret();
    ensure!(
        !text.trim().is_empty() && text.len() <= 1024 && !text.chars().any(char::is_control),
        "请输入有效的单行备份口令"
    );
    ensure!(
        !creating || text.trim().chars().count() >= 12,
        "请使用至少 12 个字符的独立长口令"
    );
    Ok(secret)
}

fn append<W: Write>(tar: &mut Builder<W>, name: &str, size: u64, input: impl Read) -> Result<()> {
    let mut header = Header::new_ustar();
    header.set_size(size);
    header.set_mode(0o600);
    header.set_mtime(0);
    header.set_entry_type(EntryType::Regular);
    tar.append_data(&mut header, name, input)?;
    Ok(())
}

fn pack<W: Write>(store: &Store, db: &Path, manifest: &Manifest, output: W) -> Result<W> {
    let mut tar = Builder::new(output);
    let bytes = manifest.encode()?;
    append(&mut tar, MANIFEST, bytes.len() as u64, bytes.as_slice())?;
    append(
        &mut tar,
        DATABASE,
        regular(db, MAX_DATABASE)?,
        fs::File::open(db)?,
    )?;
    for (hash, expected) in &manifest.objects {
        let file = store.object(hash);
        ensure!(
            regular(&file, MAX_PDF as u64)? == *expected,
            "备份时附件大小改变"
        );
        append(
            &mut tar,
            &format!("objects/{hash}.pdf"),
            *expected,
            fs::File::open(file)?,
        )?;
    }
    tar.finish()?;
    Ok(tar.into_inner()?)
}

fn member<'a, R: Read>(
    entries: &mut tar::Entries<'a, R>,
    name: &str,
    max: u64,
) -> Result<tar::Entry<'a, R>> {
    let entry = entries.next().context("备份条目缺失")??;
    ensure!(
        entry.header().entry_type() == EntryType::Regular
            && entry.path_bytes().as_ref() == name.as_bytes()
            && (1..=max).contains(&entry.size()),
        "备份中有未预期的文件、顺序或大小"
    );
    Ok(entry)
}

// Writing and verification use the same parser. With no destination, data
// passes through the digest only. Plaintext never enters the export folder.
fn unpack(input: impl Read, dest: Option<&Path>) -> Result<Manifest> {
    let mut tar = Archive::new(input);
    let manifest;
    {
        let mut entries = tar.entries()?.raw(true);
        let mut data = Vec::new();
        member(&mut entries, MANIFEST, MAX_MANIFEST as u64)?.read_to_end(&mut data)?;
        manifest = Manifest::parse(&data)?;
        let db = member(&mut entries, DATABASE, MAX_DATABASE)?;
        let length = db.size();
        if let Some(root) = dest {
            capacity::check(root, manifest.estimate(length))?;
        }
        ensure!(
            transfer(db, length, dest.map(|p| p.join(DATABASE)).as_deref())? == manifest.db_hash,
            "备份数据库校验失败"
        );
        for (hash, size) in &manifest.objects {
            let item = member(&mut entries, &format!("objects/{hash}.pdf"), *size)?;
            ensure!(
                item.size() == *size
                    && transfer(item, *size, dest.map(|p| target_object(p, hash)).as_deref())?
                        == *hash,
                "附件校验失败"
            );
        }
        ensure!(entries.next().is_none(), "备份含有清单之外的数据");
    }
    // tar consumes the first zero block. Require exactly one more and EOF
    // so the age reader checks the final authenticated chunk before commit.
    let mut end = Vec::new();
    tar.into_inner().take(513).read_to_end(&mut end)?;
    ensure!(end == [0u8; 512], "备份尾部不完整或含多余数据");
    Ok(manifest)
}

fn decrypt(file: fs::File, pass: SecretString, dest: Option<&Path>) -> Result<Manifest> {
    let decryptor =
        age::Decryptor::new_buffered(BufReader::new(file)).context("无法读取 age 文件头")?;
    ensure!(decryptor.is_scrypt(), "请选择 Adatom 创建的口令加密备份");
    let mut identity = age::scrypt::Identity::new(pass);
    identity.set_max_work_factor(LOG_N);
    let reader = decryptor
        .decrypt(iter::once(&identity as &dyn age::Identity))
        .map_err(|_| anyhow::anyhow!("备份口令不正确、格式不兼容或文件已损坏"))?;
    unpack(reader, dest)
}

fn read_archive(path: &Path, pass: String, dest: Option<&Path>) -> Result<Manifest> {
    regular(path, u64::MAX)?;
    decrypt(fs::File::open(path)?, password(pass, false)?, dest)
}

impl Store {
    pub fn backup_encrypted(&self, path: &Path, pass: String) -> Result<Value> {
        let pass = password(pass, true)?;
        ensure!(
            path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|name| name.ends_with(".tar.age"))
                && !path.try_exists()?
                && !path.is_symlink(),
            "请为加密备份选择新的 .tar.age 文件名"
        );
        let parent = path.parent().context("缺少目标目录")?;
        let parent = if parent.as_os_str().is_empty() {
            Path::new(".")
        } else {
            parent
        };
        self.backup_target(parent)?;
        // Only the device-local DB snapshot needs temporary plaintext space.
        let db_size = regular(&self.root.join(DATABASE), MAX_DATABASE)?;
        capacity::check(&self.root, db_size.saturating_mul(2))?;
        let staging = private_stage(&self.root)?;
        let db = staging.path().join(DATABASE);
        let manifest = self.snapshot_manifest(&db)?;
        let estimate = manifest.estimate(regular(&db, MAX_DATABASE)?);
        capacity::check(
            parent,
            estimate
                .saturating_add(estimate / 1024)
                .saturating_add(manifest.encode()?.len() as u64)
                .saturating_add(4096),
        )?;
        let mut encrypted = NamedTempFile::new_in(parent)?;
        let mut recipient = age::scrypt::Recipient::new(pass.clone());
        recipient.set_work_factor(LOG_N);
        let writer =
            age::Encryptor::with_recipients(iter::once(&recipient as &dyn age::Recipient))?
                .wrap_output(encrypted.as_file_mut())?;
        pack(self, &db, &manifest, writer)?.finish()?;
        encrypted.as_file().sync_all()?;
        staging.close()?;
        encrypted.as_file_mut().rewind()?;
        let checked = decrypt(encrypted.as_file().try_clone()?, pass, None)
            .context("加密备份回读校验失败，未发布文件")?;
        ensure!(checked.encode()? == manifest.encode()?, "备份清单校验失败");
        encrypted.persist_noclobber(path)?;
        #[cfg(unix)]
        fs::File::open(parent)?.sync_all()?;
        Ok(manifest.report(path))
    }

    pub fn verify_encrypted(source: &Path, pass: String) -> Result<Value> {
        Ok(read_archive(source, pass, None)?.report(source))
    }

    pub fn restore_encrypted(source: &Path, dest: &Path, pass: String) -> Result<()> {
        let tmp = restore_dir(dest)?;
        let manifest = read_archive(source, pass, Some(tmp.path()))?;
        finish_restore(tmp, dest, manifest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const PDF: &[u8] = b"%PDF-1.4\nsynthetic portable payload\nstartxref\n33\n%%EOF";

    fn sample(dir: &Path) -> Result<Store> {
        let mut store = Store::open(dir.join("library"))?;
        store.import_pdf(PDF, "demo.pdf", json!({"title":"Portable sample"}), None)?;
        store.edit(vec![Edit::new(json!({"kind":"paper","title":"placeholder","files":[{"hash":"","source":"zotero:PLACEHOLDER","name":"absent.pdf"}]}))])?;
        store.set_preference("local", "not for transfer")?;
        Ok(store)
    }

    #[test]
    fn tar_roundtrip_verifies_objects_and_rejects_trailing_or_changed_bytes() -> Result<()> {
        let root = tempfile::tempdir()?;
        let store = sample(root.path())?;
        let db = root.path().join("snapshot");
        let m = store.snapshot_manifest(&db)?;
        let encoded = pack(&store, &db, &m, Vec::new())?;
        ensure!(unpack(&encoded[..], None)?.missing_sources == 1);
        let out = root.path().join("copy");
        let staging = restore_dir(&out)?;
        let manifest = unpack(&encoded[..], Some(staging.path()))?;
        finish_restore(staging, &out, manifest)?;
        let copy = Store::open(&out)?;
        assert_eq!(copy.heads()?, store.heads()?);
        assert!(copy.preference("local")?.is_none());
        assert_eq!(copy.read_pdf(&digest(PDF))?, PDF);
        assert_ne!(copy.device_id()?, store.device_id()?);
        let mut extra = encoded.clone();
        extra.push(0);
        assert!(unpack(&extra[..], None).is_err());
        assert!(unpack(&encoded[..encoded.len() - 1], None).is_err());
        let mut corrupt = encoded;
        let pos = corrupt.windows(PDF.len()).position(|x| x == PDF).unwrap();
        corrupt[pos + 5] ^= 1;
        assert!(unpack(&corrupt[..], None).is_err());
        Ok(())
    }

    #[test]
    fn archive_allowlist_and_filenames_are_enforced_before_publication() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let store = sample(tmp.path())?;
        let pass = "example test only".to_owned();
        let dest = tmp.path().join("old.tar.age");
        fs::write(&dest, "keep")?;
        assert!(store.backup_encrypted(&dest, pass.clone()).is_err());
        assert_eq!(fs::read(&dest)?, b"keep");
        for name in ["old.pdf", "library/unsafe.tar.age", "wrong.age"] {
            assert!(
                store
                    .backup_encrypted(&tmp.path().join(name), pass.clone())
                    .is_err()
            );
        }
        assert!(
            store
                .backup_encrypted(&tmp.path().join("new.tar.age"), "too short".into())
                .is_err()
        );
        assert!(password("invalid\npassword".into(), true).is_err());
        for (name, kind) in [
            (MANIFEST, EntryType::Symlink),
            (DATABASE, EntryType::Regular),
            (MANIFEST, EntryType::Link),
        ] {
            let mut tar = Builder::new(Vec::new());
            let mut header = Header::new_ustar();
            header.set_size(2);
            header.set_entry_type(kind);
            tar.append_data(&mut header, name, &b"{}"[..])?;
            let bytes = tar.into_inner()?;
            assert!(unpack(&bytes[..], Some(tmp.path())).is_err());
            assert!(!tmp.path().join(MANIFEST).exists());
            assert!(!tmp.path().join(DATABASE).exists());
        }
        Ok(())
    }

    #[test]
    #[ignore = "release integration: full age encryption and independent readback"]
    fn portable_password_backup_workflow() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let store = sample(tmp.path())?;
        let parent = tmp.path().join("external");
        fs::create_dir(&parent)?;
        let dest = parent.join("snapshot.tar.age");
        let pass = || "测试·长口令 demo-only 2026".to_owned();
        let report = store.backup_encrypted(&dest, pass())?;
        assert_eq!(report["available"], 1);
        assert_eq!(report["missingSources"], 1);
        assert_eq!(fs::read_dir(&parent)?.count(), 1);
        assert_eq!(report, Store::verify_encrypted(&dest, pass())?);
        let bytes = fs::read(&dest)?;
        assert!(bytes.starts_with(b"age-encryption.org/v1\n"));
        for clear in [
            &b"Portable sample"[..],
            &b"manifest.json"[..],
            PDF,
            pass().as_bytes(),
        ] {
            assert!(!bytes.windows(clear.len()).any(|x| x == clear));
        }
        let out = tmp.path().join("restored");
        let failure =
            Store::restore_encrypted(&dest, &out, "incorrect passphrase".into()).unwrap_err();
        assert!(!failure.to_string().contains("incorrect passphrase"));
        assert!(!out.exists());
        Store::restore_encrypted(&dest, &out, pass())?;
        let copy = Store::open(&out)?;
        assert_ne!(copy.device_id()?, store.device_id()?);
        assert_eq!(copy.heads()?, store.heads()?);
        assert_eq!(copy.read_pdf(&digest(PDF))?, PDF);
        assert!(copy.preference("local")?.is_none());
        assert!(Store::restore_encrypted(&dest, &out, pass()).is_err());
        let bad = tmp.path().join("bad");
        fs::write(&dest, &bytes[..bytes.len() - 1])?;
        assert!(Store::restore_encrypted(&dest, &bad, pass()).is_err());
        assert!(!bad.exists());
        let mut changed = bytes;
        let at = changed.len() / 2;
        changed[at] ^= 1;
        fs::write(&dest, changed)?;
        assert!(Store::restore_encrypted(&dest, &bad, pass()).is_err());
        assert!(!bad.exists());
        assert_eq!(store.read_pdf(&digest(PDF))?, PDF);
        Ok(())
    }
}
