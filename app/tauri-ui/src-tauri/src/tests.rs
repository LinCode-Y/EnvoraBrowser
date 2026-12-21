use crate::*;

fn fixture() -> Result<(tempfile::TempDir, ManagerState)> {
    let tmp = tempfile::Builder::new()
        .prefix("envora-compat-")
        .tempdir()?;
    let st = ManagerState::new(tmp.path().into(), PathBuf::from(env!("CARGO_MANIFEST_DIR")))?;
    Ok((tmp, st))
}
fn entry(id: &str, n: usize) -> V {
    json!({"id":id,"number":n,"ownerId":"local","revision":1,"dirty":true,"payload":{"row":{"id":id,"number":n,"name":format!("环境 {n}"),"tags":["abc"],"notes":"测试","accounts":[],"groupId":"g"},"config":{"proxy":{"enabled":false}}}})
}

#[test]
fn independent_install_and_reopen() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let mut locks = vec![];
    for old in ["Envora", "EnvoraTauri"] {
        let dir = temp.path().join(old);
        locks.push(lock_instance(&dir)?);
        write(
            &dir.join("storage-root.json"),
            &json!({"activeDirectory":"not valid"}),
        )?;
        write(
            &dir.join("software-settings.json"),
            &json!({"minimizeToTray":false}),
        )?;
        fs::create_dir_all(dir.join("local-environments"))?;
        fs::write(
            dir.join("local-environments/workspace.sqlite"),
            b"legacy fixture",
        )?;
        fs::write(dir.join("workspace.key"), b"old key")?;
    }
    let base = settings::workspace(temp.path())?;
    assert_eq!(base, temp.path().join("EnvoraDesktop"));
    let st = ManagerState::new(base.clone(), PathBuf::new())?;
    assert_eq!(st.settings.lock().unwrap()["minimizeToTray"], true);
    assert!(st.db.lock().unwrap().all(true)?.is_empty());
    assert!(!base.join("runtime_profiles").exists());
    let key = fs::read(base.join("workspace.key"))?;
    assert_ne!(key, b"old key");
    st.db.lock().unwrap().put(&entry("fresh", 1))?;
    drop(st);
    let st = ManagerState::new(settings::workspace(temp.path())?, PathBuf::new())?;
    assert_eq!(st.db.lock().unwrap().get("fresh")?, entry("fresh", 1));
    assert_eq!(key, fs::read(base.join("workspace.key"))?);
    for old in ["Envora", "EnvoraTauri"] {
        let dir = temp.path().join(old);
        assert_eq!(
            fs::read(dir.join("local-environments/workspace.sqlite"))?,
            b"legacy fixture"
        );
        assert_eq!(fs::read(dir.join("workspace.key"))?, b"old key");
    }
    Ok(())
}
#[test]
fn reject_foreign_workspace() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let dir = temp.path().join("EnvoraDesktop");
    write(
        &dir.join("initialized.json"),
        &json!({"version":1,"imported":true}),
    )?;
    assert!(settings::workspace(temp.path()).is_err());
    assert!(!dir.join("workspace.key").exists());
    Ok(())
}
#[test]
fn encrypted_record_authentication() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path();
    let codec = codec::Codec::open(root, true)?;
    let v = entry("a", 1);
    let mut data = codec.encode("environments", "a", &v)?;
    assert!(data.starts_with(b"EVR2"));
    assert_ne!(data, codec.encode("environments", "a", &v)?);
    assert!(codec.decode("environments", "b", &data).is_err());
    assert!(codec.decode("groups", "a", &data).is_err());
    let other = tempfile::tempdir()?;
    assert!(codec::Codec::open(other.path(), true)?
        .decode("environments", "a", &data)
        .is_err());
    assert_eq!(
        codec::Codec::open(root, false)?.decode("environments", "a", &data)?,
        v
    );
    data[32] ^= 1;
    assert!(codec.decode("environments", "a", &data).is_err());
    assert!(codec.decode("environments", "a", &data[..20]).is_err());
    Ok(())
}
#[test]
fn rollback_and_lost_key() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let root = tmp.path();
    let dir = root.join("local-environments");
    let db = store::Store::open(root, vec![])?;
    db.put(&entry("a", 1))?;
    let res: Result<()> = db.transact(|| {
        db.put(&entry("b", 2))?;
        bail!("rollback")
    });
    assert!(res.is_err());
    assert!(db.get("b").is_err());
    assert_eq!(db.get("a")?, entry("a", 1));
    assert_eq!(db.page(&json!({"query":"环境"}))?.1, 1);
    drop(db);
    let path = dir.join("workspace.sqlite");
    let before = fs::read(&path)?;
    fs::remove_file(root.join("workspace.key"))?;
    assert!(store::Store::open(root, vec![]).is_err());
    assert_eq!(fs::read(path)?, before);
    Ok(())
}
#[test]
fn page_and_recycle() -> Result<()> {
    let (_tmp, st) = fixture()?;
    let call = |ch: &str, input: V| workspace::call(&st, ch, &input);
    {
        let db = st.db.lock().unwrap();
        db.transact(|| {
            for n in 1..=1000 {
                db.put(&entry(&format!("id{n}"), n))?;
            }
            db.compact()
        })?;
    }
    let query = json!({"pageSize":20,"page":2,"groupId":"g"});
    let start = Instant::now();
    for _ in 0..100 {
        let v = call("environments:list", query.clone())?;
        assert_eq!(v["total"], 1000);
        assert_eq!(v["rows"][0]["number"], 980);
    }
    println!("1000 entries, 100 page reads: {:?}", start.elapsed());
    call("environment:favorite", json!({"id":"id2","favorite":true}))?;
    assert_eq!(
        call("environments:list", json!({"favoritesOnly":true}))?["total"],
        1
    );
    assert_eq!(
        call("environments:list", json!({"query":"环境 999"}))?["total"],
        1
    );
    call("environment:remove-many", json!(["id2", "id3"]))?;
    assert_eq!(
        call("local:recycle-bin", V::Null)?
            .as_array()
            .unwrap()
            .len(),
        2
    );
    call("local:restore-environment", json!("id2"))?;
    assert_eq!(
        call("environments:list", V::Null)?["rows"][0]["number"],
        999
    );
    call("local:purge-environment", json!("id3"))?;
    assert!(call("local:purge-environment", json!("id2")).is_err());
    Ok(())
}
#[test]
fn bindings_and_excel() -> Result<()> {
    let (tmp, st) = fixture()?;
    st.db.lock().unwrap().put(&entry("a", 1))?;
    let proxy = workspace::call(
        &st,
        "proxies:save",
        &json!({"host":"localhost","port":8080,"type":"http"}),
    )?;
    workspace::call(
        &st,
        "proxies:update-bindings",
        &json!({"proxyId":proxy["id"],"environmentIds":["a"]}),
    )?;
    assert_eq!(
        workspace::call(&st, "environment:get-proxy", &json!("a"))?["port"],
        8080
    );
    let file = tmp.path().join("roundtrip.xlsx");
    resources::export(&st, &[json!("a")], &file)?;
    let parsed = resources::import(&file)?;
    assert_eq!(parsed["rows"][0]["name"], "环境 1");
    assert_eq!(parsed["rows"][0]["proxy"]["port"], 8080);
    let source = tmp.path().join("ext");
    write(
        &source.join("manifest.json"),
        &json!({"version":"1.0","manifest_version":3,"name":"测试"}),
    )?;
    let exts = resources::call(&st, "extensions:upload-source", &json!(source))?;
    let id = &exts[0]["id"];
    resources::call(
        &st,
        "extensions:update",
        &json!({"id":id,"environmentIds":[]}),
    )?;
    assert_eq!(
        workspace::call(&st, "extensions:bindings", id)?["rows"][0]["bound"],
        false
    );
    assert_eq!(resources::call(&st, "extensions:delete", id)?, json!([]));
    Ok(())
}
#[test]
fn contract_coverage() {
    let source = [
        include_str!("main.rs"),
        include_str!("workspace.rs"),
        include_str!("settings.rs"),
        include_str!("resources.rs"),
        include_str!("api.rs"),
        include_str!("sync.rs"),
        include_str!("updates.rs"),
    ]
    .join("\n");
    let preload = include_str!("../../frontend/kernel.js");
    for cap in regex::Regex::new(r"ipcRenderer.invoke\('([^']+)'")
        .unwrap()
        .captures_iter(preload)
    {
        assert!(
            source.contains(&format!("\"{}\"", &cap[1])),
            "未接入 {}",
            &cap[1]
        )
    }
}
#[test]
fn process_query() -> Result<()> {
    browser::processes()?;
    Ok(())
}
