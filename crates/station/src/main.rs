use adatom_station::{discover, enable, enabled};
use adatom_store::Store;
use anyhow::{Context, Result, bail, ensure};
use std::env;
use std::path::Path;

// This process never schedules itself. Only explicit runs read enabled feeds.
fn main() -> Result<()> {
    let args: Vec<String> = env::args().skip(1).collect();
    let Some(cmd) = args.first() else {
        bail!("adatom-station status|pair|approve|disable|run|backup ROOT [ARG]")
    };
    let root = Path::new(args.get(1).context("缺少资料盘根目录")?);
    ensure!(
        root.is_dir() && root.join(".adatom-volume").is_file(),
        "归档卷未挂载或缺少 .adatom-volume"
    );
    let identity = std::fs::read_to_string(root.join(".adatom-volume"))?;
    ensure!(!identity.trim().is_empty(), "请提供唯一卷名");
    let library = root.join("station-library");
    if cmd != "pair" {
        ensure!(library.join("library.sqlite3").is_file(), "请先配对");
    }
    let mut store = Store::open(library)?;
    if let Some(expected) = store.preference("volume")? {
        ensure!(identity == expected, "归档卷不匹配");
    }
    let arg = || args.get(2).context("缺少参数");
    match cmd.as_str() {
        "pair" => {
            let mut secret = String::new();
            ensure!(
                !std::io::IsTerminal::is_terminal(&std::io::stdin()),
                "通过标准输入传入密钥，避免终端回显"
            );
            std::io::stdin().read_line(&mut secret)?;
            ensure!(!secret.trim().is_empty(), "缺少密钥");
            store.link_folder(Path::new(arg()?), Some(secret.trim()))?;
            store.set_preference("volume", &identity)?;
            println!("{}", serde_json::to_string(&store.sync_once()?)?);
        }
        "status" => {
            let en = enabled(&store)?;
            for r in store
                .heads()?
                .into_iter()
                .filter(|r| r.data["kind"] == "subscription" && r.data["deleted"] != true)
            {
                println!("{} enabled={} {}", r.rev, en.contains(&r.rev), r.data);
            }
        }
        "approve" | "disable" => enable(&store, arg()?, cmd == "approve")?,
        "run" => {
            // Pull first; never query an unapproved revision from another machine.
            store.sync_once()?;
            store.pin_all()?;
            let report = discover(&mut store, false)?;
            println!("discovery {}", serde_json::to_string(&report)?);
            println!("publish {}", serde_json::to_string(&store.sync_once()?)?);
            ensure!(report.errors.is_empty(), "部分来源未更新");
        }
        "backup" => println!("{}", store.backup(Path::new(arg()?))?),
        _ => bail!("未知选项"),
    }
    Ok(())
}
