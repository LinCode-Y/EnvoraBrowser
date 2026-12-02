"use strict";
const fs = require("node:fs"), path = require("node:path");
const fail = (status, message) => Object.assign(new Error(message), { status });
const copy = value => structuredClone(value);
const replaceRetryWait = new Int32Array(new SharedArrayBuffer(4));
const storagePath = value => /^\/(environments|recycle-bin\/environments|sync)(\/|\?|$)/.test(value);
function createEnvironmentStorage({root, encode = JSON.stringify, decode = JSON.parse, onScope = () => {}, initialData}) {
  const scope = "workspace", s = { user: { id: "local" } };
  let data;
  function current() {
    if (!data) {
      const file = path.join(root, scope + ".data");
      const loaded = fs.existsSync(file) ? decode(fs.readFileSync(file)) : initialData?.() ?? {
        version: 1, entries: {}, groups: [], proxies: [], counter: 0, resourcesDirty: false
      };
      if (loaded.version !== 1 || !loaded.entries) throw Error("本地环境数据无法读取，请保留数据后检查备份");
      data = loaded;
      const numberingChanged = compactNumbers();
      if (!fs.existsSync(file) || numberingChanged) {
        try { save(); } catch (error) { data = undefined; throw error; }
      }
      onScope();
    }
    return { s, data, key: scope };
  }
  function compactNumbers() {
    const active = Object.values(data.entries)
      .filter(entry => own(entry, s) && !entry.deletedAt)
      .sort((a, b) => {
        const number = entry => Number.isSafeInteger(entry.number) && entry.number > 0 ? entry.number : Number.MAX_SAFE_INTEGER;
        return number(a) - number(b) || String(a.payload.row.createdAt || '').localeCompare(String(b.payload.row.createdAt || '')) || String(a.id).localeCompare(String(b.id));
      });
    let changed = data.counter !== active.length;
    active.forEach((entry, index) => {
      const number = index + 1;
      if (entry.number !== number || entry.payload.row.number !== number) changed = true;
      entry.number = number;
      entry.payload.row.number = number;
    });
    data.counter = active.length;
    return changed;
  }
  function save() {
    compactNumbers();
    const file = path.join(root, scope + ".data");
    fs.mkdirSync(root, { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, encode(data));
    for (let attempt = 0; ; attempt++) {
      try { fs.renameSync(tmp, file); break; }
      catch (error) {
        // Windows indexers and scanners can briefly lock the destination.
        // Retain atomic replacement: never delete the committed store first.
        if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
        Atomics.wait(replaceRetryWait, 0, 0, 10 * 2 ** attempt);
      }
    }
  }
  function own(entry, s) {
    return !entry.ownerId || entry.ownerId === s.user.id;
  }
  function entries() {
    const { s, data: d } = current();
    return Object.values(d.entries).filter((e) => own(e, s));
  }
  function get(id) {
    const { s, data: d } = current();
    const e = d.entries[String(id)];
    if (!e || !own(e, s))
      throw fail(404, "本机未保存此环境");
    return e;
  }
  function rememberRuntime(rows) {
    current();
    let changed = false;
    for (const row of rows) {
      const e = data.entries[String(row.id)];
      if (e && (e.runtime?.profilePath !== row.profilePath || e.runtime?.configPath !== row.configPath)) {
        changed = true;
        e.runtime = {
          profilePath: row.profilePath,
          configPath: row.configPath,
        };
      }
    }
    if (changed) save();
  }
  function cleanRow(row) {
    const next = { ...row };
    for (const k of [
      "status",
      "automationPort",
      "output",
      "profilePath",
      "configPath",
      "cloudLease",
      "cloudPermission",
      "cloudOwnerId",
      "cloudOwnerName",
      "cloudAssignedCount",
      "cloudProfileSnapshotId",
      "isFavorite",
    ])
      delete next[k];
    return next;
  }
  function metadata(e) {
    return {
      id: e.id,
      name: e.payload.row.name || "",
      number: e.number,
      groupId: e.payload.row.groupId || "",
      revision: e.revision || 1,
      permission: "manager",
      ownerId: e.ownerId,
      isFavorite: !!e.favorite,
      row: { ...copy(e.payload.row), number: e.number },
      config: copy(e.payload.config),
      createdAt: e.payload.row.createdAt,
      deletedAt: e.deletedAt,
      storageMode: "local",
    };
  }
  function local(url, options = {}) {
    const { s } = current(),
      u = new URL(url, "http://local"),
      p = u.pathname,
      method = options.method || "GET",
      b = options.body || {};
    if (p === "/sync") {
      if (method === "POST") {
        for (const kind of ["groups", "proxies"])
          if (Array.isArray(b.resources?.[kind]))
            data[kind] = copy(b.resources[kind]);
        data.resourcesDirty = true;
        save();
      }
      return {
        resources: { groups: copy(data.groups), proxies: copy(data.proxies) },
        versions: {},
        serverTime: new Date().toISOString(),
      };
    }
    if (p === "/environments" && method === "POST") {
      const old = data.entries[b.id];
      if (old && !own(old, s)) throw fail(403, "不能修改其他账号的环境");
      if (old?.deletedAt) throw fail(409, "环境位于回收站，请先恢复");
      const number = old?.number || ++data.counter;
      data.entries[b.id] = {
        ...old,
        id: b.id,
        ownerId: s.user.id,
        number,
        payload: copy(b.payload),
        revision: (old?.revision || 0) + 1,
        dirty: true,
      };
      data.entries[b.id].payload.row.number = number;
      if (!old && !data.entries[b.id].payload.row.name)
        data.entries[b.id].payload.row.name = `环境 ${number}`;
      save();
      return { id: b.id, number, revision: data.entries[b.id].revision };
    }
    if (p === "/environments" && method === "GET") {
      let rows = entries()
        .filter((e) => !e.deletedAt)
        .map(metadata)
        .sort((a, b) => b.number - a.number);
      const q = Object.fromEntries(u.searchParams),
        contains = (value, query) =>
          !query ||
          String(value || "")
            .toLowerCase()
            .includes(String(query).trim().toLowerCase());
      rows = rows.filter((e) => {
        const row = e.row;
        return (
          (q.favoritesOnly !== "true" || e.isFavorite) &&
          (!q.groupId ||
            q.groupId === "__all__" ||
            (q.groupId === "__ungrouped__"
              ? !e.groupId
              : e.groupId === q.groupId)) &&
          contains(e.name, q.nameQuery) &&
          contains(e.id, q.idQuery) &&
          contains(row.exitIp, q.ipQuery) &&
          contains(JSON.stringify(row.accounts || []), q.accountQuery) &&
          contains([row.notes, ...(row.tags || [])].join(" "), q.notesQuery) &&
          contains(JSON.stringify(row), q.query)
        );
      });
      if (!u.searchParams.has("page")) return rows;
      const page = Math.max(1, Number(q.page) || 1),
        pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 20));
      return {
        rows: rows.slice((page - 1) * pageSize, page * pageSize),
        total: rows.length,
        page,
        pageSize,
      };
    }
    if (p === "/recycle-bin/environments" && method === "GET")
      return entries()
        .filter((e) => e.deletedAt)
        .map(metadata);
    const match = p.match(
      /^\/(?:recycle-bin\/)?environments\/([^/]+)(?:\/(favorite|lease|restore))?$/,
    );
    if (!match) throw fail(404, "本地操作不存在");
    const id = decodeURIComponent(match[1]),
      action = match[2],
      e = get(id);
    if (action === "lease") return { local: true };
    if (action === "favorite") {
      e.favorite = b.favorite === true;
      save();
      return { id, isFavorite: e.favorite };
    }
    if (action === "restore") {
      if (e.deletedAt) e.number = data.counter + 1;
      e.deletedAt = null;
      e.dirty = true;
      save();
      return { id, restored: true, revision: e.revision };
    }
    if (method === "DELETE") {
      if (p.startsWith("/recycle-bin/")) {
        delete data.entries[id];
        save();
        return { removed: true };
      }
      e.deletedAt = new Date().toISOString();
      e.dirty = true;
      save();
      return { deleted: true };
    }
    if (method === "GET" && !e.deletedAt)
      return {
        id,
        number: e.number,
        revision: e.revision || 1,
        permission: "manager",
        payload: copy(e.payload),
        storageMode: "local",
      };
    throw fail(404, "本机环境不存在");
  }
  function runtimeRows() {
    return entries()
      .filter((e) => !e.deletedAt)
      .map((e) => ({
        ...copy(e.payload.row),
        ...e.runtime,
        id: e.id,
        number: e.number,
        status: "stopped",
        automationPort: 0,
        cloudPermission: "manager",
        cloudOwnerId: e.ownerId,
      }));
  }
  function profileDirty(id, value) {
    const e = get(id);
    if (value !== undefined) {
      e.profileDirty = value;
      save();
    }
    return !!e.profileDirty;
  }
  return {
    state: async () => false, peek: () => false,
    request: async (url, options = {}) => local(url, options),
    local, current, get, entries, runtimeRows, rememberRuntime, profileDirty, save, storagePath
  };
}
module.exports = { createEnvironmentStorage, storagePath };
