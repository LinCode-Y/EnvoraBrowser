use crate::*;
use store::Store;
pub fn detail(state: &ManagerState, e: &V) -> V {
    let mut row = e["payload"]["row"].clone();
    let id = s(&e["id"]);
    let p = profile(state, e);
    merge(
        &mut row,
        json!({"id":id,"number":e["number"],"cloudPermission":"manager","cloudOwnerId":"local","isFavorite":e["favorite"]==true,"profilePath":p,"configPath":p.join("config.json"),"status":"stopped","automationPort":0}),
    );
    if let Some(r) = state.live.lock().unwrap().get(id) {
        merge(&mut row, r.clone());
    }
    row
}
pub fn profile(state: &ManagerState, e: &V) -> PathBuf {
    let p = s(&e["runtime"]["profilePath"]);
    if p.is_empty() {
        state.profiles().join(format!("env-{}", s(&e["id"])))
    } else {
        PathBuf::from(p)
    }
}
pub fn save(db: &Store, e: &mut V) -> Result<()> {
    e["revision"] = json!(num(&e["revision"]) + 1);
    e["dirty"] = json!(true);
    db.put(e)
}
pub fn set_proxy(e: &mut V, p: &V, id: &str) -> Result<()> {
    let mut config = e["payload"]["config"].take();
    let row = &mut e["payload"]["row"];
    let kind = s(&p["type"]);
    if kind == "none" {
        config["proxy"] = json!({"enabled":false});
        merge(
            row,
            json!({"proxyId":"","proxyType":"none","proxyHost":"直连","proxyUsername":"","proxyPassword":"","proxyCheckStatus":"unchecked","exitIp":"","country":"","city":""}),
        );
    } else {
        let host = s(&p["host"]).trim();
        let port = num(&p["port"]);
        ensure!(
            !host.is_empty() && (1..=65535).contains(&port),
            "请填写有效代理地址和端口"
        );
        let user = s(&p["username"]);
        let password = s(&p["password"]);
        config["proxy"] = json!({"enabled":true,"libraryId":id,"scheme":if kind=="socks5"{"socks5"}else{"http"},"host":host,"port":port,"username":user,"password":password,"killSwitch":true,"probeUrl":"https://api.ip2location.io/","probeTimeoutMs":15000});
        merge(
            row,
            json!({"proxyId":id,"proxyType":kind,"proxyHost":format!("{host}:{port}"),"proxyUsername":user,"proxyPassword":password,"proxyCheckStatus":if p["checkResultValid"]==true{"active"}else{"unchecked"}}),
        );
        for (k, key) in [
            ("exitIp", "exitIp"),
            ("country", "country"),
            ("city", "city"),
            ("proxyTimezone", "timezone"),
            ("proxyCity", "city"),
            ("proxyRegion", "region"),
            ("proxyLatitude", "latitude"),
            ("proxyLongitude", "longitude"),
        ] {
            row[k] = if p["checkResultValid"] != false && !p[key].is_null() {
                p[key].clone()
            } else {
                json!("")
            };
        }
        if p["checkResultValid"] == true
            && config["timezoneMode"] != "manual"
            && s(&p["timezone"]).contains('/')
        {
            config["timezone"] = p["timezone"].clone();
        }
    }
    e["payload"]["config"] = config;
    Ok(())
}
fn update(e: &mut V, p: &V) -> Result<()> {
    let has = |k: &str| {
        p.get(k).is_some()
            && p["changedFields"]
                .as_array()
                .is_none_or(|a| a.iter().any(|x| x == k))
    };
    let mut config = e["payload"]["config"].take();
    let r = &mut e["payload"]["row"];
    for k in [
        "name",
        "groupId",
        "startUrl",
        "notes",
        "tags",
        "accountPlatform",
        "platformName",
        "accountName",
        "accountUrl",
        "accountUsername",
        "accountPassword",
        "accountTotpSecret",
        "accountCookies",
        "environmentCookies",
        "accounts",
        "vendor",
        "model",
        "preserveSession",
    ] {
        if has(k) {
            if k == "environmentCookies" && p[k] != r[k] {
                r["cookieImportPending"] = json!(!s(&p[k]).is_empty())
            }
            r[k] = p[k].clone()
        }
    }
    for (key, field, column) in [
        ("cpuThreads", "hardwareConcurrency", "cpu"),
        ("memoryGB", "deviceMemory", "memory"),
    ] {
        if has(key) && num(&p[key]) > 0 {
            config[field] = json!(num(&p[key]));
            r[column] = config[field].clone()
        }
    }
    if has("ua") && !s(&p["ua"]).is_empty() {
        config["userAgent"]["ua"] = p["ua"].clone()
    }
    for (key, mode) in [
        ("localeOverride", "localeMode"),
        ("timezoneOverride", "timezoneMode"),
    ] {
        if has(key) {
            let value = s(&p[key]);
            let manual = !matches!(value, "" | "auto");
            config[mode] = json!(if manual { "manual" } else { "auto" });
            r[mode] = config[mode].clone();
            if manual && key == "localeOverride" {
                config["locale"] = json!({"language":value,"acceptLanguage":format!("{},{}",value,value.split('-').next().unwrap())});
                r["locale"] = json!(value);
            } else if manual {
                config["timezone"] = json!(value)
            }
        }
    }
    if has("webRtcMode") {
        config["webrtc"]["mode"] = p["webRtcMode"].clone()
    }
    if has("canvasMode") && p["canvasMode"] != "auto" {
        config["canvas"]["mode"] = if p["canvasMode"] == "on" {
            json!("renderer-noise")
        } else {
            p["canvasMode"].clone()
        }
    }
    if has("audioIsolation") && p["audioIsolation"] != "auto" {
        config["audioNoise"] = json!(p["audioIsolation"] == "on")
    }
    if has("portScanProtection") && p["portScanProtection"] != "auto" {
        config["portScan"]["enabled"] = json!(p["portScanProtection"] == "on")
    }
    if has("vendor") || has("model") || has("webglMode") {
        profile::graphics(&mut config, r, false)?;
        r["renderer"] = config["webgl"]["unmaskedRenderer"].clone();
    }
    profile::normalize(&mut config);
    e["payload"]["config"] = config;
    if [
        "host",
        "port",
        "proxyType",
        "username",
        "password",
        "proxyLibraryId",
    ]
    .iter()
    .any(|k| has(k))
    {
        let mut proxy = p.clone();
        proxy["type"] = p["proxyType"].clone();
        set_proxy(e, &proxy, s(&p["proxyLibraryId"]))?;
    }
    Ok(())
}
fn bindings(state: &ManagerState, rows: &[V], matches: impl Fn(&V) -> bool) -> V {
    V::Array(rows.iter().map(|e|{
    let r=detail(state,e);
    json!({"id":e["id"],"name":r["name"],"shortId":s(&e["id"]).chars().take(8).collect::<String>(),"groupId":r["groupId"],"status":r["status"],"bound":matches(e)})
 }).collect())
}
pub fn applies(ext: &V, id: &str) -> bool {
    ext["environmentIds"].is_null() || arr(&ext["environmentIds"]).iter().any(|v| v == id)
}
pub fn call(state: &ManagerState, ch: &str, p: &V) -> Result<V> {
    let guard = state.db.lock().unwrap();
    let db = &*guard;
    let id = if p.is_string() { s(p) } else { s(&p["id"]) };
    match ch {
 "environments:list"=>{
    let (entries,total,page,size)=db.page(p)?;
    if p["selectionOnly"]==true{
        return Ok(V::Array(entries.iter().map(|e|{
          let r=detail(state,e);
          json!({"id":r["id"],"number":r["number"],"name":r["name"],"cloudPermission":"manager","status":r["status"]})
        }).collect()))
    }
    let rows:Vec<_>=entries.iter().map(|e|detail(state,e)).collect();
    Ok(json!({"rows":rows,"page":page,"pageSize":size,"total":total,"storageMode":"local"}))
 }
 "environment:get"=>{let e=db.get(id)?;Ok(json!({"row":detail(state,&e),"config":e["payload"]["config"]}))}
 "environment:get-proxy"=>{let e=db.get(id)?;let mut proxy=e["payload"]["config"]["proxy"].clone();
    if proxy["enabled"]!=true{return Ok(json!({"type":"none","host":"","port":0,"username":"","password":""}))}
    proxy["type"]=proxy["scheme"].clone();proxy["proxyLibraryId"]=proxy["libraryId"].clone();
    for (a,b) in [("timezone","proxyTimezone"),("city","proxyCity"),("region","proxyRegion"),("latitude","proxyLatitude"),("longitude","proxyLongitude")]{proxy[a]=e["payload"]["row"][b].clone()}
    Ok(proxy)}
 "environment:favorite"=>{let mut e=db.get(id)?;e["favorite"]=json!(p["favorite"]==true);db.put(&e)?;Ok(json!({"id":id,"isFavorite":e["favorite"]}))}
 "environment:update"|"environment:update-config"|"environment:assign-group"|"environment:update-proxy"=>{
    let mut e=db.get(id)?;
    if ch=="environment:update-proxy"{set_proxy(&mut e,p,s(&p["proxyLibraryId"]))?}
    else{update(&mut e,p)?}
    save(db,&mut e)?;
    Ok(detail(state,&e))
 }
 "environment:remove"|"environment:remove-many"=>db.transact(||{
    let ids=if p.is_array(){arr(p).iter().map(s).collect::<std::collections::HashSet<_>>()}else{[id].into_iter().collect()};
    for key in &ids{let mut e=db.get(key)?;e["deletedAt"]=json!(now());save(db,&mut e)?;}
    db.compact()?;
    Ok(if p.is_array(){json!({"deleted":ids.len(),"deletedProfiles":0})}else{json!(true)})
 }),
 "local:recycle-bin"=>Ok(V::Array(db.all(false)?.iter().filter(|e|!e["deletedAt"].is_null()&&matches!(s(&e["ownerId"]),""|"local")).map(|e|{
    let row=&e["payload"]["row"];
    json!({"id":e["id"],"number":e["number"],"name":row["name"],"groupId":row["groupId"],"createdAt":row["createdAt"],"deletedAt":e["deletedAt"],"row":row,"permission":"manager"})
 }).collect())),
 "local:restore-environment"=>db.transact(||{
    let mut e=db.entry(id)?;
    if !e["deletedAt"].is_null(){
        e["number"]=json!(db.next()?);e["payload"]["row"]["number"]=e["number"].clone();e["deletedAt"]=V::Null;
        save(db,&mut e)?;db.compact()?;
    }
    Ok(json!({"id":id,"restored":true,"revision":e["revision"]}))
 }),
 "local:purge-environment"=>{
    let e=db.entry(id)?;
    ensure!(!e["deletedAt"].is_null(),"请先移入回收站");
    let path=profile(state,&e);
    if path.exists() { remove_child(&state.profiles(),&path)?; }
    db.purge(id)?;Ok(json!({"removed":true}))
 }
 "groups:list"=>{
    let mut groups=db.collection("groups")?;
    let counts=db.group_counts()?;
    for g in &mut groups{g["environmentCount"]=json!(counts.get(s(&g["id"])).copied().unwrap_or(0))}
    for (id,n) in counts{if !id.is_empty()&&!groups.iter().any(|g|g["id"]==id){groups.push(json!({"id":id,"environmentCount":n,"name":"所属分组","remark":"","referenceOnly":true}))}}
    Ok(V::Array(groups))
 }
 "groups:save"|"groups:delete"|"groups:merge"=>db.transact(||{
    let mut groups=db.collection("groups")?;
    let result=if ch=="groups:save"{
        let name=s(&p["name"]).trim();
        ensure!(!name.is_empty(),"请输入分组名称");
        ensure!(!groups.iter().any(|g|g["name"]==name&&g["id"]!=id),"分组名称已存在");
        let i=groups.iter().position(|g|g["id"]==id).unwrap_or_else(||{groups.push(json!({"id":uuid(),"createdById":"local","createdByName":"本机","createdAt":now()}));groups.len()-1});
        groups[i]["name"]=json!(name);groups[i]["remark"]=json!(s(&p["remark"]).trim().chars().take(200).collect::<String>());
        groups[i].clone()
    }else{
        let (from,to)=if ch=="groups:merge"{(s(&p["sourceId"]),s(&p["targetId"]))}else{(id,"")};
        ensure!(from!=to && (ch=="groups:delete" || groups.iter().any(|g|g["id"]==to)),"无效的分组");
        let source=groups.iter().find(|g|g["id"]==from).context("原分组不存在")?["name"].clone();
        groups.retain(|g|g["id"]!=from);
        let mut moved=0;
        for mut e in db.all(true)?{
            if e["payload"]["row"]["groupId"]==from{e["payload"]["row"]["groupId"]=json!(to);save(db,&mut e)?;moved+=1}
        }
        if to.is_empty(){json!(true)}else{json!({"moved":moved,"sourceName":source,"targetName":groups.iter().find(|g|g["id"]==to).unwrap()["name"]})}
    };
    db.save_collection("groups",&groups)?;Ok(result)
 }),
 "proxies:list"=>{
    let mut proxies=db.collection("proxies")?;
    if p["includeBindings"]==true{
        let entries=db.all(true)?;
        for proxy in &mut proxies{proxy["bindingCount"]=json!(entries.iter().filter(|e|e["payload"]["row"]["proxyId"]==proxy["id"]).count())}
    }
    Ok(V::Array(proxies))
 }
 "proxies:bindings"|"extensions:bindings"=>{
    let ext=ch.starts_with("extensions:");
    let obj=db.collection(if ext{"extensions"}else{"proxies"})?.into_iter().find(|o|o["id"]==id).context("记录不存在")?;
    let rows=bindings(state,&db.all(true)?,|e|if ext{applies(&obj,s(&e["id"]))}else{e["payload"]["row"]["proxyId"]==id});
    Ok(if ext{json!({"all":obj["environmentIds"].is_null(),"rows":rows})}else{rows})
 }
 "proxies:update-bindings"=>db.transact(||{
    let id=s(&p["proxyId"]);
    let proxy=db.collection("proxies")?.into_iter().find(|o|o["id"]==id).context("代理不存在")?;
    let selected=arr(&p["environmentIds"]);
    let entries=db.all(true)?;
    ensure!(selected.iter().all(|v|entries.iter().any(|e|e["id"]==*v)),"环境已不存在");
    let mut count=0;
    for mut e in entries{
        let bound=selected.contains(&e["id"]);
        if bound!=(e["payload"]["row"]["proxyId"]==id){
            if bound{set_proxy(&mut e,&proxy,id)?}else{set_proxy(&mut e,&json!({"type":"none"}),"")?}
            save(db,&mut e)?;count+=1;
        }
    }
    Ok(json!({"updated":count,"bound":selected.len()}))
 }),
 "proxies:save"|"proxies:save-many"|"proxies:delete"|"proxies:delete-many"|"proxies:update-many"=>db.transact(||{
    let mut rows=db.collection("proxies")?;
    let result=if ch.contains("delete"){
        let n=rows.len();
        rows.retain(|r|r["id"]!=id && !arr(p).contains(&r["id"]));
        if p.is_array(){json!({"deleted":n-rows.len()})}else{json!(true)}
    }else{
        let inputs=if p.is_array(){arr(p)}else{std::slice::from_ref(p)};
        let mut count=0;let mut result=V::Null;
        for item in inputs{
            if ch=="proxies:update-many"{
                if let Some(proxy)=rows.iter_mut().find(|r|r["id"]==item["id"]){merge(proxy,item.clone());proxy["updatedAt"]=json!(now());count+=1}
                continue
            }
            let host=s(&item["host"]).trim();let port=num(&item["port"]);
            if host.is_empty()||!(1..=65535).contains(&port){ensure!(p.is_array(),"请输入代理主机和端口");continue}
            if p.is_array()&&rows.iter().any(|r|r["host"]==host&&num(&r["port"])==port&&r["type"]==item["type"]&&s(&r["username"])==s(&item["username"])){continue}
            let i=rows.iter().position(|r|r["id"]==item["id"]).unwrap_or_else(||{rows.insert(0,json!({"id":uuid(),"createdAt":now(),"status":"unchecked","type":"http","latency":0,"password":"","username":""}));0});
            let key=rows[i]["id"].clone();
            merge(&mut rows[i],item.clone());rows[i]["id"]=key.clone();rows[i]["updatedAt"]=json!(now());rows[i]["port"]=json!(port);
            if s(&item["name"]).is_empty(){rows[i]["name"]=json!(format!("{host}:{port}"))}
            if !id.is_empty(){for mut e in db.all(true)?{if e["payload"]["row"]["proxyId"]==key{set_proxy(&mut e,&rows[i],s(&key))?;save(db,&mut e)?;}}}
            result=rows[i].clone();count+=1;
        }
        if ch=="proxies:update-many"{json!({"updated":count})}else if p.is_array(){json!({"added":count,"skipped":inputs.len()-count})}else{result}
    };
    db.save_collection("proxies",&rows)?;Ok(result)
 }),
 _=>bail!("未知工作区操作 {ch}")
 }
}
