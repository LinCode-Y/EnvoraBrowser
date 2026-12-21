#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use anyhow::{anyhow, bail, ensure, Context, Result};
use serde_json::{json, Value as V};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    os::windows::{fs::OpenOptionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
mod api;
mod browser;
mod codec;
mod profile;
mod resources;
mod settings;
mod store;
mod sync;
#[cfg(test)]
mod tests;
mod updates;
mod workspace;

const VERSION: &str = env!("CARGO_PKG_VERSION");
fn s(v: &V) -> &str {
    v.as_str().unwrap_or_default()
}
fn num(v: &V) -> i64 {
    v.as_i64().or_else(|| s(v).parse().ok()).unwrap_or_default()
}
fn arr(v: &V) -> &[V] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn merge(v: &mut V, other: V) {
    if let V::Object(patch) = other {
        if !v.is_object() {
            *v = json!({})
        }
        v.as_object_mut().unwrap().extend(patch)
    }
}
fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn read(p: &Path) -> Result<V> {
    Ok(serde_json::from_str(
        fs::read_to_string(p)?.trim_start_matches('\u{feff}'),
    )?)
}
fn write(p: &Path, v: &V) -> Result<()> {
    let parent = p.parent().context("无效路径")?;
    fs::create_dir_all(parent)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer(&mut tmp, v)?;
    tmp.as_file().sync_all()?;
    tmp.persist(p)?;
    Ok(())
}
fn remove_child(parent: &Path, path: &Path) -> Result<()> {
    ensure!(
        path.parent() == Some(parent)
            && !path.is_symlink()
            && path.canonicalize()?.parent() == Some(parent.canonicalize()?.as_path()),
        "目录不在管理范围内"
    );
    fs::remove_dir_all(path)?;
    Ok(())
}
fn hidden(file: &str) -> Command {
    let mut c = Command::new(file);
    c.creation_flags(0x08000000);
    c
}
fn lock_instance(base: &Path) -> Result<fs::File> {
    let dir = base.join("instance-lock");
    fs::create_dir_all(&dir)?;
    Ok(fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(0)
        .open(dir.join("lockfile"))
        .context("当前工作区已被占用，请先从托盘退出正在运行的 Envora 1.2。")?)
}
struct ManagerState {
    _lock: fs::File,
    base: PathBuf,
    root: PathBuf,
    resources: PathBuf,
    db: Mutex<store::Store>,
    live: Mutex<HashMap<String, V>>,
    sync: Mutex<V>,
    install: Mutex<()>,
    settings: Mutex<V>,
    api: Mutex<api::Endpoint>,
    update: Mutex<updates::Update>,
    quitting: AtomicBool,
}
impl ManagerState {
    fn profiles(&self) -> PathBuf {
        self.root
            .join("runtime_profiles")
            .join("generated")
            .join("workspace-local")
    }
    fn new(base: PathBuf, resources: PathBuf) -> Result<Self> {
        let resources = dunce::simplified(&resources).to_owned();
        let lock = lock_instance(&base)?;
        let (root, previous) = settings::resolve(&base)?;
        ensure!(
            !base.join("initialized.json").try_exists()?
                || root
                    .join("local-environments/workspace.sqlite")
                    .try_exists()?,
            "工作区数据库缺失，请先恢复数据"
        );
        let db = store::Store::open(&root, previous)?;
        let settings = Mutex::new(settings::preferences(&root)?);
        Ok(Self {
            _lock: lock,
            base,
            root,
            resources,
            db: Mutex::new(db),
            live: Mutex::default(),
            sync: Mutex::new(json!({"active":false,"followerIds":[]})),
            install: Mutex::default(),
            settings,
            api: Mutex::default(),
            update: Mutex::default(),
            quitting: AtomicBool::new(false),
        })
    }
}
fn show(win: &WebviewWindow) {
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}
fn window(app: &AppHandle, panel: bool) -> Result<WebviewWindow> {
    let label = if panel { "sync" } else { "main" };
    if let Some(win) = app.get_webview_window(label) {
        show(&win);
        return Ok(win);
    }
    let screen = app.primary_monitor()?.context("未找到主屏幕")?;
    let area = screen
        .work_area()
        .size
        .to_logical::<f64>(screen.scale_factor());
    let (w, h, minw, minh) = if panel {
        (480., 700., 460., 500.)
    } else {
        (1500., 1000., 1120., 700.)
    };
    let url = if panel {
        "index.html?window=sync"
    } else {
        "index.html"
    };
    let state = app.state::<ManagerState>();
    let dark = state.settings.lock().unwrap()["uiPreferences"]["envora.theme"] == "dark";
    let builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .title(if panel {
            "Envora · 窗口同步"
        } else {
            "Envora"
        })
        .decorations(false)
        .center()
        .inner_size(area.width.min(w), area.height.min(h))
        .min_inner_size(area.width.min(minw), area.height.min(minh))
        .background_color(if dark {
            tauri::window::Color(16, 20, 29, 255)
        } else {
            tauri::window::Color(239, 246, 255, 255)
        })
        .always_on_top(panel)
        .maximizable(!panel)
        .additional_browser_args("--disk-cache-size=16777216")
        .on_navigation(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("tauri.localhost")
                && matches!(url.path(), "/" | "/index.html")
        })
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
    #[cfg(feature = "smoke")]
    let builder = builder
        .visible(false)
        .data_directory(state.base.join("webview-test"))
        .initialization_script(include_str!("../../tests/smoke.js"));
    Ok(builder.build()?)
}
fn tray_menu(app: &AppHandle, en: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(
        app,
        "show",
        if en { "Show Envora" } else { "显示界面" },
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(
        app,
        "exit",
        if en { "Quit Envora" } else { "退出软件" },
        true,
        None::<&str>,
    )?;
    Menu::with_items(app, &[&open, &PredefinedMenuItem::separator(app)?, &quit])
}
fn quit(app: AppHandle) {
    let state = app.state::<ManagerState>();
    if state.quitting.swap(true, Ordering::SeqCst) {
        return;
    }
    thread::spawn(move || {
        let state = app.state::<ManagerState>();
        let ids = state
            .live
            .lock()
            .unwrap()
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        for id in ids {
            if let Err(e) = browser::close(&app, &state, &id) {
                state.quitting.store(false, Ordering::SeqCst);
                message(&format!("环境关闭失败：{e}"));
                return;
            }
        }
        app.exit(0);
    });
}
fn message(text: &str) {
    #[cfg(not(feature = "smoke"))]
    rfd::MessageDialog::new()
        .set_title("Envora")
        .set_description(text)
        .set_level(rfd::MessageLevel::Error)
        .show();
    #[cfg(feature = "smoke")]
    eprintln!("{text}");
}
fn route(app: &AppHandle, ch: &str, args: &[V]) -> Result<V> {
    let st = app.state::<ManagerState>();
    let p = args.first().unwrap_or(&V::Null);
    let id = s(p);
    ensure!(!st.quitting.load(Ordering::SeqCst), "正在退出软件");
    match ch {
        "app:version" => Ok(json!(VERSION)),
        "app-update:state"
        | "app-update:check"
        | "app-update:download"
        | "app-update:cancel"
        | "app-update:install" => updates::call(app, &st, ch),
        "window:set-maximizable" => {
            let w = app.get_webview_window("main").context("窗口未创建")?;
            if p != true && w.is_maximized()? {
                w.unmaximize()?
            }
            w.set_maximizable(p == true)?;
            w.emit("caption", ())?;
            Ok(json!(w.is_maximizable()?))
        }
        "environments:runtime" => {
            let visible = app.get_webview_window("main").is_some_and(|w| {
                w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(true)
            });
            let rows = if visible {
                st.live.lock().unwrap().values().map(|v|json!({"id":v["id"],"status":v["status"],"automationPort":v["automationPort"],"network":v["network"],"lastOpenedAt":v["lastOpenedAt"]})).collect::<Vec<_>>()
            } else {
                vec![]
            };
            Ok(json!({"visible":visible,"rows":rows}))
        }
        "environment:create" => browser::create(&st, p),
        "environment:duplicate" => browser::duplicate(&st, id),
        "environment:open" => browser::open(app, &st, id, args.get(1) == Some(&V::Bool(true))),
        "environment:close" => browser::close(app, &st, id),
        "environment:focus-window" => sync::focus(&st, id),
        "environment:cached-cookies" => browser::cached(&st, id),
        "kernels:list" | "kernels:download" => browser::kernels(&st, ch == "kernels:download"),
        "proxy:check" => browser::lookup(&st, p),
        "environment:clear-cache" => settings::cache(&st, Some(id), true),
        "extensions:bindings" => workspace::call(&st, ch, p),
        _ if ch.starts_with("extensions:") || ch.starts_with("environment:batch-") => {
            resources::call(&st, ch, p)
        }
        _ if ch.starts_with("software:") => settings::call(app, &st, ch, p),
        _ if ch.starts_with("api:") => api::call(app, &st, ch, p),
        _ if ch.starts_with("window-sync:") || ch == "windows:arrange" => {
            sync::call(app, &st, ch, p)
        }
        _ => {
            let targets = match ch {
                "environment:remove" => vec![id.to_string()],
                "environment:remove-many" => arr(p).iter().map(|v| s(v).to_owned()).collect(),
                "environment:update-proxy" => vec![s(&p["id"]).to_owned()],
                "environment:update-config"
                    if [
                        "host",
                        "port",
                        "proxyType",
                        "proxyLibraryId",
                        "username",
                        "password",
                    ]
                    .iter()
                    .any(|k| {
                        p.get(*k).is_some()
                            && p["changedFields"]
                                .as_array()
                                .is_none_or(|fields| fields.iter().any(|f| f == *k))
                    }) =>
                {
                    vec![s(&p["id"]).to_owned()]
                }
                "proxies:update-bindings" => st
                    .db
                    .lock()
                    .unwrap()
                    .all(true)?
                    .iter()
                    .filter(|e| {
                        (e["payload"]["row"]["proxyId"] == p["proxyId"])
                            != arr(&p["environmentIds"]).contains(&e["id"])
                    })
                    .map(|e| s(&e["id"]).to_owned())
                    .collect(),
                _ => vec![],
            };
            for key in targets {
                if st.live.lock().unwrap().contains_key(&key) {
                    browser::close(app, &st, &key)?;
                }
            }
            workspace::call(&st, ch, p)
        }
    }
}
#[tauri::command]
async fn dispatch(window: WebviewWindow, channel: String, args: Vec<V>) -> Result<V, String> {
    let app = window.app_handle().clone();
    #[cfg(feature = "smoke")]
    if channel == "smoke" {
        let st = app.state::<ManagerState>();
        let _ = write(&st.root.join(format!("{}.json", window.label())), &args[0]);
        return Ok(V::Null);
    }
    if window.label() == "sync"
        && !matches!(
            channel.as_str(),
            "window-sync:panel-window" | "window-sync:panel-state" | "window-sync:panel-action"
        )
    {
        return Err("仅主窗口可用".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        route(&app, &channel, &args).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn setup(app: &AppHandle) -> Result<()> {
    #[cfg(not(feature = "smoke"))]
    let appdata = app.path().data_dir()?;
    #[cfg(feature = "smoke")]
    let appdata = {
        let dir = tempfile::Builder::new()
            .prefix("envora-tauri-test-")
            .tempdir()?
            .keep();
        // An older edition can have unreadable data without blocking startup.
        for name in ["Envora", "EnvoraTauri"] {
            write(
                &dir.join(name).join("storage-root.json"),
                &json!({"invalid":true}),
            )?;
        }
        dir
    };
    let base = settings::workspace(&appdata)?;
    app.manage(ManagerState::new(base.clone(), app.path().resource_dir()?)?);
    let st = app.state::<ManagerState>();
    browser::recover(app, &st)?;
    let en = st.settings.lock().unwrap()["uiPreferences"]["envora.language"] == "en-US";
    TrayIconBuilder::with_id("envora")
        .icon(app.default_window_icon().context("缺少图标")?.clone())
        .tooltip("Envora")
        .menu(&tray_menu(app, en)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(w) = app.get_webview_window("main") {
                    show(&w)
                }
            }
            "exit" => quit(app.clone()),
            _ => (),
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                if let Some(w) = tray.app_handle().get_webview_window("main") {
                    show(&w)
                }
            }
        })
        .build(app)?;
    window(app, false)?;
    let handle = app.clone();
    thread::spawn(move || {
        let _ = api::start(&handle);
        #[cfg(not(feature = "smoke"))]
        {
            thread::sleep(Duration::from_secs(5));
            loop {
                let _ = updates::automatic(&handle);
                thread::sleep(Duration::from_secs(3600));
            }
        }
        #[cfg(feature = "smoke")]
        {
            eprintln!("TEST {}", base.display());
            for _ in 0..1200 {
                if base.join("main.json").exists() && base.join("sync.json").exists() {
                    break;
                }
                thread::sleep(Duration::from_millis(100))
            }
            handle.exit(0)
        }
    });
    Ok(())
}
fn main() {
    let builder = tauri::Builder::default();
    #[cfg(not(feature = "smoke"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        if let Some(w) = app.get_webview_window("main") {
            show(&w)
        }
    }));
    let result = builder
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            if let Err(err) = setup(app.handle()) {
                message(&format!("{err:#}"));
                app.handle().exit(1);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dispatch])
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                if w.label() == "sync"
                    || w.state::<ManagerState>().settings.lock().unwrap()["minimizeToTray"] != false
                {
                    let _ = w.hide();
                } else {
                    quit(w.app_handle().clone())
                }
            }
        })
        .run(tauri::generate_context!());
    if let Err(error) = result {
        message(&error.to_string());
        std::process::exit(1)
    }
}
