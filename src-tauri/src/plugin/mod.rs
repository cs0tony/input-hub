pub mod community;
mod github;
mod package;
mod validate;

use crate::protocol::Program;
use base64::{engine::general_purpose::STANDARD, Engine};
use community::{Origin, Pending};
use package::{err, Files};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Manager};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    schema_version: u32,
    id: String,
    name: String,
    version: String,
    devices: Vec<String>,
    #[serde(default)]
    description: String,
}

impl Manifest {
    fn validate(&self) -> Result<(), String> {
        if self.schema_version != 1 {
            return Err(format!(
                "UNSUPPORTED: plugin schema {}",
                self.schema_version
            ));
        }
        if !id_ok(&self.id)
            || self.id != self.id.to_ascii_lowercase()
            || self.name.trim().is_empty()
            || self.version.is_empty()
            || self.devices.is_empty()
            || self.devices.len() > 256
        {
            return Err("Invalid plugin manifest".into());
        }
        Ok(())
    }
}

#[derive(Clone, Serialize)]
struct DeviceSummary {
    group: String,
    name: String,
    connection: String,
    configurable: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    id: String,
    name: String,
    version: String,
    description: String,
    enabled: bool,
    models: Vec<String>,
    error: Option<String>,
    devices: Vec<DeviceSummary>,
    origin: Option<Origin>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Periodic {
    pub operation: String,
    pub interval_ms: u64,
    scope: String,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub vid: u16,
    pub pid: u16,
    pub layout: String,
    #[serde(default)]
    pub magnetic: bool,
    #[serde(default = "one")]
    pub slots: u8,
    #[serde(default = "yes")]
    pub configurable: bool,
    #[serde(default)]
    pub products: Vec<String>,
    pub connection: String,
    pub protocol: Option<String>,
    pub usage_page: Option<u16>,
    pub usage: Option<u16>,
    pub input_report_id: Option<u8>,
    pub output_report_id: Option<u8>,
    pub feature_report_id: Option<u8>,
    pub product_name_match: Option<String>,
    pub profile_group: Option<String>,
    #[serde(skip_deserializing)]
    pub plugin_id: String,
    #[serde(skip_deserializing)]
    pub model_id: String,
    #[serde(skip_deserializing)]
    pub capabilities: Value,
    features: String,
    image: Option<String>,
    background: Option<String>,
    catalog: Option<String>,
    default_keymap: Option<String>,
    firmware_url: Option<String>,
}
fn one() -> u8 {
    1
}
fn yes() -> bool {
    true
}

pub struct Protocol {
    pub program: Program,
    pub jobs: Vec<Periodic>,
    // File paths are local to a package. Keep one copy per parsed protocol so
    // a product handshake never changes the command set of an active session.
    definition: Box<[u8]>,
}

pub struct Model {
    pub profile: Profile,
    pub protocol: Option<Arc<Protocol>>,
}

impl Model {
    pub fn shares_handshake(&self, other: &Self) -> bool {
        let (Some(a), Some(b)) = (&self.protocol, &other.protocol) else {
            return false;
        };
        let (p, q) = (&self.profile, &other.profile);
        !p.products.is_empty()
            && !q.products.is_empty()
            && p.vid == q.vid
            && p.pid == q.pid
            && p.connection == q.connection
            && p.usage_page == q.usage_page
            && p.usage == q.usage
            && p.input_report_id == q.input_report_id
            && p.output_report_id == q.output_report_id
            && p.feature_report_id == q.feature_report_id
            && a.program.has("status")
            && (Arc::ptr_eq(a, b) || a.definition == b.definition)
    }
}

struct Package {
    summary: Summary,
    models: Vec<Arc<Model>>,
    resources: BTreeMap<String, Value>,
}

fn id_ok(s: &str) -> bool {
    s.len() <= 80
        && !s.starts_with('.')
        && !s.ends_with('.')
        && !s.is_empty()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
}
fn file<'a>(files: &'a Files, key: &str) -> Result<&'a Vec<u8>, String> {
    files
        .get(key)
        .ok_or_else(|| format!("Missing plugin file: {key}"))
}
fn json_file<T: serde::de::DeserializeOwned>(files: &Files, key: &str) -> Result<T, String> {
    if !key.ends_with(".json") {
        return Err(format!("Expected JSON file: {key}"));
    }
    serde_json::from_slice(file(files, key)?).map_err(|e| format!("{key}: {e}"))
}
fn validate(profile: &Profile, files: &Files, protocol: Option<&Protocol>) -> Result<(), String> {
    if !id_ok(&profile.id)
        || profile.vid == 0
        || profile.name.trim().is_empty()
        || (profile.usage.is_some() && profile.usage_page.is_none())
        || profile
            .product_name_match
            .as_ref()
            .is_some_and(|s| s.trim().is_empty())
        || profile.products.iter().any(|s| s.trim().is_empty())
        || profile.slots == 0
        || profile.slots > 32
        || profile
            .firmware_url
            .as_ref()
            .is_some_and(|u| !u.starts_with("https://"))
    {
        return Err("Invalid model metadata".into());
    }
    let layout: Value = json_file(files, &profile.layout)?;
    for key in [&profile.image, &profile.background].into_iter().flatten() {
        if !key.ends_with(".png") {
            return Err(format!("Expected PNG: {key}"));
        }
        file(files, key)?;
    }
    let catalog: Option<Value> = profile
        .catalog
        .as_ref()
        .map(|k| json_file(files, k))
        .transpose()?;
    let c = &profile.capabilities;
    validate::capabilities(c, &layout, catalog.as_ref())?;
    if c["profile"]["initialKeymap"] == "defaults" && profile.default_keymap.is_none() {
        return Err("Missing default keymap".into());
    }
    let k = &c["keymap"];
    let count = |key: &str| k[key].as_array().map_or(0, Vec::len);
    let size = k["layerBytes"].as_u64().unwrap_or_default();
    if let Some(defaults) = &profile.default_keymap {
        let rows: Vec<Vec<Vec<u8>>> = json_file(files, defaults)?;
        if rows.len() != count("systems")
            || rows.iter().any(|os| {
                os.len() != count("layers") || os.iter().any(|row| row.len() != size as usize)
            })
        {
            return Err(format!("Default keymap geometry mismatch: {defaults}"));
        }
    }
    if let Some(protocol) = protocol {
        validate::operations(
            c,
            &layout,
            catalog.as_ref(),
            profile.slots,
            profile.magnetic,
            |op| protocol.program.has(op),
        )?;
    }
    Ok(())
}

impl Package {
    // A group points directly at an existing connection in this plugin.
    // Keep connection IDs separate for discovery, resources and HID commands.
    fn validate_profile_groups(models: &[Model]) -> Result<(), String> {
        for model in models {
            let p = &model.profile;
            let Some(group) = &p.profile_group else {
                continue;
            };
            let primary = models
                .iter()
                .map(|m| &m.profile)
                .find(|other| &other.model_id == group)
                .ok_or_else(|| format!("Unknown profileGroup: {group}"))?;
            // Raw layers and macro indices must have the same meaning. A
            // display-only connection carries no protocol and never writes.
            if primary.profile_group.is_some()
                || !primary.configurable
                || p.layout != primary.layout
                || p.features != primary.features
                || p.catalog != primary.catalog
                || p.default_keymap != primary.default_keymap
                || p.magnetic != primary.magnetic
                || p.slots != primary.slots
                || (p.configurable && p.protocol != primary.protocol)
            {
                return Err(format!(
                    "Incompatible profileGroup: {} -> {group}",
                    p.model_id
                ));
            }
        }
        Ok(())
    }

    fn parse(files: &Files, enabled: bool) -> Result<Self, String> {
        let m: Manifest = json_file(files, "manifest.json")?;
        m.validate()?;
        let mut summary = Summary {
            id: m.id,
            name: m.name,
            version: m.version,
            description: m.description,
            enabled,
            models: Vec::new(),
            error: None,
            devices: Vec::new(),
            origin: None,
        };
        let mut models = Vec::new();
        let mut programs: BTreeMap<String, Arc<Protocol>> = BTreeMap::new();
        let mut resources = BTreeMap::new();
        let mut ids = BTreeSet::new();
        for device in m.devices {
            let mut p: Profile = json_file(files, &device)?;
            if !ids.insert(p.id.to_lowercase()) {
                return Err(format!("Duplicate model: {}", p.id));
            }
            p.capabilities = json_file(files, &p.features)?;
            let protocol = if p.configurable {
                let path = p
                    .protocol
                    .as_ref()
                    .ok_or_else(|| format!("Missing protocol for {device}"))?;
                if !programs.contains_key(path) {
                    let spec: Value = json_file(files, path)?;
                    let program = Program::parse(&spec).map_err(|e| format!("{path}: {e}"))?;
                    let jobs: Vec<Periodic> =
                        serde_json::from_value(spec.get("periodic").cloned().unwrap_or(json!([])))
                            .map_err(err)?;
                    if jobs.len() > 8
                        || jobs.iter().any(|j| {
                            j.scope != "deviceView"
                                || !(100..=60000).contains(&j.interval_ms)
                                || !program.has(&j.operation)
                        })
                    {
                        return Err(format!("Invalid deviceView job: {path}"));
                    }
                    let definition = file(files, path)?.as_slice().into();
                    programs.insert(
                        path.clone(),
                        Arc::new(Protocol {
                            program,
                            jobs,
                            definition,
                        }),
                    );
                }
                Some(programs[path].clone())
            } else {
                None
            };
            validate(&p, files, protocol.as_deref()).map_err(|e| format!("{device}: {e}"))?;
            p.capabilities["supportsStatus"] =
                json!(protocol.as_ref().is_some_and(|p| p.program.has("status")));
            for path in [
                Some(&p.layout),
                p.image.as_ref(),
                p.background.as_ref(),
                p.catalog.as_ref(),
                p.default_keymap.as_ref(),
            ]
            .into_iter()
            .flatten()
            {
                if resources.contains_key(path) {
                    continue;
                }
                let data = if path.ends_with(".png") {
                    Value::String(format!(
                        "data:image/png;base64,{}",
                        STANDARD.encode(file(files, path)?)
                    ))
                } else {
                    json_file(files, path)?
                };
                resources.insert(path.clone(), data);
            }
            summary.models.push(p.name.clone());
            p.model_id = p.id;
            p.plugin_id = summary.id.clone();
            p.id = format!("{}:{}", p.plugin_id, p.model_id);
            p.layout = format!("{}:{}", p.plugin_id, p.layout);
            models.push(Model {
                profile: p,
                protocol,
            });
        }
        Self::validate_profile_groups(&models)?;
        for model in models
            .iter()
            .filter(|m| m.profile.profile_group.is_none())
            .chain(models.iter().filter(|m| m.profile.profile_group.is_some()))
        {
            let p = &model.profile;
            summary.devices.push(DeviceSummary {
                group: p.profile_group.as_ref().unwrap_or(&p.model_id).clone(),
                name: p.name.clone(),
                connection: p.connection.clone(),
                configurable: p.configurable,
            });
        }
        Ok(Self {
            summary,
            models: models.into_iter().map(Arc::new).collect(),
            resources,
        })
    }
}

pub struct Registry {
    root: PathBuf,
    entries: BTreeMap<String, Package>,
    pending: Option<Pending>,
    preview_request: u64,
}

impl Registry {
    pub fn open(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&root).map_err(err)?;
        // A crash between the two renames leaves the original version recoverable.
        for item in fs::read_dir(&root).map_err(err)?.flatten() {
            let name = item.file_name().to_string_lossy().into_owned();
            if let Some(id) = name.strip_prefix(".previous-").filter(|id| id_ok(id)) {
                let dst = root.join(id);
                if !dst.exists() {
                    fs::rename(item.path(), dst).map_err(err)?
                }
            }
        }
        let mut registry = Self {
            root: root.clone(),
            entries: BTreeMap::new(),
            pending: None,
            preview_request: 0,
        };
        let mut dirs = fs::read_dir(&root)
            .map_err(err)?
            .flatten()
            .collect::<Vec<_>>();
        dirs.sort_by_key(|d| d.file_name());
        for item in dirs {
            let id = item.file_name().to_string_lossy().into_owned();
            if !id_ok(&id) || !item.file_type().map_err(err)?.is_dir() {
                continue;
            }
            let result = package::load(&item.path())
                .and_then(|f| Package::parse(&f, !item.path().join(".disabled").exists()))
                .and_then(|mut p| {
                    if p.summary.id != id {
                        return Err("Plugin id and directory differ".into());
                    }
                    if p.summary.enabled {
                        registry.check_conflict(&p)?
                    }
                    p.summary.origin = Origin::load(&item.path());
                    Ok(p)
                });
            registry.entries.insert(
                id.clone(),
                result.unwrap_or_else(|error| Package {
                    summary: Summary {
                        id: id.clone(),
                        name: id,
                        version: String::new(),
                        description: String::new(),
                        enabled: false,
                        models: vec![],
                        devices: vec![],
                        origin: Origin::load(&item.path()),
                        error: Some(error),
                    },
                    models: Vec::new(),
                    resources: BTreeMap::new(),
                }),
            );
        }
        Ok(registry)
    }
    pub fn models(&self) -> impl Iterator<Item = &Arc<Model>> {
        self.entries
            .values()
            .filter(|p| p.summary.enabled)
            .flat_map(|p| &p.models)
    }
    fn check_conflict(&self, p: &Package) -> Result<(), String> {
        for new in &p.models {
            let n = &new.profile;
            for old in self.models() {
                let o = &old.profile;
                if n.plugin_id == o.plugin_id || n.vid != o.vid || n.pid != o.pid {
                    continue;
                }
                let conflict = if new.shares_handshake(old) {
                    n.products
                        .iter()
                        .any(|product| o.products.contains(product))
                } else {
                    match (&n.product_name_match, &o.product_name_match) {
                        (Some(a), Some(b)) => a.to_lowercase() == b.to_lowercase(),
                        _ => true,
                    }
                };
                if conflict {
                    return Err(format!(
                        "{} conflicts with {} ({:04x}:{:04x})",
                        n.name, o.id, n.vid, n.pid
                    ));
                }
            }
        }
        Ok(())
    }
    pub(crate) fn install(&mut self, src: &Path, replace: bool) -> Result<Summary, String> {
        let files = package::load(src)?;
        let p = Package::parse(&files, true)?;
        self.commit(files, p, replace)
    }
    fn check_install(&self, p: &mut Package, replace: bool) -> Result<(), String> {
        let id = &p.summary.id;
        if let Some(old) = self.entries.get(id) {
            if !replace {
                return Err(format!("EXISTS:{id}"));
            }
            p.summary.enabled = old.summary.enabled || old.summary.error.is_some();
        } else if self.root.join(id).exists() {
            return Err("Destination unavailable".into());
        }
        if p.summary.enabled {
            self.check_conflict(p)?
        }
        Ok(())
    }
    fn commit(&mut self, files: Files, mut p: Package, replace: bool) -> Result<Summary, String> {
        self.check_install(&mut p, replace)?;
        let id = p.summary.id.clone();
        let target = self.root.join(&id);
        let staging = self.root.join(format!(".install-{id}"));
        let prev = self.root.join(format!(".previous-{id}"));
        for path in [&staging, &prev] {
            if path.exists() {
                fs::remove_dir_all(path).map_err(err)?
            }
        }
        package::write(&staging, &files)?;
        if let Some(origin) = &p.summary.origin {
            origin.save(&staging)?;
        }
        if !p.summary.enabled {
            fs::write(staging.join(".disabled"), []).map_err(err)?
        }
        if target.exists() {
            fs::rename(&target, &prev).map_err(err)?
        }
        if let Err(e) = fs::rename(&staging, &target) {
            if prev.exists() {
                fs::rename(&prev, &target).map_err(err)?
            }
            return Err(err(e));
        }
        let summary = p.summary.clone();
        self.entries.insert(id, p);
        self.pending = None;
        if prev.exists() {
            let _ = fs::remove_dir_all(prev);
        }
        Ok(summary)
    }
    fn change(&mut self, id: &str, action: &str) -> Result<(), String> {
        let p = self.entries.get(id).ok_or("Plugin not installed")?;
        let path = self.root.join(id);
        let marker = path.join(".disabled");
        match action {
            "remove" => {
                let previous = self.root.join(format!(".previous-{id}"));
                if previous.exists() {
                    fs::remove_dir_all(previous).map_err(err)?
                }
                fs::remove_dir_all(path).map_err(err)?;
                self.entries.remove(id);
                self.pending = None;
            }
            "enable" | "disable" => {
                let enabled = action == "enable";
                if let Some(error) = &p.summary.error {
                    return Err(error.clone());
                }
                if enabled == p.summary.enabled {
                    return Ok(());
                }
                if enabled {
                    self.check_conflict(p)?;
                    fs::remove_file(marker).map_err(err)?
                } else {
                    fs::write(marker, []).map_err(err)?
                }
                self.entries.get_mut(id).unwrap().summary.enabled = enabled;
            }
            _ => return Err("Unknown plugin action".into()),
        }
        Ok(())
    }
}

pub type Plugins = Mutex<Registry>;
#[tauri::command]
pub fn plugin_list(plugins: tauri::State<Plugins>) -> Vec<Summary> {
    plugins
        .lock()
        .unwrap()
        .entries
        .values()
        .map(|p| p.summary.clone())
        .collect()
}
#[tauri::command]
pub async fn plugin_resources(
    app: AppHandle,
    id: String,
    paths: Vec<String>,
) -> Result<BTreeMap<String, Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let plugins = app.state::<Plugins>();
        let registry = plugins.lock().unwrap();
        let p = registry
            .entries
            .get(&id)
            .filter(|p| p.summary.enabled)
            .ok_or("Plugin unavailable")?;
        paths
            .into_iter()
            .map(|k| {
                let value = p
                    .resources
                    .get(&k)
                    .ok_or_else(|| format!("Missing resource: {k}"))?;
                Ok((k, value.clone()))
            })
            .collect()
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub async fn plugin_install(
    app: AppHandle,
    path: String,
    replace: bool,
) -> Result<Summary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let plugins = app.state::<Plugins>();
        let mut registry = plugins.lock().unwrap();
        if app.state::<crate::device::DeviceState>().active() {
            return Err("Close the device page before installing a plugin".into());
        }
        registry.install(Path::new(&path), replace)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub async fn plugin_change(app: AppHandle, id: String, action: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let plugins = app.state::<Plugins>();
        let mut registry = plugins.lock().unwrap();
        app.state::<crate::device::DeviceState>()
            .release_plugin(&id);
        registry.change(&id, &action)
    })
    .await
    .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    pub(super) struct Sandbox(pub(super) PathBuf);
    impl Drop for Sandbox {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
    pub(super) fn tmp() -> Sandbox {
        let folder = std::env::temp_dir().join(crate::profiles_store::uuid_v4());
        fs::create_dir(&folder).unwrap();
        Sandbox(folder)
    }
    #[test]
    fn archive_cannot_escape_root() {
        let t = tmp();
        let zip = t.0.join("test.zip");
        let mut w = zip::ZipWriter::new(fs::File::create(&zip).unwrap());
        w.start_file("../outside.json", zip::write::SimpleFileOptions::default())
            .unwrap();
        w.write_all(b"{}").unwrap();
        w.finish().unwrap();
        assert!(package::load(&zip).is_err());
    }
    #[test]
    fn documented_plugin_needs_no_builtin_device_or_protocol() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example");
        let tmp = tmp();
        let mut r = Registry::open(tmp.0.join("plugins")).unwrap();
        let info = r.install(&root, false).unwrap();
        let model = r.models().next().unwrap();
        assert_eq!(model.profile.id, "example.two-keys:demo");
        assert!(model.protocol.as_ref().unwrap().program.has("writeLayer"));
        let mut other = package::load(&root).unwrap();
        let mut manifest: Value = json_file(&other, "manifest.json").unwrap();
        manifest["id"] = json!("example.second");
        other.insert(
            "manifest.json".into(),
            serde_json::to_vec(&manifest).unwrap(),
        );
        let second = tmp.0.join("other");
        package::write(&second, &other).unwrap();
        assert!(r
            .install(&second, false)
            .err()
            .unwrap()
            .contains("conflicts with"));
        r.change(&info.id, "disable").unwrap();
        r.install(&second, false).unwrap();
        assert!(r.change(&info.id, "enable").is_err());
        r.change("example.second", "remove").unwrap();
        r.change(&info.id, "enable").unwrap();
        assert_eq!(r.models().count(), 1);
    }

    #[test]
    fn only_the_schema_controls_format_compatibility() {
        let mut manifest: Manifest =
            serde_json::from_str(include_str!("../../../docs/example/manifest.json")).unwrap();
        manifest.version = "3.0.0".into();
        manifest.validate().unwrap();
        manifest.schema_version += 1;
        assert!(manifest.validate().unwrap_err().starts_with("UNSUPPORTED:"));
    }

    #[test]
    fn profile_group_requires_a_compatible_primary_in_the_same_package() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/example");
        let mut files = package::load(&root).unwrap();
        let mut manifest: Value = json_file(&files, "manifest.json").unwrap();
        manifest["devices"] = json!(["alternate.json", "device.json"]);
        files.insert(
            "manifest.json".into(),
            serde_json::to_vec(&manifest).unwrap(),
        );
        let mut alternate: Value = json_file(&files, "device.json").unwrap();
        alternate["id"] = json!("alternate");
        alternate["name"] = json!("Alternate");
        alternate["pid"] = json!(42);
        alternate["profileGroup"] = json!("demo");
        files.insert(
            "alternate.json".into(),
            serde_json::to_vec(&alternate).unwrap(),
        );
        let package = Package::parse(&files, true).unwrap();
        assert_ne!(package.models[0].profile.id, package.models[1].profile.id);
        let devices = &package.summary.devices;
        assert_eq!(devices.len(), 2);
        assert!(devices.iter().all(|d| d.group == "demo"));
        assert_eq!(devices[0].name, package.models[1].profile.name);
        assert_eq!(devices[1].name, "Alternate");
        for invalid in [
            json!({"profileGroup":"undefined"}),
            json!({"profileGroup":"alternate"}),
            json!({"slots":2}),
            json!({"usagePage":null}),
            json!({"featureReportId":256}),
        ] {
            let mut copy = alternate.clone();
            copy.as_object_mut()
                .unwrap()
                .extend(invalid.as_object().unwrap().clone());
            files.insert("alternate.json".into(), serde_json::to_vec(&copy).unwrap());
            assert!(Package::parse(&files, true).is_err(), "{invalid}");
        }
    }

    #[test]
    fn empty_registry_has_no_devices() {
        let t = tmp();
        assert_eq!(Registry::open(t.0.clone()).unwrap().models().count(), 0);
    }
    #[test]
    #[ignore = "Set INPUT_HUB_PLUGIN to a plugin folder or ZIP"]
    fn plugin_lifecycle() {
        let src = PathBuf::from(std::env::var_os("INPUT_HUB_PLUGIN").unwrap());
        let t = tmp();
        let base = t.0.join("plugins");
        let mut r = Registry::open(base.clone()).unwrap();
        let info = r.install(&src, false).unwrap();
        let id = info.id;
        let count = info.models.len();
        assert_eq!(r.models().count(), count);
        assert!(count > 0);
        let files = package::load(&src).unwrap();
        let zip = t.0.join("replacement.zip");
        let mut w = zip::ZipWriter::new(fs::File::create(&zip).unwrap());
        for (key, data) in files {
            w.start_file(
                format!("wrapped/{key}"),
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
            w.write_all(&data).unwrap();
        }
        w.finish().unwrap();
        assert!(r.install(&zip, false).is_err());
        r.install(&zip, true).unwrap();
        r.change(&id, "disable").unwrap();
        assert_eq!(r.models().count(), 0);
        let mut r = Registry::open(base.clone()).unwrap();
        assert_eq!(r.models().count(), 0);
        r.change(&id, "enable").unwrap();
        let mut r = Registry::open(base.clone()).unwrap();
        assert_eq!(r.models().count(), count);
        let mut broken = package::load(&zip).unwrap();
        let model: Manifest = json_file(&broken, "manifest.json").unwrap();
        let mut other: Value = json_file(&broken, "manifest.json").unwrap();
        other["id"] = json!(format!("copy-{}", id.chars().take(64).collect::<String>()));
        let original = broken
            .insert("manifest.json".into(), serde_json::to_vec(&other).unwrap())
            .unwrap();
        let conflict = t.0.join("conflict");
        package::write(&conflict, &broken).unwrap();
        assert!(r
            .install(&conflict, false)
            .err()
            .unwrap()
            .contains("conflicts with"));
        broken.insert("manifest.json".into(), original);
        broken.remove(&model.devices[0]);
        let invalid = t.0.join("invalid");
        package::write(&invalid, &broken).unwrap();
        assert!(r.install(&invalid, true).is_err());
        assert_eq!(
            Registry::open(base.clone()).unwrap().models().count(),
            count
        );
        r.change(&id, "remove").unwrap();
        assert_eq!(Registry::open(base).unwrap().models().count(), 0);
        println!(
            "{count} device definitions installed, replaced, reloaded, disabled, enabled, removed"
        );
    }
}
