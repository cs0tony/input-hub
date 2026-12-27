// Network operations run outside the registry lock. A preview keeps the exact
// validated files for confirmation, even if the repository changes meanwhile.
use super::{err, github, package, Files, Package, Plugins, Registry, Summary};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

const DAY_MS: u64 = 86_400_000;
const PREVIEW_TIMEOUT: Duration = Duration::from_secs(15 * 60);

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Origin {
    repository: String,
    tag: Option<String>,
    commit: Option<String>,
    installed_at: u64,
    last_checked_at: Option<u64>,
    update_available: bool,
}

impl Origin {
    // Only the installed tree has host-owned metadata. Packages never supply it.
    pub(super) fn load(path: &Path) -> Option<Self> {
        let file = path.join(".origin.json");
        let meta = fs::symlink_metadata(&file).ok()?;
        if !meta.is_file() || meta.len() > 4096 {
            return None;
        }
        let origin: Self = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
        if github::repository(&origin.repository).ok()? != origin.repository
            || origin.tag.is_some() == origin.commit.is_some()
        {
            return None;
        }
        Some(origin)
    }

    pub(super) fn save(&self, path: &Path) -> Result<(), String> {
        let tmp = path.join(".origin.tmp");
        if tmp.exists() {
            fs::remove_file(&tmp).map_err(err)?;
        }
        fs::write(&tmp, serde_json::to_vec(self).map_err(err)?).map_err(err)?;
        fs::rename(tmp, path.join(".origin.json")).map_err(err)
    }

    fn due(&self, time: u64) -> bool {
        self.last_checked_at
            .map_or(true, |last| time < last || time - last >= DAY_MS)
    }

    fn check(&mut self, tag: Option<String>, commit: Option<String>) -> Result<(), String> {
        if self.tag.is_some() && tag.is_none() {
            return Err("No published release available".into());
        }
        self.update_available = self.tag != tag || self.commit != commit;
        self.last_checked_at = Some(now());
        Ok(())
    }
}

pub(super) struct Pending {
    token: String,
    created: Instant,
    files: Files,
    package: Package,
    replace: bool,
}

#[derive(Serialize)]
pub struct Preview {
    token: String,
    plugin: Summary,
    replaces: Option<String>,
}

impl Registry {
    fn begin_preview(&mut self) -> u64 {
        self.pending = None;
        self.preview_request = self.preview_request.wrapping_add(1);
        self.preview_request
    }

    fn preview(
        &mut self,
        request: u64,
        files: Files,
        mut package: Package,
        origin: Origin,
        expected_id: Option<&str>,
    ) -> Result<Preview, String> {
        // A cancelled download may finish after a newer one. It must not
        // replace the preview the user is currently confirming.
        if request != self.preview_request {
            return Err("Plugin preview superseded".into());
        }
        let id = &package.summary.id;
        if let Some(expected) = expected_id {
            if expected != id || !self.entries.contains_key(id) {
                return Err("Plugin ID changed or plugin removed".into());
            }
        }
        for installed in self.entries.values().map(|p| &p.summary) {
            if let Some(source) = &installed.origin {
                let same_repo = source.repository.eq_ignore_ascii_case(&origin.repository);
                if same_repo && installed.id != *id {
                    return Err("Repository changed its plugin ID".into());
                }
                if !same_repo && installed.id == *id {
                    return Err(format!(
                        "Plugin {id} already belongs to {}",
                        source.repository
                    ));
                }
                if same_repo && source.tag.is_some() && origin.tag.is_none() {
                    return Err("No published release available".into());
                }
            }
        }
        let old = self.entries.get(id);
        if expected_id.is_some() && old.is_some_and(|p| p.summary.origin.is_none()) {
            return Err("Plugin is now installed locally".into());
        }
        let replaces = old.map(|p| p.summary.version.clone());
        package.summary.origin = Some(origin);
        self.check_install(&mut package, replaces.is_some())?;
        let token = crate::profiles_store::uuid_v4();
        let plugin = package.summary.clone();
        self.pending = Some(Pending {
            token: token.clone(),
            created: Instant::now(),
            files,
            package,
            replace: replaces.is_some(),
        });
        Ok(Preview {
            token,
            plugin,
            replaces,
        })
    }

    fn cancel(&mut self, token: &str) {
        if self.pending.as_ref().is_some_and(|p| p.token == token) {
            self.pending = None;
        }
    }

    fn confirm(&mut self, token: &str) -> Result<Summary, String> {
        if !self.pending.as_ref().is_some_and(|p| p.token == token) {
            return Err("Plugin preview is no longer available".into());
        }
        let mut pending = self.pending.take().unwrap();
        if pending.created.elapsed() > PREVIEW_TIMEOUT {
            return Err("Plugin preview expired".into());
        }
        if let Some(source) = &mut pending.package.summary.origin {
            source.installed_at = now();
            source.last_checked_at = Some(source.installed_at);
        }
        self.commit(pending.files, pending.package, pending.replace)
    }
}

#[tauri::command]
pub async fn plugin_search(
    query: String,
    sort: String,
    page: u32,
    refresh: bool,
) -> Result<github::SearchPage, String> {
    tauri::async_runtime::spawn_blocking(move || github::search(&query, &sort, page, refresh))
        .await
        .map_err(err)?
}

#[tauri::command]
pub async fn plugin_preview(
    app: AppHandle,
    repository: String,
    expected_id: Option<String>,
) -> Result<Preview, String> {
    let request = app.state::<Plugins>().lock().unwrap().begin_preview();
    tauri::async_runtime::spawn_blocking(move || {
        let repository = github::repository(&repository)?;
        let rev = github::resolve(&repository)?;
        let (bytes, source) = github::download(&rev)?;
        let files = package::download(bytes, source)?;
        let package = Package::parse(&files, true)?;
        let origin = Origin {
            repository,
            tag: rev.tag,
            commit: rev.commit,
            installed_at: 0,
            last_checked_at: None,
            update_available: false,
        };
        let plugins = app.state::<Plugins>();
        let mut registry = plugins.lock().unwrap();
        registry.preview(request, files, package, origin, expected_id.as_deref())
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub fn plugin_cancel(plugins: tauri::State<Plugins>, token: String) {
    plugins.lock().unwrap().cancel(&token);
}

#[tauri::command]
pub async fn plugin_confirm(app: AppHandle, token: String) -> Result<Summary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let plugins = app.state::<Plugins>();
        let mut registry = plugins.lock().unwrap();
        if app.state::<crate::device::DeviceState>().active() {
            return Err("Close the device page before installing a plugin".into());
        }
        registry.confirm(&token)
    })
    .await
    .map_err(err)?
}

fn check_updates(
    plugins: &Plugins,
    force: bool,
    check: impl Fn(&mut Origin) -> Result<(), String>,
) -> Vec<String> {
    let time = now();
    let sources: Vec<_> = plugins
        .lock()
        .unwrap()
        .entries
        .iter()
        .filter_map(|(id, p)| {
            let source = p.summary.origin.as_ref()?;
            (force || source.due(time)).then(|| (id.clone(), source.clone()))
        })
        .collect();
    let mut errors = Vec::new();
    for (id, old) in sources {
        let mut updated = old.clone();
        if let Err(e) = check(&mut updated) {
            errors.push(format!("{}: {e}", old.repository));
            continue;
        }
        let mut registry = plugins.lock().unwrap();
        let path = registry.root.join(&id);
        let Some(current) = registry.entries.get_mut(&id) else {
            continue;
        };
        // An uninstall, local replacement or update may have completed during the fetch.
        if current.summary.origin.as_ref() != Some(&old) {
            continue;
        }
        if let Err(e) = updated.save(&path) {
            errors.push(format!("{}: {e}", old.repository));
            continue;
        }
        current.summary.origin = Some(updated);
    }
    errors
}

#[tauri::command]
pub async fn plugin_check_updates(app: AppHandle, force: bool) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        check_updates(&app.state::<Plugins>(), force, |source| {
            let rev = github::resolve(&source.repository)?;
            source.check(rev.tag, rev.commit)
        })
    })
    .await
    .map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugin::tests::tmp;
    use std::io::{Cursor, Write};

    fn example() -> Files {
        package::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example")).unwrap()
    }

    fn archive(mut files: Files) -> Vec<u8> {
        files.insert("README.md".into(), b"example".to_vec());
        files.insert("tests/fixture.json".into(), b"{}".to_vec());
        files.insert(".github/workflows/test.yml".into(), vec![]);
        files.insert(".origin.json".into(), b"{}".to_vec());
        let mut writer = zip::ZipWriter::new(Cursor::new(vec![]));
        for (name, bytes) in files {
            writer
                .start_file(
                    format!("owner-repo-abc/{name}"),
                    zip::write::SimpleFileOptions::default(),
                )
                .unwrap();
            writer.write_all(&bytes).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    fn source() -> Origin {
        Origin {
            repository: "owner/example".into(),
            tag: None,
            commit: Some("a".repeat(40)),
            installed_at: 0,
            last_checked_at: None,
            update_available: false,
        }
    }

    fn stage(
        registry: &mut Registry,
        origin: Origin,
        expected: Option<&str>,
    ) -> Result<Preview, String> {
        let files = package::download(archive(example()), true)?;
        let package = Package::parse(&files, true)?;
        let request = registry.begin_preview();
        registry.preview(request, files, package, origin, expected)
    }

    #[test]
    fn repository_only_imports_referenced_files_and_rejects_bad_paths() {
        let files = example();
        let bytes = archive(files.clone());
        assert!(package::download(bytes.clone(), false).is_err());
        assert_eq!(package::download(bytes, true).unwrap(), files);
        let mut bad = files;
        bad.insert("manifest.json".into(), br#"{"schemaVersion":1,"id":"test","name":"test","version":"1","devices":["../outside.json"]}"#.to_vec());
        assert!(package::download(archive(bad), true)
            .unwrap_err()
            .contains("Invalid plugin path"));
    }

    #[test]
    fn only_confirmed_previews_install_and_source_is_bound_to_id() {
        let tmp = tmp();
        let mut reg = Registry::open(tmp.0.clone()).unwrap();
        let preview = stage(&mut reg, source(), None).unwrap();
        reg.cancel(&preview.token);
        assert!(reg.confirm(&preview.token).is_err());
        assert_eq!(reg.models().count(), 0);
        let earlier = reg.begin_preview();
        let preview = stage(&mut reg, source(), None).unwrap();
        let files = example();
        let package = Package::parse(&files, true).unwrap();
        assert!(reg
            .preview(earlier, files, package, source(), None)
            .is_err());
        assert!(reg.confirm("bogus").is_err());
        let id = reg.confirm(&preview.token).unwrap().id;
        assert!(reg.confirm(&preview.token).is_err());
        let mut reg = Registry::open(tmp.0.clone()).unwrap();
        assert_eq!(
            reg.entries[&id].summary.origin.as_ref().unwrap().repository,
            "owner/example"
        );
        let other = Origin {
            repository: "other/example".into(),
            ..source()
        };
        assert!(stage(&mut reg, other, None).is_err());
        assert!(stage(&mut reg, source(), Some("wrong.id")).is_err());
        reg.change(&id, "disable").unwrap();
        let release = Origin {
            tag: Some("v1".into()),
            commit: None,
            ..source()
        };
        let preview = stage(&mut reg, release, Some(&id)).unwrap();
        assert!(preview.replaces.is_some());
        assert!(!reg.confirm(&preview.token).unwrap().enabled);
        assert!(stage(&mut reg, source(), Some(&id)).is_err());
        let local = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example");
        reg.install(&local, true).unwrap();
        assert!(Registry::open(tmp.0.clone()).unwrap().entries[&id]
            .summary
            .origin
            .is_none());
    }

    #[test]
    fn updates_are_persistent_and_do_not_overwrite_concurrent_changes() {
        let tmp = tmp();
        let mut reg = Registry::open(tmp.0.clone()).unwrap();
        let preview = stage(&mut reg, source(), None).unwrap();
        let id = reg.confirm(&preview.token).unwrap().id;
        let plugins = Plugins::new(reg);
        assert!(check_updates(&plugins, false, |_| panic!("not due")).is_empty());
        assert!(check_updates(&plugins, true, |origin| origin
            .check(Some("v2".into()), None))
        .is_empty());
        assert_eq!(
            check_updates(&plugins, true, |_| Err("offline".into())).len(),
            1
        );
        let reg = Registry::open(tmp.0.clone()).unwrap();
        let old = reg.entries[&id].summary.origin.as_ref().unwrap();
        assert!(old.update_available);
        assert_eq!(old.commit, source().commit);
        assert!(old.due(old.last_checked_at.unwrap() + DAY_MS));
        assert!(check_updates(&plugins, true, |origin| {
            plugins.try_lock().unwrap().change(&id, "remove").unwrap();
            origin.check(None, Some("b".repeat(40)))
        })
        .is_empty());
        assert!(!tmp.0.join(id).exists());
    }

    #[test]
    #[ignore = "Set INPUT_HUB_SOURCE to a GitHub-style source ZIP"]
    fn source_install() {
        let Some(path) = std::env::var_os("INPUT_HUB_SOURCE") else {
            return;
        };
        let bytes = fs::read(path).unwrap();
        let files = package::download(bytes, true).unwrap();
        let package = Package::parse(&files, true).unwrap();
        let tmp = tmp();
        let mut registry = Registry::open(tmp.0.clone()).unwrap();
        let request = registry.begin_preview();
        let preview = registry
            .preview(request, files, package, source(), None)
            .unwrap();
        let summary = registry.confirm(&preview.token).unwrap();
        let reopened = Registry::open(tmp.0.clone()).unwrap();
        assert!(!summary.devices.is_empty());
        assert_eq!(reopened.models().count(), summary.devices.len());
        println!("{}: {} connections", summary.name, summary.devices.len());
    }
}
