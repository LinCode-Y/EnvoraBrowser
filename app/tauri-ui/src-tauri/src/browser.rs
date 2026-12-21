use crate::*;
use sha2::{Digest, Sha256};
use std::{net::TcpListener, sync::OnceLock};
use workspace::{detail, profile, save};
// Keep the original three simultaneous cold starts. Waiting jobs do not
// hold the database mutex or prevent an in-flight environment from closing.
static LAUNCH_COUNT: Mutex<usize> = Mutex::new(0);
static READY: std::sync::Condvar = std::sync::Condvar::new();
struct LaunchPermit;
impl LaunchPermit {
    fn take(st: &ManagerState) -> Result<Self> {
        let mut count = READY
            .wait_while(LAUNCH_COUNT.lock().unwrap(), |n| *n >= 3)
            .unwrap();
        ensure!(!st.quitting.load(Ordering::SeqCst), "正在退出");
        *count += 1;
        Ok(Self)
    }
}
impl Drop for LaunchPermit {
    fn drop(&mut self) {
        *LAUNCH_COUNT.lock().unwrap() -= 1;
        READY.notify_one();
    }
}
#[derive(serde::Deserialize)]
struct BrowserProcess {
    #[serde(rename = "ProcessId")]
    pid: u32,
    #[serde(rename = "CommandLine")]
    command: Option<String>,
    #[serde(rename = "ExecutablePath")]
    executable: Option<PathBuf>,
}
fn snapshot() -> Result<Vec<BrowserProcess>> {
    // WMI initialises COM on the calling thread. Use a dedicated worker
    // rather than changing the UI thread's COM apartment.
    thread::spawn(||->Result<Vec<BrowserProcess>>{
    let connection=wmi::WMIConnection::new()?;
    Ok(connection.raw_query("SELECT ProcessId,CommandLine,ExecutablePath FROM Win32_Process WHERE Name='chrome.exe'")?)
 }).join().map_err(|_|anyhow!("进程查询失败"))?
}
pub fn processes() -> Result<String> {
    Ok(snapshot()?
        .into_iter()
        .filter_map(|p| p.command)
        .collect::<Vec<_>>()
        .join("\n")
        .replace('/', "\\"))
}
pub fn recover(app: &AppHandle, st: &ManagerState) -> Result<()> {
    let db = st.db.lock().unwrap();
    if db.next()? == 1 {
        return Ok(());
    }
    let Some(exe) = executable(&kernel_root(st, &metadata()), &metadata()) else {
        return Ok(());
    };
    let matcher = regex::Regex::new(
        r#"(?i)(?:"--user-data-dir=([^"]+)"|--user-data-dir="([^"]+)"|--user-data-dir=([^\s"]+))"#,
    )?;
    let port_match = regex::Regex::new(r"--remote-debugging-port=(\d+)")?;
    let processes = snapshot()?;
    if processes.is_empty() {
        return Ok(());
    }
    let entries = db.page(&json!({"selectionOnly":true}))?.0;
    drop(db);
    for item in processes {
        if item.executable.as_ref() != Some(&exe) {
            continue;
        }
        let Some(line) = item.command else { continue };
        if line.contains("--type=") {
            continue;
        }
        let Some(dir) = matcher
            .captures(&line)
            .and_then(|c| c.iter().skip(1).flatten().next())
        else {
            continue;
        };
        let Some(e) = entries
            .iter()
            .find(|e| profile(st, e).join("profile") == Path::new(dir.as_str()))
        else {
            continue;
        };
        let port = port_match
            .captures(&line)
            .and_then(|c| c[1].parse::<u16>().ok())
            .context("已有浏览器环境未正常退出，请先关闭后重试")?;
        let id = s(&e["id"]).to_owned();
        let row = e["payload"]["row"].clone();
        st.live.lock().unwrap().insert(id.clone(),json!({"id":id,"status":"running","automationPort":port,"pid":item.pid,"lastOpenedAt":row["lastOpenedAt"]}));
        let handle = app.clone();
        thread::spawn(move || {
            use windows_sys::Win32::System::Threading::*;
            unsafe {
                let h = OpenProcess(PROCESS_SYNCHRONIZE, 0, item.pid);
                if !h.is_null() {
                    while WaitForSingleObject(h, 950) == 258 {
                        let _ = sync::dashboard(port, &row);
                    }
                    windows_sys::Win32::Foundation::CloseHandle(h);
                }
            }
            stopped(&handle, &id);
        });
    }
    Ok(())
}
pub fn metadata() -> V {
    serde_json::from_str(include_str!("../../bundled-kernel.json")).unwrap()
}
fn kernel_root(st: &ManagerState, k: &V) -> PathBuf {
    st.root
        .join("browser-kernels")
        .join(format!("{}-{}", s(&k["id"]), &s(&k["checksum"])[..12]))
}
fn executable(root: &Path, k: &V) -> Option<PathBuf> {
    let manifest = read(&root.join("manifest.json")).ok()?;
    if manifest["checksum"] != k["checksum"] {
        return None;
    }
    let path = PathBuf::from(s(&manifest["executable"]));
    if path.starts_with(root) && path.is_file() && path.file_name()? == "chrome.exe" {
        return Some(path);
    }
    walkdir::WalkDir::new(root)
        .into_iter()
        .flatten()
        .find(|f| f.file_name() == "chrome.exe" && f.path().with_file_name("chrome.dll").exists())
        .map(|f| f.into_path())
}
fn install(st: &ManagerState) -> Result<PathBuf> {
    let _lock = st.install.lock().unwrap();
    let k = metadata();
    let root = kernel_root(st, &k);
    if let Some(exe) = executable(&root, &k) {
        return Ok(exe);
    }
    ensure!(!root.exists(), "内核安装目录不完整，已保留原有目录");
    let archive = st.resources.join("kernels").join(s(&k["fileName"]));
    let mut sha = Sha256::new();
    std::io::copy(&mut fs::File::open(&archive)?, &mut sha)?;
    ensure!(
        format!("{:x}", sha.finalize()) == k["checksum"],
        "内核包校验失败"
    );
    let parent = root.parent().unwrap();
    fs::create_dir_all(parent)?;
    let dir = tempfile::tempdir_in(parent)?;
    zip::ZipArchive::new(fs::File::open(&archive)?)?.extract(dir.path())?;
    let file = walkdir::WalkDir::new(dir.path())
        .into_iter()
        .flatten()
        .find(|f| f.file_name() == "chrome.exe" && f.path().with_file_name("chrome.dll").exists())
        .context("内核包缺少可执行文件")?;
    let exe = root.join(file.path().strip_prefix(dir.path())?);
    let mut m = k;
    m["executable"] = json!(exe);
    m["builtIn"] = json!(true);
    write(&dir.path().join("manifest.json"), &m)?;
    ensure!(
        hidden("icacls.exe")
            .arg(file.path().parent().unwrap())
            .args([
                "/grant",
                "*S-1-15-2-1:(OI)(CI)RX",
                "*S-1-15-2-2:(OI)(CI)RX",
                "/T",
                "/C",
                "/Q"
            ])
            .output()?
            .status
            .success(),
        "无法配置浏览器沙箱读取权限"
    );
    fs::write(file.path().with_file_name(".sandbox-access-ready"), now())?;
    fs::rename(dir.path(), &root)?;
    Ok(exe)
}
pub fn kernels(st: &ManagerState, download: bool) -> Result<V> {
    if download {
        install(st)?;
    }
    let mut k = metadata();
    k["builtIn"] = json!(true);
    k["installed"] = json!(executable(&kernel_root(st, &k), &k).is_some());
    Ok(json!([k]))
}
fn default<'a>(v: &'a V, fallback: &'a str) -> &'a str {
    v.as_str().filter(|x| !x.is_empty()).unwrap_or(fallback)
}
pub fn create(st: &ManagerState, p: &V) -> Result<V> {
    install(st)?;
    let parent = st.profiles();
    fs::create_dir_all(&parent)?;
    let stage = tempfile::tempdir_in(&parent)?;
    fs::create_dir(stage.path().join("profile"))?;
    let config = profile::generate(p)?;
    let kind = default(&p["proxyType"], "none");
    let id = uuid()[..8].to_owned();
    let path = parent.join(format!("env-{id}"));
    let db = st.db.lock().unwrap();
    ensure!(!db.id_taken(&id)?, "环境标识冲突，请重试");
    let n = db.next()?;
    let name = s(&p["name"]).trim();
    let mut row = json!({"id":id,"number":n,"name":if name.is_empty(){format!("环境 {n}")}else{name.to_string()},"createdAt":now(),"lastOpenedAt":null,"kernel":metadata()["id"],"os":"windows","nativeResolution":true,"groupId":"","notes":"","tags":[],"accounts":[],"proxyId":s(&p["proxyLibraryId"]),"proxyType":kind,"proxyUsername":s(&config["proxy"]["username"]),"proxyPassword":s(&config["proxy"]["password"]),"proxyHost":if config["proxy"]["enabled"]==true{format!("{}:{}",s(&config["proxy"]["host"]),num(&config["proxy"]["port"]))}else{"直连".to_string()},"exitIp":"","country":"","city":"","locale":config["locale"]["language"],"renderer":config["webgl"]["unmaskedRenderer"],"cpu":config["hardwareConcurrency"],"memory":config["deviceMemory"],"localeMode":config["localeMode"],"timezoneMode":config["timezoneMode"],"cookieImportPending":!s(&p["environmentCookies"]).is_empty()});
    for field in [
        "groupId",
        "vendor",
        "model",
        "startUrl",
        "notes",
        "tags",
        "accountName",
        "accountUrl",
        "accountUsername",
        "accountPassword",
        "accountTotpSecret",
        "accountCookies",
        "environmentCookies",
        "accounts",
        "preserveSession",
    ] {
        if !p[field].is_null() {
            row[field] = p[field].clone()
        }
    }
    let e = json!({"id":id,"ownerId":"local","number":n,"revision":1,"dirty":true,"payload":{"row":row,"config":config},"runtime":{"profilePath":path,"configPath":path.join("config.json")}});
    write(&stage.path().join("config.json"), &config)?;
    fs::rename(stage.path(), &path)?;
    if let Err(error) = db.insert(&e) {
        let _ = fs::rename(&path, stage.path());
        return Err(error);
    }
    Ok(detail(st, &e))
}
pub fn duplicate(st: &ManagerState, id: &str) -> Result<V> {
    let mut p = {
        let db = st.db.lock().unwrap();
        let e = db.get(id)?;
        let r = &e["payload"]["row"];
        let c = &e["payload"]["config"];
        let base = format!("{} - 副本", s(&r["name"]));
        let rows = db.all(true)?;
        let mut name = base.clone();
        let mut i = 2;
        while rows
            .iter()
            .any(|item| item["payload"]["row"]["name"] == name)
        {
            name = format!("{base} {i}");
            i += 1
        }
        let mut input = r.clone();
        merge(
            &mut input,
            json!({"name":name,"userAgent":c["userAgent"]["ua"],"host":c["proxy"]["host"],"port":c["proxy"]["port"],"username":c["proxy"]["username"],"password":c["proxy"]["password"],"proxyLibraryId":r["proxyId"],"cpuThreads":c["hardwareConcurrency"],"memoryGB":c["deviceMemory"],"webRtcMode":c["webrtc"]["mode"],"canvasMode":c["canvas"]["mode"],"audioIsolation":if c["audioNoise"]==true{"on"}else{"off"},"portScanProtection":if c["portScan"]["enabled"]==true{"on"}else{"off"}}),
        );
        if c["localeMode"] == "manual" {
            input["localeOverride"] = c["locale"]["language"].clone()
        }
        if c["timezoneMode"] == "manual" {
            input["timezoneOverride"] = c["timezone"].clone()
        }
        input
    };
    p["proxy"] = V::Null;
    create(st, &p)
}
pub fn lookup(st: &ManagerState, p: &V) -> Result<V> {
    let start = Instant::now();
    let mut builder = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none());
    if !p.is_null() {
        let host = s(&p["host"]);
        let port = num(&p["port"]);
        ensure!(
            !host.is_empty()
                && !host.contains(['/', '@', '?', '#', ' '])
                && (1..=65535).contains(&port),
            "请输入代理主机和端口"
        );
        let kind = match default(&p["type"], s(&p["scheme"])) {
            "socks5" => "socks5h",
            "https" => "https",
            _ => "http",
        };
        let mut proxy = reqwest::Proxy::all(format!("{kind}://{host}:{port}"))?;
        if !s(&p["username"]).is_empty() {
            proxy = proxy.basic_auth(s(&p["username"]), s(&p["password"]));
        }
        builder = builder.proxy(proxy)
    }
    let client = builder.build()?;
    let request = |key: Option<String>| -> Result<V> {
        let mut req = client.get("https://api.ip2location.io/");
        if let Some(key) = key {
            req = req.bearer_auth(key)
        }
        let v: V = req.send()?.error_for_status()?.json()?;
        ensure!(
            s(&v["ip"]).parse::<std::net::IpAddr>().is_ok(),
            "出口 IP 无效"
        );
        Ok(v)
    };
    let key = st.root.join("ip2location.dpapi");
    let info = match request(None) {
        Ok(info) => info,
        Err(_) if key.is_file() => request(Some(String::from_utf8(codec::dpapi(
            &fs::read(key)?,
            false,
        )?)?))?,
        Err(_) => bail!("IP2Location 查询失败，请检查网络或代理"),
    };
    static ZONES: OnceLock<tzf_rs::DefaultFinder> = OnceLock::new();
    let tz = if let (Some(lat), Some(lng)) = (info["latitude"].as_f64(), info["longitude"].as_f64())
    {
        ZONES
            .get_or_init(tzf_rs::DefaultFinder::new)
            .get_tz_name(lng, lat)
    } else {
        ""
    };
    Ok(
        json!({"ip":info["ip"],"country":info["country_code"],"city":info["city_name"],"region":info["region_name"],"latitude":info["latitude"],"longitude":info["longitude"],"timezone":tz,"zipcode":info["zip_code"],"isp":default(&info["isp"],s(&info["as"])),"latency":start.elapsed().as_millis()}),
    )
}
pub fn local(port: u16, endpoint: &str) -> Result<V> {
    static CLIENT: OnceLock<reqwest::blocking::Client> = OnceLock::new();
    let client = CLIENT.get_or_init(|| {
        reqwest::blocking::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap()
    });
    let response = client
        .get(format!("http://127.0.0.1:{port}/json/{endpoint}"))
        .send()?
        .error_for_status()?;
    Ok(serde_json::from_str(&response.text()?).unwrap_or(V::Null))
}
pub fn socket(url: &str, port: u16) -> Result<tungstenite::WebSocket<std::net::TcpStream>> {
    ensure!(
        url.starts_with(&format!("ws://127.0.0.1:{port}/devtools/")),
        "不是当前环境"
    );
    let stream = std::net::TcpStream::connect(("127.0.0.1", port))?;
    stream.set_read_timeout(Some(Duration::from_secs(3)))?;
    stream.set_write_timeout(Some(Duration::from_secs(3)))?;
    Ok(tungstenite::client(url, stream)?.0)
}
pub fn command(port: u16, url: &str, method: &str, params: V) -> Result<V> {
    let mut ws = socket(url, port)?;
    ws.send(tungstenite::Message::Text(
        json!({"id":1,"method":method,"params":params})
            .to_string()
            .into(),
    ))?;
    loop {
        let msg = ws.read()?;
        if !msg.is_text() {
            continue;
        }
        let v: V = serde_json::from_str(msg.to_text()?)?;
        if v["id"] == 1 {
            ensure!(v["error"].is_null(), "浏览器操作失败");
            return Ok(v["result"].clone());
        }
    }
}
pub fn cached(st: &ManagerState, id: &str) -> Result<V> {
    let e = st.db.lock().unwrap().get(id)?;
    let r = &e["payload"]["row"];
    let cookies: V = serde_json::from_str(s(&r["environmentCookies"])).unwrap_or(V::Null);
    Ok(json!({"cached":cookies.is_array(),"cookies":arr(&cookies)}))
}
fn publish(app: &AppHandle, id: &str, status: &str, progress: i64, text: &str) {
    let _ = app.emit(
        "environment:status-changed",
        json!({"id":id,"status":status,"progress":progress,"launchMessage":text}),
    );
}
fn stopped(app: &AppHandle, id: &str) {
    let st = app.state::<ManagerState>();
    st.live.lock().unwrap().remove(id);
    publish(app, id, "stopped", 0, "");
    sync::ended(app, &st, id);
}
pub fn open(app: &AppHandle, st: &ManagerState, id: &str, background: bool) -> Result<V> {
    let _permit = LaunchPermit::take(st)?;
    let e = st.db.lock().unwrap().get(id)?;
    {
        let mut live = st.live.lock().unwrap();
        ensure!(!st.quitting.load(Ordering::SeqCst), "正在退出软件");
        if let Some(existing) = live.get(id) {
            ensure!(existing["status"] == "running", "环境正在启动");
            let result = existing.clone();
            drop(live);
            if !background {
                sync::focus(st, id)?;
            }
            return Ok(result);
        }
        live.insert(
            id.to_owned(),
            json!({"id":id,"status":"launching","automationPort":0}),
        );
    }
    publish(app, id, "launching", 10, "正在准备浏览器内核");
    let result = launch(app, st, e, background);
    if result.is_err() {
        stopped(app, id)
    }
    result
}
fn launch(app: &AppHandle, st: &ManagerState, mut e: V, background: bool) -> Result<V> {
    let exe = install(st)?;
    let path = profile(st, &e);
    ensure!(
        path.parent() == Some(st.profiles().as_path()) && !path.is_symlink(),
        "环境目录不在工作区中"
    );
    let id = s(&e["id"]).to_owned();
    let user = path.join("profile");
    let name = format!(
        "Environment-{}",
        id.chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .take(12)
            .collect::<String>()
    );
    fs::create_dir_all(&user)?;
    ensure!(!user.is_symlink(), "无效的用户目录");
    if user.join("Default").exists() && !user.join(&name).exists() {
        fs::rename(user.join("Default"), user.join(&name))?
    }
    let local_state = user.join("Local State");
    let mut settings = if local_state.exists() {
        read(&local_state)?
    } else {
        json!({})
    };
    settings["browser"]["disk_cache_size"] = json!(33554432);
    write(&local_state, &settings)?;
    let mut config = e["payload"]["config"].clone();
    let mut row = e["payload"]["row"].clone();
    publish(app, &id, "launching", 60, "正在检测出口 IP");
    let enabled = config["proxy"]["enabled"] == true;
    #[cfg(not(feature = "smoke"))]
    let info = lookup(st, if enabled { &config["proxy"] } else { &V::Null });
    #[cfg(feature = "smoke")]
    let info: Result<V> = Err(anyhow!("隔离测试不查询公网 IP"));
    if let Ok(v) = info {
        if config["timezoneMode"] != "manual" && !s(&v["timezone"]).is_empty() {
            config["timezone"] = v["timezone"].clone()
        }
        if config["localeMode"] != "manual" {
            let cc = s(&v["country"]);
            if cc.len() == 2 {
                let lang = profile::language(cc);
                config["locale"] = json!({"language":lang,"acceptLanguage":format!("{lang},{}",lang.split('-').next().unwrap())});
                row["locale"] = config["locale"]["language"].clone()
            }
        }
        merge(
            &mut row,
            json!({"exitIp":v["ip"],"country":v["country"],"city":v["city"],"proxyTimezone":v["timezone"],"proxyRegion":v["region"],"proxyCity":v["city"],"proxyLatitude":v["latitude"],"proxyLongitude":v["longitude"],"proxyCheckedAt":now(),"proxyCheckStatus":"active"}),
        );
    } else {
        ensure!(!enabled, "代理检测未通过，已取消启动");
        row["proxyCheckStatus"] = json!("failed")
    }
    profile::normalize(&mut config);
    let config_path = path.join("config.json");
    write(&config_path, &config)?;
    let extensions = st.db.lock().unwrap().collection("extensions")?;
    let paths = extensions
        .iter()
        .filter(|x| x["enabled"] != false && workspace::applies(x, &id))
        .map(|x| s(&x["path"]))
        .filter(|p| Path::new(p).join("manifest.json").is_file())
        .collect::<Vec<_>>();
    let port = TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port();
    let (x, y, w, h) = sync::bounds(app)?;
    fs::create_dir_all(st.root.join("logs"))?;
    let mut cmd = Command::new(exe);
    cmd.args([
        "--remote-debugging-address=127.0.0.1",
        "--enable-logging",
        "--disable-background-mode",
        "--disable-background-networking",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-features=OmniboxEverywhere,OmniboxEverywhereFre",
        "--restore-last-session",
    ]);
    cmd.args([
        format!("--remote-debugging-port={port}"),
        format!("--fp-config={}", config_path.display()),
        format!("--user-data-dir={}", user.display()),
        format!("--profile-directory={name}"),
        format!("--environment-name={}", s(&row["name"])),
        format!("--environment-badge={}", e["number"]),
        format!("--window-position={x},{y}"),
        format!("--window-size={w},{h}"),
        format!(
            "--log-file={}",
            st.root.join(format!("logs/chromium-{id}.log")).display()
        ),
        format!(
            "--envora-ip-key-file={}",
            st.root.join("ip2location.dpapi").display()
        ),
        format!("--lang={}", default(&config["locale"]["language"], "en-US")),
    ]);
    if !paths.is_empty() {
        cmd.arg(format!("--load-extension={}", paths.join(",")));
    }
    if background {
        cmd.arg("--start-minimized");
    }
    if config["proxy"]["scheme"] == "socks5" {
        cmd.args([
            "--disable-quic",
            "--enable-features=NetworkServiceInProcess",
        ]);
    }
    ensure!(!st.quitting.load(Ordering::SeqCst), "正在退出");
    publish(app, &id, "launching", 75, "正在打开浏览器");
    let mut child = cmd
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()?;
    let start = Instant::now();
    let setup = (|| -> Result<V> {
        let version = loop {
            ensure!(
                child.try_wait()?.is_none(),
                "浏览器进程已退出，请确认该环境没有在其他程序中运行"
            );
            if let Ok(v) = local(port, "version") {
                break v;
            }
            ensure!(start.elapsed() < Duration::from_secs(45), "浏览器启动超时");
            thread::sleep(Duration::from_millis(120))
        };
        let ws = s(&version["webSocketDebuggerUrl"]);
        let pages = local(port, "list")?;
        if row["cookieImportPending"] == true {
            if let Ok(cookies) = serde_json::from_str::<Vec<V>>(s(&row["environmentCookies"])) {
                command(port, ws, "Storage.setCookies", json!({"cookies":cookies}))?;
                row["cookieImportPending"] = json!(false);
            }
        }
        let mut dash = String::new();
        for t in arr(&pages)
            .iter()
            .filter(|t| s(&t["url"]).starts_with("chrome://environment/"))
        {
            if dash.is_empty() {
                dash = s(&t["id"]).into()
            } else {
                let _ = local(port, &format!("close/{}", s(&t["id"])));
            }
        }
        if dash.is_empty() {
            dash = s(&command(
                port,
                ws,
                "Target.createTarget",
                json!({"url":"chrome://environment/","background":true}),
            )?["targetId"])
            .into();
        }
        let start = s(&row["startUrl"]).trim();
        if !start.is_empty() {
            let url = if start.contains("://") {
                start.to_owned()
            } else {
                format!("https://{start}")
            };
            if let Ok(u) = url::Url::parse(&url) {
                if matches!(u.scheme(), "http" | "https")
                    && !arr(&pages).iter().any(|t| t["url"] == u.as_str())
                {
                    command(
                        port,
                        ws,
                        "Target.createTarget",
                        json!({"url":u.as_str(),"background":true}),
                    )?;
                }
            }
        }
        if !background {
            let _ = local(port, &format!("activate/{dash}"));
        }
        row["lastOpenedAt"] = json!(now());
        row["profileDirectory"] = json!(name);
        let db = st.db.lock().unwrap();
        ensure!(
            db.get(&id)?["revision"] == e["revision"],
            "启动期间环境配置被修改，请重新打开"
        );
        e["payload"] = json!({"row":row,"config":config});
        e["runtime"] = json!({"profilePath":path,"configPath":config_path});
        save(&db, &mut e)?;
        let runtime = json!({"id":id,"status":"running","automationPort":port,"pid":child.id(),"lastOpenedAt":row["lastOpenedAt"],"network":{"country":row["country"],"city":row["city"],"exitIp":row["exitIp"],"proxyCheckStatus":row["proxyCheckStatus"]}});
        st.live.lock().unwrap().insert(id.clone(), runtime.clone());
        let _ = app.emit("environment:status-changed", runtime);
        Ok(detail(st, &e))
    })();
    if setup.is_err() {
        if let Ok(v) = local(port, "version") {
            let _ = command(
                port,
                s(&v["webSocketDebuggerUrl"]),
                "Browser.close",
                json!({}),
            );
        }
        if child.try_wait()?.is_none() {
            let _ = child.kill();
        }
        return setup;
    }
    let handle = app.clone();
    thread::spawn(move || {
        while matches!(child.try_wait(), Ok(None)) {
            let _ = sync::dashboard(port, &row);
            thread::sleep(Duration::from_millis(900))
        }
        stopped(&handle, &id)
    });
    setup
}
pub fn close(app: &AppHandle, st: &ManagerState, id: &str) -> Result<V> {
    if st.quitting.load(Ordering::SeqCst) {
        for _ in 0..700 {
            if !st
                .live
                .lock()
                .unwrap()
                .get(id)
                .is_some_and(|v| v["status"] == "launching")
            {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
    let runtime = st.live.lock().unwrap().get(id).cloned();
    if let Some(v) = runtime {
        ensure!(v["status"] == "running", "环境仍在启动，请稍后重试");
        let port = num(&v["automationPort"]) as u16;
        if let Ok(version) = local(port, "version") {
            let ws = s(&version["webSocketDebuggerUrl"]);
            let _ = command(port, ws, "Browser.close", json!({}));
        } else {
            sync::close_window(num(&v["pid"]) as u32)?;
        }
        for _ in 0..150 {
            if !st.live.lock().unwrap().contains_key(id) {
                return Ok(json!({"id":id,"status":"stopped","automationPort":0}));
            }
            thread::sleep(Duration::from_millis(100))
        }
        bail!("环境未退出，请检查浏览器窗口")
    }
    publish(app, id, "stopped", 0, "");
    Ok(json!({"id":id,"status":"stopped","automationPort":0}))
}
