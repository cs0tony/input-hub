// 配置文件本地持久化（Rust 层，app data 目录 JSON 存储）。
// 每个型号分别使用 profiles.json 保存配置和预设、macros.json 保存各槽宏。
// 只做本地存取，不触碰设备。

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

/// 键位层：os 表 × 层 → 原始表字节
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredKeyLayer {
    /// 系统索引
    pub os: u8,
    /// 层索引
    pub layer: u8,
    /// 原始键位表字节（长度与协议族对应）
    pub data: Vec<u8>,
    /// 初始默认键表尚未获设备确认。已确认的层省略此标记。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unverified: bool,
}

/// 配置文件（一份完整键位 + 设置快照）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredProfile {
    pub id: String,
    pub name: String,
    /// 系统索引（该配置文件内的 OS 模式，仅保存时随 Profile 写回）
    pub os_mode: u8,

    #[serde(default)]
    pub profile_bytes: Vec<u8>,
    /// 键位层集合
    pub layers: Vec<StoredKeyLayer>,

    #[serde(default)]
    pub light: Option<serde_json::Value>,
    /// 灯效模式颜色表。
    #[serde(default)]
    pub led_effect: Option<Vec<u8>>,
    /// 逐键颜色表。
    #[serde(default)]
    pub led_colors: Option<Vec<u8>>,
    #[serde(default)]
    pub trigger_bytes: Option<Vec<u8>>,
    #[serde(default)]
    pub poll_rate_hz: Option<f64>,
    pub updated_ms: u64,
}

/// 宏动作
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredMacroAction {
    /// 0=按下 1=弹起 -1=纯延迟
    pub action: i8,
    /// 0=普通键 1=修饰键 2=鼠标键 3=光标X 4=光标Y 5=滚轮
    pub key_type: u8,
    /// 键值/滚轮/光标量
    pub key: u16,
    /// 该动作前的延迟（毫秒）
    pub delay_ms: u32,
}

/// 宏
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredMacro {
    pub name: String,
    pub actions: Vec<StoredMacroAction>,

    #[serde(default)]
    pub definition_id: Option<u8>,

    #[serde(default)]
    pub slot: Option<u8>,
    /// 设备宏槽的重复次数，在绑定键位时设置。
    #[serde(default)]
    pub repeat: Option<u32>,

    #[serde(default)]
    pub slot_trigger_type: Option<u8>,

    #[serde(default)]
    pub slot_header: Option<Vec<u8>>,
}

/// 同型号的连接共用存档，各板载槽独立保存当前配置。
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceStore {
    /// 仅用槽号作为键，单槽设备使用 "0"。
    #[serde(default)]
    pub current_profiles: BTreeMap<String, StoredProfile>,
    #[serde(default)]
    pub profiles: Vec<StoredProfile>,
}

type MacroStore = BTreeMap<u8, Vec<StoredMacro>>;

fn is_slot(key: &str) -> bool {
    !key.is_empty() && key.bytes().all(|b| b.is_ascii_digit())
}

pub struct ProfilesState {
    base: PathBuf,
    lock: Mutex<()>,
}

impl ProfilesState {
    pub fn new(base: PathBuf) -> Self {
        Self {
            base,
            lock: Mutex::new(()),
        }
    }

    fn device_dir(&self, device_key: &str) -> PathBuf {
        // Preserve every byte even on case-insensitive filesystems. A qualified
        // device key may exceed one filesystem component after encoding.
        let (plugin, model) = device_key.split_once(':').unwrap_or(("", device_key));
        let encode = |s: &str| {
            format!(
                "x{}",
                s.bytes().map(|b| format!("{b:02x}")).collect::<String>()
            )
        };
        self.base.join(encode(plugin)).join(encode(model))
    }

    fn store_path(&self, device_key: &str, file: &str) -> PathBuf {
        self.device_dir(device_key).join(file)
    }

    // 仅首次使用（文件不存在）视为空存档。读取或解析失败时中止整个读改写流程，
    // 防止任一项的保存把其他槽位、预设或宏覆盖成空值。
    fn load_store(&self, device_key: &str) -> Result<DeviceStore, String> {
        self.read_json(device_key, "profiles.json")
    }

    fn read_json<T: serde::de::DeserializeOwned + Default>(
        &self,
        device_key: &str,
        file: &str,
    ) -> Result<T, String> {
        let path = self.store_path(device_key, file);
        match fs::read(&path) {
            Ok(bytes) => {
                // Serde 也接受按字段顺序排列的数组。存档必须是对象，避免把 [] 当作空存档。
                if bytes.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
                    return Err(format!("invalid {}: expected an object", path.display()));
                }
                serde_json::from_slice(&bytes)
                    .map_err(|e| format!("invalid {}: {e}", path.display()))
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(T::default()),
            Err(e) => Err(format!("cannot read {}: {e}", path.display())),
        }
    }

    fn write_json(
        &self,
        device_key: &str,
        file: &str,
        store: &impl Serialize,
    ) -> Result<(), String> {
        let dir = self.device_dir(device_key);
        fs::create_dir_all(&dir).map_err(|e| format!("create dir failed: {e}"))?;
        let path = self.store_path(device_key, file);
        let tmp = path.with_extension("json.tmp");
        let json = serde_json::to_vec_pretty(store).map_err(|e| e.to_string())?;
        fs::write(&tmp, &json).map_err(|e| format!("write failed: {e}"))?;
        fs::rename(&tmp, &path).map_err(|e| format!("rename failed: {e}"))
    }

    /// 在同一把锁下更新存档的一个部分，最后用同目录的临时文件原子替换。
    fn update_store<T>(
        &self,
        device_key: &str,
        update: impl FnOnce(&mut DeviceStore) -> T,
    ) -> Result<T, String> {
        let _g = self.lock.lock().map_err(|e| e.to_string())?;
        let mut store = self.load_store(device_key)?;
        let result = update(&mut store);
        self.write_json(device_key, "profiles.json", &store)?;
        Ok(result)
    }

    pub fn current_profile(
        &self,
        device_key: &str,
        slot: &str,
    ) -> Result<Option<StoredProfile>, String> {
        let mut store = self.load_store(device_key)?;
        Ok(store.current_profiles.remove(slot))
    }

    pub fn save_current(
        &self,
        device_key: &str,
        slot: &str,
        profile: StoredProfile,
    ) -> Result<(), String> {
        if !is_slot(slot) {
            return Err("Invalid profile slot".into());
        }
        self.update_store(device_key, |store| {
            store.current_profiles.insert(slot.to_owned(), profile);
        })
    }

    /// 恢复出厂后重置同型号各个槽的当前配置，保留预设与宏。
    pub fn reset_current(&self, device_key: &str) -> Result<(), String> {
        self.update_store(device_key, |store| store.current_profiles.clear())
    }

    pub fn list_profiles(&self, device_key: &str) -> Result<Vec<StoredProfile>, String> {
        Ok(self.load_store(device_key)?.profiles)
    }

    pub fn save_profile(&self, device_key: &str, profile: StoredProfile) -> Result<(), String> {
        self.update_store(device_key, |store| {
            if let Some(existing) = store.profiles.iter_mut().find(|p| p.id == profile.id) {
                *existing = profile;
            } else {
                store.profiles.push(profile);
            }
        })
    }

    pub fn delete_profile(&self, device_key: &str, id: &str) -> Result<(), String> {
        self.update_store(device_key, |store| store.profiles.retain(|p| p.id != id))
    }

    /// 清除该设备的全部本地存档（删除整个设备目录；目录不存在视为已清除）。
    /// 仅删本地文件，绝不触碰设备——设备端数据由「恢复出厂设置」负责。
    pub fn clear_device(&self, device_key: &str) -> Result<(), String> {
        let _g = self.lock.lock().map_err(|e| e.to_string())?;
        match fs::remove_dir_all(self.device_dir(device_key)) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("remove dir failed: {e}")),
        }
    }

    pub fn list_macros(&self, device_key: &str, slot: u8) -> Result<Vec<StoredMacro>, String> {
        let mut banks: MacroStore = self.read_json(device_key, "macros.json")?;
        Ok(banks.remove(&slot).unwrap_or_default())
    }

    pub fn save_macros(
        &self,
        device_key: &str,
        slot: u8,
        macros: Vec<StoredMacro>,
    ) -> Result<(), String> {
        let _g = self.lock.lock().map_err(|e| e.to_string())?;
        let mut banks: MacroStore = self.read_json(device_key, "macros.json")?;
        banks.insert(slot, macros);
        self.write_json(device_key, "macros.json", &banks)
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 无依赖 uuid v4（随机版本位 + 122 位随机）
pub fn uuid_v4() -> String {
    let mut b = [0u8; 16];
    if std::fs::File::open("/dev/urandom")
        .and_then(|mut f| {
            use std::io::Read;
            f.read_exact(&mut b)
        })
        .is_err()
    {
        // 兜底：时间 + 地址熵（不应走到）
        let t = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        b.copy_from_slice(&t.to_le_bytes()[..16]);
    }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

pub fn new_profile(name: String, os_mode: u8) -> StoredProfile {
    StoredProfile {
        id: uuid_v4(),
        name,
        os_mode,
        profile_bytes: vec![],
        layers: vec![],
        light: None,
        led_effect: None,
        led_colors: None,
        trigger_bytes: None,
        poll_rate_hz: None,
        updated_ms: now_ms(),
    }
}

pub fn touch_updated(p: &mut StoredProfile) {
    p.updated_ms = now_ms();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_store(test: impl FnOnce(&ProfilesState)) {
        let dir = std::env::temp_dir().join(format!("hub-profiles-{}", uuid_v4()));
        fs::create_dir(&dir).unwrap();
        test(&ProfilesState::new(dir.clone()));
        fs::remove_dir_all(dir).unwrap();
    }

    fn current(value: u8) -> StoredProfile {
        let mut profile = new_profile("Current".into(), 0);
        profile.id = "__current__".into();
        profile.profile_bytes = vec![value];
        profile
    }

    #[test]
    fn unverified_layer_flag_is_optional_and_round_trips() {
        let mut layer: StoredKeyLayer =
            serde_json::from_str(r#"{"os":0,"layer":0,"data":[4]}"#).unwrap();
        assert!(!layer.unverified);
        assert!(serde_json::to_value(&layer)
            .unwrap()
            .get("unverified")
            .is_none());
        layer.unverified = true;
        let json = serde_json::to_value(&layer).unwrap();
        assert_eq!(json["unverified"], true);
        assert!(
            serde_json::from_value::<StoredKeyLayer>(json)
                .unwrap()
                .unverified
        );
    }

    #[test]
    fn saving_and_resetting_slots_preserves_presets_and_macros() {
        with_store(|state| {
            let key = "test:board";
            let preset = new_profile("Preset".into(), 1);
            let macro_def = serde_json::from_str(
                r#"{"name":"Macro","actions":[],"slot":2,"repeat":3,"slotTriggerType":1,"slotHeader":[4,5]}"#,
            )
            .unwrap();
            state.save_profile(key, preset.clone()).unwrap();
            let path = state.store_path(key, "profiles.json");
            let before = fs::read(&path).unwrap();
            state.save_macros(key, 1, vec![macro_def]).unwrap();
            state.save_macros(key, 0, vec![]).unwrap();
            assert_eq!(fs::read(&path).unwrap(), before);
            assert!(state.list_macros(key, 0).unwrap().is_empty());
            state.save_current(key, "0", current(7)).unwrap();
            state.save_current(key, "1", current(8)).unwrap();
            state.reset_current(key).unwrap();

            let store = state.load_store(key).unwrap();
            assert!(store.current_profiles.is_empty());
            assert_eq!(store.profiles.len(), 1);
            assert_eq!(store.profiles[0].id, preset.id);
            assert!(!fs::read_to_string(path).unwrap().contains("macros"));
            let macros = state.list_macros(key, 1).unwrap();
            assert_eq!(macros.len(), 1);
            assert_eq!(macros[0].name, "Macro");
            assert_eq!(macros[0].slot, Some(2));
            assert_eq!(macros[0].repeat, Some(3));
            assert_eq!(macros[0].slot_trigger_type, Some(1));
            assert_eq!(macros[0].slot_header.as_deref(), Some(&[4, 5][..]));
        });
    }

    #[test]
    fn separate_identifiers_cannot_alias_one_another() {
        with_store(|state| {
            let keys = [
                "a.b:Device",
                "a_b:Device",
                "a.b:device",
                "a:b_Device",
                "a_b:device",
            ];
            for (i, key) in keys.iter().enumerate() {
                state.save_current(key, "0", current(i as u8)).unwrap();
            }
            for (i, key) in keys.iter().enumerate() {
                assert_eq!(
                    state
                        .current_profile(key, "0")
                        .unwrap()
                        .unwrap()
                        .profile_bytes,
                    vec![i as u8]
                );
            }
        });
    }

    #[test]
    fn current_is_independent_per_model_and_slot() {
        with_store(|state| {
            assert!(state.current_profile("A", "0").unwrap().is_none());
            state.save_current("A", "0", current(1)).unwrap();
            state.save_current("A", "1", current(2)).unwrap();
            state.save_current("B", "0", current(3)).unwrap();
            state.save_current("A", "0", current(4)).unwrap();
            assert!(state.save_current("A", "serial:0", current(5)).is_err());
            assert!(state.list_profiles("A").unwrap().is_empty());
            let preset = new_profile("Preset".into(), 0);
            state.save_profile("A", preset.clone()).unwrap();
            state.delete_profile("A", &preset.id).unwrap();
            state.save_macros("A", 0, vec![]).unwrap();

            let read = |key, slot| {
                state
                    .current_profile(key, slot)
                    .unwrap()
                    .unwrap()
                    .profile_bytes
            };
            assert_eq!(read("A", "0"), [4]);
            assert_eq!(read("A", "1"), [2]);
            state.clear_device("A").unwrap();
            assert!(state.current_profile("A", "1").unwrap().is_none());
            assert_eq!(read("B", "0"), [3]);
        });
    }

    #[test]
    fn clear_device_only_removes_the_selected_model() {
        with_store(|state| {
            for key in ["test:board", "test:receiver", "other:board"] {
                state.save_current(key, "0", current(1)).unwrap();
                state
                    .save_profile(key, new_profile("Preset".into(), 0))
                    .unwrap();
            }
            state.clear_device("test:board").unwrap();
            state.clear_device("test:board").unwrap();
            assert!(!state.device_dir("test:board").exists());
            for key in ["test:receiver", "other:board"] {
                assert!(state.current_profile(key, "0").unwrap().is_some());
                assert_eq!(state.list_profiles(key).unwrap().len(), 1);
            }
        });
    }

    #[test]
    fn saving_only_writes_model_storage_fields() {
        with_store(|state| {
            let key = "test:board";
            let path = state.store_path(key, "profiles.json");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(
                &path,
                r#"{"other":1,"profiles":[],"macros":[],"currentProfiles":{}}"#,
            )
            .unwrap();
            state.save_current(key, "0", current(7)).unwrap();
            let saved: serde_json::Value =
                serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            assert!(saved.get("other").is_none());
            assert_eq!(saved["currentProfiles"]["0"]["profileBytes"][0], 7);
        });
    }

    #[test]
    fn corrupt_or_unreadable_store_is_never_treated_as_missing() {
        with_store(|state| {
            let path = state.store_path("A", "profiles.json");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            for bad in ["{", "[]", r#"{"currentProfiles":{"0":null}}"#] {
                fs::write(&path, bad).unwrap();
                assert!(state.current_profile("A", "0").is_err());
                assert!(state.list_profiles("A").is_err());
                assert!(state.save_current("A", "0", current(1)).is_err());
                assert!(state.reset_current("A").is_err());
                assert!(state.save_profile("A", new_profile("P".into(), 0)).is_err());
                assert!(state.delete_profile("A", "p").is_err());
                state.save_macros("A", 0, vec![]).unwrap();
                assert_eq!(fs::read_to_string(&path).unwrap(), bad);
            }
            fs::remove_file(&path).unwrap();
            fs::create_dir(&path).unwrap();
            assert!(state.current_profile("A", "0").is_err());
            assert!(state.save_current("A", "0", current(2)).is_err());
        });
    }

    #[test]
    fn corrupt_macro_cache_cannot_be_overwritten_by_profiles_or_macro_edits() {
        with_store(|state| {
            let path = state.store_path("test:board", "macros.json");
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "{").unwrap();
            state.save_current("test:board", "0", current(1)).unwrap();
            assert!(state.list_macros("test:board", 0).is_err());
            assert!(state.save_macros("test:board", 1, vec![]).is_err());
            assert_eq!(fs::read_to_string(path).unwrap(), "{");
        });
    }

    #[test]
    fn failed_temporary_write_keeps_previous_current() {
        with_store(|state| {
            state.save_current("A", "0", current(1)).unwrap();
            fs::create_dir(state.store_path("A", "profiles.json.tmp")).unwrap();
            assert!(state.save_current("A", "0", current(2)).is_err());
            assert_eq!(
                state
                    .current_profile("A", "0")
                    .unwrap()
                    .unwrap()
                    .profile_bytes,
                [1]
            );
        });
    }
}
