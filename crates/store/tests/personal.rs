use adatom_store::{PersonalKind as Kind, PersonalSync, Store, uid};
use serde_json::{Value, json};
use std::{fs, path::Path};
use tempfile::tempdir;

fn paired(path: &Path) -> (Store, Store) {
    let folder = path.join("exchange");
    fs::create_dir(&folder).unwrap();
    let mut a = Store::open(path.join("a")).unwrap();
    let mut b = Store::open(path.join("b")).unwrap();
    a.link_folder(&folder, None).unwrap();
    b.link_folder(&folder, Some(&a.sync_key().unwrap()))
        .unwrap();
    (a, b)
}
fn allow(db: &Store, chats: bool, terms: bool) {
    db.set_personal_sync(PersonalSync { chats, terms }).unwrap();
}
fn write(db: &Store, k: Kind, v: &Value) -> anyhow::Result<Value> {
    let before = db.personal_copies(k)?;
    db.write_personal(k, &db.library_id()?, before["expected"].as_str(), v.clone())
}
fn item(line: &str, seed: usize, count: usize) -> Value {
    let turns=(0..count).map(|i|{
        let a=seed*31+i;
        let surface=["Ni(110)","Cu(111)","Pt(100)","Pd(111)","Cu(100)","Au(111)","Co(0001)"][a%7];
        let part=["方法","不确定度","引言","补充材料","结果","表格","讨论","收敛性"][a%8];
        json!({"question":format!("第 {a} 组的 {surface} 表面结果在{part}里该怎么表达？请保留精度。"),
        "answer":format!("建议先说明第 {} 次运行的晶面和条件，在{part}中把 {surface} 的结果单独成列。这里的差值是 0.{:04} eV，网格为 {} × {}，请对照表 {} 核实单位、符号与基准，不要据这一组样本推断其他晶面的趋势。",a+1,(a*3779)%10000, a%15+1,a%11+1,a+2),
        "applied":false,"cancelled":false,"provider":"Codex","history":true,
        "sources":[{"doc":uid(),"rev":uid()}]})
    }).collect::<Vec<_>>();
    json!({"line":line,"provider":"codex","updated":1750000000000u64+seed as u64,"title":format!("写作讨论 {seed}"),"items":turns})
}
fn cells(actor: &str, start: usize, values: Vec<Value>) -> Value {
    let end = values.len() + start;
    let rows = values
        .into_iter()
        .enumerate()
        .map(|(i, value)| json!({"by":actor,"n":start+i+1,"value":value}))
        .collect::<Vec<_>>();
    json!({"v":1,"seen":{(actor):end},"rows":rows})
}

#[test]
fn selective_storage_stays_bounded_across_rewrites() -> anyhow::Result<()> {
    let tmp = tempdir()?;
    let (mut a, mut b) = paired(tmp.path());
    let root = tmp.path().join("exchange/Adatom-v1");
    let side = root.join("personal-v1");
    assert!(a.personal_copies(Kind::Chats).is_err());
    assert!(a.personal_copies(Kind::Terms).is_err());
    assert!(!side.exists());
    allow(&a, true, false);
    let actor = uid();
    let chats = (0..20).map(|i| item(&uid(), i, 24)).collect::<Vec<_>>();
    let one = cells(&actor, 0, vec![chats[0].clone()]);
    let first = write(&a, Kind::Chats, &one)?;
    let path = side.join(format!("{}.chats.sealed", a.device_id()?));
    let before = fs::read(&path)?;
    assert!(!String::from_utf8_lossy(&before).contains("Cu(111)"));
    for _ in 0..100 {
        assert_eq!(write(&a, Kind::Chats, &one)?["written"], false);
    }
    assert_eq!(before, fs::read(&path)?);
    assert!(b.personal_copies(Kind::Chats).is_err());
    allow(&b, true, false);
    assert_eq!(b.personal_copies(Kind::Chats)?["copies"][0], one);
    let mut all = cells(&actor, 0, chats);
    let many = write(&a, Kind::Chats, &all)?;
    assert!(first["bytes"].as_u64().unwrap() * 10 < many["bytes"].as_u64().unwrap());
    assert!(many["bytes"].as_u64().unwrap() <= 1_048_576);
    println!(
        "sample chat one={} twenty={} raw_one={} raw_twenty={} unchanged=100",
        first["bytes"],
        many["bytes"],
        serde_json::to_vec(&one)?.len(),
        serde_json::to_vec(&all)?.len()
    );
    for n in 21..=44 {
        all["seen"][&actor] = json!(n);
        all["rows"][0]["n"] = json!(n);
        all["rows"][0]["value"]["items"][0]["answer"] = json!(format!("第 {n} 次修改"));
        assert_eq!(write(&a, Kind::Chats, &all)?["written"], true);
    }
    assert_eq!(fs::read_dir(&side)?.count(), 1);
    assert_eq!(b.personal_copies(Kind::Chats)?["copies"][0], all);
    let remove = cells(&actor, 44, vec![]);
    write(&a, Kind::Chats, &remove)?;
    assert_eq!(b.personal_copies(Kind::Chats)?["copies"][0], remove);
    assert!(a.personal_copies(Kind::Terms).is_err());
    allow(&a, true, true);
    let terms = (0..512)
        .map(
            |i| json!({"source":format!("surface site {i}"),"translation":format!("表面位点 {i}")}),
        )
        .collect::<Vec<_>>();
    let values = cells(&actor, 0, terms);
    let t = write(&a, Kind::Terms, &values)?;
    println!(
        "sample terms=512 packed={} raw={}",
        t["bytes"],
        serde_json::to_vec(&values)?.len()
    );
    assert_eq!(fs::read_dir(&side)?.count(), 2);
    assert_eq!(fs::read_dir(root.join("changes"))?.count(), 0);
    assert_eq!(a.sync_once()?.published, 0);
    assert_eq!(b.sync_once()?.imported, 0);
    assert!(b.personal_copies(Kind::Terms).is_err());
    allow(&b, false, true);
    assert_eq!(b.personal_copies(Kind::Terms)?["copies"][0], values);
    a.disconnect()?;
    assert!(!a.personal_sync()?.chats && !a.personal_sync()?.terms);
    assert!(a.personal_copies(Kind::Terms).is_err());
    Ok(())
}

#[test]
fn retaining_one_writing_discussion_replaces_nineteen_single_turn_lookups() -> anyhow::Result<()> {
    let tmp = tempdir()?;
    let (a, b) = paired(tmp.path());
    allow(&a, true, false);
    allow(&b, true, false);
    let mut conversations = vec![item(&uid(), 0, 24)];
    conversations.extend((1..20).map(|i| item(&uid(), i, 1)));
    let mut copy = cells(&uid(), 0, conversations);
    let mixed = write(&a, Kind::Chats, &copy)?;
    assert_eq!(b.personal_copies(Kind::Chats)?["copies"][0], copy);
    // The version range is retained when the user deselects the short chats.
    copy["rows"].as_array_mut().unwrap().truncate(1);
    let one = write(&a, Kind::Chats, &copy)?;
    assert_eq!(one["previous"], mixed["bytes"]);
    assert!(one["bytes"].as_u64().unwrap() < mixed["bytes"].as_u64().unwrap());
    assert_eq!(b.personal_copies(Kind::Chats)?["copies"][0], copy);
    println!(
        "sample mixed long_and_nineteen={} long_only={}",
        mixed["bytes"], one["bytes"]
    );
    Ok(())
}

#[test]
fn stale_writes_or_unapproved_fields_cannot_replace_a_valid_copy() -> anyhow::Result<()> {
    let tmp = tempdir()?;
    let (a, b) = paired(tmp.path());
    allow(&a, true, true);
    allow(&b, true, true);
    let actor = uid();
    let chat = cells(&actor, 0, vec![item(&uid(), 2, 3)]);
    let empty = a.personal_copies(Kind::Chats)?;
    write(&a, Kind::Chats, &chat)?;
    let pair = tmp.path().join("exchange/Adatom-v1/personal-v1");
    let file = pair.join(format!("{}.chats.sealed", a.device_id()?));
    let original = fs::read(&file)?;
    let old = a.personal_copies(Kind::Chats)?;
    let cap = old["expected"].as_str();
    assert!(
        a.write_personal(
            Kind::Chats,
            &a.library_id()?,
            empty["expected"].as_str(),
            chat.clone()
        )
        .is_err()
    );
    assert!(
        a.write_personal(Kind::Chats, &uid(), cap, chat.clone())
            .is_err()
    );
    for field in [
        "attachment",
        "grant",
        "proposed",
        "plan",
        "frame",
        "path",
        "token",
        "ephemeral",
    ] {
        let mut bad = chat.clone();
        bad["rows"][0]["value"]["items"][0][field] = json!("never sent");
        assert!(write(&a, Kind::Chats, &bad).is_err());
    }
    let mut bad = chat.clone();
    bad["rows"][0]["value"]["items"][0]["sources"][0]["rev"] = json!("");
    assert!(write(&a, Kind::Chats, &bad).is_err());
    assert!(write(&a, Kind::Terms, &chat).is_err());
    assert!(write(&a, Kind::Chats, &cells(&uid(), 1, vec![])).is_err());
    assert!(
        write(
            &a,
            Kind::Chats,
            &cells(&actor, 1, vec![item(&uid(), 0, 25)])
        )
        .is_err()
    );
    assert_eq!(fs::read(&file)?, original);
    allow(&a, false, true);
    assert!(
        a.write_personal(Kind::Chats, &a.library_id()?, cap, chat.clone())
            .is_err()
    );
    let mut damaged = original.clone();
    damaged[50] ^= 1;
    fs::write(&file, &damaged)?;
    assert!(b.personal_copies(Kind::Chats).is_err());
    assert!(b.personal_copies(Kind::Terms).is_ok());
    let mut b = b;
    assert!(b.sync_once().is_ok());
    assert_eq!(fs::read(&file)?, damaged);
    Ok(())
}

#[test]
fn oversized_selection_is_rejected_without_replacing_last_good_file() -> anyhow::Result<()> {
    let tmp = tempdir()?;
    let (a, b) = paired(tmp.path());
    allow(&a, true, true);
    allow(&b, true, true);
    let actor = uid();
    let one = cells(&actor, 0, vec![item(&uid(), 1, 1)]);
    write(&a, Kind::Chats, &one)?;
    let mut huge = cells(&actor, 1, (0..3).map(|i| item(&uid(), i, 24)).collect());
    for row in huge["rows"].as_array_mut().unwrap() {
        for turn in row["value"]["items"].as_array_mut().unwrap() {
            turn["answer"] = json!((0..850).map(|_| uid()).collect::<String>());
        }
    }
    let error = write(&a, Kind::Chats, &huge).unwrap_err();
    assert!(error.to_string().contains("压缩后仍超出"), "{error}");
    assert_eq!(b.personal_copies(Kind::Chats)?["copies"][0], one);
    let terms = cells(
        &actor,
        0,
        (0..513)
            .map(|i| json!({"source":format!("site {i}"),"translation":"位点"}))
            .collect(),
    );
    assert!(write(&a, Kind::Terms, &terms).is_err());
    assert_eq!(b.personal_copies(Kind::Terms)?["bytes"], 0);
    Ok(())
}

#[test]
fn restored_library_does_not_inherit_enrollment_or_records() -> anyhow::Result<()> {
    let tmp = tempdir()?;
    let (a, _) = paired(tmp.path());
    allow(&a, true, true);
    write(&a, Kind::Chats, &cells(&uid(), 0, vec![item(&uid(), 1, 3)]))?;
    let folder = tmp.path().join("copies");
    a.backup(&folder)?;
    let original = fs::read_dir(&folder)?.next().unwrap()?.path();
    assert!(!original.join("personal-v1").exists());
    let restored = tmp.path().join("restore");
    Store::restore(&original, &restored)?;
    let mut c = Store::open(&restored)?;
    assert_ne!(a.device_id()?, c.device_id()?);
    assert!(c.heads()?.is_empty() && c.preference("folder")?.is_none() && c.sync_key().is_err());
    assert!(!c.personal_sync()?.chats && !c.personal_sync()?.terms);
    c.link_folder(&tmp.path().join("exchange"), Some(&a.sync_key()?))?;
    assert!(c.personal_copies(Kind::Chats).is_err());
    allow(&c, true, false);
    assert_eq!(
        c.personal_copies(Kind::Chats)?["copies"][0]["rows"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    Ok(())
}
