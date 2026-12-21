use crate::*;
use codec::Codec;
use rusqlite::{params, params_from_iter, Connection};
const TABLES: [&str; 3] = ["groups", "proxies", "extensions"];
use std::cell::RefCell;
// Never put searchable plaintext on disk. Keep the UI projection only.
// Config blobs remain in SQLite until an edit or launch needs them.
struct Summary {
    data: V,
    fields: [String; 5],
    favorite: bool,
    group: String,
}
impl Summary {
    fn from(mut e: V) -> Self {
        e["payload"].as_object_mut().unwrap().remove("config");
        let row = &e["payload"]["row"];
        let name = s(&row["name"]).to_lowercase();
        let id = s(&e["id"]).to_lowercase();
        let tags = if row["tags"].is_array() {
            arr(&row["tags"])
                .iter()
                .map(s)
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            s(&row["tags"]).to_owned()
        };
        let notes = format!("{} {tags}", s(&row["notes"])).to_lowercase();
        let keyword = format!("{name}\n{id}\n{notes}");
        let fields = [name, id, s(&row["exitIp"]).to_lowercase(), notes, keyword];
        Self {
            favorite: e["favorite"] == true,
            group: group(&e).into(),
            data: e,
            fields,
        }
    }
}
pub struct Store {
    db: Connection,
    codec: Codec,
    pub root: PathBuf,
    previous: Vec<PathBuf>,
    index: RefCell<HashMap<String, Summary>>,
}
fn number(e: &V) -> i64 {
    num(&e["number"])
}
fn active(e: &V) -> bool {
    e["deletedAt"].is_null() && matches!(s(&e["ownerId"]), "" | "local")
}
fn group(e: &V) -> &str {
    s(&e["payload"]["row"]["groupId"])
}
fn remap(v: &mut V, root: &Path, previous: &[PathBuf]) {
    match v {
        V::Object(o) => {
            for (k, v) in o {
                if matches!(
                    k.as_str(),
                    "profilePath" | "configPath" | "executable" | "path"
                ) && v.is_string()
                {
                    let p = Path::new(s(v));
                    if !p.starts_with(root) {
                        if let Some(rel) = previous.iter().find_map(|old| p.strip_prefix(old).ok())
                        {
                            *v = json!(root.join(rel))
                        }
                    }
                } else {
                    remap(v, root, previous)
                }
            }
        }
        V::Array(a) => {
            for v in a {
                remap(v, root, previous)
            }
        }
        _ => (),
    }
}
impl Store {
    pub fn id_taken(&self, id: &str) -> Result<bool> {
        Ok(self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM environments WHERE id GLOB ?)",
            [format!("{id}*")],
            |r| r.get(0),
        )?)
    }
    pub fn insert(&self, e: &V) -> Result<()> {
        self.transact(|| {
            ensure!(!self.id_taken(s(&e["id"]))?, "环境编号已存在");
            self.put(e)?;
            let mut meta = self.meta()?;
            meta["counter"] = e["number"].clone();
            self.db.execute(
                "UPDATE workspace SET payload=? WHERE id=1",
                [self.codec.encode("workspace", "1", &meta)?],
            )?;
            Ok(())
        })
    }
    pub fn group_counts(&self) -> Result<HashMap<String, usize>> {
        let mut q = self.db.prepare_cached(
            "SELECT group_id,count(*) FROM environments WHERE active=1 GROUP BY group_id",
        )?;
        let groups = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<HashMap<_, _>>>()?;
        Ok(groups)
    }
    pub fn open(root: &Path, previous: Vec<PathBuf>) -> Result<Self> {
        let dir = root.join("local-environments");
        fs::create_dir_all(&dir)?;
        let path = dir.join("workspace.sqlite");

        let new = !path.try_exists()?;
        let codec = Codec::open(root, new)?;
        let staging = if new {
            Some(tempfile::NamedTempFile::new_in(&dir)?)
        } else {
            None
        };
        let db = Connection::open(staging.as_ref().map(|t| t.path()).unwrap_or(&path))?;
        db.execute_batch(
            "PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF",
        )?;
        let store = Self {
            db,
            codec,
            root: root.to_owned(),
            previous,
            index: RefCell::default(),
        };
        if let Some(temp) = staging {
            store.initialize()?;
            store.verify()?;
            let previous = store.previous.clone();
            drop(store);
            temp.persist_noclobber(&path)?;
            return Self::open(root, previous);
        }
        store.verify()?;
        Ok(store)
    }

    fn initialize(&self) -> Result<()> {
        let initial = json!({"version":1,"counter":0,"resourcesDirty":false});
        let tx = self.db.unchecked_transaction()?;
        tx.execute_batch("CREATE TABLE workspace(id INTEGER PRIMARY KEY CHECK(id=1),payload BLOB NOT NULL) STRICT;
    CREATE TABLE environments(id TEXT PRIMARY KEY,number INTEGER NOT NULL,active INTEGER NOT NULL,favorite INTEGER NOT NULL,group_id TEXT NOT NULL,payload BLOB NOT NULL) STRICT;
    CREATE INDEX environment_page ON environments(active,number DESC);
    CREATE INDEX environment_favorites ON environments(active,favorite,number DESC);
    CREATE INDEX environment_group ON environments(active,group_id,number DESC);
    PRAGMA user_version=1;")?;
        for table in TABLES {
            tx.execute_batch(&format!("CREATE TABLE {table}(id TEXT PRIMARY KEY,position INTEGER NOT NULL,payload BLOB NOT NULL) STRICT;"))?;
        }
        tx.execute(
            "INSERT INTO workspace VALUES(1,?)",
            [self.codec.encode("workspace", "1", &initial)?],
        )?;
        tx.commit()?;
        Ok(())
    }

    fn verify(&self) -> Result<()> {
        ensure!(
            self.db
                .query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?
                == 1
                && self.meta()?["version"] == 1,
            "不支持此工作区版本"
        );
        ensure!(
            self.db
                .query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))?
                == "ok",
            "数据库校验失败"
        );
        for table in TABLES {
            self.collection(table)?;
        }
        let mut index = HashMap::new();
        let mut q = self
            .db
            .prepare("SELECT id,number,active,favorite,group_id,payload FROM environments")?;
        let mut rows = q.query([])?;
        while let Some(r) = rows.next()? {
            let mut e = self
                .codec
                .summary(r.get_ref(0)?.as_str()?, r.get_ref(5)?.as_blob()?)?;
            if !self.previous.is_empty() {
                remap(&mut e, &self.root, &self.previous)
            }
            ensure!(
                e["id"] == r.get::<_, String>(0)?
                    && number(&e) == r.get::<_, i64>(1)?
                    && active(&e) == r.get::<_, bool>(2)?
                    && (e["favorite"] == true) == r.get::<_, bool>(3)?
                    && group(&e) == r.get::<_, String>(4)?
                    && e["payload"]["row"].is_object(),
                "环境索引与保存的数据不一致"
            );
            if active(&e) {
                index.insert(s(&e["id"]).to_owned(), Summary::from(e));
            }
        }
        *self.index.borrow_mut() = index;
        Ok(())
    }
    fn decode(&self, table: &str, id: &str, b: Vec<u8>) -> Result<V> {
        let mut v = self.codec.decode(table, id, &b)?;
        if !self.previous.is_empty() {
            remap(&mut v, &self.root, &self.previous);
        }
        Ok(v)
    }
    fn meta(&self) -> Result<V> {
        self.decode(
            "workspace",
            "1",
            self.db
                .query_row("SELECT payload FROM workspace WHERE id=1", [], |r| r.get(0))?,
        )
    }
    pub fn transact<T>(&self, f: impl FnOnce() -> Result<T>) -> Result<T> {
        let result = (|| {
            let tx = self.db.unchecked_transaction()?;
            let value = f()?;
            tx.commit()?;
            Ok(value)
        })();
        if result.is_err() {
            self.verify()?;
        }
        result
    }
    pub fn collection(&self, table: &str) -> Result<Vec<V>> {
        ensure!(TABLES.contains(&table), "资源类型无效");
        let mut q = self
            .db
            .prepare_cached(&format!("SELECT id,payload FROM {table} ORDER BY position"))?;
        let mut rows = q.query([])?;
        let mut out = vec![];
        while let Some(row) = rows.next()? {
            let v = self.decode(table, row.get_ref(0)?.as_str()?, row.get(1)?)?;
            ensure!(v["id"] == row.get::<_, String>(0)?, "资源标识不符");
            out.push(v)
        }
        Ok(out)
    }
    pub fn save_collection(&self, table: &str, rows: &[V]) -> Result<()> {
        let previous = self.collection(table)?;
        let mut seen = std::collections::HashSet::new();
        for (i, v) in rows.iter().enumerate() {
            let id = s(&v["id"]);
            ensure!(!id.is_empty() && seen.insert(id), "资源标识缺失或重复");
            if previous.get(i) == Some(v) {
                continue;
            }
            self.db.execute(&format!("INSERT INTO {table} VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET position=excluded.position,payload=excluded.payload"),params![id,i,self.codec.encode(table,id,v)?])?;
        }
        for row in previous {
            let id = s(&row["id"]);
            if !seen.contains(id) {
                self.db
                    .execute(&format!("DELETE FROM {table} WHERE id=?"), [id])?;
            }
        }
        Ok(())
    }
    pub fn entry(&self, id: &str) -> Result<V> {
        let v = self.decode(
            "environments",
            id,
            self.db
                .query_row("SELECT payload FROM environments WHERE id=?", [id], |r| {
                    r.get(0)
                })
                .context("环境不存在")?,
        )?;
        ensure!(matches!(s(&v["ownerId"]), "" | "local"), "没有权限");
        Ok(v)
    }
    pub fn get(&self, id: &str) -> Result<V> {
        let e = self.entry(id)?;
        ensure!(active(&e), "环境在回收站中");
        Ok(e)
    }
    pub fn put(&self, e: &V) -> Result<()> {
        ensure!(
            valid_id(s(&e["id"])) && e["payload"]["row"].is_object(),
            "无效环境 ID 或记录"
        );
        self.db.execute("INSERT INTO environments(id,number,active,favorite,group_id,payload) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET number=excluded.number,active=excluded.active,favorite=excluded.favorite,group_id=excluded.group_id,payload=excluded.payload",
      params![s(&e["id"]),number(e),active(e),e["favorite"]==true,group(e),self.codec.encode("environments",s(&e["id"]),e)?])?;
        if active(e) {
            self.index
                .borrow_mut()
                .insert(s(&e["id"]).to_owned(), Summary::from(e.clone()));
        } else {
            self.index.borrow_mut().remove(s(&e["id"]));
        }
        Ok(())
    }
    pub fn purge(&self, id: &str) -> Result<()> {
        ensure!(
            !self.entry(id)?["deletedAt"].is_null(),
            "请先将环境移入回收站"
        );
        self.db
            .execute("DELETE FROM environments WHERE id=? AND active=0", [id])?;
        Ok(())
    }
    pub fn compact(&self) -> Result<()> {
        let mut count = 0;
        for mut e in self.all(true)?.into_iter().rev() {
            count += 1;
            if number(&e) != count || e["payload"]["row"]["number"] != count {
                e["number"] = json!(count);
                e["payload"]["row"]["number"] = json!(count);
                self.put(&e)?;
            }
        }
        let mut m = self.meta()?;
        if m["counter"] != count {
            m["counter"] = json!(count);
            self.db.execute(
                "UPDATE workspace SET payload=? WHERE id=1",
                [self.codec.encode("workspace", "1", &m)?],
            )?;
        }
        Ok(())
    }
    pub fn next(&self) -> Result<i64> {
        Ok(self.db.query_row(
            "SELECT COALESCE(MAX(number),0)+1 FROM environments WHERE active=1",
            [],
            |r| r.get(0),
        )?)
    }
    fn query(&self, filter: &str, values: &[String]) -> Result<Vec<V>> {
        let mut q = self.db.prepare_cached(&format!(
            "SELECT id,payload FROM environments WHERE {filter}"
        ))?;
        let mut rows = q.query(params_from_iter(values))?;
        let mut out = vec![];
        while let Some(r) = rows.next()? {
            out.push(self.decode("environments", r.get_ref(0)?.as_str()?, r.get(1)?)?);
        }
        Ok(out)
    }
    pub fn all(&self, live: bool) -> Result<Vec<V>> {
        self.query(
            if live {
                "active=1 ORDER BY number DESC"
            } else {
                "active=0"
            },
            &[],
        )
    }
    pub fn page(&self, input: &V) -> Result<(Vec<V>, usize, usize, usize)> {
        let mut filter = "active=1".to_owned();
        let mut values = vec![];
        if input["favoritesOnly"] == true {
            filter.push_str(" AND favorite=1")
        }
        match s(&input["groupId"]) {
            "" | "__all__" => (),
            id => {
                filter.push_str(" AND group_id=?");
                values.push(if id == "__ungrouped__" {
                    String::new()
                } else {
                    id.to_owned()
                })
            }
        }
        let page = num(&input["page"]).max(1) as usize;
        let size = match num(&input["pageSize"]) {
            0 => 20,
            n => n.clamp(1, 100) as usize,
        };
        let offset = (page - 1).saturating_mul(size);
        let terms = ["nameQuery", "idQuery", "ipQuery", "notesQuery", "query"]
            .map(|k| s(&input[k]).trim().to_lowercase());
        let account = s(&input["accountQuery"]).trim().to_lowercase();
        let index = self.index.borrow();
        let select = input["selectionOnly"] == true;
        if !select && terms.iter().all(String::is_empty) && account.is_empty() {
            let total = self.db.query_row(
                &format!("SELECT COUNT(*) FROM environments WHERE {filter}"),
                params_from_iter(&values),
                |r| r.get(0),
            )?;
            values.extend([size.to_string(), offset.to_string()]);
            let mut q = self.db.prepare_cached(&format!(
                "SELECT id FROM environments WHERE {filter} ORDER BY number DESC LIMIT ? OFFSET ?"
            ))?;
            let mut cursor = q.query(params_from_iter(&values))?;
            let mut entries = vec![];
            while let Some(row) = cursor.next()? {
                entries.push(
                    index
                        .get(row.get_ref(0)?.as_str()?)
                        .context("列表索引不一致")?
                        .data
                        .clone(),
                );
            }
            return Ok((entries, total, page, size));
        }
        let mut matches = index
            .values()
            .filter(|item| {
                (input["favoritesOnly"] != true || item.favorite)
                    && values.first().is_none_or(|g| item.group == *g)
                    && item
                        .fields
                        .iter()
                        .zip(&terms)
                        .all(|(value, k)| k.is_empty() || value.contains(k))
                    && (account.is_empty()
                        || item.data["payload"]["row"]["accounts"]
                            .to_string()
                            .to_lowercase()
                            .contains(&account))
            })
            .collect::<Vec<_>>();
        matches.sort_unstable_by_key(|x| std::cmp::Reverse(number(&x.data)));
        let total = matches.len();
        let entries = matches
            .into_iter()
            .skip(if select { 0 } else { offset })
            .take(if select { total } else { size })
            .map(|x| x.data.clone())
            .collect();
        Ok((entries, total, page, size))
    }
}
