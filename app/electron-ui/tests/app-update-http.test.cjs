'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const crypto = require('node:crypto');
const { NsisUpdater } = require('electron-updater');
const { ElectronHttpExecutor } = require('electron-updater/out/electronHttpExecutor');
const { createAppUpdateService } = require('../app-update');

// Exercise the shipped updater's parsing, download and SHA-512 verification
// against a local HTTP fixture. Only Electron's transport and OS installation
// are replaced; no real installer or user's data is ever opened.
class FixtureExecutor extends ElectronHttpExecutor {
  createRequest(options, callback) { return http.request(options, callback); }
}

async function fixture(t, { corrupt = false, version = '1.1.100' } = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'envora-update-http-'));
  const userData = path.join(directory, 'user-data');
  fs.mkdirSync(userData);
  const sentinel = path.join(userData, 'existing-environment.data');
  const savedData = Buffer.from('fixture environment / cookies / proxy settings');
  fs.writeFileSync(sentinel, savedData);
  const payload = crypto.randomBytes(96 * 1024);
  const checksum = crypto.createHash('sha512').update(payload).digest('base64');
  const filename = `Envora-Setup-${version}.exe`;
  let packageRequests = 0;
  const server = http.createServer((request, response) => {
    if (new URL(request.url, 'http://localhost').pathname === '/latest.yml') {
      response.end(`version: ${version}\nfiles:\n  - url: ${filename}\n    sha512: ${checksum}\n    size: ${payload.length}\npath: ${filename}\nsha512: ${checksum}\nreleaseDate: '2026-12-09T00:00:00Z'\nreleaseNotes: 'Fixture update'\n`);
    } else if (request.url === `/${filename}`) {
      packageRequests += 1;
      const body = corrupt ? Buffer.alloc(payload.length) : payload;
      response.writeHead(200, { 'Content-Length': body.length });
      response.end(body);
    } else { response.writeHead(404); response.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const config = path.join(directory, 'app-update.yml');
  fs.writeFileSync(config, `provider: generic\nurl: http://127.0.0.1:${server.address().port}/\nupdaterCacheDirName: fixture-updates\n`);
  let quitHandlers = 0;
  let installCalls = 0;
  const updater = new NsisUpdater(null, {
    version: '1.1.94', name: 'Envora fixture', isPackaged: true,
    appUpdateConfigPath: config, userDataPath: userData, baseCachePath: directory,
    whenReady: async () => {}, onQuit: () => { quitHandlers += 1; },
    quit: () => { throw new Error('A fixture must never quit the real app'); },
  });
  updater.httpExecutor = new FixtureExecutor();
  updater.disableDifferentialDownload = true;
  updater.logger = { info() {}, warn() {}, error() {}, debug() {} };
  updater.quitAndInstall = (silent, restart) => {
    assert.equal(silent, true);
    assert.equal(restart, true);
    installCalls += 1;
  };
  const service = createAppUpdateService({ updater, currentVersion: '1.1.94', preferencesPath: path.join(userData, 'app-update-settings.json') });
  t.after(async () => {
    service.dispose();
    await new Promise(resolve => server.close(resolve));
    assert.deepEqual(fs.readFileSync(sentinel), savedData);
    assert.ok(path.basename(directory).startsWith('envora-update-http-'));
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { service, updater, payload, packageRequests: () => packageRequests, quitHandlers: () => quitHandlers, installCalls: () => installCalls };
}

test('real updater checks, downloads and verifies only after requested; install stays explicit', async t => {
  const f = await fixture(t);
  assert.equal((await f.service.check()).status, 'available');
  assert.equal(f.service.getState().version, '1.1.100');
  assert.equal(f.packageRequests(), 0);
  assert.equal((await f.service.download()).status, 'downloaded');
  assert.deepEqual(fs.readFileSync(f.updater.installerPath), f.payload);
  assert.equal(f.packageRequests(), 1);
  assert.equal(f.quitHandlers(), 0, 'ordinary app quit must not install');
  assert.equal(f.installCalls(), 0);
  f.service.install();
  assert.equal(f.installCalls(), 1);
});

test('real updater rejects a damaged installer and never enables installation', async t => {
  const f = await fixture(t, { corrupt: true });
  await f.service.check();
  assert.equal((await f.service.download()).status, 'error');
  assert.match(f.service.getState().error, /校验失败/);
  assert.throws(() => f.service.install(), /完成新版下载/);
  assert.equal(f.installCalls(), 0);
});

test('real updater does not offer an older version', async t => {
  const f = await fixture(t, { version: '1.1.93' });
  assert.equal((await f.service.check()).status, 'not-available');
  await f.service.download();
  assert.equal(f.packageRequests(), 0);
});
