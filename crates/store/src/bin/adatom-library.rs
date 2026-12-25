use adatom_store::Store;
use anyhow::{Context, Result, bail};
use std::{env, path::Path};

fn main() -> Result<()> {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let command = args.first().and_then(|s| s.to_str()).unwrap_or_default();
    let path = |i: usize| args.get(i).map(Path::new).context("缺少路径参数");
    if command == "restore" {
        return Store::restore(path(1)?, path(2)?);
    }
    if !matches!(
        command,
        "import-zotero"
            | "backup"
            | "check"
            | "audit"
            | "objects"
            | "index"
            | "ocr-missing"
            | "ocr-index"
            | "semantic-input"
            | "store-vectors"
    ) {
        bail!(
            "adatom-library import-zotero LIBRARY ZOTERO | check LIBRARY | backup LIBRARY PARENT | restore BACKUP NEW_LIBRARY"
        );
    }
    if command != "import-zotero" && !path(1)?.join("library.sqlite3").is_file() {
        bail!("找不到文献库");
    }
    let mut store = Store::open(path(1)?)?;
    match command {
        "audit" => {
            let report = store.audit()?;
            println!(
                "revisions={} heads={} verified={} bytes={} missing_sources={} placeholders={} damaged={} untracked={} pages={} conflicts={} unavailable_pins={}",
                report.revisions,
                report.heads,
                report.verified,
                report.verified_bytes,
                report.missing_sources,
                report.missing.len(),
                report.damaged.len(),
                report.untracked,
                report.pages,
                report.conflicts,
                report.unavailable_pins
            );
            anyhow::ensure!(report.damaged.is_empty(), "存在损坏的 PDF，已保留全部文件");
        }
        "semantic-input" => println!(
            "{}",
            serde_json::to_string(
                &store
                    .heads()?
                    .into_iter()
                    .filter(|r| matches!(
                        r.data["kind"].as_str(),
                        Some("paper" | "vector" | "summary")
                    ))
                    .collect::<Vec<_>>()
            )?
        ),
        "store-vectors" => {
            let edits: Vec<adatom_store::Edit> = serde_json::from_reader(std::io::stdin().lock())?;
            anyhow::ensure!(
                edits
                    .iter()
                    .all(|e| e.data["kind"] == "vector" && e.parents.is_empty()),
                "仅可创建向量"
            );
            println!("{}", store.edit(edits)?.len());
        }
        "objects" => println!("{}", store.snapshot()?["available"]),
        "ocr-missing" => println!("{}", serde_json::to_string(&store.ocr_queue()?)?),
        "ocr-index" => {
            store.save_recognition(&serde_json::from_reader(std::io::stdin().lock())?)?
        }
        "index" => {
            let (hash, pages): (String, Vec<String>) =
                serde_json::from_reader(std::io::stdin().lock())?;
            store.index_text(&hash, &pages)?;
        }
        "import-zotero" => println!(
            "{}",
            serde_json::to_string(&store.import_zotero(path(2)?)?)?
        ),
        "backup" => println!("{}", store.backup(path(2)?)?),
        _ => {
            let snapshot = store.snapshot()?;
            for h in snapshot["available"].as_array().unwrap() {
                store.read_pdf(h.as_str().unwrap())?;
            }
            println!(
                "revisions={} verified={} pending={}",
                snapshot["revisions"].as_array().unwrap().len(),
                snapshot["available"].as_array().unwrap().len(),
                snapshot["pending"]
            );
        }
    }
    Ok(())
}
