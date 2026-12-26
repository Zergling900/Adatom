//! Discovery polling is independent of reader activity and restricted to
//! locally enabled subscriptions. Saved arXiv PDFs require an explicit click.
mod open_paper;
use adatom_store::{Edit, Revision, Store, now};
use anyhow::{Context, Result, bail, ensure};
pub use open_paper::{OpenPaper, download_arxiv};
use regex::Regex;
use reqwest::{Url, blocking::Client};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, io::Read, sync::LazyLock, time::Duration};
use time::{Date, OffsetDateTime, macros::format_description};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Subscription {
    provider: String,
    query: String,
    author: String,
    journal: String,
    project: String,
    feed: String,
    days: u16,
}

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub new_items: usize,
    pub duplicate: usize,
    pub scanned: usize,
    pub skipped: usize,
    pub errors: Vec<String>,
    pub ranges_pending: usize,
    pub limited: usize,
}

fn clean(s: &str) -> String {
    static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
    let plain = TAG.replace_all(s, " ");
    html_escape::decode_html_entities(&plain)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn day() -> Date {
    OffsetDateTime::now_utc().date()
}
fn dated(s: &str) -> Option<Date> {
    Date::parse(s, format_description!("[year]-[month]-[day]")).ok()
}
fn doi(s: &str) -> String {
    static DOI: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)10\.\d{4,9}/[-._;()/:a-z0-9]+").unwrap());
    DOI.find(s)
        .map(|x| x.as_str().trim_end_matches(['.', ';']).to_lowercase())
        .unwrap_or_default()
}

fn crossref(v: &Value) -> Option<Value> {
    let title = clean(v["title"][0].as_str()?);
    let key = doi(v["DOI"].as_str()?);
    if title.is_empty() || key.is_empty() {
        return None;
    }
    let authors = v["author"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|a| {
            let family = a["family"]
                .as_str()
                .or_else(|| a["name"].as_str())
                .unwrap_or("");
            match a["given"].as_str() {
                Some(g) => format!("{family}, {g}"),
                None => family.to_string(),
            }
        })
        .collect::<Vec<_>>();
    let year = v["issued"]["date-parts"][0][0]
        .as_i64()
        .map(|n| n.to_string())
        .unwrap_or_default();
    let field = |k: &str| v[k].as_str().unwrap_or("");
    let kind = match field("type") {
        "proceedings-article" => "paper-conference",
        "posted-content" => "article",
        "book" => "book",
        _ => "article-journal",
    };
    Some(
        json!({"title":title,"authors":authors,"doi":key,"year":year,"journal":v["container-title"][0].as_str().unwrap_or(""),
        "abstract":clean(field("abstract")),"url":field("URL"),"pages":field("page"),"volume":field("volume"),"issue":field("issue"),"publisher":field("publisher"),"type":kind}),
    )
}

fn feed_items(raw: &[u8], from: Date, provider: &str) -> Result<Vec<Value>> {
    let feed = feed_rs::parser::parse(raw)?;
    let name = feed.title.map(|s| s.content).unwrap_or_default();
    let mut out = vec![];
    for item in feed.entries.into_iter().take(500) {
        let date = item
            .published
            .or(item.updated)
            .map(|d| d.format("%Y-%m-%d").to_string())
            .unwrap_or_default();
        if dated(&date).is_some_and(|d| d < from) {
            continue;
        }
        let Some(title) = item.title else {
            continue;
        };
        let link = item
            .links
            .iter()
            .find(|l| l.rel.as_deref() == Some("alternate"))
            .or(item.links.first())
            .map(|l| l.href.clone())
            .unwrap_or_default();
        let text = item
            .summary
            .map(|s| s.content)
            .or_else(|| item.content.and_then(|s| s.body))
            .unwrap_or_default();
        let journal = if provider == "arxiv" { "arXiv" } else { &name };
        let authors = item
            .authors
            .iter()
            .map(|a| a.name.clone())
            .collect::<Vec<_>>();
        out.push(json!({"title":clean(&title.content),"authors":authors,"doi":doi(&format!("{link} {}",item.id)),"url":link,"year":date.get(..4).unwrap_or(""),"journal":journal,"abstract":clean(&text),"type":if provider=="arxiv"{"article"}else{"article-journal"}}));
    }
    Ok(out)
}

fn fetch(client: &Client, url: Url) -> Result<Vec<u8>> {
    let r = client
        .get(url)
        .send()
        .map_err(|_| anyhow::anyhow!("无法连接发现服务，保留上次游标"))?;
    ensure!(r.status().is_success(), "发现服务返回 {}", r.status());
    let mut data = vec![];
    r.take(16 * 1024 * 1024 + 1).read_to_end(&mut data)?;
    ensure!(data.len() <= 16 * 1024 * 1024, "发现响应过大");
    Ok(data)
}

struct Page {
    items: Vec<Value>,
    at_limit: bool,
}

fn records(s: &Subscription, from: Date, to: Date) -> Result<Page> {
    let client = Client::builder()
        .timeout(Duration::from_secs(24))
        .user_agent("Adatom/0.1 (personal scholarly reader)")
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    ensure!(
        !s.query.trim().is_empty()
            || !s.author.trim().is_empty()
            || !s.journal.trim().is_empty()
            || s.provider == "rss",
        "订阅条件为空"
    );
    match s.provider.as_str() {
        "crossref" => {
            let mut url = Url::parse("https://api.crossref.org/works")?;
            let filter = format!("from-created-date:{from},until-created-date:{to}");
            url.query_pairs_mut()
                .append_pair("filter", &filter)
                .append_pair("rows", "100")
                .append_pair("sort", "relevance");
            for (k, v) in [
                ("query.bibliographic", &s.query),
                ("query.author", &s.author),
                ("query.container-title", &s.journal),
            ] {
                if !v.is_empty() {
                    url.query_pairs_mut().append_pair(k, v);
                }
            }
            let mut out = vec![];
            let mut cursor = String::from("*");
            let mut at_limit = false;
            for _ in 0..3 {
                let mut page = url.clone();
                page.query_pairs_mut().append_pair("cursor", &cursor);
                let v: Value = serde_json::from_slice(&fetch(&client, page)?)?;
                let items = v["message"]["items"]
                    .as_array()
                    .context("Crossref 数据异常")?;
                out.extend(items.iter().filter_map(crossref));
                at_limit = items.len() >= 100;
                if !at_limit {
                    break;
                }
                let Some(next) = v["message"]["next-cursor"].as_str() else {
                    break;
                };
                cursor = next.to_owned();
                std::thread::sleep(Duration::from_millis(1100));
            }
            Ok(Page {
                items: out,
                at_limit,
            })
        }
        "arxiv" => {
            let mut url = Url::parse("https://export.arxiv.org/api/query")?;
            let mut criteria = vec![];
            if !s.query.is_empty() {
                criteria.push(format!("all:{}", s.query));
            }
            if !s.author.is_empty() {
                criteria.push(format!("au:{}", s.author));
            }
            ensure!(!criteria.is_empty(), "arXiv 需要关键词或作者");
            let date = |d: Date| d.to_string().replace('-', "");
            criteria.push(format!(
                "submittedDate:[{}0000 TO {}2359]",
                date(from),
                date(to)
            ));
            url.query_pairs_mut()
                .append_pair("search_query", &criteria.join(" AND "))
                .append_pair("sortBy", "submittedDate")
                .append_pair("sortOrder", "descending")
                .append_pair("max_results", "100");
            let items = feed_items(&fetch(&client, url)?, from, &s.provider)?;
            Ok(Page {
                at_limit: items.len() >= 100,
                items,
            })
        }
        "rss" => {
            let url = Url::parse(s.feed.trim())?;
            ensure!(
                url.scheme() == "https"
                    && url.username().is_empty()
                    && url.password().is_none()
                    && url.query().is_none()
                    && url
                        .domain()
                        .is_some_and(|h| h.contains('.') && !h.ends_with(".local"))
                    && url.port().is_none(),
                "仅支持不含凭据或查询参数的公开 HTTPS 期刊订阅地址"
            );
            let items = feed_items(&fetch(&client, url)?, from, &s.provider)?;
            Ok(Page {
                at_limit: items.len() >= 500,
                items,
            })
        }
        _ => bail!("未知来源"),
    }
}

fn keys(v: &Value) -> Vec<String> {
    let mut keys = vec![];
    let doi = doi(v["doi"].as_str().unwrap_or(""));
    if !doi.is_empty() {
        keys.push(doi);
    }
    let title = v["title"]
        .as_str()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect::<String>()
        .to_lowercase();
    if title.len() > 8 {
        keys.push(format!("title:{title}"));
    }
    keys
}

fn select(
    s: &Subscription,
    items: Vec<Value>,
    existing: &mut HashSet<String>,
    report: &mut Report,
) -> Vec<Edit> {
    let mut edits = vec![];
    let query = s.query.to_lowercase();
    let terms = query
        .split_whitespace()
        .map(|t| t.trim_matches('"'))
        .filter(|t| !t.is_empty())
        .collect::<Vec<_>>();
    for entry in items {
        report.scanned += 1;
        let id = keys(&entry);
        if id.is_empty() || id.iter().any(|k| existing.contains(k)) {
            report.duplicate += 1;
            continue;
        }
        let text = format!("{} {}", entry["title"], entry["abstract"]).to_lowercase();
        let matched = terms
            .iter()
            .filter(|t| text.contains(**t))
            .copied()
            .collect::<Vec<_>>();
        if (!terms.is_empty() && matched.len() * 2 < terms.len())
            || !entry["authors"]
                .to_string()
                .to_lowercase()
                .contains(&s.author.to_lowercase())
            || !entry["journal"]
                .to_string()
                .to_lowercase()
                .contains(&s.journal.to_lowercase())
        {
            continue;
        }
        existing.extend(id.clone());
        let doc = Uuid::new_v5(
            &Uuid::NAMESPACE_URL,
            format!("adatom:candidate:{}", id[0]).as_bytes(),
        )
        .to_string();
        let reason = if matched.is_empty() {
            "符合作者、期刊或订阅源条件".to_owned()
        } else {
            format!("题名或摘要包含 {}", matched.join("、"))
        };
        let score = if terms.is_empty() {
            1.0
        } else {
            matched.len() as f64 / terms.len() as f64
        };
        edits.push(Edit{doc,parents:vec![],data:json!({"kind":"candidate","entry":entry,"project":s.project,"provider":s.provider,"state":"new","reason":reason,"score":score,"discovered":now()})});
    }
    edits
}

fn subscriptions(heads: &[Revision]) -> impl Iterator<Item = &Revision> {
    heads
        .iter()
        .filter(|r| r.data["kind"] == "subscription" && r.data["deleted"] != true)
}

fn authorized(store: &Store, r: &Revision) -> Result<bool> {
    Ok(
        store.preference(&format!("approved/{}", r.rev))?.as_deref() == Some("yes")
            && store.current_revision(&r.doc, &r.rev)?,
    )
}

pub fn enable(store: &Store, rev: &str, on: bool) -> Result<()> {
    let heads = store.heads()?;
    let row = subscriptions(&heads)
        .find(|r| r.rev == rev)
        .context("订阅已发生变化")?;
    if on {
        ensure!(
            store.current_revision(&row.doc, rev)?,
            "请先解决订阅版本冲突"
        );
    }
    store.set_preference(&format!("approved/{rev}"), if on { "yes" } else { "no" })
}
pub fn enabled(store: &Store) -> Result<Vec<String>> {
    let heads = store.heads()?;
    let mut out = vec![];
    for r in subscriptions(&heads) {
        if authorized(store, r)? {
            out.push(r.rev.clone());
        }
    }
    Ok(out)
}
pub fn discover(store: &mut Store, manual: bool) -> Result<Report> {
    let mut delay = Duration::ZERO;
    discover_with(store, manual, day(), |s, from, to| {
        if !delay.is_zero() {
            std::thread::sleep(delay);
        }
        delay = Duration::from_millis(if s.provider == "arxiv" { 3100 } else { 1100 });
        records(s, from, to)
    })
}

// A local cursor is either the last completed UTC date or a pending pair
// of inclusive dates. Save candidates before advancing it. If interrupted
// between those writes, a repeat visit deduplicates the committed records.
fn discover_with(
    store: &mut Store,
    manual: bool,
    today: Date,
    mut read: impl FnMut(&Subscription, Date, Date) -> Result<Page>,
) -> Result<Report> {
    let heads = store.heads()?;
    let mut existing = HashSet::new();
    for row in &heads {
        match row.data["kind"].as_str() {
            Some("candidate") => existing.extend(keys(&row.data["entry"])),
            Some("paper") => existing.extend(keys(&row.data)),
            _ => {}
        }
    }
    let mut report = Report::default();
    for r in subscriptions(&heads) {
        if !authorized(store, r)? {
            continue;
        }
        let Ok(s) = serde_json::from_value::<Subscription>(r.data.clone()) else {
            report.errors.push("订阅字段不完整".into());
            continue;
        };
        let name = format!("discovery/{}", r.rev);
        let cursor = store.preference(&name)?.unwrap_or_default();
        let last = dated(&cursor);
        if !manual && last == Some(today) {
            report.skipped += 1;
            continue;
        }
        let requested = today - time::Duration::days(s.days.clamp(1, 90) as i64);
        let since = last
            .and_then(Date::previous_day)
            .filter(|d| *d <= today)
            .map(|d| if manual { d.min(requested) } else { d })
            .unwrap_or(requested);
        let (from, to) = cursor
            .split_once("..")
            .and_then(|(a, b)| Some((dated(a)?, dated(b)?)))
            .filter(|(a, b)| a <= b && b <= &today)
            .unwrap_or((since, today));
        let page = match read(&s, from, to) {
            Ok(page) => page,
            Err(e) => {
                report.errors.push(format!("{} · {e}", s.provider));
                continue;
            }
        };
        // The user may have disabled this subscription while the request was in flight.
        if !authorized(store, r)? {
            continue;
        }
        let edits = select(&s, page.items, &mut existing, &mut report);
        report.new_items += store.edit(edits)?.len();
        let next = if page.at_limit && from < to && s.provider != "rss" {
            // Keep this pass bounded. Split dense date ranges on the next pass
            // instead of silently treating a truncated week as complete.
            report.ranges_pending += 1;
            let mid = from + time::Duration::days((to - from).whole_days() / 2);
            format!("{from}..{mid}")
        } else {
            if page.at_limit {
                report.limited += 1;
            }
            if to < today {
                report.ranges_pending += 1;
                let next = to.next_day().context("日期范围超出限制")?;
                let end = (next + (to - from)).min(today);
                format!("{next}..{end}")
            } else {
                today.to_string()
            }
        };
        store.set_preference(&name, &next)?;
    }
    Ok(report)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> Subscription {
        Subscription {
            provider: "crossref".into(),
            query: "graphene".into(),
            author: "".into(),
            journal: "".into(),
            project: "".into(),
            feed: "".into(),
            days: 7,
        }
    }
    fn test_source(store: &mut Store) -> Revision {
        let r=store.edit(vec![Edit::new(json!({"kind":"subscription","provider":"crossref","query":"graphene","author":"","journal":"","days":7,"project":"Demo","feed":""}))]).unwrap().remove(0);
        enable(store, &r.rev, true).unwrap();
        r
    }
    fn demo(n: u8) -> Value {
        crossref(&json!({"title":[format!("Graphene study {n}")],"DOI":format!("10.1234/t{n}"),"issued":{"date-parts":[[2024]]}})).unwrap()
    }
    #[test]
    fn offline_replay_skips_same_day_retries_outage_and_preserves_feedback() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut store = Store::open(root.path())?;
        let source = test_source(&mut store);
        let cursor = format!("discovery/{}", source.rev);
        let start = dated("2024-06-03").unwrap();
        let first = discover_with(&mut store, false, start, |_, _, _| {
            Ok(Page {
                items: vec![demo(1), demo(1)],
                at_limit: false,
            })
        })?;
        assert_eq!((first.new_items, first.duplicate), (1, 1));
        assert_eq!(
            discover_with(&mut store, false, start, |_, _, _| panic!())?.skipped,
            1
        );
        let mut item = store
            .heads()?
            .into_iter()
            .find(|r| r.data["kind"] == "candidate")
            .unwrap();
        item.data["state"] = json!("ignored");
        store.edit(vec![Edit {
            doc: item.doc,
            parents: vec![item.rev],
            data: item.data,
        }])?;
        let next = dated("2024-06-04").unwrap();
        let outage = discover_with(&mut store, false, next, |_, _, _| bail!("offline"))?;
        assert_eq!(outage.errors.len(), 1);
        assert_eq!(store.preference(&cursor)?.unwrap(), start.to_string());
        drop(store);
        let mut reopened = Store::open(root.path())?;
        let second = discover_with(&mut reopened, false, next, |_, from, to| {
            assert_eq!(from, start.previous_day().unwrap());
            assert_eq!(to, next);
            Ok(Page {
                items: vec![demo(1), demo(2)],
                at_limit: false,
            })
        })?;
        assert_eq!((second.new_items, second.duplicate), (1, 1));
        let states = reopened.heads()?;
        assert_eq!(
            states
                .iter()
                .filter(|r| r.data["state"] == "ignored")
                .count(),
            1
        );
        assert!(!states.iter().any(|r| r.data["kind"] == "paper"));
        enable(&reopened, &source.rev, false)?;
        discover_with(&mut reopened, true, next, |_, _, _| panic!())?;
        Ok(())
    }
    #[test]
    fn dense_windows_split_and_resume_with_no_gaps() -> Result<()> {
        let root = tempfile::tempdir()?;
        let mut store = Store::open(root.path())?;
        let source = test_source(&mut store);
        let today = dated("2024-06-08").unwrap();
        let mut visits = vec![];
        for i in 0..3 {
            let status = discover_with(&mut store, false, today, |_, from, to| {
                visits.push((from.to_string(), to.to_string()));
                Ok(Page {
                    items: vec![demo(i)],
                    at_limit: i == 0,
                })
            })?;
            assert_eq!(status.ranges_pending, usize::from(i != 2));
        }
        assert_eq!(
            visits,
            [
                ("2024-06-01".to_owned(), "2024-06-08".to_owned()),
                ("2024-06-01".to_owned(), "2024-06-04".to_owned()),
                ("2024-06-05".to_owned(), "2024-06-08".to_owned()),
            ]
        );
        assert_eq!(
            store
                .preference(&format!("discovery/{}", source.rev))?
                .unwrap(),
            today.to_string()
        );
        let mut updated = source.data;
        updated["query"] = json!("new topic");
        store.edit(vec![Edit {
            doc: source.doc,
            parents: vec![source.rev],
            data: updated,
        }])?;
        assert!(enabled(&store)?.is_empty());
        discover_with(&mut store, true, today, |_, _, _| panic!())?;
        Ok(())
    }

    #[test]
    fn overlap_and_ignored_items_do_not_repeat() {
        let first=crossref(&json!({"title":["Graphene &amp; silicon"],"DOI":"10.1234/A","issued":{"date-parts":[[2024]]}})).unwrap();
        assert_eq!(first["year"], "2024");
        let mut seen = HashSet::new();
        let mut report = Report::default();
        assert_eq!(
            select(
                &fixture(),
                vec![first.clone(), first.clone()],
                &mut seen,
                &mut report
            )
            .len(),
            1
        );
        assert!(select(&fixture(), vec![first], &mut seen, &mut report).is_empty());
        assert_eq!(report.duplicate, 2);
    }
    #[test]
    fn rss_and_atom_filter_dates() {
        let input=br#"<rss version="2.0"><channel><title>Demo</title><item><title>Graphene physics</title><link>https://doi.org/10.1234/t</link><pubDate>Mon, 03 Jun 2024 01:30:00 GMT</pubDate></item></channel></rss>"#;
        let items = feed_items(input, dated("2024-06-02").unwrap(), "rss").unwrap();
        assert_eq!(items[0]["doi"], "10.1234/t");
        assert!(
            feed_items(input, dated("2024-06-04").unwrap(), "rss")
                .unwrap()
                .is_empty()
        );
    }
    #[test]
    #[ignore = "public arXiv query only, requires network"]
    fn live_arxiv_example() -> Result<()> {
        let mut s = fixture();
        s.provider = "arxiv".into();
        s.query = "graphene".into();
        let page = records(
            &s,
            dated("2024-06-01").unwrap(),
            dated("2024-06-08").unwrap(),
        )?;
        ensure!(
            page.items.iter().any(|entry| entry["url"]
                .as_str()
                .is_some_and(|url| url.contains("arxiv.org/abs/"))),
            "未收到 arXiv 示例记录"
        );
        Ok(())
    }
    #[test]
    #[ignore = "public journal feed only, requires network"]
    fn live_rss_example() -> Result<()> {
        let mut s = fixture();
        s.provider = "rss".into();
        s.feed = "https://rss.arxiv.org/rss/cond-mat".into();
        let page = records(
            &s,
            dated("2000-01-01").unwrap(),
            time::OffsetDateTime::now_utc().date(),
        )?;
        ensure!(
            page.items
                .iter()
                .all(|item| item["title"].is_string() && item["authors"].is_array()),
            "RSS 元数据不可用"
        );
        println!("public feed items={}", page.items.len());
        Ok(())
    }
    #[test]
    #[ignore = "uses public Crossref example, requires network"]
    fn live_example() {
        let out = records(
            &fixture(),
            dated("2024-06-03").unwrap(),
            dated("2024-06-03").unwrap(),
        )
        .unwrap();
        assert!(!out.items.is_empty());
    }
}
