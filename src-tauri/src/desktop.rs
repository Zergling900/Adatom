//! Keep the workspace alive only when a real, reachable tray exists.
//! Explicit exit always goes through the same save path as the system Quit action.
use crate::instance::show;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Manager, RunEvent, WindowEvent,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

static TRAY: AtomicBool = AtomicBool::new(false);
static LISTENING: AtomicBool = AtomicBool::new(false);
static EXIT: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn ready() {
    LISTENING.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub fn confirm_exit(app: AppHandle) {
    if blocked(&app) {
        return;
    }
    EXIT.store(true, Ordering::SeqCst);
    app.exit(0);
}

fn blocked(app: &AppHandle) -> bool {
    if crate::workspace::pending(&app.state::<crate::Library>()) {
        crate::show_pending(app);
        return true;
    }
    false
}

fn request_exit(app: &AppHandle) {
    if blocked(app) {
        return;
    }
    if LISTENING.load(Ordering::SeqCst)
        && let Some(win) = app.get_webview_window("main")
    {
        show(app);
        // No user data or CLI arguments are evaluated.
        let _ = win.eval("window.dispatchEvent(new Event('desktop-before-quit'))");
        return;
    }
    confirm_exit(app.clone());
}

fn create_tray(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let open = MenuItem::with_id(
        app,
        "desktop-open",
        "打开文献与写作工作台",
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "desktop-quit", "退出 Adatom", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::new()
        .icon(
            app.default_window_icon()
                .ok_or("missing tray icon")?
                .clone(),
        )
        .tooltip("Adatom")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|icon, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                show(icon.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "desktop-open" => show(app),
            "desktop-quit" => request_exit(app),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

// The predefined macOS Quit goes directly to NSApplication. Keep the
// standard file/edit/window menus but route ⌘Q through the save handshake.
#[cfg(target_os = "macos")]
fn install_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{PredefinedMenuItem as Native, Submenu};
    let menu = Menu::default(app.handle())?;
    let quit = MenuItem::with_id(
        app,
        "app-explicit-quit",
        "退出 Adatom",
        true,
        Some("CmdOrCtrl+Q"),
    )?;
    let application = Submenu::with_items(
        app,
        "Adatom",
        true,
        &[
            &Native::about(app, Some("关于 Adatom"), None)?,
            &Native::separator(app)?,
            &Native::services(app, None)?,
            &Native::separator(app)?,
            &Native::hide(app, None)?,
            &Native::hide_others(app, None)?,
            &Native::separator(app)?,
            &quit,
        ],
    )?;
    menu.remove_at(0)?;
    menu.insert(&application, 0)?;
    app.set_menu(menu)?;
    app.on_menu_event(|handle, event| {
        if event.id.as_ref() == "app-explicit-quit" {
            request_exit(handle);
        }
    });
    Ok(())
}

#[tauri::command]
pub async fn ask_exit(reasons: String) -> bool {
    use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult};
    let result = AsyncMessageDialog::new()
        .set_title("退出 Adatom？")
        .set_description(format!(
            "{}\n\n仍要退出吗？",
            reasons.chars().take(700).collect::<String>()
        ))
        .set_buttons(MessageButtons::YesNo)
        .show()
        .await;
    result == MessageDialogResult::Yes
}

pub fn install(app: &tauri::App) {
    if !cfg!(any(windows, target_os = "macos")) || cfg!(feature = "qa-runner") {
        return;
    }
    #[cfg(target_os = "macos")]
    if let Err(e) = install_menu(app) {
        eprintln!("Application menu unavailable: {e}");
    }
    match create_tray(app) {
        Ok(()) => TRAY.store(true, Ordering::SeqCst),
        Err(e) => eprintln!("System tray unavailable: {e}"),
    }
}

pub fn event(app: &AppHandle, event: &RunEvent) {
    if cfg!(feature = "qa-runner") || EXIT.load(Ordering::SeqCst) {
        return;
    }
    match event {
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show(app),
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } if label == "main" => {
            api.prevent_close();
            if TRAY.load(Ordering::SeqCst)
                && app
                    .get_webview_window("main")
                    .is_some_and(|w| w.hide().is_ok())
            {
                return;
            }
            request_exit(app);
        }
        RunEvent::ExitRequested { api, .. } => {
            api.prevent_exit();
            request_exit(app);
        }
        _ => {}
    }
}
