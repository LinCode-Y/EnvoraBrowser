use crate::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use calamine::{Reader, Xlsx};
use p256::{
    ecdsa::{signature::Verifier, Signature, VerifyingKey},
    pkcs8::DecodePublicKey,
};
use prost::Message;
use rust_xlsxwriter::{Format, Workbook};
use sha2::{Digest, Sha256};
#[derive(Clone, Message)]
struct Proof {
    #[prost(bytes, tag = "1")]
    key: Vec<u8>,
    #[prost(bytes, tag = "2")]
    signature: Vec<u8>,
}
#[derive(Clone, Message)]
struct Header {
    #[prost(message, repeated, tag = "2")]
    rsa: Vec<Proof>,
    #[prost(message, repeated, tag = "3")]
    ecdsa: Vec<Proof>,
    #[prost(bytes, tag = "10000")]
    signed: Vec<u8>,
}
#[derive(Clone, Message)]
struct SignedData {
    #[prost(bytes, tag = "1")]
    id: Vec<u8>,
}
fn store_id(text: &str) -> Result<String> {
    let re = regex::Regex::new(
        r"^(?:https://(?:chromewebstore\.google\.com|chrome\.google\.com)/(?:webstore/)?detail/(?:[^/]+/)?)?([a-p]{32})/?(?:[?#].*)?$",
    )?;
    Ok(re
        .captures(&text.trim().to_lowercase())
        .context("请输入有效的谷歌商城链接或插件 ID")?[1]
        .to_string())
}
fn crx_id(bytes: &[u8]) -> String {
    bytes
        .iter()
        .flat_map(|v| [(97 + (v >> 4)) as char, (97 + (v & 15)) as char])
        .collect()
}
fn unpack(data: &[u8], id: &str, dest: &Path) -> Result<()> {
    ensure!(
        data.len() > 12 && data.starts_with(b"Cr24\x03\0\0\0"),
        "插件包格式错误"
    );
    let len = u32::from_le_bytes(data[8..12].try_into()?) as usize;
    ensure!(len <= 1048576 && len + 12 < data.len(), "插件头无效");
    let h = Header::decode(&data[12..12 + len])?;
    let signed = SignedData::decode(h.signed.as_slice())?;
    ensure!(crx_id(&signed.id) == id, "插件 ID 不匹配");
    let archive = &data[12 + len..];
    let message = [
        b"CRX3 SignedData\0".as_slice(),
        &(h.signed.len() as u32).to_le_bytes(),
        &h.signed,
        archive,
    ]
    .concat();
    let verified = h
        .rsa
        .iter()
        .chain(&h.ecdsa)
        .find(|proof| {
            if crx_id(&Sha256::digest(&proof.key)[..16]) != id {
                return false;
            }
            if let Ok(key) = rsa::RsaPublicKey::from_public_key_der(&proof.key) {
                return key
                    .verify(
                        rsa::Pkcs1v15Sign::new::<Sha256>(),
                        &Sha256::digest(&message),
                        &proof.signature,
                    )
                    .is_ok();
            }
            if let (Ok(key), Ok(sig)) = (
                VerifyingKey::from_public_key_der(&proof.key),
                Signature::from_der(&proof.signature),
            ) {
                return key.verify(&message, &sig).is_ok();
            }
            false
        })
        .context("插件签名验证失败")?;
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(archive))?;
    ensure!(zip.len() <= 20000, "插件条目过多");
    let mut left = 512 * 1024 * 1024u64;
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        let relative = f.enclosed_name().context("路径无效")?;
        ensure!(
            !f.is_symlink() && !f.name().contains([':', '\\']) && f.size() <= left,
            "插件内容无效或过大"
        );
        let path = dest.join(relative);
        if f.is_dir() {
            fs::create_dir_all(path)?;
            continue;
        }
        fs::create_dir_all(path.parent().context("路径无效")?)?;
        let size = std::io::copy(
            &mut f.by_ref().take(left + 1),
            &mut fs::File::create_new(path)?,
        )?;
        ensure!(size <= left, "插件解压超过限制");
        left -= size;
    }
    let file = dest.join("manifest.json");
    let mut m = read(&file)?;
    m["key"] = json!(STANDARD.encode(&verified.key));
    write(&file, &m)
}
fn fetch(id: &str, dest: &Path) -> Result<()> {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(120))
        .https_only(true)
        .build()?;
    let mut data = Vec::new();
    let limit = 128 * 1024 * 1024;
    client
        .get("https://clients2.google.com/service/update2/crx")
        .query(&[
            ("response", "redirect"),
            ("prodversion", s(&browser::metadata()["version"])),
            ("acceptformat", "crx3"),
            ("x", &format!("id={id}&installsource=ondemand&uc")),
        ])
        .send()?
        .error_for_status()?
        .take(limit + 1)
        .read_to_end(&mut data)?;
    ensure!(data.len() <= limit as usize, "插件包太大");
    unpack(&data, id, dest)
}
fn inspect(root: &Path) -> Result<V> {
    let path = root.join("manifest.json");
    ensure!(path.metadata()?.len() < 4194304, "插件清单太大");
    let m = read(&path)?;
    ensure!(
        m["name"].is_string() && m["version"].is_string(),
        "无效的 manifest.json"
    );
    let translate = |key: &str| {
        let text = s(&m[key]);
        if let Some(tag) = text
            .strip_prefix("__MSG_")
            .and_then(|s| s.strip_suffix("__"))
        {
            for locale in ["zh_CN", "zh_TW", s(&m["default_locale"]), "en", "en_US"] {
                if !valid_id(locale) {
                    continue;
                }
                if let Ok(v) = read(&root.join(format!("_locales/{locale}/messages.json"))) {
                    if v[tag]["message"].is_string() {
                        return v[tag]["message"].clone();
                    }
                }
            }
        }
        json!(text)
    };
    let mut icon = String::new();
    for size in ["128", "96", "64", "48", "32", "16"] {
        let file = root.join(s(&m["icons"][size]));
        if file.is_file()
            && file.canonicalize()?.starts_with(root.canonicalize()?)
            && file.metadata()?.len() < 400000
        {
            let bytes = fs::read(file)?;
            if bytes.starts_with(b"\x89PNG") {
                icon = format!("data:image/png;base64,{}", STANDARD.encode(bytes));
                break;
            }
        }
    }
    Ok(
        json!({"name":translate("name"),"version":m["version"],"description":translate("description"),"iconDataUrl":icon}),
    )
}
fn extensions(st: &ManagerState, ch: &str, p: &V) -> Result<V> {
    let root = st.root.join("browser-extensions");
    let mut new = None;
    let mut delete = None;
    if matches!(
        ch,
        "extensions:upload" | "extensions:upload-source" | "extensions:install-store"
    ) {
        fs::create_dir_all(&root)?;
        let dir = tempfile::tempdir_in(&root)?;
        let id = uuid();
        let path = root.join(&id);
        let mut entry = json!({"id":id,"path":path,"createdAt":now(),"enabled":true});
        if ch == "extensions:install-store" {
            let store = store_id(s(p))?;
            fetch(&store, dir.path())?;
            merge(&mut entry, json!({"source":"store","storeId":store}))
        } else {
            let source = if ch == "extensions:upload" {
                let Some(path) = rfd::FileDialog::new().pick_folder() else {
                    return Ok(V::Null);
                };
                path
            } else {
                PathBuf::from(s(p))
            };
            ensure!(
                source.is_absolute()
                    && source.is_dir()
                    && !root.canonicalize()?.starts_with(source.canonicalize()?),
                "请选择有效的插件目录"
            );
            let manifest = walkdir::WalkDir::new(&source)
                .max_depth(5)
                .into_iter()
                .flatten()
                .find(|e| e.file_name() == "manifest.json" && e.file_type().is_file())
                .context("找不到 manifest.json")?;
            settings::copy_tree(manifest.path().parent().unwrap(), dir.path(), false)?;
            merge(
                &mut entry,
                json!({"source":"upload","fileName":source.file_name().unwrap_or_default().to_string_lossy()}),
            );
        }
        merge(&mut entry, inspect(dir.path())?);
        entry.as_object_mut().unwrap().remove("iconDataUrl");
        new = Some((dir, path, entry))
    }
    let db = st.db.lock().unwrap();
    let mut list = db.collection("extensions")?;
    let ids = db
        .all(true)?
        .into_iter()
        .map(|e| e["id"].clone())
        .collect::<Vec<_>>();
    if let Some((dir, path, entry)) = new {
        if entry["storeId"].is_null()
            || !list
                .iter()
                .any(|v| v["storeId"] == entry["storeId"] && Path::new(s(&v["path"])).is_dir())
        {
            fs::rename(dir.path(), &path)?;
            list.insert(0, entry);
            if let Err(err) = db.transact(|| db.save_collection("extensions", &list)) {
                let _ = fs::rename(path, dir.path());
                return Err(err);
            }
        }
    } else if ch == "extensions:update" {
        let ext = list
            .iter_mut()
            .find(|v| v["id"] == p["id"])
            .context("插件不存在")?;
        if let Some(selected) = p.get("environmentIds") {
            ensure!(
                selected.is_null()
                    || selected.is_array() && arr(selected).iter().all(|id| ids.contains(id)),
                "无效的插件分配范围"
            );
            ext["environmentIds"] = selected.clone()
        }
        if p["enabled"].is_boolean() {
            ext["enabled"] = p["enabled"].clone()
        }
        if !s(&p["name"]).trim().is_empty() {
            ext["name"] = p["name"].clone()
        }
        ext["updatedAt"] = json!(now());
        db.transact(|| db.save_collection("extensions", &list))?;
    } else if ch == "extensions:delete" {
        if let Some(i) = list.iter().position(|v| v["id"] == *p) {
            delete = Some(PathBuf::from(s(&list.remove(i)["path"])));
            db.transact(|| db.save_collection("extensions", &list))?;
        }
    }
    drop(db);
    if let Some(path) = delete {
        if path.is_dir() {
            remove_child(&root, &path)?
        }
    }
    for v in &mut list {
        let dir = PathBuf::from(s(&v["path"]));
        v["installed"] = json!(dir.join("manifest.json").exists());
        if let Ok(details) = inspect(&dir) {
            merge(v, details)
        }
        v["bindingCount"] = if v["environmentIds"].is_null() {
            V::Null
        } else {
            json!(arr(&v["environmentIds"])
                .iter()
                .filter(|id| ids.contains(id))
                .count())
        };
        v.as_object_mut().unwrap().remove("environmentIds");
    }
    Ok(V::Array(list))
}
const HEADERS: [&str; 12] = [
    "环境名称",
    "所属分组",
    "代理类型",
    "代理信息",
    "启动页",
    "备注",
    "标签",
    "环境Cookie",
    "平台名称",
    "平台地址",
    "用户账号",
    "用户密码",
];
pub fn export(st: &ManagerState, ids: &[V], path: &Path) -> Result<V> {
    let mut book = Workbook::new();
    let sheet = book.add_worksheet();
    sheet.set_name("环境配置")?;
    let style = Format::new()
        .set_bold()
        .set_background_color(0xEAF2FF)
        .set_font_color(0x26364D);
    for (i, h) in HEADERS.iter().enumerate() {
        sheet
            .write_string_with_format(0, i as u16, *h, &style)?
            .set_column_width(i as u16, 26)?;
    }
    sheet.set_freeze_panes(1, 0)?;
    let db = st.db.lock().unwrap();
    let groups = db.collection("groups")?;
    let mut omitted = 0;
    for (i, id) in ids.iter().enumerate() {
        let e = db.get(s(id))?;
        let r = &e["payload"]["row"];
        let p = &e["payload"]["config"]["proxy"];
        let proxy = if p["enabled"] == true {
            format!(
                "{}:{}:{}:{}",
                s(&p["host"]),
                num(&p["port"]),
                s(&p["username"]),
                s(&p["password"])
            )
        } else {
            String::new()
        };
        let group = groups
            .iter()
            .find(|g| g["id"] == r["groupId"])
            .map(|g| s(&g["name"]))
            .unwrap_or("未分组");
        let accounts = if arr(&r["accounts"]).is_empty() {
            std::slice::from_ref(r)
        } else {
            arr(&r["accounts"])
        };
        let join = |k: &str| {
            accounts
                .iter()
                .map(|a| s(&a[k]))
                .collect::<Vec<_>>()
                .join(",")
        };
        let mut cookies = s(&r["environmentCookies"]);
        if cookies.encode_utf16().count() > 32000 {
            cookies = "";
            omitted += 1
        }
        for (j, cell) in [
            s(&r["name"]).into(),
            group.into(),
            s(&p["scheme"]).to_uppercase(),
            proxy,
            s(&r["startUrl"]).into(),
            s(&r["notes"]).into(),
            arr(&r["tags"]).iter().map(s).collect::<Vec<_>>().join(","),
            cookies.into(),
            join("platformName"),
            join("accountUrl"),
            join("accountUsername"),
            join("accountPassword"),
        ]
        .iter()
        .enumerate()
        {
            sheet.write_string(i as u32 + 1, j as u16, cell)?;
        }
    }
    drop(db);
    book.save(path)?;
    Ok(json!({"destination":path,"count":ids.len(),"omittedCookies":omitted}))
}
pub fn import(path: &Path) -> Result<V> {
    ensure!(
        path.extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("xlsx"))
            && path.metadata()?.len() <= 10485760,
        "请选择不超过 10 MB 的 .xlsx 文件"
    );
    let mut book: Xlsx<_> = calamine::open_workbook(path)?;
    let columns = [
        "name",
        "group",
        "proxyScheme",
        "proxyAddress",
        "startUrl",
        "notes",
        "tags",
        "environmentCookies",
        "platformName",
        "accountUrl",
        "accountUsername",
        "accountPassword",
    ];
    for name in book.sheet_names() {
        let sheet = book.worksheet_range(&name)?;
        for (n, header) in sheet.rows().take(10).enumerate() {
            let fields = header
                .iter()
                .map(|h| {
                    let text = h.to_string();
                    match text.trim() {
                        "名称" => "name",
                        "分组" => "group",
                        "代理" => "proxy",
                        "启动网址" => "startUrl",
                        "语言" => "localeOverride",
                        "时区" => "timezoneOverride",
                        "WebRTC" => "webRtcMode",
                        "账号配置JSON" => "accounts",
                        "User-Agent" | "UA" => "userAgent",
                        "CPU线程" => "cpuThreads",
                        "内存GB" => "memoryGB",
                        "WebGL厂商" => "vendor",
                        "WebGL型号" => "model",
                        "Canvas保护" => "canvasMode",
                        "音频隔离" => "audioIsolation",
                        "端口扫描保护" => "portScanProtection",
                        "保留会话" => "preserveSession",
                        other => HEADERS
                            .iter()
                            .position(|h| h.eq_ignore_ascii_case(other))
                            .map(|i| columns[i])
                            .unwrap_or(""),
                    }
                })
                .collect::<Vec<_>>();
            if !fields.contains(&"name") || fields.iter().filter(|f| !f.is_empty()).count() < 3 {
                continue;
            }
            let mut rows = vec![];
            for row in sheet.rows().skip(n + 1) {
                let mut o = json!({});
                for (cell, key) in row.iter().zip(&fields) {
                    let v = cell.to_string();
                    let value = v.trim();
                    if key.is_empty() || value.is_empty() {
                        continue;
                    }
                    o[*key] = match *key {
                        "accounts" => serde_json::from_str(value)?,
                        "webRtcMode" => json!(match value {
                            "禁用" | "关闭" => "disable",
                            "仅代理" | "代理" => "proxy_only",
                            "默认" => "default",
                            x => x,
                        }),
                        "canvasMode" | "audioIsolation" | "portScanProtection" => {
                            json!(match value {
                                "自动" => "auto",
                                "开启" | "启用" => "on",
                                "关闭" | "禁用" => "off",
                                x => x,
                            })
                        }
                        "vendor" => json!(match value {
                            "随机" => "random",
                            "真实" => "real",
                            "英特尔" => "intel",
                            "英伟达" => "nvidia",
                            x => x,
                        }),
                        _ => json!(value),
                    }
                }
                if o == json!({})
                    || ["必填，", "选填，", "必填,", "选填,"]
                        .iter()
                        .any(|t| s(&o["name"]).starts_with(t))
                {
                    continue;
                }
                if let Some(address) = o["proxyAddress"].as_str() {
                    let mut a = address.splitn(4, ':');
                    let host = a.next().unwrap();
                    let port = a.next().context("代理格式错误")?.parse::<u16>()?;
                    ensure!(!host.is_empty() && port > 0, "代理格式错误");
                    o["proxy"] = json!({"host":host,"port":port,"username":a.next().unwrap_or(""),"password":a.next().unwrap_or(""),"type":match s(&o["proxyScheme"]).to_lowercase().as_str(){"s5"|"socks5"=>"socks5","https"=>"https",_=>"http"}});
                }
                let mut accounts = vec![];
                for key in [
                    "platformName",
                    "accountUrl",
                    "accountUsername",
                    "accountPassword",
                ] {
                    let value = o[key].take();
                    o.as_object_mut().unwrap().remove(key);
                    for (i, v) in s(&value).split([',', '，']).enumerate() {
                        if v.is_empty() {
                            continue;
                        }
                        while accounts.len() <= i {
                            accounts.push(json!({}))
                        }
                        accounts[i][key] = json!(v.trim());
                        if key == "platformName" {
                            accounts[i]["accountName"] = json!(v.trim())
                        }
                    }
                }
                if !accounts.is_empty() {
                    o["accounts"] = V::Array(accounts)
                }
                ensure!(rows.len() < 100, "单次最多导入 100 个环境");
                rows.push(o)
            }
            return Ok(
                json!({"sheetName":name,"fileName":path.file_name().unwrap_or_default().to_string_lossy(),"total":rows.len(),"rows":rows}),
            );
        }
    }
    bail!("没有找到环境配置表头")
}
pub fn call(st: &ManagerState, ch: &str, p: &V) -> Result<V> {
    let dialog = || rfd::FileDialog::new().add_filter("Excel 工作簿", &["xlsx"]);
    let template = "Envora-批量创建环境模板.xlsx";
    match ch {
        "extensions:select-folder" => Ok(json!(rfd::FileDialog::new().pick_folder())),
        "environment:batch-template-export" | "environment:batch-export" => {
            let is_template = ch == "environment:batch-template-export";
            let Some(file) = dialog()
                .set_file_name(if is_template {
                    template
                } else {
                    "Envora-环境导出.xlsx"
                })
                .save_file()
            else {
                return Ok(V::Null);
            };
            let dst = file.with_extension("xlsx");
            if is_template {
                fs::copy(st.resources.join(template), &dst)?;
                Ok(json!(dst))
            } else {
                export(st, arr(p), &dst)
            }
        }
        "environment:batch-file-select" => {
            if let Some(file) = dialog().pick_file() {
                import(&file)
            } else {
                Ok(V::Null)
            }
        }
        "environment:batch-file-import" => import(Path::new(s(p))),
        _ if matches!(
            ch,
            "extensions:list"
                | "extensions:update"
                | "extensions:install-store"
                | "extensions:upload"
                | "extensions:upload-source"
                | "extensions:delete"
        ) =>
        {
            extensions(st, ch, p)
        }
        _ => bail!("未知资源操作"),
    }
}
