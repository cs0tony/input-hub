use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    io::Read,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::Url;

const API: &str = "https://api.github.com";
const PER_PAGE: u32 = 30;
const SEARCH_LIMIT: u32 = 1000;
const CACHE_TTL: Duration = Duration::from_secs(3600);
const CACHE_PAGES: usize = 48;
const MAX_METADATA: u64 = 2 * 1024 * 1024;
const MAX_ARCHIVE: u64 = 64 * 1024 * 1024;

fn owner_ok(owner: &str) -> bool {
    (1..=39).contains(&owner.len())
        && !owner.starts_with('-')
        && !owner.ends_with('-')
        && !owner.contains("--")
        && owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

pub(super) fn repository(input: &str) -> Result<String, String> {
    let raw = input.trim();
    let pair = raw.strip_prefix("https://github.com/").unwrap_or(raw);
    let pair = pair.strip_suffix('/').unwrap_or(pair);
    let pair = pair.strip_suffix(".git").unwrap_or(pair);
    if let Some((owner, name)) = pair.split_once('/') {
        if owner_ok(owner)
            && (1..=100).contains(&name.len())
            && !matches!(name, "." | "..")
            && !name.ends_with(".git")
            && name
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
        {
            return Ok(pair.to_owned());
        }
    }
    Err("Expected owner/repo or https://github.com/owner/repo".into())
}

// Check every hop, including the signed CDN URL returned for release assets.
fn allowed(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "api.github.com"
                    | "github.com"
                    | "codeload.github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
}

fn bounded(reader: impl Read, limit: u64) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut body)
        .map_err(|e| e.to_string())?;
    if body.len() as u64 > limit {
        return Err("GitHub response exceeds the size limit".into());
    }
    Ok(body)
}

// Only HTTP 404 signifies a missing release. Network and rate-limit errors
// must not silently change the selected version to the development branch.
fn get(mut url: Url, archive: bool) -> Result<Option<Vec<u8>>, String> {
    static CLIENT: OnceLock<ureq::Agent> = OnceLock::new();
    let client = CLIENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .user_agent(concat!("Input-Hub/", env!("CARGO_PKG_VERSION")))
            .https_only(true)
            .redirects(0)
            .timeout_connect(Duration::from_secs(8))
            .build()
    });
    let limit = if archive { MAX_ARCHIVE } else { MAX_METADATA };
    for _ in 0..5 {
        if !allowed(&url) {
            return Err("Unexpected GitHub download host".into());
        }
        let accept = if archive
            && (url.host_str() != Some("api.github.com")
                || url.path().contains("/releases/assets/"))
        {
            "application/octet-stream"
        } else {
            "application/vnd.github+json"
        };
        let response = match client
            .get(url.as_str())
            .set("Accept", accept)
            .timeout(Duration::from_secs(if archive { 90 } else { 15 }))
            .call()
        {
            Ok(response) => response,
            Err(ureq::Error::Status(404, _)) => return Ok(None),
            Err(ureq::Error::Status(403 | 429, _)) => {
                return Err(
                    "GitHub denied the request or rate limit reached. Try again later.".into(),
                )
            }
            Err(ureq::Error::Status(code, _)) => return Err(format!("GitHub HTTP {code}")),
            Err(ureq::Error::Transport(e)) => {
                return Err(format!("GitHub request failed: {}", e.kind()))
            }
        };
        match response.status() {
            200 => return bounded(response.into_reader(), limit).map(Some),
            301 | 302 | 303 | 307 | 308 => {
                let next = response
                    .header("Location")
                    .ok_or("Missing GitHub redirect")?;
                url = url.join(next).map_err(|e| e.to_string())?;
            }
            status => return Err(format!("Unexpected GitHub HTTP {status}")),
        }
    }
    Err("Too many GitHub redirects".into())
}

fn json<T: serde::de::DeserializeOwned>(body: &[u8]) -> Result<T, String> {
    serde_json::from_slice(body).map_err(|e| format!("Invalid GitHub response: {e}"))
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Item {
    #[serde(rename(deserialize = "full_name"))]
    repository: String,
    description: Option<String>,
    #[serde(rename(deserialize = "stargazers_count"))]
    stars: u64,
    #[serde(rename(serialize = "updatedAt"))]
    updated_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    items: Vec<Item>,
    has_more: bool,
    stale: bool,
}

fn search_url(query: &str, sort: &str, page: u32) -> Result<Url, String> {
    let query = query.trim();
    if !matches!(sort, "stars" | "updated")
        || !(1..=SEARCH_LIMIT.div_ceil(PER_PAGE)).contains(&page)
        || query.chars().count() > 180
        || query.contains([':', '"'])
        || query.chars().any(char::is_control)
    {
        return Err("Invalid community search parameters".into());
    }
    let mut q = String::from("topic:input-hub-plugin archived:false");
    for word in query.split_whitespace() {
        if let Some(owner) = word.strip_prefix('@') {
            if !owner_ok(owner) {
                return Err("Invalid GitHub owner".into());
            }
            q.push_str(&format!(" user:{owner}"));
        } else if word.contains('/') {
            let pair = repository(word)?;
            let (owner, name) = pair.split_once('/').unwrap();
            q.push_str(&format!(" user:{owner} {name} in:name"));
        } else {
            q.push(' ');
            q.push_str(word);
        }
    }
    let mut url = Url::parse(&format!("{API}/search/repositories")).unwrap();
    url.query_pairs_mut()
        .append_pair("q", &q)
        .append_pair("sort", sort)
        .append_pair("order", "desc")
        .append_pair("per_page", &PER_PAGE.to_string())
        .append_pair("page", &page.to_string());
    Ok(url)
}

fn parse_page(body: &[u8], page: u32) -> Result<SearchPage, String> {
    #[derive(Deserialize)]
    struct Results {
        total_count: u32,
        items: Vec<Item>,
    }
    let mut results: Results = json(body)?;
    results.items.truncate(PER_PAGE as usize);
    for item in &mut results.items {
        item.repository = repository(&item.repository)?;
        item.description.get_or_insert_with(String::new);
    }
    Ok(SearchPage {
        has_more: page * PER_PAGE < results.total_count.min(SEARCH_LIMIT),
        items: results.items,
        stale: false,
    })
}

struct CachedPage {
    url: Url,
    time: Instant,
    page: SearchPage,
}

fn cached_search(
    cache: &Mutex<VecDeque<CachedPage>>,
    url: Url,
    refresh: bool,
    fetch: impl FnOnce(&Url) -> Result<SearchPage, String>,
) -> Result<SearchPage, String> {
    if !refresh {
        let pages = cache.lock().unwrap();
        if let Some(entry) = pages
            .iter()
            .find(|e| e.url == url && e.time.elapsed() < CACHE_TTL)
        {
            return Ok(entry.page.clone());
        }
    }
    // Do not hold the cache lock while waiting for the network.
    let result = fetch(&url);
    let mut pages = cache.lock().unwrap();
    match result {
        Ok(page) => {
            pages.retain(|e| e.url != url);
            pages.push_front(CachedPage {
                url,
                time: Instant::now(),
                page: page.clone(),
            });
            pages.truncate(CACHE_PAGES);
            Ok(page)
        }
        Err(error) => {
            let entry = pages.iter().find(|e| e.url == url).ok_or(error)?;
            Ok(SearchPage {
                stale: true,
                ..entry.page.clone()
            })
        }
    }
}

pub(super) fn search(
    query: &str,
    sort: &str,
    page: u32,
    refresh: bool,
) -> Result<SearchPage, String> {
    static CACHE: Mutex<VecDeque<CachedPage>> = Mutex::new(VecDeque::new());
    cached_search(&CACHE, search_url(query, sort, page)?, refresh, |url| {
        let body = get(url.clone(), false)?.ok_or("GitHub search unavailable")?;
        parse_page(&body, page)
    })
}

#[derive(Clone, Debug)]
pub(super) struct Revision {
    pub(super) tag: Option<String>,
    pub(super) commit: Option<String>,
    url: Url,
    source: bool,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

fn asset_id(assets: &[Asset]) -> Result<Option<u64>, String> {
    for extension in [".ihplugin", ".zip"] {
        let mut matches = assets
            .iter()
            .filter(|a| a.name.to_ascii_lowercase().ends_with(extension));
        if let Some(asset) = matches.next() {
            if matches.next().is_some() {
                return Err(format!("Release contains multiple {extension} files"));
            }
            return Ok(Some(asset.id));
        }
    }
    Ok(None)
}

fn resolve_with(
    repo: &str,
    mut fetch: impl FnMut(Url) -> Result<Option<Vec<u8>>, String>,
) -> Result<Revision, String> {
    let base = format!("{API}/repos/{}", repository(repo)?);
    let endpoint = |path: &str| Url::parse(&format!("{base}/{path}")).map_err(|e| e.to_string());
    if let Some(body) = fetch(endpoint("releases/latest")?)? {
        let release: Release = json(&body)?;
        let tag = release.tag_name;
        if tag.trim().is_empty()
            || tag.len() > 256
            || tag.chars().any(char::is_control)
            || matches!(tag.as_str(), "." | "..")
        {
            return Err("Invalid GitHub release tag".into());
        }
        let asset = asset_id(&release.assets)?;
        let url = match asset {
            Some(id) => endpoint(&format!("releases/assets/{id}"))?,
            None => {
                let mut url = endpoint("zipball")?;
                url.path_segments_mut().unwrap().push(&tag);
                url
            }
        };
        Ok(Revision {
            tag: Some(tag),
            commit: None,
            url,
            source: asset.is_none(),
        })
    } else {
        #[derive(Deserialize)]
        struct Commit {
            sha: String,
        }
        // The list endpoint defaults to the repository's default branch and
        // omits potentially very large file patches from individual commits.
        let body = fetch(endpoint("commits?per_page=1")?)?.ok_or("GitHub repository not found")?;
        let Commit { sha } = json::<Vec<Commit>>(&body)?
            .into_iter()
            .next()
            .ok_or("Empty GitHub repository")?;
        if sha.len() != 40 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid GitHub commit identifier".into());
        }
        Ok(Revision {
            tag: None,
            url: endpoint(&format!("zipball/{sha}"))?,
            commit: Some(sha),
            source: true,
        })
    }
}

pub(super) fn resolve(repo: &str) -> Result<Revision, String> {
    resolve_with(repo, |url| get(url, false))
}

pub(super) fn download(rev: &Revision) -> Result<(Vec<u8>, bool), String> {
    let bytes = get(rev.url.clone(), true)?.ok_or("GitHub plugin archive not found")?;
    Ok((bytes, rev.source))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn repository_inputs_are_bound_to_github() {
        for input in [
            "Author/Hub.Plug_in",
            "https://github.com/Author/Hub.Plug_in/",
            "https://github.com/Author/Hub.Plug_in.git",
        ] {
            assert_eq!(repository(input).unwrap(), "Author/Hub.Plug_in");
        }
        for invalid in [
            "https://github.com.example.org/owner/repo",
            "https://github.com@localhost/owner/repo",
            "https://github.com/owner/a/../b",
            "http://github.com/a/b",
            "me/repo?branch=dev",
            "bad user/repo",
            "me/repo.git.git",
            "me/%2f",
            "me/..",
            "org/repo/tree/main",
            "org/",
            "/repo",
        ] {
            assert!(repository(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn restrict_redirects_and_streamed_bytes() {
        assert!(allowed(
            &Url::parse("https://release-assets.githubusercontent.com/dl?sig=1").unwrap()
        ));
        for bad in [
            "https://github.com.evil.org",
            "https://127.0.0.1",
            "https://user@github.com",
            "https://github.com:8123",
            "http://github.com",
        ] {
            assert!(!allowed(&Url::parse(bad).unwrap()));
        }
        assert_eq!(bounded(b"abcd".as_slice(), 4).unwrap(), b"abcd");
        assert!(bounded(b"abcde".as_slice(), 4).is_err());
    }

    #[test]
    fn topic_and_pagination_are_preserved_in_search() {
        let url = search_url("@alice DemoBoard V2", "updated", 2).unwrap();
        let params: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(
            params["q"],
            "topic:input-hub-plugin archived:false user:alice DemoBoard V2"
        );
        assert_eq!(params["sort"], "updated");
        assert_eq!(params["page"], "2");
        assert!(search_url("topic:other", "stars", 1).is_err());
        assert!(search_url("", "stars", 0).is_err());
        assert!(search_url("", "stars", 35).is_err());
        let body = json!({"total_count": 1031, "items": [{
            "full_name": "alice/keyboards", "description": null, "stargazers_count": 3, "updated_at": "today"
        }]}).to_string();
        let page = parse_page(body.as_bytes(), 1).unwrap();
        assert_eq!(
            json!(page),
            json!({"items":[{
            "repository":"alice/keyboards", "description":"", "stars":3, "updatedAt":"today"
        }],"hasMore":true,"stale":false})
        );
        assert!(!parse_page(body.as_bytes(), 34).unwrap().has_more);
    }

    #[test]
    fn cached_pages_are_query_specific_and_fallback_after_expiry() {
        let cache = Mutex::new(VecDeque::new());
        let url = search_url("", "stars", 1).unwrap();
        let ok = |_: &Url| parse_page(br#"{"items":[],"total_count":0}"#, 1);
        let offline = |_: &Url| Err(String::from("offline"));
        cached_search(&cache, url.clone(), false, ok).unwrap();
        assert!(
            !cached_search(&cache, url.clone(), false, |_| panic!())
                .unwrap()
                .stale
        );
        assert!(
            cached_search(&cache, url.clone(), true, offline)
                .unwrap()
                .stale
        );
        cache.lock().unwrap()[0].time -= CACHE_TTL;
        assert!(cached_search(&cache, url, false, offline).unwrap().stale);
        assert!(cached_search(
            &cache,
            search_url("", "updated", 1).unwrap(),
            false,
            offline
        )
        .is_err());
    }

    #[test]
    fn select_one_release_artifact_or_tagged_source() {
        let from_assets = |names: &[&str]| {
            let assets: Vec<_> = names
                .iter()
                .enumerate()
                .map(|(i, name)| json!({"id":i+1,"name":name}))
                .collect();
            resolve_with("alice/board", |url| {
                assert_eq!(url.path(), "/repos/alice/board/releases/latest");
                Ok(Some(
                    json!({"tag_name":"v1.1","assets":assets})
                        .to_string()
                        .into_bytes(),
                ))
            })
        };
        let pkg = from_assets(&["old.zip", "board.ihplugin", "more.zip"]).unwrap();
        assert!(!pkg.source);
        assert_eq!(pkg.tag.as_deref(), Some("v1.1"));
        assert!(pkg.commit.is_none());
        assert!(pkg.url.path().ends_with("/releases/assets/2"));
        assert!(!from_assets(&["board.ZIP"]).unwrap().source);
        assert!(from_assets(&["a.zip", "b.zip"]).is_err());
        assert!(from_assets(&["a.ihplugin", "b.IHPLUGIN"]).is_err());
        let source = from_assets(&["README.md"]).unwrap();
        assert!(source.source);
        assert_eq!(source.url.path(), "/repos/alice/board/zipball/v1.1");
    }

    #[test]
    fn only_missing_release_uses_a_pinned_default_branch_commit() {
        let sha = "f".repeat(40);
        let head = resolve_with("alice/board", |url| match url.path() {
            "/repos/alice/board/releases/latest" => Ok(None),
            "/repos/alice/board/commits" => {
                assert_eq!(url.query(), Some("per_page=1"));
                Ok(Some(json!([{"sha":sha}]).to_string().into_bytes()))
            }
            _ => panic!(),
        })
        .unwrap();
        assert!(head.source && head.tag.is_none());
        assert_eq!(head.commit.as_ref(), Some(&sha));
        assert_eq!(head.url.path(), format!("/repos/alice/board/zipball/{sha}"));
        let err = resolve_with("alice/board", |url| {
            assert!(url.path().ends_with("/releases/latest"));
            Err("rate limit".into())
        })
        .unwrap_err();
        assert_eq!(err, "rate limit");
        assert!(resolve_with("alice/board", |_| Ok(Some(b"{}".to_vec()))).is_err());
    }
}
