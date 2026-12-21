"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const http = require("node:http"),
  crypto = require("node:crypto"),
  zlib = require("node:zlib");
const { NsisUpdater } = require("electron-updater");
const { ElectronHttpExecutor } = require(
  "electron-updater/out/electronHttpExecutor",
);
const { version } = require("../package.json");
const directory =
  process.env.ENVORA_RELEASE_DIR ||
  path.resolve(__dirname, "../../../outputs/Envora-" + version);
const primary = "Envora-" + version + "-x64-setup.exe";
const alias = "Envora-Tauri-" + version + "-x64-setup.exe";
const file = (name) => path.join(directory, name);
const manifest = require("js-yaml").load(
  fs.readFileSync(file("latest.yml"), "utf8"),
);
const prefix = "/LinCode-Y/EnvoraBrowser/releases";
const tag = "v" + version;
const download = prefix + "/download/" + tag + "/";
async function hash(filename, algorithm = "sha256", encoding = "hex") {
  const h = crypto.createHash(algorithm);
  for await (const chunk of fs.createReadStream(filename)) h.update(chunk);
  return h.digest(encoding);
}

test("GitHub assets match both Tauri selectors and Electron's SHA-512 feed", async () => {
  const entries = fs
    .readFileSync(file("SHA256SUMS.txt"), "utf8")
    .trim()
    .split(/\r?\n/)
    .map((x) => x.split("  "));
  assert.deepEqual(
    entries.map((e) => e[1]),
    [primary, alias, primary + ".blockmap", "latest.yml"],
  );
  for (const [sum, name] of entries)
    assert.equal(await hash(file(name)), sum, name);
  assert.equal(entries[0][0], entries[1][0]);
  assert.equal(manifest.version, version);
  assert.equal(manifest.path, primary);
  assert.equal(manifest.sha512, await hash(file(primary), "sha512", "base64"));
  assert.deepEqual(manifest.files, [
    {
      url: primary,
      size: fs.statSync(file(primary)).size,
      sha512: manifest.sha512,
    },
  ]);
  const map = JSON.parse(
    zlib.gunzipSync(fs.readFileSync(file(primary + ".blockmap"))),
  );
  assert.equal(map.version, "2");
  assert.equal(
    map.files[0].sizes.reduce((a, b) => a + b, 0),
    manifest.files[0].size,
  );
  const { blake2b } = await import("@noble/hashes/blake2.js");
  const { sizes, checksums } = map.files[0];
  assert.equal(sizes.length, checksums.length);
  const fd = fs.openSync(file(primary), "r");
  try {
    const buffer = Buffer.alloc(32768);
    for (const [i, length] of sizes.entries()) {
      assert.ok(length > 0 && length <= buffer.length);
      assert.equal(fs.readSync(fd, buffer, 0, length, null), length);
      const digest = blake2b(buffer.subarray(0, length), { dkLen: 18 });
      assert.equal(Buffer.from(digest).toString("base64"), checksums[i]);
    }
  } finally {
    fs.closeSync(fd);
  }
});

// Use the production GitHub provider with a loopback transport. Never execute a downloaded file.
async function fixture(t, previous, corrupt = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "envora-update-test-"));
  const requests = [];
  const server = http.createServer((req, res) => {
    const route = new URL(req.url, "http://localhost").pathname;
    requests.push(route);
    if (route === prefix + ".atom")
      return res.end(
        '<feed><entry><link href="https://github.com' +
          prefix +
          "/tag/" +
          tag +
          '"/><title>' +
          tag +
          "</title></entry></feed>",
      );
    if (route === prefix + "/latest")
      return res.end(JSON.stringify({ tag_name: tag }));
    if (route === download + "latest.yml")
      return res.end(fs.readFileSync(file("latest.yml")));
    if (route === download + primary && corrupt)
      return res.end("deliberately invalid installer");
    if (
      route === download + primary ||
      route === download + primary + ".blockmap"
    ) {
      const src = file(path.basename(route));
      res.writeHead(200, { "Content-Length": fs.statSync(src).size });
      return fs.createReadStream(src).pipe(res);
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  class Loopback extends ElectronHttpExecutor {
    createRequest(options, callback) {
      assert.equal(options.hostname, "github.com");
      return http.request(
        {
          path: options.path,
          host: "127.0.0.1",
          port: server.address().port,
          headers: options.headers,
        },
        callback,
      );
    }
  }
  const config = path.join(tmp, "app-update.yml");
  fs.writeFileSync(
    config,
    "provider: github\nowner: LinCode-Y\nrepo: EnvoraBrowser\nprivate: false\nupdaterCacheDirName: envora-manager-updater\n",
  );
  const updater = new NsisUpdater(null, {
    version: previous,
    name: "Envora",
    isPackaged: true,
    appUpdateConfigPath: config,
    userDataPath: tmp,
    baseCachePath: tmp,
    whenReady: async () => {},
    onQuit() {},
    quit() {
      assert.fail("unexpected quit");
    },
  });
  updater.httpExecutor = new Loopback();
  updater.logger = null;
  let invocation;
  updater.spawnLog = async (exe, args) => {
    invocation = { exe, args };
  };
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.allowDowngrade = false;
  t.after(async () => {
    updater.removeAllListeners();
    await new Promise((resolve) => server.close(resolve));
    assert.equal(path.dirname(tmp), path.resolve(os.tmpdir()));
    assert.ok(path.basename(tmp).startsWith("envora-update-test-"));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  return { updater, requests, installed: () => invocation };
}
for (const previous of ["1.1.94", "1.1.95", "1.1.96", "1.1.97", "1.1.98"]) {
  test("Electron " + previous + " recognizes " + tag, async (t) => {
    const f = await fixture(t, previous);
    const { updateInfo } = await f.updater.checkForUpdates();
    assert.equal(updateInfo.version, version);
    assert.ok(!f.requests.includes(download + primary));
    const files = await f.updater.downloadUpdate();
    assert.ok(files.length);
    assert.equal(f.installed(), undefined);
    assert.equal(f.updater.install(true, true), true);
    assert.deepEqual(f.installed().args, ["--updated", "/S", "--force-run"]);
    assert.equal(
      await hash(f.installed().exe, "sha512", "base64"),
      manifest.sha512,
    );
  });
}
test("Electron refuses damaged payload", async (t) => {
  const f = await fixture(t, "1.1.98", true);
  await f.updater.checkForUpdates();
  await assert.rejects(f.updater.downloadUpdate());
  assert.equal(f.installed(), undefined);
});
