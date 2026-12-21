use crate::*;
use browser::{command, local};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::*};

fn hwnd(pid: u32) -> Result<HWND> {
    let mut w = std::ptr::null_mut();
    unsafe {
        loop {
            w = FindWindowExW(std::ptr::null_mut(), w, std::ptr::null(), std::ptr::null());
            ensure!(!w.is_null(), "未找到环境窗口");
            let mut owner = 0;
            GetWindowThreadProcessId(w, &mut owner);
            if owner == pid && IsWindowVisible(w) != 0 && GetWindow(w, GW_OWNER).is_null() {
                return Ok(w);
            }
        }
    }
}
pub fn close_window(pid: u32) -> Result<()> {
    unsafe {
        ensure!(
            PostMessageW(hwnd(pid)?, WM_CLOSE, 0, 0) != 0,
            "关闭窗口失败"
        );
    }
    Ok(())
}
pub fn bounds(app: &AppHandle) -> Result<(i32, i32, i32, i32)> {
    let m = app.primary_monitor()?.context("无主屏幕")?;
    let area = m.work_area();
    let size = area.size.to_logical::<i32>(m.scale_factor());
    let pos = area.position.to_logical::<i32>(m.scale_factor());
    let w = (size.width * 82 / 100).clamp(960, 1440).min(size.width);
    let h = (size.height * 82 / 100).clamp(700, 960).min(size.height);
    Ok((
        pos.x + (size.width - w) / 2,
        pos.y + (size.height - h) / 2,
        w,
        h,
    ))
}
fn runtime(st: &ManagerState, id: &str) -> Result<V> {
    let live = st.live.lock().unwrap();
    let v = live.get(id).context("环境没有运行")?;
    ensure!(v["status"] == "running", "环境正在启动");
    Ok(v.clone())
}
pub fn focus(st: &ManagerState, id: &str) -> Result<V> {
    let w = hwnd(num(&runtime(st, id)?["pid"]) as u32)?;
    unsafe {
        if IsIconic(w) != 0 {
            ShowWindowAsync(w, SW_RESTORE);
        }
        SetForegroundWindow(w);
    }
    Ok(json!({"id":id,"focused":true}))
}
fn code(input: &str) -> Result<V> {
    use hmac::{Hmac, Mac};
    let mut secret = input.to_owned();
    let mut algo = "SHA1".to_owned();
    let mut digits = 6usize;
    let mut period = 30i64;
    if input.starts_with("otpauth://") {
        for (k, v) in url::Url::parse(input)?.query_pairs() {
            match k.as_ref() {
                "secret" => secret = v.into_owned(),
                "algorithm" => algo = v.to_uppercase(),
                "digits" => digits = v.parse()?,
                "period" => period = v.parse()?,
                _ => (),
            }
        }
    }
    ensure!(
        matches!(digits, 6 | 8) && (1..=300).contains(&period),
        "验证码参数无效"
    );
    let key = data_encoding::BASE32_NOPAD.decode(
        secret
            .replace([' ', '-', '='], "")
            .to_uppercase()
            .as_bytes(),
    )?;
    ensure!(!key.is_empty(), "缺少验证码密钥");
    let time = chrono::Utc::now().timestamp();
    let step = time / period;
    macro_rules! digest{($ty:ty)=>{{let mut h=Hmac::<$ty>::new_from_slice(&key).map_err(|_|anyhow!("验证码密钥无效"))?;h.update(&step.to_be_bytes());h.finalize().into_bytes().to_vec()}}}
    let bytes = match algo.as_str() {
        "SHA1" => digest!(sha1::Sha1),
        "SHA256" => digest!(sha2::Sha256),
        "SHA512" => digest!(sha2::Sha512),
        _ => bail!("不支持的算法"),
    };
    let i = (bytes.last().unwrap() & 15) as usize;
    let n =
        (u32::from_be_bytes(bytes[i..i + 4].try_into()?) & 0x7fffffff) % 10u32.pow(digits as u32);
    Ok(
        json!({"code":format!("{n:0digits$}"),"remaining":period-time%period,"expiresAt":(step+1)*period*1000}),
    )
}
pub fn dashboard(port: u16, r: &V) -> Result<()> {
    let list = local(port, "list")?;
    for page in arr(&list)
        .iter()
        .filter(|t| s(&t["url"]).starts_with("chrome-untrusted://environment/"))
    {
        let mut accounts = vec![];
        let source = if arr(&r["accounts"]).is_empty() {
            std::slice::from_ref(r)
        } else {
            arr(&r["accounts"])
        };
        for (i, a) in source.iter().enumerate() {
            let raw = s(&a["accountUrl"]);
            if raw.is_empty()
                && s(&a["accountName"]).is_empty()
                && s(&a["accountUsername"]).is_empty()
            {
                continue;
            }
            let raw = if raw.contains("://") {
                raw.into()
            } else {
                format!("https://{raw}")
            };
            let url = url::Url::parse(&raw)
                .ok()
                .filter(|u| {
                    matches!(u.scheme(), "http" | "https")
                        && u.username().is_empty()
                        && u.password().is_none()
                })
                .map(|u| u.to_string())
                .unwrap_or_default();
            let secret = s(&a["accountTotpSecret"]);
            let totp = code(secret).ok();
            let icon = s(&a["accountIcon"]);
            accounts.push(json!({"id":a.get("id").cloned().unwrap_or(json!(i.to_string())),"name":a.get("accountName").unwrap_or(&a["platformName"]),"platform":a["platformName"],"url":url,"username":s(&a["accountUsername"]),"icon":if icon.starts_with("data:image/")&&icon.len()<400000{icon}else{""},"totp":totp,"totpError":!secret.is_empty()&&totp.is_none()}))
        }
        let v = json!({"id":r["id"],"name":r["name"],"number":r["number"].to_string(),"tags":r["tags"],"proxyType":r["proxyType"],"network":{"ip":r["exitIp"],"country":r["country"],"city":r["city"],"region":r["proxyRegion"],"latitude":r["proxyLatitude"],"longitude":r["proxyLongitude"]},"group":r["groupName"],"note":r["notes"],"accounts":accounts});
        command(
            port,
            s(&page["webSocketDebuggerUrl"]),
            "Runtime.evaluate",
            json!({"expression":format!("if(location.protocol==='chrome-untrusted:' && location.hostname==='environment')window.updateEnvironmentDashboard?.({v})")}),
        )?;
    }
    Ok(())
}
fn pages(port: u16) -> Result<Vec<V>> {
    let list = local(port, "list")?;
    Ok(arr(&list)
        .iter()
        .filter(|v| {
            v["type"] == "page"
                && matches!(
                    s(&v["url"]).split(':').next(),
                    Some("http" | "https" | "about" | "chrome")
                )
        })
        .cloned()
        .collect())
}
fn current(port: u16) -> Result<V> {
    let all = pages(port)?;
    for t in &all {
        if command(
            port,
            s(&t["webSocketDebuggerUrl"]),
            "Runtime.evaluate",
            json!({"expression":"document.visibilityState==='visible'","returnByValue":true}),
        )
        .is_ok_and(|v| v["result"]["value"] == true)
        {
            return Ok(t.clone());
        }
    }
    all.into_iter().next().context("没有打开的标签页")
}
// A user-started session routes only interactions in the selected browser
// windows. Do not forward password fields, one-time codes or clipboard data.
const EVENTS: &str = r#"(() => {
 if(window.__envoraMirror)window.__envoraMirror.abort();
 const life=new AbortController();window.__envoraMirror=life;
 const selector=e=>{const a=[];while(e&&e.nodeType===1){if(e.id){a.unshift('#'+CSS.escape(e.id));break}a.unshift(e.localName+':nth-child('+(Array.from(e.parentElement?.children||[e]).indexOf(e)+1)+')');e=e.parentElement}return a.join('>')};
 const send=(e)=>{if(!e.isTrusted||e.target.closest?.('input[type=password],input[type=file],[autocomplete=one-time-code],[autocomplete^=cc-]') || e.inputType==='insertFromPaste')return;
 const value=e.type==='input'&&['INPUT','TEXTAREA','SELECT'].includes(e.target.tagName)?e.target.value:undefined;
 if(e.type==='input'&&value===undefined)return;
 window.__envoraAction(JSON.stringify({origin:location.origin,type:e.type,q:selector(e.target),value,dx:e.deltaX,dy:e.deltaY,x:e.clientX,y:e.clientY}))};
 for(const type of ['click','wheel','input'])addEventListener(type,send,{capture:true,passive:true,signal:life.signal});
})()"#;
fn mirror(app: &AppHandle, st: &ManagerState, token: &str, ports: &[u16]) -> Result<()> {
    let main = ports[0];
    let tab = current(main)?;
    let mut ws = browser::socket(s(&tab["webSocketDebuggerUrl"]), main)?;
    let followers = ports[1..]
        .iter()
        .map(|port| Ok((*port, current(*port)?)))
        .collect::<Result<Vec<_>>>()?;
    for (id, method, params) in [
        (1, "Runtime.enable", json!({})),
        (2, "Page.enable", json!({})),
        (3, "Runtime.addBinding", json!({"name":"__envoraAction"})),
        (4, "Runtime.evaluate", json!({"expression":EVENTS})),
    ] {
        ws.send(tungstenite::Message::Text(
            json!({"id":id,"method":method,"params":params})
                .to_string()
                .into(),
        ))?;
    }
    ws.get_mut()
        .set_read_timeout(Some(Duration::from_millis(200)))?;
    let mut last = Instant::now();
    while st.sync.lock().unwrap()["token"] == token {
        if last.elapsed() > Duration::from_secs(1) {
            if current(main)?["id"] != tab["id"] {
                break;
            }
            let mut changed = false;
            for (port, target) in &followers {
                if current(*port)?["id"] != target["id"] {
                    changed = true;
                    break;
                }
            }
            if changed {
                break;
            }
            last = Instant::now();
        }
        let msg = match ws.read() {
            Ok(msg) if msg.is_text() => serde_json::from_str::<V>(msg.to_text()?)?,
            Ok(_) => continue,
            Err(tungstenite::Error::Io(e))
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                continue
            }
            Err(e) => return Err(e.into()),
        };
        let (method, params) = match s(&msg["method"]) {
            "Runtime.bindingCalled" if msg["params"]["name"] == "__envoraAction" => {
                let payload = s(&msg["params"]["payload"]);
                if payload.len() > 65536 {
                    continue;
                }
                let event: V = serde_json::from_str(payload)?;
                match s(&event["type"]) {
                    "wheel" => (
                        "Input.dispatchMouseEvent",
                        json!({"type":"mouseWheel","x":event["x"],"y":event["y"],"deltaX":event["dx"],"deltaY":event["dy"]}),
                    ),
                    "click" | "input" => (
                        "Runtime.evaluate",
                        json!({"expression":format!("(e=>{{if(location.origin!==e.origin||!/^https?:$/.test(location.protocol))return;const t=document.querySelector(e.q);if(!t||t.matches('input[type=password],input[type=file],[autocomplete=one-time-code],[autocomplete^=cc-]'))return;if(e.type==='click'){{t.focus();t.click()}}else if(typeof e.value==='string'){{t.value=e.value;t.dispatchEvent(new Event('input',{{bubbles:true}}))}}}})({event})")}),
                    ),
                    _ => continue,
                }
            }
            "Page.frameNavigated" if msg["params"]["frame"]["parentId"].is_null() => {
                let url = s(&msg["params"]["frame"]["url"]);
                if !url.starts_with("https://") && !url.starts_with("http://") {
                    continue;
                }
                ("Page.navigate", json!({"url":url}))
            }
            _ => continue,
        };
        for (port, target) in &followers {
            let _ = command(
                *port,
                s(&target["webSocketDebuggerUrl"]),
                method,
                params.clone(),
            );
        }
        let mut status = st.sync.lock().unwrap();
        if status["token"] != token {
            break;
        }
        status["eventCount"] = json!(num(&status["eventCount"]) + 1);
        status["lastEventAt"] = json!(now());
        if method == "Page.navigate" {
            break;
        }
    }
    let _ = command(
        main,
        s(&tab["webSocketDebuggerUrl"]),
        "Runtime.evaluate",
        json!({"expression":"window.__envoraMirror?.abort();delete window.__envoraMirror"}),
    );
    let _ = app;
    Ok(())
}
fn stop(app: &AppHandle, st: &ManagerState) -> V {
    let mut state = st.sync.lock().unwrap();
    *state = json!({"active":false,"followerIds":[]});
    let _ = app.global_shortcut().unregister_all();
    state.clone()
}
pub fn ended(app: &AppHandle, st: &ManagerState, id: &str) {
    let state = st.sync.lock().unwrap().clone();
    if state["masterId"] == id || arr(&state["followerIds"]).iter().any(|v| v == id) {
        stop(app, st);
    }
}
fn ids(session: &V) -> Vec<String> {
    std::iter::once(s(&session["masterId"]))
        .chain(arr(&session["followerIds"]).iter().map(s))
        .map(str::to_owned)
        .collect()
}
fn ports(st: &ManagerState, ids: &[String]) -> Result<Vec<u16>> {
    ids.iter()
        .map(|id| Ok(num(&runtime(st, id)?["automationPort"]) as u16))
        .collect()
}
fn start(app: &AppHandle, st: &ManagerState, p: &V) -> Result<V> {
    let ids = ids(p);
    let all = ports(st, &ids)?;
    ensure!(
        (2..=100).contains(&ids.len())
            && ids.iter().collect::<std::collections::HashSet<_>>().len() == ids.len(),
        "请指定主控和跟随窗口"
    );
    stop(app, st);
    let shortcuts = app.global_shortcut();
    let d = shortcuts
        .on_shortcut("Ctrl+Alt+D", |app, _, e| {
            if e.state == ShortcutState::Pressed {
                let a = app.clone();
                thread::spawn(move || stop(&a, &a.state::<ManagerState>()));
            }
        })
        .is_ok();
    let z = shortcuts
        .on_shortcut("Ctrl+Alt+Z", |app, _, e| {
            if e.state == ShortcutState::Pressed {
                if let Some(w) = app.get_webview_window("sync") {
                    show(&w);
                    let _ = w.emit("window-sync:arrange-shortcut", ());
                }
            }
        })
        .is_ok();
    let token = uuid();
    let status = json!({"active":true,"masterId":ids[0],"followerIds":&ids[1..],"startedAt":now(),"eventCount":0,"lastEventAt":"","token":token,"shortcuts":{"stop":d,"arrange":z}});
    *st.sync.lock().unwrap() = status.clone();
    let handle = app.clone();
    thread::spawn(move || {
        let state = handle.state::<ManagerState>();
        let mut failed = 0;
        while state.sync.lock().unwrap()["token"] == token {
            if mirror(&handle, &state, &token, &all).is_err() {
                failed += 1
            } else {
                failed = 0
            }
            if failed >= 3 && state.sync.lock().unwrap()["token"] == token {
                stop(&handle, &state);
                break;
            }
            thread::sleep(Duration::from_millis(350))
        }
    });
    Ok(status)
}
fn arrange(app: &AppHandle, st: &ManagerState, selected: &[String], p: &V) -> Result<V> {
    let n = selected.len() as i32;
    ensure!(n > 0, "没有选择环境");
    let displays = app.available_monitors()?;
    let monitor = displays
        .get(num(&p["displayId"]) as usize)
        .context("显示器不存在")?;
    let area = monitor.work_area();
    let (w, h) = (area.size.width as i32, area.size.height as i32);
    let cascade = p["mode"] == "cascade";
    let cols = match s(&p["mode"]) {
        "single" => 1,
        "columns" | "grid" => n.min(2),
        _ => ((n as f64 * w as f64 / h as f64).sqrt().ceil() as i32).clamp(1, n),
    };
    let rows = (n + cols - 1) / cols;
    let step = if n > 1 {
        40.min(w.min(h) / 5 / (n - 1))
    } else {
        0
    };
    let (cw, ch) = if p["autoSize"] == false {
        (num(&p["width"]) as i32, num(&p["height"]) as i32)
    } else if cascade {
        (1200.min(w - step * (n - 1)), 800.min(h - step * (n - 1)))
    } else {
        (w / cols, h / rows)
    };
    ensure!(
        cw >= 160
            && ch >= 120
            && cw <= w
            && ch <= h
            && (cascade || (cw <= w / cols && ch <= h / rows)),
        "指定大小无法完整平铺"
    );
    let mut failed = 0;
    for (i, id) in selected.iter().enumerate().rev() {
        let pid = num(&runtime(st, id)?["pid"]) as u32;
        let Ok(win) = hwnd(pid) else {
            failed += 1;
            continue;
        };
        let i = i as i32;
        let (x, y) = if cascade {
            (
                (w - cw - step * (n - 1)) / 2 + (n - 1 - i) * step,
                (h - ch - step * (n - 1)) / 2 + (n - 1 - i) * step,
            )
        } else {
            (i % cols * (w / cols), i / cols * (h / rows))
        };
        unsafe {
            ShowWindowAsync(win, SW_RESTORE);
            if p["action"] != "show" {
                let (x, y, cw, ch) = if p["action"] == "uniform" {
                    bounds(app)?
                } else {
                    (area.position.x + x, area.position.y + y, cw, ch)
                };
                if SetWindowPos(
                    win,
                    HWND_TOP,
                    x,
                    y,
                    cw,
                    ch,
                    SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
                ) == 0
                {
                    failed += 1
                }
            }
        }
    }
    Ok(json!({"failed":failed,"succeeded":n-failed,"message":format!("已处理 {} 个窗口",n-failed)}))
}
pub fn call(app: &AppHandle, st: &ManagerState, ch: &str, p: &V) -> Result<V> {
    let session = st.sync.lock().unwrap().clone();
    match ch {
        "window-sync:status" => Ok(session),
        "window-sync:start" => start(app, st, p),
        "window-sync:stop" => Ok(stop(app, st)),
        "window-sync:panel-open" => {
            window(app, true)?;
            Ok(V::Null)
        }
        "window-sync:panel-window" => {
            if let Some(w) = app.get_webview_window("sync") {
                if p == "minimize" {
                    w.minimize()?
                } else {
                    w.hide()?
                }
            }
            Ok(V::Null)
        }
        "window-sync:panel-state" => {
            let mut v = session;
            if v["active"] == true {
                v["masterName"] =
                    st.db.lock().unwrap().get(s(&v["masterId"]))?["payload"]["row"]["name"].clone()
            }
            let displays=app.available_monitors()?.iter().enumerate().map(|(i,m)|{
        let primary=m.position().x==0&&m.position().y==0;
        json!({"id":i.to_string(),"primary":primary,"label":format!("{}（{} × {}）",if primary{"主显示器".to_owned()}else{format!("显示器 {}",i+1)},m.size().width,m.size().height)})
    }).collect::<Vec<_>>();
            Ok(json!({"status":v,"shortcuts":v["shortcuts"],"displays":displays}))
        }
        "windows:arrange" => arrange(
            app,
            st,
            &arr(&p["ids"])
                .iter()
                .map(|x| s(x).to_string())
                .collect::<Vec<_>>(),
            p,
        ),
        "window-sync:panel-action" => {
            let action = s(&p["action"]);
            if action == "stop" {
                stop(app, st);
                return Ok(json!({"message":"同步已停止"}));
            }
            ensure!(session["active"] == true, "同步已停止");
            let selected = ids(&session);
            if matches!(action, "arrange" | "uniform" | "show") {
                return arrange(app, st, &selected, p);
            }
            let ports = ports(st, &selected)?;
            for port in ports {
                let t = current(port)?;
                let ws = s(&t["webSocketDebuggerUrl"]);
                match action {
                    "open-tab" => {
                        let u = url::Url::parse(s(&p["url"]))?;
                        ensure!(matches!(u.scheme(), "http" | "https"), "请输入完整网址");
                        command(port, ws, "Target.createTarget", json!({"url":u.as_str()}))?;
                    }
                    "reload" => {
                        command(port, ws, "Page.reload", json!({}))?;
                    }
                    "text" => {
                        command(port, ws, "Input.insertText", json!({"text":p["text"]}))?;
                        break;
                    }
                    _ => bail!("无效操作"),
                }
            }
            Ok(json!({"message":"操作完成"}))
        }
        _ => bail!("无效同步命令"),
    }
}
