use adatom_store::{Edit, Store, digest};
use serde_json::json;
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Output, Stdio},
};

fn station(cmd: &str, root: &Path, arg: Option<&Path>, key: Option<&str>) -> Output {
    let exe = std::env::var_os("ADATOM_TEST_STATION")
        .unwrap_or_else(|| env!("CARGO_BIN_EXE_adatom-station").into());
    let mut p = Command::new(exe)
        .arg(cmd)
        .arg(root)
        .args(arg)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // A rejected volume exits before reading its pairing key. Fast guests
    // can close the pipe before the parent has had its first time slice.
    let written = key
        .filter(|_| cmd == "pair")
        .map(|value| writeln!(p.stdin.take().unwrap(), "{value}"));
    let output = p.wait_with_output().unwrap();
    if let Some(Err(error)) = written {
        assert_eq!(error.kind(), std::io::ErrorKind::BrokenPipe);
        assert!(
            !output.status.success(),
            "a successful pairing must read the key"
        );
    }
    output
}

#[test]
fn disconnected_wrong_disk_and_pairing_are_checked_before_archive_operations() {
    let temp = tempfile::tempdir().unwrap();
    let disk = temp.path().join("disk");
    let mirror = temp.path().join("mock-provider");
    fs::create_dir(&mirror).unwrap();
    let mut source = Store::open(temp.path().join("desktop")).unwrap();
    let data = b"%PDF-1.7\nstandalone example\nstartxref\n22\n%%EOF";
    source
        .import_pdf(data, "example.pdf", json!({"title":"example"}), None)
        .unwrap();
    let subscription=source.edit(vec![Edit::new(json!({"kind":"subscription","provider":"rss","query":"example","journal":"","author":"","days":7,"project":"","feed":"https://example.invalid/feed"}))]).unwrap().remove(0);
    source.link_folder(&mirror, None).unwrap();
    source.sync_once().unwrap();
    let secret = source.sync_key().unwrap();
    assert!(!station("run", &disk, None, None).status.success());
    assert!(!disk.exists());
    fs::create_dir(&disk).unwrap();
    assert!(
        !station("pair", &disk, Some(&mirror), Some(&secret))
            .status
            .success()
    );
    let marker = disk.join(".adatom-volume");
    let library = disk.join("station-library");
    assert!(!library.exists());
    fs::write(&marker, "disk-A").unwrap();
    let pair = station("pair", &disk, Some(&mirror), Some(&secret));
    assert!(pair.status.success());
    for output in [&pair.stdout, &pair.stderr] {
        assert!(!String::from_utf8_lossy(output).contains(&secret));
    }
    let status = station("status", &disk, None, None);
    assert!(String::from_utf8_lossy(&status.stdout).contains("enabled=false"));
    let rev = Path::new(&subscription.rev);
    assert!(station("approve", &disk, Some(rev), None).status.success());
    assert!(station("disable", &disk, Some(rev), None).status.success());
    assert!(station("run", &disk, None, None).status.success());
    {
        let store = Store::open(&library).unwrap();
        assert_eq!(store.read_pdf(&digest(data)).unwrap(), data);
        assert_eq!(store.heads().unwrap(), source.heads().unwrap());
    }
    let db = library.join("library.sqlite3");
    let original = fs::read(&db).unwrap();
    fs::write(&marker, "different disk").unwrap();
    let backups = disk.join("backups");
    for op in ["backup", "run", "status", "pair"] {
        assert!(
            !station(op, &disk, Some(&backups), Some(&secret))
                .status
                .success()
        );
        assert!(!backups.exists());
        assert_eq!(fs::read(&db).unwrap(), original);
    }
    fs::write(&marker, "disk-A").unwrap();
    assert!(
        station("backup", &disk, Some(&backups), None)
            .status
            .success()
    );
    let path = fs::read_dir(&backups)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    let restored = temp.path().join("restored");
    Store::restore(&path, &restored).unwrap();
    let copy = Store::open(&restored).unwrap();
    assert_eq!(copy.read_pdf(&digest(data)).unwrap(), data);
    assert!(copy.preference("volume").unwrap().is_none());
    assert!(copy.preference("folder").unwrap().is_none());
    assert!(copy.sync_key().is_err());
}
