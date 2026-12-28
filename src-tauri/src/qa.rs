//! Optional macOS test harness. Restricted by the caller to a synthetic,
//! isolated QA restart run. Captures this app's WebView only.
use crate::{Reply, background};
use anyhow::Context;
use block2::RcBlock;
use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
use objc2_foundation::{NSDictionary, NSError};
use objc2_web_kit::WKWebView;
use std::{path::PathBuf, sync::mpsc, time::Duration};
use tauri::Manager;

pub async fn snapshot(app: &tauri::AppHandle, name: &str) -> Reply<()> {
    let window = app.get_webview_window("main").ok_or("no main window")?;
    if name == "small" || name == "normal" {
        let (w, h) = if name == "small" {
            (920, 625)
        } else {
            (1360, 850)
        };
        return window
            .set_size(tauri::LogicalSize::new(w, h))
            .map_err(|e| e.to_string());
    }
    if !matches!(
        name,
        "shelf"
            | "library-return"
            | "library-narrow"
            | "library-chat"
            | "library-chat-small"
            | "themes"
            | "writing-palette"
            | "fonts"
            | "plugins"
            | "theme-plugin"
            | "reading-sheet"
            | "dark-shelf"
            | "dark-editor"
            | "dark-project"
            | "citation-audit"
            | "reminders"
            | "sync-tip"
            | "comments"
            | "narrow-preview"
            | "hits"
            | "editor"
            | "project"
            | "project-access"
            | "file-menu"
            | "file-delete"
            | "selection"
            | "chat"
            | "revision"
            | "review-small"
            | "dataset"
            | "workbook"
            | "project-small"
            | "chapters"
            | "reader"
            | "translation"
            | "project-translation"
            | "narrow"
            | "intent"
            | "ai"
            | "chat-history"
            | "native-list"
            | "native-chat"
            | "native-recent"
            | "desktop-list"
            | "desktop-chat"
            | "personal-sync"
            | "temporary-chat"
            | "notes"
            | "discovery"
            | "evidence"
            | "health"
            | "backup"
    ) {
        return Err("invalid QA shot name".into());
    }
    let path = PathBuf::from(std::env::var_os("ADATOM_TEST_HOME").ok_or("no QA profile")?)
        .join(format!("{name}.png"));
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |v| {
            // SAFETY: Tauri exposes its live WKWebView on the Cocoa main thread.
            // WebKit owns the callback image for this callback's entire duration.
            unsafe {
                let web = &*v.inner().cast::<WKWebView>();
                let cb = RcBlock::new(move |img: *mut NSImage, _error: *mut NSError| {
                    let bytes = img
                        .as_ref()
                        .and_then(|img| img.TIFFRepresentation())
                        .and_then(|data| NSBitmapImageRep::imageRepWithData(&data))
                        .and_then(|r| {
                            r.representationUsingType_properties(
                                NSBitmapImageFileType::PNG,
                                &NSDictionary::new(),
                            )
                        })
                        .map(|d| d.to_vec());
                    let _ = tx.send(bytes);
                });
                web.takeSnapshotWithConfiguration_completionHandler(None, &cb);
            }
        })
        .map_err(|e| e.to_string())?;
    background(move || {
        let png = rx
            .recv_timeout(Duration::from_secs(12))?
            .context("snapshot failed")?;
        std::fs::write(path, png)?;
        Ok(())
    })
    .await
}
