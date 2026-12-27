mod commands;
mod device;
mod lightweight;
mod plugin;
mod profiles_store;
mod protocol;
mod settings;
mod store_commands;
mod tray;

use std::sync::atomic::Ordering;
use tauri::{Manager, RunEvent};
use tauri_plugin_autostart::MacosLauncher;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // 单实例守护（macOS 由系统保证，插件仅支持 Windows/Linux）
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // 第二次启动：唤起已有实例的主窗口
            tray::show_window(app);
        }));
    }

    builder = builder
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_dialog::init())
        .manage(device::DeviceState::default())
        // hidapi 全局上下文只由该常驻线程访问（macOS 的 IOHIDManager 绑定首次初始化
        // 线程的 run loop，线程退出后再次匹配设备会崩溃）：禁止在其它线程创建 HidApi、
        // 枚举或打开设备，一律经 HidContext 投递
        .manage(device::HidContext::start())
        .manage(lightweight::CloseTimer::default())
        .manage(tray::TrayMenuHandles::default())
        .invoke_handler(tauri::generate_handler![
            // 应用设置
            commands::get_app_settings,
            commands::update_app_settings,
            // macOS 输入监控权限引导
            commands::open_input_monitoring_settings,
            // 固件更新（查官方 JSON + 系统浏览器下载）
            commands::firmware_latest,
            commands::open_url,
            // 窗口控制（自定义标题栏）
            commands::ui_minimize,
            commands::ui_toggle_maximize,
            commands::ui_close,
            lightweight::ui_shutdown_pending,
            lightweight::ui_shutdown_finish,
            // 轻量模式
            commands::enter_lightweight,
            commands::exit_lightweight,
            commands::get_lightweight_state,
            // 开机自启
            commands::get_autostart,
            commands::set_autostart,
            commands::quit_app,
            // 设备：扫描 / 连接 / 状态
            device::dev_scan,
            device::dev_connect,
            device::dev_disconnect,
            device::dev_execute,
            device::dev_present,
            plugin::plugin_list,
            plugin::plugin_install,
            plugin::plugin_change,
            plugin::plugin_resources,
            plugin::community::plugin_search,
            plugin::community::plugin_preview,
            plugin::community::plugin_cancel,
            plugin::community::plugin_confirm,
            plugin::community::plugin_check_updates,
            // 配置文件/宏持久化（纯本地，不触设备）
            store_commands::profiles_get_current,
            store_commands::profiles_save_current,
            store_commands::profiles_reset_current,
            store_commands::profiles_list,
            store_commands::profiles_save,
            store_commands::profiles_delete,
            store_commands::profiles_clear_device,
            store_commands::profiles_new,
            store_commands::profiles_export_official,
            store_commands::profiles_download_dir,
            store_commands::macros_list,
            store_commands::macros_save,
        ]);

    builder
        .setup(|app| {
            let handle = app.handle().clone();

            // 设置（含语言，供托盘文案使用）
            let settings = settings::SettingsState::load(&handle);
            app.manage(settings);

            // 配置文件/宏持久化根目录：<app data>/profiles
            if let Ok(dir) = app.path().app_data_dir() {
                let base = dir.join("profiles");
                std::fs::create_dir_all(&base).ok();
                app.manage(profiles_store::ProfilesState::new(base));
            }

            let plugins = plugin::Registry::open(app.path().app_data_dir()?.join("plugins"))
                .map_err(std::io::Error::other)?;
            app.manage(std::sync::Mutex::new(plugins));
            // 主窗口：配置文件中不预置窗口，按平台差异在 Rust 侧创建
            // （macOS 原生红绿灯 Overlay / Windows 无边框自绘控制键）
            lightweight::create_main_window(&handle)
                .map_err(|e| format!("failed to create main window: {e}"))?;

            // 按持久化设置对齐开机自启状态
            {
                use tauri_plugin_autostart::ManagerExt;
                let state = app.state::<settings::SettingsState>();
                let want = state.get().launch_on_startup;
                let autolaunch = handle.autolaunch();
                let current = autolaunch.is_enabled().unwrap_or(false);
                let _ = if want && !current {
                    autolaunch.enable()
                } else if !want && current {
                    autolaunch.disable()
                } else {
                    Ok(())
                };
            }

            // 系统托盘
            tray::sync_tray_menu(&handle).map_err(|e| format!("failed to create tray: {e}"))?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed)
                && window.label() == lightweight::WINDOW_LABEL
            {
                window.state::<device::DeviceState>().close(None);
            }
            // 拦截一切窗口关闭（自定义标题栏关闭键 / Alt+F4 / 任务栏关闭），
            // 由轻量模式策略决定延迟销毁进后台或退出
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                lightweight::handle_close_request(window.app_handle());
                api.prevent_close();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // 轻量模式下窗口已销毁，阻止默认的「所有窗口关闭即退出」
            if let RunEvent::ExitRequested { api, .. } = event {
                if !lightweight::EXITING.load(Ordering::Acquire) {
                    api.prevent_exit();
                    if !lightweight::is_lightweight()
                        && app.get_webview_window(lightweight::WINDOW_LABEL).is_some()
                    {
                        let _ = lightweight::quit(app);
                    }
                }
            }
        });
}
