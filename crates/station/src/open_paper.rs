//! This explicit action only accepts IDs of a saved, linked arXiv result.
//! Never use feed-supplied URLs directly or follow publisher redirects.
use super::*;

const MAX: usize = 64 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenPaper {
    candidate: String,
    revision: String,
    paper: String,
    paper_rev: String,
    confirmed: bool,
}

fn arxiv_id(link: &str) -> Result<&str> {
    static LINK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\Ahttps?://arxiv\.org/abs/((?:[0-9]{4}\.[0-9]{4,5}|[a-zA-Z][a-zA-Z.-]{0,31}/[0-9]{7})(?:v[1-9][0-9]{0,5})?)\z").unwrap()
    });
    Ok(LINK
        .captures(link)
        .and_then(|v| v.get(1))
        .context("仅支持标准 arXiv 文献地址")?
        .as_str())
}

fn current(store: &Store, doc: &str, rev: &str, kind: &str) -> Result<Value> {
    ensure!(
        store.current_revision(doc, rev)?,
        "记录有变化，请刷新后再下载"
    );
    let row = store
        .history(doc)?
        .into_iter()
        .find(|r| r.rev == rev)
        .context("未找到收藏记录")?;
    let d = row.data;
    ensure!(
        d["kind"] == kind && d["deleted"] != true && d.get("localOnly").is_none_or(|v| v == false),
        "此条目不允许联网获取原文"
    );
    Ok(d)
}
fn approved_id(store: &Store, req: &OpenPaper) -> Result<String> {
    ensure!(req.confirmed, "请先确认下载");
    let candidate = current(store, &req.candidate, &req.revision, "candidate")?;
    let paper = current(store, &req.paper, &req.paper_rev, "paper")?;
    ensure!(
        candidate["provider"] == "arxiv"
            && candidate["state"] == "saved"
            && candidate["entry"]
                .get("localOnly")
                .is_none_or(|v| v == false)
            && paper["source"] == format!("discovery:{}", req.candidate)
            && paper["url"] == candidate["entry"]["url"]
            && paper["files"].as_array().is_some_and(Vec::is_empty),
        "请确认已收藏该 arXiv 条目、没有附件且原文地址未改变"
    );
    Ok(arxiv_id(paper["url"].as_str().context("缺少 arXiv 来源")?)?.to_string())
}
fn pdf_data(response: impl Read, mime: &str) -> Result<Vec<u8>> {
    ensure!(
        mime.split(';')
            .next()
            .is_some_and(|v| v.trim().eq_ignore_ascii_case("application/pdf")),
        "arXiv 未返回 PDF，请稍后重试"
    );
    let mut data = vec![];
    response.take((MAX + 1) as u64).read_to_end(&mut data)?;
    ensure!(
        data.len() <= MAX && data.starts_with(b"%PDF-"),
        "PDF 无效或超过 64 MiB，请手动添加"
    );
    Ok(data)
}
fn download(
    store: &Store,
    req: &OpenPaper,
    fetch: impl FnOnce(String) -> Result<Vec<u8>>,
) -> Result<Vec<u8>> {
    let id = approved_id(store, req)?;
    let body = fetch(format!("https://arxiv.org/pdf/{id}"))?;
    ensure!(approved_id(store, req)? == id, "收藏记录有变化，未继续");
    Ok(body)
}
pub fn download_arxiv(store: &Store, req: &OpenPaper) -> Result<Vec<u8>> {
    download(store, req, |url| {
        let response = Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(12))
            .timeout(Duration::from_secs(90))
            .user_agent("Adatom/0.5 (personal scholarly reader)")
            .build()?
            .get(url)
            .header("Accept", "application/pdf")
            .send()
            .map_err(|_| anyhow::anyhow!("连接 arXiv 失败，请稍后重试"))?;
        ensure!(
            response.status() == reqwest::StatusCode::OK,
            "arXiv 返回 {}，请稍后重试",
            response.status()
        );
        ensure!(
            response.content_length().is_none_or(|n| n <= MAX as u64),
            "PDF 超过 64 MiB，请手动添加"
        );
        let mime = response
            .headers()
            .get("content-type")
            .and_then(|h| h.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        pdf_data(response, &mime)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[ignore = "one public arXiv request, explicit opt-in only"]
    fn live_public_pdf_without_user_library() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let mut store = Store::open(tmp.path())?;
        let link = "https://arxiv.org/abs/1706.03762";
        let candidate = Edit::new(
            json!({"kind":"candidate","entry":{"url":link},"provider":"arxiv","state":"saved"}),
        );
        let paper = Edit::new(
            json!({"kind":"paper","title":"Public test","files":[],"url":link,"source":format!("discovery:{}",candidate.doc)}),
        );
        let out = store.edit(vec![candidate, paper])?;
        let req = OpenPaper {
            candidate: out[0].doc.clone(),
            revision: out[0].rev.clone(),
            paper: out[1].doc.clone(),
            paper_rev: out[1].rev.clone(),
            confirmed: true,
        };
        let bytes = download_arxiv(&store, &req)?;
        let result = store.attach_first_pdf(&req.paper, &req.paper_rev, "sample.pdf", &bytes)?;
        assert_eq!(store.read_pdf(result["hash"].as_str().unwrap())?, bytes);
        assert!(approved_id(&store, &req).is_err());
        Ok(())
    }
    #[test]
    fn only_plain_identifiers_and_pdf_responses() {
        assert_eq!(
            arxiv_id("http://arxiv.org/abs/2401.01234v3").unwrap(),
            "2401.01234v3"
        );
        assert_eq!(
            arxiv_id("https://arxiv.org/abs/cond-mat/0000123").unwrap(),
            "cond-mat/0000123"
        );
        for link in [
            "https://example.org/abs/2401.01234",
            "https://arxiv.org:8443/abs/2401.01234",
            "https://arxiv.org/abs/2401.01234?foo=1",
            "https://arxiv.org/abs/%2e%2e/1234567",
            "https://arxiv.org/abs/file",
            "https://arxiv.org@localhost/abs/2401.01234",
        ] {
            assert!(arxiv_id(link).is_err());
        }
        assert!(pdf_data(b"html".as_slice(), "application/pdf").is_err());
        assert!(pdf_data(b"%PDF-".as_slice(), "text/html").is_err());
        assert!(pdf_data(b"%PDF-".as_slice(), "application/pdf; version=1.4").is_ok());
    }
    #[test]
    fn explicit_download_rechecks_both_revisions_and_forwards_only_the_identifier() -> Result<()> {
        let tmp = tempfile::tempdir()?;
        let mut store = Store::open(tmp.path())?;
        let link = "http://arxiv.org/abs/2301.12345v1";
        let item = Edit::new(
            json!({"kind":"candidate","entry":{"url":link},"provider":"arxiv","state":"saved","project":"PRIVATE"}),
        );
        let saved = Edit::new(
            json!({"kind":"paper","title":"PRIVATE","files":[],"url":link,"source":format!("discovery:{}",item.doc)}),
        );
        let out = store.edit(vec![item, saved])?;
        let mut req = OpenPaper {
            candidate: out[0].doc.clone(),
            revision: out[0].rev.clone(),
            paper: out[1].doc.clone(),
            paper_rev: out[1].rev.clone(),
            confirmed: false,
        };
        assert!(download(&store, &req, |_| panic!()).is_err());
        req.confirmed = true;
        let stub = b"%PDF-test startxref %%EOF";
        let data = download(&store, &req, |url| {
            assert_eq!(url, "https://arxiv.org/pdf/2301.12345v1");
            Ok(stub.to_vec())
        })?;
        let mut other = Store::open(tmp.path())?;
        assert!(
            download(&store, &req, |_| {
                let mut p = out[1].data.clone();
                p["localOnly"] = json!(true);
                other.edit(vec![Edit {
                    doc: req.paper.clone(),
                    parents: vec![req.paper_rev.clone()],
                    data: p,
                }])?;
                Ok(stub.to_vec())
            })
            .is_err()
        );
        assert!(
            store
                .attach_first_pdf(&req.paper, &req.paper_rev, "stub.pdf", &data)
                .is_err()
        );
        req.paper_rev = store
            .heads()?
            .into_iter()
            .find(|r| r.doc == req.paper)
            .unwrap()
            .rev;
        assert!(download(&store, &req, |_| panic!()).is_err());
        let result = store.attach_first_pdf(&req.paper, &req.paper_rev, "stub.pdf", &data)?;
        assert_eq!(store.read_pdf(result["hash"].as_str().unwrap())?, stub);
        Ok(())
    }
}
