// 配置文件/宏持久化命令（纯本地存取，不触碰设备）
use crate::profiles_store::{self, ProfilesState, StoredMacro, StoredProfile};
use tauri::Manager;

#[tauri::command]
pub fn profiles_get_current(
    state: tauri::State<ProfilesState>,
    device_key: String,
    slot: String,
) -> Result<Option<StoredProfile>, String> {
    state.inner().current_profile(&device_key, &slot)
}

#[tauri::command]
pub fn profiles_save_current(
    state: tauri::State<ProfilesState>,
    device_key: String,
    slot: String,
    mut profile: StoredProfile,
) -> Result<(), String> {
    profiles_store::touch_updated(&mut profile);
    state.inner().save_current(&device_key, &slot, profile)
}

#[tauri::command]
pub fn profiles_reset_current(
    state: tauri::State<ProfilesState>,
    device_key: String,
) -> Result<(), String> {
    state.inner().reset_current(&device_key)
}

#[tauri::command]
pub fn profiles_list(
    state: tauri::State<ProfilesState>,
    device_key: String,
) -> Result<Vec<StoredProfile>, String> {
    state.inner().list_profiles(&device_key)
}

#[tauri::command]
pub fn profiles_save(
    state: tauri::State<ProfilesState>,
    device_key: String,
    mut profile: StoredProfile,
) -> Result<(), String> {
    profiles_store::touch_updated(&mut profile);
    state.inner().save_profile(&device_key, profile)
}

#[tauri::command]
pub fn profiles_delete(
    state: tauri::State<ProfilesState>,
    device_key: String,
    id: String,
) -> Result<(), String> {
    state.inner().delete_profile(&device_key, &id)
}

/// 清除该设备的全部本地存档（不触设备）
#[tauri::command]
pub fn profiles_clear_device(
    state: tauri::State<ProfilesState>,
    device_key: String,
) -> Result<(), String> {
    state.inner().clear_device(&device_key)
}

#[tauri::command]
pub fn profiles_export_official(dest: String, content: String) -> Result<String, String> {
    serde_json::from_str::<serde_json::Value>(&content)
        .map_err(|e| format!("invalid profile json: {e}"))?;
    std::fs::write(&dest, content.as_bytes()).map_err(|e| format!("write failed: {e}"))?;
    Ok(dest)
}

/// 前端获取导入/导出的默认目录（下载目录）
#[tauri::command]
pub fn profiles_download_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
pub fn macros_list(
    state: tauri::State<ProfilesState>,
    device_key: String,
    slot: u8,
) -> Result<Vec<StoredMacro>, String> {
    state.inner().list_macros(&device_key, slot)
}

#[tauri::command]
pub fn macros_save(
    state: tauri::State<ProfilesState>,
    device_key: String,
    slot: u8,
    macros: Vec<StoredMacro>,
) -> Result<(), String> {
    state.inner().save_macros(&device_key, slot, macros)
}

/// 新建配置文件（生成 uuid + 时间戳）
#[tauri::command]
pub fn profiles_new(name: String, os_mode: u8) -> StoredProfile {
    profiles_store::new_profile(name, os_mode)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn official_export_preserves_plugin_json_and_rejects_invalid_overwrites() {
        let path = std::env::temp_dir().join(format!("hub-{}.device", profiles_store::uuid_v4()));
        let dest = path.to_str().unwrap().to_owned();
        let content = "{\n  \"deviceData\": [4, 5], \"name\": \"配置\"\n}\n";
        assert_eq!(
            profiles_export_official(dest.clone(), content.into()).unwrap(),
            dest
        );
        assert!(profiles_export_official(dest, "{".into()).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), content);
        std::fs::remove_file(path).unwrap();
    }
}
