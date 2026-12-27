// 应用级命令：设置 / 窗口 / 轻量模式 / 自启
use crate::lightweight::{self, is_lightweight};
use crate::settings::AppSettings;
use tauri::{AppHandle, Manager};
use tauri_plugin_autostart::ManagerExt;

/// 打开 macOS「系统设置 → 隐私与安全性 → 输入监控」。
/// hid_open 被用户在 TCC 弹窗里拒绝后（open 报错），前端引导用户来此手动勾选。
#[tauri::command]
pub fn open_input_monitoring_settings() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_InputMonitoring")
            .spawn()
            .map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("此功能仅限 macOS".to_string())
}

#[tauri::command]
pub fn get_app_settings(state: tauri::State<'_, crate::settings::SettingsState>) -> AppSettings {
    state.get()
}

#[tauri::command]
pub fn update_app_settings(
    app: AppHandle,
    theme: Option<String>,
    language: Option<String>,
    lightweight_on_close: Option<bool>,
    lightweight_delay_sec: Option<u32>,
    auto_scan_devices: Option<bool>,
    auto_scan_interval_seconds: Option<u32>,
) -> Result<AppSettings, String> {
    let state = app.state::<crate::settings::SettingsState>();
    let mut language_changed = false;
    let updated = state.update(|s| {
        if let Some(v) = theme {
            s.theme = v;
        }
        if let Some(v) = language {
            s.language = v;
            language_changed = true;
        }
        if let Some(v) = lightweight_on_close {
            s.lightweight_on_close = v;
        }
        if let Some(v) = lightweight_delay_sec {
            s.lightweight_delay_sec = v;
        }
        if let Some(v) = auto_scan_devices {
            s.auto_scan_devices = v;
        }
        if let Some(v) = auto_scan_interval_seconds {
            s.auto_scan_interval_seconds = v;
        }
    });
    // 语言变化 → 托盘菜单文案跟随
    if language_changed {
        let _ = crate::tray::sync_tray_menu(&app);
    }
    Ok(updated)
}

// ---- 窗口控制（自定义标题栏；逻辑在 Rust 侧，前端不发窗口 API）----

#[tauri::command]
pub fn ui_minimize(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(lightweight::WINDOW_LABEL)
        .ok_or("no window")?;
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ui_toggle_maximize(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(lightweight::WINDOW_LABEL)
        .ok_or("no window")?;
    if window.is_maximized().map_err(|e| e.to_string())? {
        window.unmaximize().map_err(|e| e.to_string())
    } else {
        window.maximize().map_err(|e| e.to_string())
    }
}

/// 标题栏关闭按钮 → 走统一的 CloseRequested 策略（延迟进轻量 / 退出）
#[tauri::command]
pub fn ui_close(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(lightweight::WINDOW_LABEL)
        .ok_or("no window")?;
    window.close().map_err(|e| e.to_string())
}

// ---- 轻量模式 ----

#[tauri::command]
pub fn enter_lightweight(app: AppHandle) -> Result<(), String> {
    lightweight::enter(&app)
}

#[tauri::command]
pub fn exit_lightweight(app: AppHandle) -> Result<(), String> {
    // 命令路径只切状态，不强制弹窗（与托盘勾选一致）
    lightweight::exit(&app, false)
}

#[tauri::command]
pub fn get_lightweight_state() -> bool {
    is_lightweight()
}

// ---- 开机自启 ----

#[tauri::command]
pub fn get_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let autolaunch = app.autolaunch();
    if enabled {
        autolaunch.enable().map_err(|e| e.to_string())?;
    } else {
        autolaunch.disable().map_err(|e| e.to_string())?;
    }
    let now = autolaunch.is_enabled().unwrap_or(enabled);
    // 与设置、托盘勾选保持一致
    app.state::<crate::settings::SettingsState>()
        .update(|s| s.launch_on_startup = now);
    crate::tray::set_autostart_checked(&app, now);
    Ok(now)
}

// ---- 退出 ----

#[tauri::command]
pub fn quit_app(app: AppHandle) -> Result<(), String> {
    lightweight::quit(&app)
}

#[derive(serde::Serialize)]
pub struct FirmwareLatest {
    pub version: String,
    pub url: String,
}

// Plugin metadata and downloaded JSON are untrusted. Keep program arguments
// separate from URL text, enforce Web schemes and never pass URLs to a shell.
fn web_url(raw: &str) -> Result<tauri::Url, String> {
    if raw.len() > 4096 || raw.chars().any(|c| c.is_control() || c == '"' || c == '\\') {
        return Err("invalid URL characters".into());
    }
    let url = tauri::Url::parse(raw).map_err(|e| e.to_string())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || url.host_str().is_none()
    {
        return Err("expected a web URL without credentials".into());
    }
    Ok(url)
}

// Filter resolved addresses in the resolver used for the connection, so a
// second DNS lookup cannot bypass the localhost/private-network restriction.
fn public_address(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(ip) => {
            let [a, b, _, _] = ip.octets();
            !(a == 0
                || a >= 224
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_private()
                || a == 100 && (64..=127).contains(&b))
        }
        std::net::IpAddr::V6(ip) => ip.to_ipv4_mapped().map_or_else(
            || ip.segments()[0] & 0xe000 == 0x2000,
            |v| public_address(v.into()),
        ),
    }
}

#[tauri::command]
pub async fn firmware_latest(url: String) -> Result<FirmwareLatest, String> {
    use std::{io::Read, net::ToSocketAddrs};
    let url = web_url(&url)?;
    if url.scheme() != "https" {
        return Err("firmware metadata requires HTTPS".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .https_only(true)
            .try_proxy_from_env(false)
            .resolver(|name: &str| {
                let addresses: Vec<_> = name
                    .to_socket_addrs()?
                    .filter(|a| public_address(a.ip()))
                    .collect();
                if addresses.is_empty() {
                    return Err(std::io::Error::other("expected a public firmware server"));
                }
                Ok(addresses)
            })
            .timeout(std::time::Duration::from_secs(10))
            .build();
        let res = agent
            .get(url.as_str())
            .call()
            .map_err(|e| format!("fetch failed: {e}"))?;
        let origin = web_url(res.get_url())?;
        const LIMIT: u64 = 128 * 1024;
        let mut body = Vec::new();
        res.into_reader()
            .take(LIMIT + 1)
            .read_to_end(&mut body)
            .map_err(|e| e.to_string())?;
        if body.len() as u64 > LIMIT {
            return Err("firmware metadata too large".into());
        }
        let v: serde_json::Value =
            serde_json::from_slice(&body).map_err(|e| format!("invalid firmware json: {e}"))?;
        let version = v["version"]
            .as_str()
            .filter(|s| !s.is_empty() && s.len() <= 128)
            .ok_or("missing version")?;
        let download = v["url"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or("missing download URL")?;
        let target = origin.join(download).map_err(|e| e.to_string())?;
        Ok(FirmwareLatest {
            version: version.into(),
            url: web_url(target.as_str())?.into(),
        })
    })
    .await
    .map_err(|e| format!("task failed: {e}"))?
}

#[tauri::command]
pub fn open_url(url: String) -> Result<(), String> {
    let url = web_url(&url)?;
    #[cfg(target_os = "macos")]
    let launcher = "/usr/bin/open";
    #[cfg(target_os = "windows")]
    let launcher = "explorer.exe";
    #[cfg(target_os = "linux")]
    let launcher = "xdg-open";
    std::process::Command::new(launcher)
        .arg(url.as_str())
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn browser_url_rejects_non_web_schemes_and_credentials() {
        for url in [
            "file:///tmp/x",
            "javascript:alert(0)",
            "https://name:password@host/a",
            "https://host/a\n",
            "https://host/\"",
        ] {
            assert!(web_url(url).is_err(), "{url}");
        }
        let url = "https://example.com/path?q=abc&v=2";
        assert_eq!(web_url(url).unwrap().as_str(), url);
    }
    #[test]
    fn firmware_resolver_excludes_non_public_hosts() {
        for ip in [
            "::1",
            "0.0.0.0",
            "::ffff:127.0.0.1",
            "10.1.2.3",
            "127.1.2.3",
            "169.254.169.254",
            "192.168.1.4",
            "fe80::1",
            "fc00::1",
        ] {
            assert!(!public_address(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["1.2.3.4", "2606:4700:4700::1111"] {
            assert!(public_address(ip.parse().unwrap()));
        }
    }
}
