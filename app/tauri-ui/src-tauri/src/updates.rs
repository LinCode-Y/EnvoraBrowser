use crate::*;
use sha2::{Digest, Sha256};
const API: &str = "https://api.github.com/repos/LinCode-Y/EnvoraBrowser/releases/latest";
#[derive(Default)]
pub struct Update {
    state: V,
    asset: V,
    cancel: bool,
    file: Option<tempfile::TempPath>,
}
fn publish(app: &AppHandle, u: &mut Update, v: V) -> V {
    merge(&mut u.state, v);
    let _ = app.emit_to("main", "app-update:state-changed", u.state.clone());
    u.state.clone()
}
fn client() -> Result<reqwest::blocking::Client> {
    Ok(reqwest::blocking::Client::builder()
        .https_only(true)
        .user_agent("Envora")
        .timeout(Duration::from_secs(300))
        .build()?)
}
fn asset(release: &V) -> Result<(V, V)> {
    let version = s(&release["tag_name"]).trim_start_matches('v');
    let parsed = semver::Version::parse(version)?;
    ensure!(
        parsed.pre.is_empty() && release["draft"] != true && release["prerelease"] != true,
        "非正式版本"
    );
    let newer = parsed > semver::Version::parse(VERSION)?;
    let mut a = V::Null;
    if newer {
        let name = format!("Envora-{version}-x64-setup.exe");
        let tag = s(&release["tag_name"]);
        a = arr(&release["assets"])
            .iter()
            .find(|v| v["name"] == name)
            .context("当前发行版尚未提供适用的安装包")?
            .clone();
        ensure!(
            s(&a["browser_download_url"])
                == format!(
                    "https://github.com/LinCode-Y/EnvoraBrowser/releases/download/{tag}/{name}"
                )
                && s(&a["digest"])
                    .strip_prefix("sha256:")
                    .is_some_and(|d| d.len() == 64 && d.bytes().all(|c| c.is_ascii_hexdigit()))
                && (1..1_500_000_000).contains(&num(&a["size"])),
            "安装包缺少可信校验信息"
        );
    }
    Ok((
        json!({"status":if newer{"available"}else{"not-available"},"currentVersion":VERSION,"version":version,"releaseNotes":s(&release["body"]).chars().take(32768).collect::<String>(),"releaseDate":release["published_at"],"lastCheckedAt":now(),"supported":true,"error":"","progress":null}),
        a,
    ))
}
fn verify(path: &Path, a: &V) -> Result<()> {
    let mut hash = Sha256::new();
    let len = std::io::copy(&mut fs::File::open(path)?, &mut hash)?;
    ensure!(
        len == num(&a["size"]) as u64 && format!("sha256:{:x}", hash.finalize()) == a["digest"],
        "安装包校验失败"
    );
    Ok(())
}
fn download(app: &AppHandle, st: &ManagerState, a: &V) -> Result<tempfile::TempPath> {
    let mut res = client()?
        .get(s(&a["browser_download_url"]))
        .send()?
        .error_for_status()?;
    let mut tmp = tempfile::Builder::new()
        .prefix("Envora-")
        .suffix(".exe")
        .tempfile()?;
    let start = Instant::now();
    let mut tick = start;
    let mut written = 0;
    let total = num(&a["size"]) as usize;
    ensure!((1..1_500_000_000).contains(&total), "更新包大小无效");
    let mut buffer = [0u8; 65536];
    loop {
        let n = res.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        written += n;
        ensure!(written <= total, "更新包大小异常");
        tmp.write_all(&buffer[..n])?;
        let mut u = st.update.lock().unwrap();
        ensure!(!u.cancel, "已取消");
        if tick.elapsed() > Duration::from_millis(150) {
            publish(
                app,
                &mut u,
                json!({"progress":{"total":total,"transferred":written,"percent":written*100/total,"bytesPerSecond":written as f64/start.elapsed().as_secs_f64()}}),
            );
            tick = Instant::now()
        }
    }
    let file = tmp.into_temp_path();
    verify(&file, a)?;
    Ok(file)
}
pub fn automatic(app: &AppHandle) -> Result<()> {
    call(app, &app.state::<ManagerState>(), "app-update:check")?;
    Ok(())
}
pub fn call(app: &AppHandle, st: &ManagerState, ch: &str) -> Result<V> {
    let mut u = st.update.lock().unwrap();
    if u.state.is_null() {
        u.state = json!({"status":"idle","supported":true,"currentVersion":VERSION,"version":"","progress":null})
    }
    if ch == "app-update:cancel" {
        u.cancel = true;
        return Ok(u.state.clone());
    }
    if matches!(
        s(&u.state["status"]),
        "checking" | "downloading" | "installing"
    ) || ch == "app-update:state"
    {
        return Ok(u.state.clone());
    }
    match ch {
        "app-update:check" => {
            if u.file.is_some() {
                return Ok(u.state.clone());
            }
            u.asset = V::Null;
            publish(app, &mut u, json!({"status":"checking","error":""}));
            drop(u);
            let result = (|| -> Result<_> {
                asset(
                    &client()?
                        .get(API)
                        .timeout(Duration::from_secs(20))
                        .send()?
                        .error_for_status()?
                        .json()?,
                )
            })();
            let mut u = st.update.lock().unwrap();
            Ok(match result {
                Ok((state, a)) => {
                    u.asset = a;
                    publish(app, &mut u, state)
                }
                Err(e) => publish(
                    app,
                    &mut u,
                    json!({"status":"error","error":e.to_string(),"errorAction":"check","lastCheckedAt":now()}),
                ),
            })
        }
        "app-update:download" => {
            ensure!(u.asset.is_object(), "请先检查更新");
            u.cancel = false;
            let a = u.asset.clone();
            publish(app, &mut u, json!({"status":"downloading","error":""}));
            drop(u);
            let result = download(app, st, &a);
            let mut u = st.update.lock().unwrap();
            if u.cancel {
                return Ok(publish(
                    app,
                    &mut u,
                    json!({"status":"available","progress":null}),
                ));
            }
            Ok(match result {
                Ok(file) => {
                    u.file = Some(file);
                    publish(
                        app,
                        &mut u,
                        json!({"status":"downloaded","progress":{"percent":100}}),
                    )
                }
                Err(e) => publish(
                    app,
                    &mut u,
                    json!({"status":"error","error":e.to_string(),"errorAction":"download","progress":null}),
                ),
            })
        }
        "app-update:install" => {
            ensure!(st.live.lock().unwrap().is_empty(), "请先关闭全部环境");
            ensure!(
                !st.root.starts_with(&st.resources) && !st.base.starts_with(&st.resources),
                "安装位置与工作区重叠"
            );
            if rfd::MessageDialog::new()
                .set_title("重启并安装更新")
                .set_description("安装新版 Envora？软件将退出并重启。")
                .set_buttons(rfd::MessageButtons::YesNo)
                .show()
                != rfd::MessageDialogResult::Yes
            {
                return Ok(u.state.clone());
            }
            let path = u.file.as_ref().context("请先下载新版")?;
            verify(path, &u.asset)?;
            let live = st.live.lock().unwrap();
            ensure!(live.is_empty(), "仍有环境在运行");
            let path = u.file.as_ref().context("缺少更新包")?;
            Command::new(path).args(["/S", "/R"]).spawn()?;
            let _ = u.file.take().unwrap().keep();
            let result = publish(app, &mut u, json!({"status":"installing"}));
            quit(app.clone());
            drop(live);
            Ok(result)
        }
        _ => bail!("无效更新操作"),
    }
}
#[test]
fn electron_release_is_not_a_tauri_update() {
    assert!(
        asset(&json!({"tag_name":"v9.0.0","assets":[{"name":"Envora-Setup-9.0.0.exe"}]})).is_err()
    )
}
#[test]
fn selects_envora_windows_installer() -> Result<()> {
    let name = "Envora-9.0.0-x64-setup.exe";
    let (_, package) = asset(&json!({"tag_name":"v9.0.0","assets":[
        {"name":"Envora-Setup-9.0.0.exe"},
        {"name":name,"size":1234,"browser_download_url":format!("https://github.com/LinCode-Y/EnvoraBrowser/releases/download/v9.0.0/{name}"),"digest":format!("sha256:{}","1".repeat(64))}
    ]}))?;
    assert_eq!(package["name"], name);
    Ok(())
}
#[test]
#[ignore = "requires the generated release directory"]
fn verify_published_payloads() -> Result<()> {
    let dir = std::env::var_os("ENVORA_RELEASE_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../../outputs")
                .join(format!("Envora-{VERSION}"))
        });
    let sums = fs::read_to_string(dir.join("SHA256SUMS.txt"))?;
    let mut expected = None;
    for prefix in ["Envora-Tauri", "Envora"] {
        let name = format!("{prefix}-{VERSION}-x64-setup.exe");
        let digest = sums
            .lines()
            .filter_map(|line| line.split_once("  "))
            .find(|(_, file)| *file == name)
            .context("缺少兼容更新附件")?
            .0;
        if let Some(previous) = expected {
            assert_eq!(previous, digest)
        }
        expected = Some(digest);
        let path = dir.join(&name);
        let mut item = json!({"name":name,"size":path.metadata()?.len(),"digest":format!("sha256:{digest}"),"browser_download_url":format!("https://github.com/LinCode-Y/EnvoraBrowser/releases/download/v{VERSION}/{name}")});
        verify(&path, &item)?;
        item["size"] = json!(1);
        assert!(verify(&path, &item).is_err());
    }
    Ok(())
}
