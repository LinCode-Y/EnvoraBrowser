use crate::*;
use std::sync::Arc;
use tiny_http::{Header, Request, Response, Server};
#[derive(Default)]
pub struct Endpoint {
    port: u16,
    stop: Option<Arc<AtomicBool>>,
}
fn config(st: &ManagerState) -> Result<V> {
    let file = st.root.join("api-settings.json");
    let v = if file.try_exists()? {
        read(&file)?
    } else {
        json!({"enabled":false,"port":51888})
    };
    Ok(json!({"port":num(&v["port"]),"enabled":v["enabled"]==true,"host":"127.0.0.1"}))
}
pub fn start(app: &AppHandle) -> Result<()> {
    let state = app.state::<ManagerState>();
    let v = config(&state)?;
    if v["enabled"] == true {
        call(app, &state, "api:save-settings", &v)?;
    }
    Ok(())
}
pub fn call(app: &AppHandle, st: &ManagerState, ch: &str, p: &V) -> Result<V> {
    let mut endpoint = st.api.lock().unwrap();
    if ch == "api:settings" {
        let mut v = config(st)?;
        v["running"] = json!(endpoint.stop.is_some());
        return Ok(v);
    }
    ensure!(
        matches!(ch, "api:save-settings" | "api:free-port"),
        "无效 API 操作"
    );
    let free = ch == "api:free-port";
    let mut port = if free { 0 } else { num(&p["port"]) };
    ensure!(
        free || (1024..=65535).contains(&port),
        "请输入有效的 API 端口"
    );
    let enabled = free || p["enabled"] == true;
    let new = if enabled && (endpoint.stop.is_none() || port != i64::from(endpoint.port)) {
        let server = Server::http(("127.0.0.1", port as u16))
            .map_err(|_| anyhow!("端口已被占用，请更换端口"))?;
        port = server
            .server_addr()
            .to_ip()
            .context("API 监听失败")?
            .port()
            .into();
        Some(server)
    } else {
        None
    };
    let mut v = json!({"enabled":enabled,"host":"127.0.0.1","port":port});
    write(&st.root.join("api-settings.json"), &v)?;
    if new.is_some() || !enabled {
        if let Some(stop) = endpoint.stop.take() {
            stop.store(true, Ordering::SeqCst)
        }
    }
    if let Some(server) = new {
        let stop = Arc::new(AtomicBool::new(false));
        endpoint.stop = Some(stop.clone());
        endpoint.port = port as u16;
        let handle = app.clone();
        thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                match server.recv_timeout(Duration::from_millis(250)) {
                    Ok(Some(req)) if !stop.load(Ordering::SeqCst) => serve(&handle, port, req),
                    Err(_) => break,
                    _ => (),
                }
            }
        });
    }
    v["running"] = json!(enabled);
    Ok(v)
}
fn serve(app: &AppHandle, port: i64, mut req: Request) {
    let header = |name: &'static str| {
        req.headers()
            .iter()
            .find(|h| h.field.equiv(name))
            .map(|h| h.value.as_str())
            .unwrap_or("")
    };
    let allowed = req.remote_addr().is_some_and(|a| a.ip().is_loopback())
        && [format!("127.0.0.1:{port}"), format!("localhost:{port}")]
            .contains(&header("Host").to_string())
        && matches!(header("Origin"), "" | "http://tauri.localhost");
    let method = req.method().as_str().to_string();
    let path = req.url().to_string();
    let result = (|| -> Result<V> {
        ensure!(allowed, "仅允许本机调用");
        if method == "OPTIONS" {
            return Ok(V::Null);
        }
        let mut bytes = vec![];
        req.as_reader().take(2_097_153).read_to_end(&mut bytes)?;
        ensure!(bytes.len() <= 2_097_152, "请求过大");
        let body = if bytes.is_empty() {
            json!({})
        } else {
            serde_json::from_slice(&bytes)?
        };
        request(app, &method, &path, body)
    })();
    let (code, body) = match result {
        Ok(data) => (
            if method == "OPTIONS" { 204 } else { 200 },
            json!({"code":0,"data":data}),
        ),
        Err(error) => {
            let msg = error.to_string();
            let status = if !allowed {
                403
            } else if msg.contains("不存在") {
                404
            } else if msg.contains("先关闭") {
                409
            } else {
                400
            };
            (status, json!({"code":status,"message":msg}))
        }
    };
    let mut response = Response::from_string(body.to_string()).with_status_code(code);
    for (k, v) in [
        ("Content-Type", "application/json; charset=utf-8"),
        ("Access-Control-Allow-Origin", "http://tauri.localhost"),
        (
            "Access-Control-Allow-Methods",
            "GET, POST, PATCH, DELETE, OPTIONS",
        ),
        (
            "Access-Control-Allow-Headers",
            "Authorization, Content-Type, X-API-Key",
        ),
        ("Cache-Control", "no-store"),
    ] {
        response.add_header(Header::from_bytes(k, v).unwrap())
    }
    let _ = req.respond(response);
}
fn resolve(st: &ManagerState, id: &str) -> Result<V> {
    let db = st.db.lock().unwrap();
    let matches = db
        .page(&json!({"selectionOnly":true,"idQuery":id}))?
        .0
        .into_iter()
        .filter(|e| !id.is_empty() && s(&e["id"]).to_lowercase().starts_with(&id.to_lowercase()))
        .collect::<Vec<_>>();
    ensure!(matches.len() == 1, "环境不存在或短 ID 不唯一");
    Ok(matches[0]["id"].clone())
}
fn summary(r: &V) -> V {
    let mut row = json!({"id":s(&r["id"]).chars().take(8).collect::<String>(),"proxy":{"id":s(&r["proxyId"]),"type":r["proxyType"],"address":r["proxyHost"],"exitIp":r["exitIp"],"country":r["country"],"status":r["proxyCheckStatus"]},"accountPlatforms":arr(&r["accounts"]).iter().map(|a|a["platformName"].clone()).collect::<Vec<_>>()});
    for k in [
        "number",
        "name",
        "groupId",
        "status",
        "automationPort",
        "tags",
        "notes",
        "createdAt",
        "lastOpenedAt",
    ] {
        row[k] = r[k].clone()
    }
    row
}
const ACCOUNT: [&str; 7] = [
    "platformName",
    "accountName",
    "accountUrl",
    "accountUsername",
    "accountPassword",
    "accountTotpSecret",
    "accountCookies",
];
fn safe(a: &V) -> V {
    json!({"id":a["id"],"platformName":a["platformName"],"accountName":a["accountName"],"accountUrl":a["accountUrl"],"accountUsername":a["accountUsername"],"hasPassword":!s(&a["accountPassword"]).is_empty(),"hasCookies":!s(&a["accountCookies"]).is_empty(),"hasTotp":!s(&a["accountTotpSecret"]).is_empty()})
}
fn detail(r: &V) -> V {
    let mut v = summary(r);
    for key in [
        "kernel",
        "os",
        "vendor",
        "model",
        "cpu",
        "memory",
        "locale",
        "startUrl",
        "preserveSession",
        "nativeResolution",
        "localeMode",
        "timezoneMode",
        "accountUrl",
        "accountName",
        "accountUsername",
    ] {
        v[key] = r[key].clone()
    }
    v["accounts"] = V::Array(arr(&r["accounts"]).iter().map(safe).collect());
    v
}
fn accounts(st: &ManagerState, id: &str, key: &str, method: &str, body: &V) -> Result<V> {
    let db = st.db.lock().unwrap();
    let mut e = db.get(id)?;
    let row = &mut e["payload"]["row"];
    let mut list = arr(&row["accounts"]).to_vec();
    if list.is_empty() && ACCOUNT.iter().any(|k| !s(&row[*k]).is_empty()) {
        let mut a = json!({});
        for k in ACCOUNT {
            a[k] = row[k].clone()
        }
        list.push(a)
    }
    for (i, a) in list.iter_mut().enumerate() {
        if s(&a["id"]).is_empty() {
            a["id"] = json!(format!("legacy-{id}-{i}"))
        }
    }
    if method == "GET" && key.is_empty() {
        return Ok(V::Array(list.iter().map(safe).collect()));
    }
    ensure!(
        body.as_object().is_some_and(|o| o
            .iter()
            .all(|(k, v)| ACCOUNT.contains(&k.as_str()) && v.is_string())),
        "不支持的账号字段"
    );
    let result = if method == "POST" && key.is_empty() {
        let mut a = body.clone();
        a["id"] = json!(uuid());
        let value = safe(&a);
        list.push(a);
        value
    } else {
        let i = list
            .iter()
            .position(|a| a["id"] == key)
            .context("账号不存在")?;
        match method {
            "GET" => return Ok(safe(&list[i])),
            "PATCH" => {
                merge(&mut list[i], body.clone());
                safe(&list[i])
            }
            "DELETE" => {
                list.remove(i);
                json!({"deleted":1})
            }
            _ => bail!("不支持的操作"),
        }
    };
    row["accounts"] = V::Array(list);
    for k in ACCOUNT {
        row[k] = json!("")
    }
    row["accountPlatform"] = json!("");
    workspace::save(&db, &mut e)?;
    Ok(result)
}
fn normalize(st: &ManagerState, body: &mut V) -> Result<()> {
    let mut proxy = body["proxy"].clone();
    if body["proxy"] == "none" {
        body["proxyType"] = json!("none")
    }
    let id = body.get("proxyLibraryId").unwrap_or(&proxy["id"]).clone();
    if !s(&id).is_empty() {
        let mut stored = st
            .db
            .lock()
            .unwrap()
            .collection("proxies")?
            .into_iter()
            .find(|p| p["id"] == id)
            .context("代理不存在")?;
        merge(&mut stored, proxy);
        proxy = stored;
        body["proxyLibraryId"] = id;
    }
    if proxy.is_object() {
        for k in ["host", "port", "username", "password"] {
            body[k] = proxy[k].clone()
        }
        body["proxyType"] = proxy["type"].clone();
        body["proxy"] = V::Null;
    }
    Ok(())
}
fn request(app: &AppHandle, m: &str, path: &str, mut body: V) -> Result<V> {
    ensure!(body.is_object(), "无效请求");
    let st = app.state::<ManagerState>();
    let v = url::Url::parse(&format!("http://localhost{path}"))?;
    let path = v
        .path()
        .trim_end_matches('/')
        .strip_prefix("/api/v1/")
        .context("接口不存在")?
        .split('/')
        .collect::<Vec<_>>();
    let call = |name: &str, p: V| route(app, name, &[p]);
    match (m, path.as_slice()) {
        ("GET", ["status"]) => {
            Ok(json!({"service":"Envora Automation API","version":"1.0","running":true}))
        }
        ("GET", ["groups"]) => call("groups:list", V::Null),
        ("GET", ["window-sync", "status"]) => call("window-sync:status", body),
        ("POST", ["window-sync", "start"]) => call("window-sync:start", body),
        ("POST", ["window-sync", "stop"]) => call("window-sync:stop", body),
        ("GET", ["environments"]) => Ok(V::Array(
            st.db
                .lock()
                .unwrap()
                .page(&json!({"selectionOnly":true}))?
                .0
                .iter()
                .map(|e| summary(&workspace::detail(&st, e)))
                .collect(),
        )),
        ("POST", ["environments"]) => {
            normalize(&st, &mut body)?;
            let mut p =
                json!({"vendor":"random","model":"auto","webRtcMode":"disable","proxyType":"none"});
            merge(&mut p, body);
            Ok(detail(&call("environment:create", p)?))
        }
        (
            "POST",
            ["environments", "action"] | ["environments", "batch", "start" | "stop" | "delete"],
        ) => {
            let action = path.get(2).copied().unwrap_or(s(&body["action"]));
            let mut results = vec![];
            let mut success = 0;
            ensure!(!arr(&body["ids"]).is_empty(), "请选择环境");
            for key in arr(&body["ids"]) {
                let result = resolve(&st, s(key)).and_then(|id| match action {
                    "start" => call("environment:open", id),
                    "stop" => call("environment:close", id),
                    "delete" => call("environment:remove", id),
                    _ => bail!("无效操作"),
                });
                match result {
                    Ok(r) => {
                        success += 1;
                        let data = if action == "delete" { r } else { summary(&r) };
                        results.push(if path[1] == "batch" {
                            data
                        } else {
                            json!({"id":key,"success":true,"data":data})
                        })
                    }
                    Err(e) if path[1] == "action" => {
                        results.push(json!({"id":key,"success":false,"message":e.to_string()}))
                    }
                    Err(e) => return Err(e),
                }
            }
            if path[1] == "batch" {
                return Ok(if action == "delete" {
                    json!({"deleted":success})
                } else {
                    V::Array(results)
                });
            }
            Ok(
                json!({"action":action,"total":results.len(),"succeeded":success,"failed":results.len()-success,"results":results}),
            )
        }
        ("POST", ["environments", id, action @ ("start" | "stop")]) => Ok(summary(&call(
            if *action == "start" {
                "environment:open"
            } else {
                "environment:close"
            },
            resolve(&st, id)?,
        )?)),
        (_, ["environments", id, "accounts", ..]) if path.len() <= 4 => accounts(
            &st,
            s(&resolve(&st, id)?),
            path.get(3).copied().unwrap_or(""),
            m,
            &body,
        ),
        ("POST", ["environments", "batch", "proxy"])
        | ("PATCH" | "DELETE", ["environments", _, "proxy"]) => {
            let ids = if path[1] == "batch" {
                arr(&body["ids"]).to_vec()
            } else {
                vec![json!(path[1])]
            };
            let proxy = if m == "DELETE" {
                ""
            } else {
                body["proxyId"].as_str().context("缺少代理编号")?
            };
            let target = if proxy.is_empty() {
                json!({"type":"none"})
            } else {
                st.db
                    .lock()
                    .unwrap()
                    .collection("proxies")?
                    .into_iter()
                    .find(|p| p["id"] == proxy)
                    .context("代理不存在")?
            };
            let ids = ids
                .iter()
                .map(|id| resolve(&st, s(id)))
                .collect::<Result<Vec<_>>>()?;
            ensure!(!ids.is_empty() && ids.len() <= 500, "无效环境数量");
            ensure!(
                ids.iter()
                    .all(|id| !st.live.lock().unwrap().contains_key(s(id))),
                "请先关闭所选环境"
            );
            for id in &ids {
                let mut p = target.clone();
                p["id"] = id.clone();
                p["proxyLibraryId"] = json!(proxy);
                call("environment:update-proxy", p)?;
            }
            if path[1] == "batch" {
                Ok(
                    json!({"updated":ids.len(),"failed":0,"results":ids.iter().map(|id|json!({"id":id,"success":true})).collect::<Vec<_>>()}),
                )
            } else {
                Ok(json!({"id":ids[0],"proxyId":proxy}))
            }
        }
        (_, ["environments", id]) => {
            let id = resolve(&st, id)?;
            match m {
                "GET" => Ok(detail(&call("environment:get", id)?["row"])),
                "PATCH" => {
                    normalize(&st, &mut body)?;
                    body["id"] = id;
                    Ok(detail(&call("environment:update-config", body)?))
                }
                "DELETE" => call("environment:remove", id),
                _ => bail!("请求方法不支持"),
            }
        }
        ("GET", ["proxies"]) => {
            let q = v.query_pairs().into_owned().collect::<HashMap<_, _>>();
            let keyword = q.get("q").cloned().unwrap_or_default().to_lowercase();
            let mut rows = st.db.lock().unwrap().collection("proxies")?;
            rows.retain(|r| {
                ["name", "host", "country"]
                    .iter()
                    .any(|k| s(&r[*k]).to_lowercase().contains(&keyword))
            });
            if !q.contains_key("page") && !q.contains_key("pageSize") {
                return Ok(V::Array(rows));
            }
            let page = q.get("page").map_or(Ok(1), |v| v.parse::<usize>())?;
            let size = q.get("pageSize").map_or(Ok(50), |v| v.parse::<usize>())?;
            ensure!(page > 0 && (1..=500).contains(&size), "无效分页");
            let n = rows.len();
            Ok(
                json!({"items":rows.into_iter().skip((page-1).saturating_mul(size)).take(size).collect::<Vec<_>>(),"page":page,"pageSize":size,"total":n}),
            )
        }
        ("POST", ["proxies", "import"]) => {
            ensure!(
                (1..=500).contains(&arr(&body["proxies"]).len()),
                "无效代理数量"
            );
            call("proxies:save-many", body["proxies"].clone())
        }
        ("POST", ["proxies"]) => call("proxies:save", body),
        (_, ["proxies", id, ..]) => {
            let mut proxy = st
                .db
                .lock()
                .unwrap()
                .collection("proxies")?
                .into_iter()
                .find(|p| p["id"] == *id)
                .context("代理不存在")?;
            match (m, path.get(2).copied()) {
                ("GET", None) => Ok(proxy),
                ("DELETE", None) => {
                    call("proxies:delete", json!(id))?;
                    Ok(json!({"deleted":1}))
                }
                ("PATCH", None) => {
                    merge(&mut proxy, body);
                    proxy["id"] = json!(id);
                    call("proxies:save", proxy)
                }
                ("POST", Some("check")) => call("proxy:check", proxy),
                _ => bail!("请求方法不支持"),
            }
        }
        _ => bail!("接口不存在"),
    }
}
