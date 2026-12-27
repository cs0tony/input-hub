// 应用设置（Rust 侧持久化到 app_data_dir/settings.json）
// 前端不落盘，所有持久化收敛到这里，保证轻量模式（窗口销毁）后配置仍在。
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

const AUTO_SCAN_INTERVAL_MIN_SECONDS: u32 = 3;
const AUTO_SCAN_INTERVAL_MAX_SECONDS: u32 = 300;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    /// "dark" | "light" | "system"，默认暗色
    pub theme: String,
    /// "zh-CN" | "en"
    pub language: String,
    /// 关闭窗口后自动进入轻量模式
    pub lightweight_on_close: bool,
    /// 自动进入轻量模式的延迟秒数
    pub lightweight_delay_sec: u32,
    /// 开机自启（与 autostart 插件状态保持一致）
    pub launch_on_startup: bool,
    /// 首页定时扫描设备，默认关闭；进入首页仍扫描一次
    pub auto_scan_devices: bool,
    /// 定时扫描间隔秒数
    pub auto_scan_interval_seconds: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "dark".to_string(),
            language: "zh-CN".to_string(),
            lightweight_on_close: true,
            lightweight_delay_sec: 10,
            launch_on_startup: false,
            auto_scan_devices: false,
            auto_scan_interval_seconds: 5,
        }
    }
}

impl AppSettings {
    fn normalize(&mut self) {
        self.auto_scan_interval_seconds = self.auto_scan_interval_seconds.clamp(
            AUTO_SCAN_INTERVAL_MIN_SECONDS,
            AUTO_SCAN_INTERVAL_MAX_SECONDS,
        );
    }
}

pub struct SettingsState {
    inner: Mutex<AppSettings>,
    path: PathBuf,
}

impl SettingsState {
    pub fn load(app: &tauri::AppHandle) -> Self {
        use tauri::Manager;
        let dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("settings.json");
        let mut inner: AppSettings = fs::read(&path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        inner.normalize();
        Self {
            inner: Mutex::new(inner),
            path,
        }
    }

    pub fn get(&self) -> AppSettings {
        self.inner.lock().unwrap().clone()
    }

    pub fn update(&self, f: impl FnOnce(&mut AppSettings)) -> AppSettings {
        let mut guard = self.inner.lock().unwrap();
        f(&mut guard);
        guard.normalize();
        if let Ok(bytes) = serde_json::to_vec_pretty(&*guard) {
            let _ = fs::write(&self.path, bytes);
        }
        guard.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_scan_settings_default_to_manual_with_valid_interval() {
        let settings: AppSettings = serde_json::from_str(r#"{"theme":"light"}"#).unwrap();
        assert!(!settings.auto_scan_devices);
        assert_eq!(settings.auto_scan_interval_seconds, 5);
    }

    #[test]
    fn auto_scan_interval_is_bounded() {
        let mut settings = AppSettings {
            auto_scan_interval_seconds: 0,
            ..AppSettings::default()
        };
        settings.normalize();
        assert_eq!(
            settings.auto_scan_interval_seconds,
            AUTO_SCAN_INTERVAL_MIN_SECONDS
        );
        settings.auto_scan_interval_seconds = u32::MAX;
        settings.normalize();
        assert_eq!(
            settings.auto_scan_interval_seconds,
            AUTO_SCAN_INTERVAL_MAX_SECONDS
        );
    }
}
