// 轻量模式：销毁 UI 窗口、只保留 Rust 后台（托盘）继续运行。
//
// 平台差异：
// - macOS：原生红绿灯（titleBarStyle Overlay + hiddenTitle），进入轻量/隐藏窗口时
//   切换 Accessory 策略，Dock 图标不会出现"运行中但无窗口"的小黑点；
// - Windows/Linux：decorations false + 前端自绘 Windows 11 风格控制键。
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

pub static LIGHTWEIGHT: AtomicBool = AtomicBool::new(false);
pub static EXITING: AtomicBool = AtomicBool::new(false);

pub const WINDOW_LABEL: &str = "main";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Target {
    Background(u32),
    Quit,
}

#[derive(Default)]
struct Requests {
    token: u32,
    pending: Option<Target>,
    delayed: bool,
    draining: bool,
}

impl Requests {
    fn request(&mut self, target: Target) -> Option<u32> {
        if self.draining || self.pending == Some(Target::Quit) {
            return None;
        }
        self.cancel();
        self.pending = Some(target);
        Some(self.token)
    }
    fn cancel(&mut self) {
        self.token = self.token.wrapping_add(1);
        self.delayed = false;
        self.pending = None;
    }
    fn answer(&mut self, token: u32, ok: bool) -> Option<Target> {
        if self.token != token {
            return None;
        }
        let target = self.pending.take()?;
        if ok {
            self.delayed = true;
        }
        Some(target)
    }
    fn device_view_active(&self) -> bool {
        !self.delayed && !self.draining
    }
    fn begin_drain(&mut self, token: u32) -> bool {
        if self.token != token || !self.delayed {
            return false;
        }
        self.delayed = false;
        self.draining = true;
        true
    }
}

#[derive(Default)]
pub struct CloseTimer(Mutex<Requests>);

pub fn is_lightweight() -> bool {
    LIGHTWEIGHT.load(Ordering::Acquire)
}

// Stop device-view jobs as soon as the window hides, including the delay
// before WebView destruction. Reopening during that delay resumes the session.
pub fn device_view_active(app: &AppHandle) -> bool {
    !is_lightweight()
        && app
            .state::<CloseTimer>()
            .0
            .lock()
            .unwrap()
            .device_view_active()
}

fn cancel_close_timer(app: &AppHandle) -> bool {
    let timer = app.state::<CloseTimer>();
    let mut r = timer.0.lock().unwrap();
    if r.draining {
        return false;
    }
    r.cancel();
    true
}

/// 按平台创建主窗口（启动与轻量模式退出共用同一份配置）
pub fn create_main_window(app: &AppHandle) -> Result<(), String> {
    let mut builder =
        tauri::WebviewWindowBuilder::new(app, WINDOW_LABEL, tauri::WebviewUrl::default())
            .title("Input Hub")
            .inner_size(1180.0, 760.0)
            .min_inner_size(960.0, 620.0)
            .resizable(true);

    #[cfg(target_os = "macos")]
    {
        // 原生红绿灯悬浮在内容上，标题隐藏；窗口关闭/最小化行为由系统接管
        builder = builder
            .decorations(true)
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true);
    }

    #[cfg(not(target_os = "macos"))]
    {
        // Windows/Linux：无边框 + 前端自绘 Windows 11 风格控制键
        builder = builder.decorations(false);
    }

    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

/// Keep the main thread free while the frontend flushes debounced edits,
/// pending writes and the per-device profile store. Only the matching token
/// may close this window. Showing a hidden window cancels its timer.
fn request(app: &AppHandle, target: Target) -> Result<(), String> {
    let Some(token) = app.state::<CloseTimer>().0.lock().unwrap().request(target) else {
        return Ok(());
    };
    if app.get_webview_window(WINDOW_LABEL).is_some() {
        if let Err(e) = app.emit("prepare-shutdown", token) {
            cancel_close_timer(app);
            return Err(e.to_string());
        }
    } else {
        ui_shutdown_finish(app.clone(), token, true)?;
    }
    Ok(())
}

pub fn handle_close_request(app: &AppHandle) {
    let settings = app.state::<crate::settings::SettingsState>().get();
    let target = if settings.lightweight_on_close {
        Target::Background(settings.lightweight_delay_sec)
    } else {
        Target::Quit
    };
    if let Err(e) = request(app, target) {
        log::warn!("Failed to request close: {e}");
    }
}

pub fn enter(app: &AppHandle) -> Result<(), String> {
    request(app, Target::Background(0))
}
pub fn quit(app: &AppHandle) -> Result<(), String> {
    request(app, Target::Quit)
}

#[tauri::command]
pub fn ui_shutdown_pending(state: tauri::State<'_, CloseTimer>) -> Option<u32> {
    let request = state.0.lock().unwrap();
    request.pending.map(|_| request.token)
}

#[tauri::command]
pub fn ui_shutdown_finish(app: AppHandle, token: u32, ok: bool) -> Result<(), String> {
    let Some(target) = app
        .state::<CloseTimer>()
        .0
        .lock()
        .unwrap()
        .answer(token, ok)
    else {
        return Ok(());
    };
    if !ok {
        show_window(&app);
        return Ok(());
    }
    let delay = match target {
        Target::Background(n) => n,
        Target::Quit => 0,
    };
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        window.hide().map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    if target != Target::Quit {
        crate::tray::apply_dock_policy(&app, false);
    }
    std::thread::spawn(move || {
        if delay > 0 {
            std::thread::sleep(std::time::Duration::from_secs(delay.into()));
        }
        if !app
            .state::<CloseTimer>()
            .0
            .lock()
            .unwrap()
            .begin_drain(token)
        {
            return;
        }
        app.state::<crate::device::DeviceState>().close(None);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            handle.state::<CloseTimer>().0.lock().unwrap().draining = false;
            match target {
                Target::Background(_) => {
                    if let Err(e) = destroy_window(&handle) {
                        log::warn!("Cannot enter lightweight mode: {e}");
                        show_window(&handle);
                    }
                }
                Target::Quit => {
                    EXITING.store(true, Ordering::Release);
                    handle.exit(0);
                }
            }
        });
    });
    Ok(())
}

fn destroy_window(app: &AppHandle) -> Result<(), String> {
    LIGHTWEIGHT.store(true, Ordering::Release);

    #[cfg(target_os = "macos")]
    crate::tray::apply_dock_policy(app, false);

    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        window.destroy().map_err(|e| e.to_string())?;
    }
    crate::tray::set_lightweight_checked(app, true);
    log::info!("进入轻量模式（UI 窗口已销毁，后台保持运行）");
    Ok(())
}

/// 退出轻量模式。`show` 决定是否重建/唤起窗口：
/// 托盘勾选项只是状态开关，取消勾选不应强制弹出窗口；
/// 「显示主界面」菜单项 / 托盘左键 / 第二实例才带 show=true。
pub fn exit(app: &AppHandle, show: bool) -> Result<(), String> {
    if !cancel_close_timer(app) {
        return Ok(());
    }
    LIGHTWEIGHT.store(false, Ordering::Release);

    if show {
        #[cfg(target_os = "macos")]
        crate::tray::apply_dock_policy(app, true);

        match app.get_webview_window(WINDOW_LABEL) {
            // 延迟计时期间重新打开：窗口还在，直接显示
            Some(window) => {
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            None => create_main_window(app)?,
        }
    }
    crate::tray::set_lightweight_checked(app, false);
    log::info!("退出轻量模式（show={show}）");
    Ok(())
}

/// 托盘左键 / 第二实例唤起：轻量模式则带窗口退出，否则显示并聚焦
pub fn show_window(app: &AppHandle) {
    let _ = exit(app, true);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delayed_close_cannot_destroy_reopened_window() {
        let mut req = Requests::default();
        let old = req.request(Target::Background(5)).unwrap();
        assert!(req.device_view_active());
        req.answer(old, true);
        assert!(!req.device_view_active());
        req.cancel();
        assert!(req.device_view_active());
        assert!(!req.begin_drain(old));
        assert!(req.answer(old, true).is_none());
    }
    #[test]
    fn only_latest_successful_flush_can_drain_once() {
        let mut req = Requests::default();
        let first = req.request(Target::Background(0)).unwrap();
        let quit = req.request(Target::Quit).unwrap();
        assert!(req.answer(first, true).is_none());
        assert!(req.request(Target::Background(0)).is_none());
        req.answer(quit, false);
        assert!(!req.begin_drain(quit));
        let retry = req.request(Target::Quit).unwrap();
        assert_eq!(req.answer(retry, true), Some(Target::Quit));
        assert!(req.begin_drain(retry));
        assert!(!req.begin_drain(retry));
    }
}
