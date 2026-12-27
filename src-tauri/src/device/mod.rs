// Device selection and serial I/O are independent of plugin packet formats.
// A worker owns its handle and runtime for exactly one configuration session.
use self::collections::{Collections, Usage};
pub use self::hid::HidContext;
use crate::{
    plugin::{Model, Plugins, Profile, Protocol, Registry},
    protocol::Runtime,
};
use hidapi::{DeviceInfo, HidDevice};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    sync::{
        atomic::{AtomicU32, Ordering},
        mpsc::{self, Receiver, SyncSender},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager};

mod collections;
mod descriptor;
mod hid;
#[cfg(test)]
mod tests;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    info: Value,
    profile: Profile,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    session_id: u32,
    serial_number: Option<String>,
    profile: Profile,
    status: Value,
}

type Reply = Result<Value, String>;
struct Task {
    operation: String,
    args: Value,
    reply: mpsc::Sender<Reply>,
}

struct Session {
    id: u32,
    plugin: String,
    path: String,
    sender: SyncSender<Task>,
    worker: std::thread::JoinHandle<()>,
}
impl Session {
    fn close(self) {
        // No new tasks are accepted. Drain submitted work before dropping HID.
        drop(self.sender);
        let _ = self.worker.join();
    }
}

#[derive(Default)]
pub struct DeviceState {
    session: Mutex<Option<Session>>,
    generation: AtomicU32,
}
impl DeviceState {
    pub fn active(&self) -> bool {
        self.session.lock().unwrap().is_some()
    }
    pub fn release_plugin(&self, plugin: &str) {
        let mut slot = self.session.lock().unwrap();
        if slot.as_ref().is_some_and(|s| s.plugin == plugin) {
            slot.take().unwrap().close()
        }
    }
    pub fn close(&self, id: Option<u32>) {
        let mut slot = self.session.lock().unwrap();
        if id.is_some() && slot.as_ref().map(|s| s.id) != id {
            return;
        }
        self.generation.fetch_add(1, Ordering::AcqRel);
        if let Some(s) = slot.take() {
            s.close()
        }
    }
}

fn matches(p: &Profile, vid: u16, pid: u16) -> bool {
    p.vid == vid && p.pid == pid
}
fn select<'a>(registry: &'a Registry, vid: u16, pid: u16, name: &str) -> Option<&'a Arc<Model>> {
    let normalized = name.to_lowercase();
    let name_matches = |p: &Profile| {
        p.product_name_match
            .as_ref()
            .is_some_and(|s| normalized.contains(&s.to_lowercase()))
    };
    let possible = registry
        .models()
        .filter(|m| matches(&m.profile, vid, pid))
        .collect::<Vec<_>>();
    if possible.len() == 1 {
        let p = &possible[0].profile;
        // A shared receiver keeps the same VID/PID even when the user has
        // installed just one of its model plugins. Only an explicit product
        // handshake can replace the name check for a configurable device.
        return (!p.configurable
            || !p.products.is_empty()
            || p.product_name_match.is_none()
            || name_matches(p))
        .then_some(possible[0]);
    }
    if !possible.is_empty() {
        let mut names = possible.iter().filter(|m| name_matches(&m.profile));
        if let Some(m) = names.next() {
            if names.next().is_none() {
                return Some(m);
            }
        }
        // Only an explicit read-only product handshake may disambiguate a shared id.
        if possible.iter().all(|m| m.shares_handshake(possible[0])) {
            return Some(possible[0]);
        }
    }
    // A name alone can identify a display-only connection, never authorize I/O.
    registry
        .models()
        .find(|m| !m.profile.configurable && name_matches(&m.profile))
}

fn resolve_product<'a>(
    registry: &'a Registry,
    selected: &'a Model,
    status: &Value,
) -> Result<&'a Model, &'static str> {
    if selected.profile.products.is_empty() {
        return Ok(selected);
    }
    let product = status["product"]
        .as_str()
        .ok_or("Product handshake failed")?;
    let mut models = registry.models().filter(|m| {
        m.profile.products.iter().any(|s| s == product) && selected.shares_handshake(m)
    });
    let matched = models
        .next()
        .ok_or("Unrecognized product from device handshake")?;
    if models.next().is_some() {
        return Err("Ambiguous product from device handshake");
    }
    Ok(matched)
}
// hidapi may enumerate a path once per usage pair. A path, not a serial
// number or a model ID, identifies the interface that a card opens.
fn group_paths<'a, T>(
    rows: impl Iterator<Item = (&'a str, Usage, T)>,
    selected: Option<&str>,
) -> BTreeMap<&'a str, (T, Collections)> {
    let mut paths = BTreeMap::new();
    for (path, usage, row) in rows {
        if path.is_empty() || selected.is_some_and(|wanted| path != wanted) {
            continue;
        }
        let (_, collections) = paths
            .entry(path)
            .or_insert_with(|| (row, Collections::default()));
        collections.usages.insert(usage);
    }
    paths
}

struct Interface<'a> {
    device: &'a DeviceInfo,
    model: &'a Model,
    usage: Usage,
}

// Use the same eligibility rules when a card is displayed and clicked.
// Collect all native pairs first. Read descriptor metadata only for a nested
// collection missing from enumeration, or when the plugin also requires reports.
fn interfaces<'a>(
    hid: &HidContext,
    devices: &'a [DeviceInfo],
    registry: &'a Registry,
    selected: Option<&str>,
) -> Vec<Interface<'a>> {
    let rows = devices
        .iter()
        .filter_map(|d| Some((d.path().to_str().ok()?, (d.usage_page(), d.usage()), d)));
    group_paths(rows, selected)
        .into_values()
        .filter_map(|(d, native)| {
            let name = d.product_string().unwrap_or("");
            let model = select(registry, d.vendor_id(), d.product_id(), name)?;
            let p = &model.profile;
            let usage = native.matching_usage(p).or_else(|| {
                let bytes = descriptor::report_descriptor(hid, d)?;
                let mut all = Collections::parse(&bytes)?;
                all.usages.extend(native.usages);
                all.matching_usage(p)
            })?;
            Some(Interface {
                device: d,
                model,
                usage,
            })
        })
        .collect()
}

fn scan(hid: &HidContext, registry: &Registry) -> Result<Vec<Candidate>, String> {
    if registry.models().next().is_none() {
        return Ok(vec![]);
    }
    let devices = hid.devices()?;
    Ok(interfaces(hid, &devices, registry, None).into_iter().map(|interface| {
        let d = interface.device;
        let (page, usage) = interface.usage;
        Candidate {
            info: json!({
                "path":d.path().to_string_lossy(),"vendorId":d.vendor_id(),"productId":d.product_id(),
                "serialNumber":d.serial_number().unwrap_or("").trim(),"productName":d.product_string().unwrap_or(""),
                "manufacturer":d.manufacturer_string().unwrap_or(""),
                "usagePage":page,"usage":usage,"interfaceNumber":d.interface_number()
            }),
            profile: interface.model.profile.clone(),
        }
    }).collect())
}

#[tauri::command]
pub async fn dev_scan(app: AppHandle) -> Result<Vec<Candidate>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        scan(
            &app.state::<HidContext>(),
            &app.state::<Plugins>().lock().unwrap(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn worker(
    app: AppHandle,
    id: u32,
    protocol: Arc<Protocol>,
    mut dev: HidDevice,
    mut runtime: Runtime,
    queue: Receiver<Task>,
) {
    let program = &protocol.program;
    let mut jobs: Vec<_> = protocol
        .jobs
        .iter()
        .map(|job| {
            let interval = Duration::from_millis(job.interval_ms);
            (Instant::now() + interval, interval, &job.operation)
        })
        .collect();
    let events = program.has_events();
    let emit = |runtime: &mut Runtime| {
        for data in runtime.take_events() {
            let _ = app.emit("device-live", json!({"sessionId":id,"data":data}));
        }
    };
    loop {
        let next = jobs
            .iter()
            .map(|(t, _, _)| t.saturating_duration_since(Instant::now()))
            .min()
            .unwrap_or(Duration::from_secs(3600));
        let wait = if events {
            next.min(Duration::from_millis(30))
        } else {
            next
        };
        match queue.recv_timeout(wait) {
            Ok(task) => {
                let result = program.run(&mut dev, &mut runtime, &task.operation, task.args);
                emit(&mut runtime);
                let _ = task.reply.send(result);
                // Skip missed ticks rather than inserting them between queued commands.
                for (at, interval, _) in &mut jobs {
                    if *at <= Instant::now() {
                        *at = Instant::now() + *interval
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                if !crate::lightweight::device_view_active(&app) {
                    for (at, interval, _) in &mut jobs {
                        *at = Instant::now() + *interval;
                    }
                    continue;
                }
                for (at, interval, op) in &mut jobs {
                    if *at <= Instant::now() {
                        if let Err(message) = program.run(&mut dev, &mut runtime, op, json!({})) {
                            let _ =
                                app.emit("device-error", json!({"sessionId":id,"message":message}));
                            return;
                        }
                        *at = Instant::now() + *interval;
                    }
                }
                if events {
                    let _ = program.poll(&mut dev, &mut runtime);
                }
                emit(&mut runtime);
            }
        }
    }
}

fn connect(
    app: &AppHandle,
    profile_id: String,
    path: String,
    generation: u32,
) -> Result<Connection, String> {
    let plugins = app.state::<Plugins>();
    let registry = plugins.lock().unwrap();
    let hid = app.state::<HidContext>();
    let devices = hid.devices()?;
    let interface = interfaces(&hid, &devices, &registry, Some(&path))
        .into_iter()
        .find(|i| i.model.profile.id == profile_id)
        .ok_or("Selected device is no longer present or no longer matches")?;
    let model = interface.model;
    let program = &model
        .protocol
        .as_ref()
        .ok_or("This connection is display-only")?
        .program;
    let d = interface.device;
    let serial = d.serial_number().map(str::trim).filter(|s| !s.is_empty());
    let mut dev = hid.open(d.path())?;
    #[cfg(target_os = "macos")]
    if let Err(e) = dev.read_timeout(&mut [0; 64], 10) {
        return Err(format!("TCC_INPUT_MONITORING_DENIED: {e}"));
    }
    let mut runtime = Runtime::default();
    if program.has("probe") {
        let result = program.run(&mut dev, &mut runtime, "probe", json!({}))?;
        if matches!(result, Value::Null | Value::Bool(false)) {
            return Err("Selected device did not pass the configuration probe".into());
        }
    }
    let status = if program.has("status") {
        match program.run(&mut dev, &mut runtime, "status", json!({})) {
            Ok(value) if value.is_object() => value,
            Err(e) if !program.has("probe") => return Err(e),
            _ => json!({}),
        }
    } else {
        json!({})
    };
    let resolved = resolve_product(&registry, model, &status)?;
    let protocol = resolved
        .protocol
        .clone()
        .ok_or("This connection is display-only")?;
    let program = &protocol.program;
    let profile = resolved.profile.clone();
    if program.has("initialize") {
        program.run(&mut dev, &mut runtime, "initialize", json!({}))?;
    }
    let state = app.state::<DeviceState>();
    let mut slot = state.session.lock().unwrap();
    if state.generation.load(Ordering::Acquire) != generation
        || !crate::lightweight::device_view_active(app)
    {
        return Err("Connection cancelled".into());
    }
    if slot.is_some() {
        return Err("Device already open".into());
    }
    let (sender, queue) = mpsc::sync_channel(128);
    let handle = app.clone();
    let background =
        std::thread::spawn(move || worker(handle, generation, protocol, dev, runtime, queue));
    *slot = Some(Session {
        id: generation,
        path,
        plugin: profile.plugin_id.clone(),
        sender,
        worker: background,
    });
    Ok(Connection {
        session_id: generation,
        serial_number: serial.map(str::to_owned),
        profile,
        status,
    })
}

#[tauri::command]
pub async fn dev_connect(
    app: AppHandle,
    profile_id: String,
    path: String,
) -> Result<Connection, String> {
    let generation = app
        .state::<DeviceState>()
        .generation
        .fetch_add(1, Ordering::AcqRel)
        + 1;
    tauri::async_runtime::spawn_blocking(move || connect(&app, profile_id, path, generation))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn dev_execute(app: AppHandle, id: u32, operation: String, args: Value) -> Reply {
    let (tx, rx) = mpsc::channel();
    {
        let state = app.state::<DeviceState>();
        let slot = state.session.lock().unwrap();
        let s = slot
            .as_ref()
            .filter(|s| s.id == id)
            .ok_or("Device session closed")?;
        s.sender
            .try_send(Task {
                operation,
                args,
                reply: tx,
            })
            .map_err(|_| "Device busy or closed")?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv().map_err(|_| "Device disconnected".to_owned())?
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn dev_present(app: AppHandle, id: u32) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = app
            .state::<DeviceState>()
            .session
            .lock()
            .unwrap()
            .as_ref()
            .filter(|s| s.id == id)
            .map(|s| s.path.clone());
        let Some(path) = path else { return Ok(false) };
        let found = app
            .state::<HidContext>()
            .devices()?
            .iter()
            .any(|d| d.path().to_string_lossy() == path);
        Ok(found)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn dev_disconnect(app: AppHandle, id: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<DeviceState>().close(Some(id)))
        .await
        .map_err(|e| e.to_string())
}
