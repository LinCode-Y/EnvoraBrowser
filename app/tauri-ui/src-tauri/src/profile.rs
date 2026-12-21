use crate::*;
use chacha20poly1305::aead::{rand_core::RngCore, OsRng};
use std::sync::LazyLock;
static DEFAULTS: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("../data/defaults.json")).unwrap());
static HARDWARE: LazyLock<Vec<V>> =
    LazyLock::new(|| serde_json::from_str(include_str!("../data/hardware.json")).unwrap());
static VOICES: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("../data/voices.json")).unwrap());
static FONTS: LazyLock<V> =
    LazyLock::new(|| serde_json::from_str(include_str!("../../font-policy-windows.json")).unwrap());

fn local_language() -> String {
    let mut buf = [0u16; 85];
    let count = unsafe {
        windows_sys::Win32::Globalization::GetUserDefaultLocaleName(buf.as_mut_ptr(), 85)
    };
    if count <= 1 {
        return "en-US".into();
    }
    let locale = String::from_utf16_lossy(&buf[..count as usize - 1]);
    language(locale.rsplit('-').next().unwrap_or("US"))
}
pub fn language(cc: &str) -> String {
    let lang = match cc {
        "DE" | "AT" => "de",
        "JP" => "ja",
        "BR" | "PT" => "pt",
        "ES" | "MX" | "AR" | "CL" | "CO" => "es",
        "FR" => "fr",
        "IT" => "it",
        "RU" => "ru",
        "CN" | "TW" | "HK" => "zh",
        "KR" => "ko",
        "VN" => "vi",
        "TH" => "th",
        "TR" => "tr",
        "NL" => "nl",
        "PL" => "pl",
        "ID" => "id",
        _ => "en",
    };
    format!("{lang}-{cc}")
}
pub fn normalize(config: &mut V) {
    let locale = s(&config["locale"]["language"]).to_string();
    let selector = selector(config);
    if !locale.is_empty() {
        let parts = locale.to_lowercase().replace('_', "-");
        let tags = parts.split('-').collect::<Vec<_>>();
        let traditional = tags.contains(&"hant")
            || (!tags.contains(&"hans") && tags.iter().any(|x| matches!(*x, "tw" | "hk" | "mo")));
        config["systemFont"] = json!(match tags[0] {
            "zh" if traditional => "Microsoft JhengHei UI",
            "zh" => "Microsoft YaHei UI",
            "ja" => "Yu Gothic UI",
            "ko" => "Malgun Gothic",
            _ => "Segoe UI",
        });
        config["normalizeGenericFonts"] = json!(tags[0] == "en");
        let names = arr(&VOICES[&locale]);
        let name = if names.is_empty() {
            format!("Microsoft {locale} Voice")
        } else {
            s(&names[selector % names.len()]).into()
        };
        config["voices"] =
            json!([{"name":name,"lang":locale,"voiceUri":name,"localService":true,"default":true}]);
    }
    if config.get("fonts").is_none() {
        config["fonts"] = FONTS.clone()
    }
    for k in ["mediaDevices", "hardwarePrivacy"] {
        if config.get(k).is_none() {
            config[k] = DEFAULTS[k].clone()
        }
    }
    if config["hardwarePrivacy"]["maskScreenLabels"] == true
        && config["hardwarePrivacy"]["reduceGpuDiagnostics"] == true
        && config["hardwarePrivacy"]
            .get("standardizeDisplayColors")
            .is_none()
    {
        config["hardwarePrivacy"]["standardizeDisplayColors"] = json!(true)
    }
    if config["userAgent"]["uaCH"].is_object() {
        config["userAgent"] = DEFAULTS["userAgent"].clone()
    }
}
fn selector(c: &V) -> usize {
    usize::from_str_radix(s(&c["seed"]).get(..8).unwrap_or("0"), 16).unwrap_or(0)
}
pub fn graphics(c: &mut V, p: &V, initial: bool) -> Result<()> {
    let vendor = match s(&p["vendor"]) {
        "" => "real",
        v => v,
    };
    let model = match s(&p["model"]) {
        "gtx1050ti" => "gtx1050",
        "" => "auto",
        v => v,
    };
    if vendor == "real" && (!initial || model == "auto") {
        c["webgl"] = DEFAULTS["webgl"].clone();
        c["webgpu"] = DEFAULTS["webgpu"].clone();
        return Ok(());
    }
    if vendor == "backend" && model == "auto" {
        c["webgl"] = json!({"angleBackend":"d3d11"});
        c.as_object_mut().unwrap().remove("webgpu");
        return Ok(());
    }
    let mut candidates = HARDWARE
        .iter()
        .filter(|e| {
            if model == "auto" {
                vendor == "random" || e["vendor"] == vendor
            } else {
                e["model"] == model
            }
        })
        .collect::<Vec<_>>();
    ensure!(!candidates.is_empty(), "无效的显卡选项");
    let threads = num(&p["cpuThreads"]);
    if candidates.iter().any(|e| e["threads"] == threads) {
        candidates.retain(|e| e["threads"] == threads)
    }
    let selected = candidates[selector(c) % candidates.len()];
    c["webgl"] = selected["webgl"].clone();
    c["webgpu"] = selected["webgpu"].clone();
    if initial {
        c["cpuProfile"] = selected["cpu"].clone();
        c["hardwareConcurrency"] = selected["threads"].clone();
        c["deviceMemory"] = selected["memory"].clone();
    }
    Ok(())
}
pub fn generate(p: &V) -> Result<V> {
    let mut c = DEFAULTS.clone();
    ensure!(
        c["userAgent"]["uaCH"]["fullVersion"] == browser::metadata()["version"],
        "模板与内核不匹配"
    );
    c["seed"] = json!(format!("{:016x}", OsRng.next_u64()));
    let index = selector(&c);
    let charging = index % 2 == 0;
    c["battery"] = json!({"charging":charging,"level":(55+index%40)as f64/100.,"chargingTime":if charging{json!(3600)}else{json!("Infinity")},"dischargingTime":if charging{json!("Infinity")}else{json!(10800)}});
    graphics(&mut c, p, true)?;
    for (field, arg) in [
        ("hardwareConcurrency", "cpuThreads"),
        ("deviceMemory", "memoryGB"),
    ] {
        if num(&p[arg]) > 0 {
            c[field] = json!(num(&p[arg]))
        }
    }
    for (key, mode) in [
        ("localeOverride", "localeMode"),
        ("timezoneOverride", "timezoneMode"),
    ] {
        let auto = matches!(s(&p[key]), "" | "auto");
        c[mode] = json!(if auto { "auto" } else { "manual" });
        if key == "localeOverride" {
            let value = if auto {
                local_language()
            } else {
                s(&p[key]).to_string()
            };
            c["locale"] = json!({"language":value,"acceptLanguage":format!("{value},{}",value.split('-').next().unwrap())})
        } else {
            c["timezone"] = if auto {
                json!(iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".into()))
            } else {
                p[key].clone()
            }
        }
    }
    if !s(&p["webRtcMode"]).is_empty() {
        c["webrtc"]["mode"] = p["webRtcMode"].clone()
    }
    if p["canvasMode"] == "off" {
        c["canvas"]["mode"] = json!("off")
    }
    c["audioNoise"] = json!(p["audioIsolation"] != "off");
    c["portScan"]["enabled"] = json!(p["portScanProtection"] != "off");
    let kind = s(&p["proxyType"]);
    if !matches!(kind, "" | "none") {
        let parts = s(&p["proxy"]).splitn(4, ':').collect::<Vec<_>>();
        let (host, port, user, pw) = if parts.len() == 4 {
            (parts[0], parts[1].parse::<i64>()?, parts[2], parts[3])
        } else {
            (
                s(&p["host"]),
                num(&p["port"]),
                s(&p["username"]),
                s(&p["password"]),
            )
        };
        ensure!(
            !host.is_empty() && (1..=65535).contains(&port),
            "无效代理地址"
        );
        let username = if p["preserveSession"] == true {
            user.to_owned()
        } else {
            regex::Regex::new(r"sessid\.\d+")?
                .replace_all(
                    user,
                    format!("sessid.{}", 100000 + OsRng.next_u32() % 899999),
                )
                .into_owned()
        };
        c["proxy"] = json!({"enabled":true,"libraryId":s(&p["proxyLibraryId"]),"scheme":if kind=="socks5"{"socks5"}else{"http"},"host":host,"port":port,"username":username,"password":pw,"killSwitch":true,"probeUrl":"https://api.ip2location.io/","probeTimeoutMs":15000});
    }
    normalize(&mut c);
    Ok(c)
}
#[test]
fn profile_matrix() {
    assert_eq!(HARDWARE.len(), 23);
    for h in HARDWARE.iter() {
        let c=generate(&json!({"model":h["model"],"vendor":h["vendor"],"localeOverride":"zh-TW","timezoneOverride":"Asia/Taipei","proxyType":"none"})).unwrap();
        assert_eq!(c["webgl"], h["webgl"]);
        assert_eq!(c["deviceMemory"], h["memory"]);
        assert_eq!(c["hardwareConcurrency"], h["threads"]);
        assert_eq!(c["systemFont"], "Microsoft JhengHei UI");
        assert_eq!(c["voices"][0]["lang"], "zh-TW");
        assert_eq!(c["timezone"], "Asia/Taipei");
        assert_eq!(c["proxy"]["enabled"], false);
    }
}
