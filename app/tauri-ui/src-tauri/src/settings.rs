use crate::*;
use walkdir::WalkDir;
fn registry(base: &Path) -> Result<V> {
    let file = base.join("storage-root.json");
    let r = if file.try_exists()? {
        read(&file)?
    } else {
        json!({"activeDirectory":base,"previousDirectories":[]})
    };
    ensure!(
        Path::new(s(&r["activeDirectory"])).is_absolute()
            && r["previousDirectories"].is_array()
            && arr(&r["previousDirectories"])
                .iter()
                .all(|p| Path::new(s(p)).is_absolute()),
        "存储目录配置错误"
    );
    Ok(r)
}

// This application has its own storage namespace. Only its own directory
// may be opened, including when another edition is installed or running.
pub fn workspace(appdata: &Path) -> Result<PathBuf> {
    let base = appdata.join("EnvoraDesktop");
    if !base.try_exists()? {
        let stage = tempfile::Builder::new()
            .prefix(".envora-new-")
            .tempdir_in(appdata)?;
        drop(store::Store::open(stage.path(), vec![])?);
        write(
            &stage.path().join("initialized.json"),
            &json!({"application":"com.envora.desktop.v2","version":1}),
        )?;
        fs::rename(stage.path(), &base)?;
    }
    check_identity(&base)?;
    Ok(base)
}
fn check_identity(dir: &Path) -> Result<()> {
    ensure!(
        std::os::windows::fs::MetadataExt::file_attributes(&fs::symlink_metadata(dir)?) & 0x400
            == 0,
        "工作区不能是目录链接"
    );
    let marker = read(&dir.join("initialized.json")).context("工作区缺少标识，请检查数据目录")?;
    ensure!(
        marker["application"] == "com.envora.desktop.v2" && marker["version"] == 1,
        "工作区标识不符，已停止打开"
    );
    Ok(())
}
pub fn copy_tree(src: &Path, dst: &Path, workspace: bool) -> Result<()> {
    copy_with_progress(src, dst, workspace, workspace, |_| {})
}
fn copy_verified(source: &Path, target: &Path) -> Result<u64> {
    use sha2::{Digest, Sha256};
    // Deny writes while copying, including files outside SQLite. Do not follow junctions.
    ensure!(
        std::os::windows::fs::MetadataExt::file_attributes(&fs::symlink_metadata(source)?) & 0x400
            == 0,
        "复制文件包含目录链接"
    );
    let mut original = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(source)?;
    let len = fs::copy(source, target)?;
    ensure!(
        original.metadata()?.len() == len && target.metadata()?.len() == len,
        "复制文件长度不一致"
    );
    let mut src_hash = Sha256::new();
    let mut dst_hash = Sha256::new();
    std::io::copy(&mut original, &mut src_hash)?;
    std::io::copy(&mut fs::File::open(target)?, &mut dst_hash)?;
    ensure!(
        src_hash.finalize() == dst_hash.finalize(),
        "复制文件校验失败"
    );
    Ok(len)
}
fn copy_with_progress(
    src: &Path,
    dst: &Path,
    workspace: bool,
    verify: bool,
    mut copied: impl FnMut(u64),
) -> Result<()> {
    let mut iter = WalkDir::new(src).follow_links(false).into_iter();
    while let Some(item) = iter.next() {
        let item = item?;
        if workspace
            && item.depth() == 1
            && matches!(
                item.file_name().to_str(),
                Some(
                    "instance-lock"
                        | "storage-root.json"
                        | "SingletonLock"
                        | "SingletonCookie"
                        | "SingletonSocket"
                )
            )
        {
            if item.file_type().is_dir() {
                iter.skip_current_dir()
            }
            continue;
        }
        ensure!(
            !item.path_is_symlink()
                && std::os::windows::fs::MetadataExt::file_attributes(&fs::symlink_metadata(
                    item.path()
                )?) & 0x400
                    == 0,
            "目录包含链接，已停止复制"
        );
        let target = dst.join(item.path().strip_prefix(src)?);
        if item.file_type().is_dir() {
            fs::create_dir_all(&target)?
        } else {
            ensure!(!target.try_exists()?, "目标文件已存在");
            copied(if verify {
                copy_verified(item.path(), &target)?
            } else {
                fs::copy(item.path(), &target)?
            });
        }
    }
    Ok(())
}
fn validate(root: &Path, dst: &Path) -> Result<()> {
    ensure!(
        dst.is_absolute() && dst.file_name() == Some("EnvoraDesktopData".as_ref()),
        "存储目录无效"
    );
    let dest = dst
        .parent()
        .context("无效目录")?
        .canonicalize()?
        .join("EnvoraDesktopData");
    let source = root.canonicalize()?;
    ensure!(
        !dest.starts_with(&source) && !source.starts_with(&dest) && !dst.is_symlink(),
        "请选择原目录以外的位置"
    );
    if dst.try_exists()? {
        ensure!(fs::read_dir(dst)?.next().is_none(), "目标目录不为空")
    }
    Ok(())
}
pub fn resolve(base: &Path) -> Result<(PathBuf, Vec<PathBuf>)> {
    let mut r = registry(base)?;
    let mut root = PathBuf::from(s(&r["activeDirectory"]));
    ensure!(root.is_dir(), "存储目录不可用");
    if root != base {
        check_identity(&root)?;
    }
    if let Some(p) = r["pendingDirectory"].as_str() {
        let dst = PathBuf::from(p);
        validate(&root, &dst)?;
        ensure!(
            !browser::processes()?
                .to_lowercase()
                .contains(&root.to_string_lossy().to_lowercase()),
            "仍有浏览器环境在运行"
        );
        let stage = tempfile::tempdir_in(dst.parent().unwrap())?;
        copy_tree(&root, stage.path(), true)?;
        let mut settings = preferences(stage.path())?;
        settings["cacheDirectory"] = json!("");
        write(&stage.path().join("software-settings.json"), &settings)?;
        ensure!(
            stage
                .path()
                .join("local-environments/workspace.sqlite")
                .is_file(),
            "工作区数据库缺失"
        );
        drop(store::Store::open(stage.path(), vec![])?);
        if dst.exists() {
            fs::remove_dir(&dst)?
        }
        fs::rename(stage.path(), &dst)?;
        r["previousDirectories"]
            .as_array_mut()
            .unwrap()
            .push(json!(root));
        r["activeDirectory"] = json!(dst);
        r.as_object_mut().unwrap().remove("pendingDirectory");
        write(&base.join("storage-root.json"), &r)?;
        root = dst;
    }
    Ok((
        root,
        arr(&r["previousDirectories"])
            .iter()
            .map(|v| PathBuf::from(s(v)))
            .collect(),
    ))
}
pub fn preferences(root: &Path) -> Result<V> {
    let file = root.join("software-settings.json");
    let mut v = json!({"minimizeToTray":true,"cacheDirectory":"","uiPreferences":{}});
    if file.try_exists()? {
        merge(&mut v, read(&file)?)
    }
    Ok(v)
}
fn locations(st: &ManagerState) -> Result<V> {
    let r = registry(&st.base)?;
    let pending = r.get("pendingDirectory").unwrap_or(&r["activeDirectory"]);
    Ok(
        json!({"rootDirectory":st.root,"configuredRootDirectory":pending,"rootRestartRequired":pending!=&r["activeDirectory"],"rootLocationError":"","dataDirectory":st.root,"cacheDirectory":st.root,"configuredCacheDirectory":st.root,"cacheRestartRequired":false,"cacheLocationError":"","environmentDirectory":st.profiles(),"kernelDirectory":st.root.join("browser-kernels"),"installationDirectory":st.resources}),
    )
}
const CACHES: [&str; 10] = [
    "Cache",
    "Code Cache",
    "GPUCache",
    "ShaderCache",
    "GrShaderCache",
    "DawnCache",
    "DawnGraphiteCache",
    "DawnWebGPUCache",
    "GPUPersistentCache",
    "MediaCache",
];
fn sizes(root: &Path, clear: bool) -> Result<u64> {
    let mut size = 0;
    for key in CACHES {
        let dir = root.join(key);
        if dir.is_dir() && !dir.is_symlink() {
            let bytes = WalkDir::new(&dir)
                .into_iter()
                .flatten()
                .filter(|e| e.file_type().is_file())
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum::<u64>();
            if !clear || remove_child(root, &dir).is_ok() {
                size += bytes
            }
        }
    }
    Ok(size)
}
pub fn cache(st: &ManagerState, id: Option<&str>, clear: bool) -> Result<V> {
    let entries = {
        let db = st.db.lock().unwrap();
        if let Some(id) = id {
            vec![db.get(id)?]
        } else {
            db.all(true)?
        }
    };
    let mut bytes = 0;
    let mut running = 0;
    let mut done = 0;
    let mut skipped = 0;
    let processes = if clear {
        browser::processes()?.to_lowercase()
    } else {
        String::new()
    };
    for e in &entries {
        let profile = workspace::profile(st, e);
        let user = profile.join("profile");
        let _lock = st.live.lock().unwrap();
        if _lock.contains_key(s(&e["id"]))
            || processes.contains(&user.to_string_lossy().to_lowercase())
        {
            ensure!(id.is_none(), "请先关闭环境");
            running += 1;
            continue;
        }
        if !user.is_dir()
            || user.is_symlink()
            || profile.is_symlink()
            || profile.parent() != Some(st.profiles().as_path())
        {
            skipped += 1;
            continue;
        }
        let mut n = sizes(&user, clear)?;
        for item in fs::read_dir(&user)?.flatten() {
            let name = item.file_name();
            let name = name.to_string_lossy();
            if item.file_type()?.is_dir()
                && !item.path().is_symlink()
                && (name == "Default"
                    || name.starts_with("Environment-")
                    || name.starts_with("Profile "))
            {
                n += sizes(&item.path(), clear)?
            }
        }
        if n == 0 {
            skipped += 1
        } else {
            done += 1;
            bytes += n
        }
    }
    Ok(
        json!({"clearedBytes":bytes,"total":done,"succeeded":done,"failed":0,"failures":[],"skipped":skipped+running,"environmentCacheBytes":bytes,"appCacheBytes":sizes(&st.root,false)?,"cleanableEnvironments":done,"runningEnvironments":running,"stoppedEnvironments":entries.len()-running}),
    )
}
pub fn call(app: &AppHandle, st: &ManagerState, ch: &str, p: &V) -> Result<V> {
    let key = st.root.join("ip2location.dpapi");
    match ch {
        "software:preferences" | "software:save-preferences" => {
            let mut prefs = st.settings.lock().unwrap();
            if ch == "software:save-preferences" {
                let mut next = prefs.clone();
                if p["minimizeToTray"].is_boolean() {
                    next["minimizeToTray"] = p["minimizeToTray"].clone()
                }
                for (k, allowed) in [
                    ("envora.language", ["zh-CN", "en-US"]),
                    ("envora.theme", ["light", "dark"]),
                    ("envora.sidebar", ["expanded", "collapsed"]),
                    ("envora.table-density", ["comfortable", "compact"]),
                ] {
                    let v = s(&p["uiPreferences"][k]);
                    if allowed.contains(&v) {
                        next["uiPreferences"][k] = json!(v)
                    }
                }
                if next != *prefs {
                    write(&st.root.join("software-settings.json"), &next)?;
                    let language = next["uiPreferences"]["envora.language"]
                        != prefs["uiPreferences"]["envora.language"];
                    let en = next["uiPreferences"]["envora.language"] == "en-US";
                    *prefs = next.clone();
                    if language {
                        drop(prefs);
                        if let Some(tray) = app.tray_by_id("envora") {
                            tray.set_menu(Some(tray_menu(app, en)?))?
                        }
                        next["hasIpLocationKey"] = json!(key.exists());
                        return Ok(next);
                    }
                }
            }
            let mut v = prefs.clone();
            v["hasIpLocationKey"] = json!(key.exists());
            Ok(v)
        }
        "software:ip-location-key" => {
            let value = p.as_str().context("无效的 API Key")?.trim();
            if value.is_empty() {
                if key.exists() {
                    fs::remove_file(&key)?
                }
            } else {
                ensure!(
                    value.len() <= 256
                        && value
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-')),
                    "无效的 API Key"
                );
                let mut f = tempfile::NamedTempFile::new_in(&st.root)?;
                f.write_all(&codec::dpapi(value.as_bytes(), true)?)?;
                f.persist(&key)?;
            }
            Ok(json!(key.exists()))
        }
        "software:storage-locations" => locations(st),
        "software:choose-root-directory" | "software:cancel-root-directory" => {
            let mut r = registry(&st.base)?;
            r.as_object_mut().unwrap().remove("pendingDirectory");
            if ch == "software:choose-root-directory" {
                let Some(parent) = rfd::FileDialog::new()
                    .set_title("选择存储主目录的存放位置")
                    .pick_folder()
                else {
                    return Ok(V::Null);
                };
                let dst = parent.join("EnvoraDesktopData");
                if dst != st.root {
                    validate(&st.root, &dst)?;
                    r["pendingDirectory"] = json!(dst)
                }
            }
            write(&st.base.join("storage-root.json"), &r)?;
            locations(st)
        }
        "software:open-storage-directory" => {
            ensure!(
                matches!(
                    s(p),
                    "rootDirectory"
                        | "installationDirectory"
                        | "dataDirectory"
                        | "cacheDirectory"
                        | "environmentDirectory"
                        | "kernelDirectory"
                ),
                "未知目录"
            );
            let path = PathBuf::from(s(&locations(st)?[s(p)]));
            ensure!(path.is_dir(), "该目录尚未创建");
            Command::new("explorer.exe").arg(path).spawn()?;
            Ok(V::Null)
        }
        "software:storage-summary" => cache(st, None, false),
        "software:clear-environment-caches" => cache(st, None, true),
        "software:clear-cache" => Ok(json!({"clearedBytes":sizes(&st.root,true)?})),
        _ => bail!("未知设置"),
    }
}
