// 系统托盘：菜单项状态（轻量模式勾选、开机自启勾选）与应用状态实时同步。
// 用 CheckMenuItem.set_checked 原位更新，而不是 orbitan 的整菜单重建换文案 ——
// 保证「自动进入轻量模式时菜单实时打勾 / 退出时实时取消」双向一致。
use std::sync::Mutex;
use tauri::menu::{CheckMenuItem, Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

/// 托盘勾选项句柄：状态变化时 set_checked 原位更新，保证菜单与应用状态实时一致
#[derive(Default)]
pub struct TrayMenuHandles {
    lightweight: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    autostart: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

pub const TRAY_ID: &str = "main-tray";
/// 托盘专用图标：纯黑字形 + 透明底（macOS template image 由系统自动反色）；
/// 与应用图标 icon.png 分离，避免打包图标覆盖托盘样式
const TRAY_ICON_BYTES: &[u8] = include_bytes!("../icons/tray.png");

struct TrayLabels {
    show: &'static str,
    lightweight: &'static str,
    autostart: &'static str,
    quit: &'static str,
}

fn labels(language: &str) -> TrayLabels {
    if language.starts_with("zh") {
        TrayLabels {
            show: "显示主界面",
            lightweight: "轻量模式（仅后台运行）",
            autostart: "开机自启",
            quit: "退出",
        }
    } else {
        TrayLabels {
            show: "Show Window",
            lightweight: "Lightweight Mode (background only)",
            autostart: "Launch at Login",
            quit: "Quit",
        }
    }
}

#[cfg(target_os = "macos")]
pub fn apply_dock_policy(app: &AppHandle, show_in_dock: bool) {
    use tauri::ActivationPolicy;
    let _ = app.set_activation_policy(if show_in_dock {
        ActivationPolicy::Regular
    } else {
        ActivationPolicy::Accessory
    });
}

/// 按当前应用状态构建/更新托盘菜单（轻量模式、语言、自启状态变化时调用）
pub fn sync_tray_menu(app: &AppHandle) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;

    let language = app.state::<crate::settings::SettingsState>().get().language;
    let l = labels(&language);
    let is_light = crate::lightweight::is_lightweight();
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);

    let show_item =
        MenuItem::with_id(app, "show", l.show, true, None::<&str>).map_err(|e| e.to_string())?;
    let light_item = CheckMenuItem::with_id(
        app,
        "toggle_lightweight",
        l.lightweight,
        true,
        is_light,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let autostart_item = CheckMenuItem::with_id(
        app,
        "toggle_autostart",
        l.autostart,
        true,
        autostart_enabled,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let quit_item =
        MenuItem::with_id(app, "quit", l.quit, true, None::<&str>).map_err(|e| e.to_string())?;

    let menu = Menu::with_items(app, &[&show_item, &light_item, &autostart_item, &quit_item])
        .map_err(|e| e.to_string())?;

    // 保存勾选项句柄供实时 set_checked
    {
        let handles = app.state::<TrayMenuHandles>();
        *handles.lightweight.lock().unwrap() = Some(light_item.clone());
        *handles.autostart.lock().unwrap() = Some(autostart_item.clone());
    }

    match app.tray_by_id(TRAY_ID) {
        Some(tray) => tray.set_menu(Some(menu)).map_err(|e| e.to_string())?,
        None => {
            let icon = tauri::image::Image::from_bytes(TRAY_ICON_BYTES)
                .map_err(|e| format!("failed to load tray icon: {e}"))?;
            let tray = TrayIconBuilder::with_id(TRAY_ID)
                .icon(icon)
                .tooltip("Input Hub")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    // 左键单击：轻量模式唤起窗口 / 常规模式聚焦窗口
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_window(tray.app_handle());
                    }
                })
                .on_menu_event(handle_menu_event)
                .build(app)
                .map_err(|e| e.to_string())?;
            #[cfg(target_os = "macos")]
            {
                let _ = tray.set_icon_as_template(true);
            }
        }
    }
    Ok(())
}

/// 轻量模式状态变化时原位更新勾选项（保证实时双向同步）
pub fn set_lightweight_checked(app: &AppHandle, checked: bool) {
    if let Some(item) = app
        .state::<TrayMenuHandles>()
        .lightweight
        .lock()
        .unwrap()
        .clone()
    {
        let _ = item.set_checked(checked);
    }
}

pub fn show_window(app: &AppHandle) {
    crate::lightweight::show_window(app);
}

fn handle_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    use tauri_plugin_autostart::ManagerExt;
    match event.id().as_ref() {
        "show" => show_window(app),
        "toggle_lightweight" => {
            if crate::lightweight::is_lightweight() {
                // 取消勾选只切状态，不弹窗口；唤起窗口走「显示主界面」/左键/第二实例
                let _ = crate::lightweight::exit(app, false);
            } else {
                let _ = crate::lightweight::enter(app);
            }
        }
        "toggle_autostart" => {
            let enabled = app.autolaunch().is_enabled().unwrap_or(false);
            let result = if enabled {
                app.autolaunch().disable()
            } else {
                app.autolaunch().enable()
            };
            if result.is_ok() {
                let now_enabled = !enabled;
                // 同步持久化到设置，设置面板展示与托盘勾选保持一致
                app.state::<crate::settings::SettingsState>()
                    .update(|s| s.launch_on_startup = now_enabled);
                crate::tray::set_autostart_checked(app, now_enabled);
            }
        }
        "quit" => {
            let _ = crate::lightweight::quit(app);
        }
        _ => {}
    }
}

pub fn set_autostart_checked(app: &AppHandle, checked: bool) {
    if let Some(item) = app
        .state::<TrayMenuHandles>()
        .autostart
        .lock()
        .unwrap()
        .clone()
    {
        let _ = item.set_checked(checked);
    }
}
