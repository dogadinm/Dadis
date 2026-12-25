//! The tray icon. A closed window hides there and the call continues.
use tauri::{
    App, AppHandle, Manager, WebviewWindow, Window, WindowEvent,
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

use crate::{call::Call, memory};

const ID: &str = "dadis";

pub(crate) fn create(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Открыть Dadis", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Выйти из Dadis", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    TrayIconBuilder::with_id(ID)
        .icon(app.default_window_icon().expect("missing app icon").clone())
        .tooltip(tooltip(Call::None))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => restore(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// The close button hides the window, as in other apps for calls. The menu of the icon ends Dadis.
/// A minimized window stays in the taskbar.
pub(crate) fn hide_closed(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        // If Explorer cannot locate the tray icon, nobody could open the window again.
        let visible_tray = window
            .app_handle()
            .tray_by_id(ID)
            .and_then(|tray| tray.rect().ok().flatten());
        if visible_tray.is_some() && window.hide().is_ok() {
            api.prevent_close();
            memory::window_changed(window.app_handle());
        }
    }
}

/// A hidden window cannot show whether the others hear the user, so the icon does.
pub(crate) fn show_call(window: &WebviewWindow, call: Call) {
    let app = window.app_handle();
    if let (Some(tray), Some(icon)) = (app.tray_by_id(ID), app.default_window_icon()) {
        // Without Explorer there is no icon to change.
        let _ = tray.set_icon(Some(with_mark(icon, call)));
        let _ = tray.set_tooltip(Some(tooltip(call)));
    }
}

fn tooltip(call: Call) -> &'static str {
    match call {
        Call::None => "Dadis",
        Call::Muted => "Dadis: вы в звонке, микрофон выключен",
        Call::Open => "Dadis: вы в звонке, микрофон включён",
    }
}

/// Paints a green dot in the corner for an open microphone, and a red one with a bar for a muted
/// one. The bar tells them apart without the colors.
fn with_mark(icon: &Image<'_>, call: Call) -> Image<'static> {
    let (width, height) = (icon.width(), icon.height());
    let mut rgba = icon.rgba().to_vec();
    let color = match call {
        Call::None => return Image::new_owned(rgba, width, height),
        Call::Muted => [0xf0, 0x47, 0x5a, 0xff],
        Call::Open => [0x2f, 0xd0, 0x8f, 0xff],
    };
    // Windows shrinks the icon to about 16 pixels, so the mark is large.
    let radius = width as f32 * 0.27;
    let edge = radius * 1.25;
    for (index, pixel) in rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let index = index as u32;
        let x = (index % width) as f32 + 0.5 - (width as f32 - radius);
        let y = (index / width) as f32 + 0.5 - (height as f32 - radius);
        let distance = x.hypot(y);
        if distance <= radius {
            let bar = call == Call::Muted && x.abs() < radius * 0.6 && y.abs() < radius * 0.2;
            *pixel = if bar { [0xff; 4] } else { color };
        } else if distance <= edge {
            // An empty ring separates the mark from the picture.
            pixel.fill(0);
        }
    }
    Image::new_owned(rgba, width, height)
}

pub(crate) fn restore(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        memory::window_changed(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_icon_tells_an_open_microphone_from_a_muted_one() {
        let icon = Image::new_owned(vec![7; 32 * 32 * 4], 32, 32);
        let pixels = |call| with_mark(&icon, call).rgba().to_vec();
        let [none, muted, open] = [Call::None, Call::Muted, Call::Open].map(pixels);
        assert_eq!(none, icon.rgba());
        // The picture stays in its corner, the mark is in the opposite one.
        assert_eq!((&muted[..4], &open[..4]), (&none[..4], &none[..4]));
        let center = (23 * 32 + 23) * 4;
        assert_eq!(muted[center..][..4], [0xff; 4]);
        assert_ne!(open[center..][..4], [0xff; 4]);
        assert_ne!(open[center..][..4], none[center..][..4]);
    }
}
