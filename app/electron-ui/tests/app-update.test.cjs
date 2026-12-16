'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppUpdateService } = require('../app-update');

const INFO = { version: '1.1.95', releaseDate: '2026-12-09T00:00:00Z', releaseNotes: '改进环境管理' };
const defer = () => { let resolve; let reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const tick = () => new Promise(resolve => setImmediate(resolve));

class FakeUpdater extends EventEmitter {
  checks = 0;
  downloads = 0;
  installations = [];
  info = INFO;
  available = true;
  checkImplementation = null;
  downloadImplementation = null;
  installImplementation = null;
  tokens = [];

  checkForUpdates() {
    this.checks += 1;
    if (this.checkImplementation) return this.checkImplementation();
    const token = { cancelled: false, cancel() { this.cancelled = true; } };
    this.tokens.push(token);
    return Promise.resolve({ isUpdateAvailable: this.available, updateInfo: this.info, cancellationToken: token });
  }

  async downloadUpdate(token) {
    this.downloads += 1;
    if (this.downloadImplementation) return this.downloadImplementation(token);
    this.emit('download-progress', { percent: 50, transferred: 50, total: 100, bytesPerSecond: 25 });
    this.emit('update-downloaded', this.info);
    return ['verified-setup.exe'];
  }

  quitAndInstall(...args) {
    this.installations.push(args);
    this.installImplementation?.();
  }
}

function fixture(options = {}) {
  const updater = new FakeUpdater();
  const events = [];
  let clock = Date.parse('2026-12-09T01:00:00Z');
  let id = 0;
  const timers = new Map();
  const service = createAppUpdateService({
    updater, currentVersion: '1.1.94', supported: true, onState: state => events.push(state),
    now: () => clock,
    setTimer: (callback, delay) => { const key = ++id; timers.set(key, { callback, at: clock + delay }); return key; },
    clearTimer: key => timers.delete(key),
    ...options,
  });
  return {
    updater, service, events, timers,
    async advance(ms) {
      clock += ms;
      for (const [key, value] of [...timers]) if (value.at <= clock) { timers.delete(key); value.callback(); }
      await tick();
    },
  };
}

test('configures explicit download/install, stable releases and no downgrades', () => {
  const { updater, service } = fixture();
  assert.equal(updater.autoDownload, false);
  assert.equal(updater.autoInstallOnAppQuit, false);
  assert.equal(updater.allowPrerelease, false);
  assert.equal(updater.allowDowngrade, false);
  assert.equal(updater.disableWebInstaller, true);
  assert.equal(updater.checks, 0);
  assert.throws(() => service.install(), /先完成新版下载/);
});

test('checks without downloading; only verified completion enables explicit installation', async () => {
  const { updater, service, events } = fixture();
  assert.equal((await service.check()).status, 'available');
  assert.equal(updater.downloads, 0);
  assert.throws(() => service.install(), /先完成新版下载/);
  assert.equal((await service.download()).status, 'downloaded');
  assert.equal(updater.installations.length, 0);
  assert.ok(events.some(state => state.progress?.percent === 50));
  assert.equal(service.install().status, 'installing');
  assert.deepEqual(updater.installations, [[true, true]]);
  assert.throws(() => service.install(), /先完成新版下载/);
  assert.equal(updater.installations.length, 1);
});

test('updater makes version decisions, including semver order and no downgrade', async () => {
  const { updater, service } = fixture();
  updater.info = { version: '1.1.100' };
  assert.equal((await service.check()).version, '1.1.100');
  updater.available = false;
  updater.info = { version: '1.1.93' };
  assert.equal((await service.check()).status, 'not-available');
  assert.equal((await service.download()).status, 'not-available');
  assert.equal(updater.downloads, 0);
});

test('real electron-updater semver decisions reject old/equal versions and stable-feed prereleases', async () => {
  const { NsisUpdater } = require('electron-updater');
  const updater = new NsisUpdater(null, { version: '1.1.94', isPackaged: true, whenReady: async () => {} });
  updater.logger = null;
  let version = '1.1.100';
  updater.getUpdateInfoAndProvider = async () => ({
    info: { version, files: [{ url: 'Envora-Setup.exe', sha512: 'unused-in-check-only-test' }] },
    provider: {},
  });
  const service = createAppUpdateService({ updater, currentVersion: '1.1.94' });
  assert.equal((await service.check()).status, 'available');
  version = '1.1.94';
  assert.equal((await service.check()).status, 'not-available');
  version = '1.1.93';
  assert.equal((await service.check()).status, 'not-available');
  version = '1.1.100-beta.1';
  assert.equal((await service.check()).status, 'error');
  assert.throws(() => service.install(), /先完成新版下载/);
  version = 'not-a-version';
  assert.equal((await service.check()).errorAction, 'check');
  service.dispose();
});

test('concurrent checks share one request, and manual checks bypass automatic cache', async () => {
  const { updater, service } = fixture();
  const gate = defer();
  updater.checkImplementation = () => gate.promise;
  const first = service.check();
  const second = service.check();
  await tick();
  assert.equal(updater.checks, 1);
  gate.resolve({ isUpdateAvailable: false, updateInfo: INFO });
  assert.equal((await first).status, 'not-available');
  assert.equal((await second).status, 'not-available');
  await service.check({ manual: false });
  assert.equal(updater.checks, 1);
  await service.check();
  assert.equal(updater.checks, 2);
});

test('concurrent downloads share one transfer and checks preserve downloaded state', async () => {
  const { updater, service } = fixture();
  await service.check();
  const gate = defer();
  updater.downloadImplementation = () => gate.promise;
  const first = service.download();
  const second = service.download();
  await tick();
  assert.equal(updater.downloads, 1);
  assert.equal((await service.check()).status, 'downloading');
  updater.emit('update-downloaded', INFO);
  gate.resolve(['verified-setup.exe']);
  assert.equal((await first).status, 'downloaded');
  assert.equal((await second).status, 'downloaded');
  await service.check();
  assert.equal(updater.checks, 1);
});

test('cancel wins even when completion races; retry gets a new cancellation token', async () => {
  const { updater, service } = fixture();
  await service.check();
  const gate = defer();
  updater.downloadImplementation = () => gate.promise;
  const download = service.download();
  await tick();
  const cancellation = service.cancel();
  assert.equal(updater.tokens[0].cancelled, true);
  updater.emit('update-downloaded', INFO);
  gate.resolve(['download-that-finished-during-cancel.exe']);
  assert.equal((await cancellation).status, 'available');
  await download;
  assert.throws(() => service.install(), /先完成新版下载/);
  updater.downloadImplementation = null;
  assert.equal((await service.download()).status, 'downloaded');
  assert.equal(updater.checks, 2);
  assert.equal(updater.tokens[1].cancelled, false);
});

test('error event plus rejection produces one failure and permits retry', async () => {
  const { updater, service, events } = fixture();
  await service.check();
  updater.downloadImplementation = async () => {
    const error = new Error('sha512 checksum mismatch');
    updater.emit('error', error);
    throw error;
  };
  const failed = await service.download();
  assert.equal(failed.status, 'error');
  assert.equal(failed.errorAction, 'download');
  assert.match(failed.error, /校验失败/);
  assert.equal(events.filter(state => state.status === 'error').length, 1);
  assert.throws(() => service.install(), /先完成新版下载/);
  updater.downloadImplementation = null;
  assert.equal((await service.download()).status, 'downloaded');
});

test('downloaded event alone is insufficient if its operation then fails', async () => {
  const { updater, service } = fixture();
  await service.check();
  updater.downloadImplementation = async () => {
    updater.emit('update-downloaded', INFO);
    throw new Error('cannot save update metadata');
  };
  assert.equal((await service.download()).status, 'error');
  assert.throws(() => service.install(), /先完成新版下载/);
});

test('resolved transfer without verified downloaded event cannot be installed', async () => {
  const { updater, service } = fixture();
  await service.check();
  updater.downloadImplementation = async () => ['unverified.exe'];
  assert.equal((await service.download()).status, 'error');
  assert.equal(updater.installations.length, 0);
});

test('missing release metadata reports an error, not already up to date', async () => {
  const { updater, service } = fixture();
  updater.checkImplementation = () => { throw new Error('Cannot find latest.yml in release assets'); };
  assert.match((await service.check()).error, /尚未提供更新文件/);
  assert.equal(service.getState().status, 'error');
  updater.checkImplementation = null;
  assert.equal((await service.check()).status, 'available', 'synchronous failure must not leave a cached pending promise');
});

test('network failure shows an error and recovers on the next hourly check', async () => {
  const f = fixture();
  f.updater.checkImplementation = async () => { throw new Error('net::ERR_INTERNET_DISCONNECTED'); };
  f.service.start();
  await f.advance(4999);
  assert.equal(f.updater.checks, 0);
  await f.advance(1);
  assert.equal(f.updater.checks, 1);
  assert.equal(f.service.getState().status, 'error');
  f.updater.checkImplementation = null;
  await f.advance(60 * 60 * 1000 - 1);
  assert.equal(f.updater.checks, 1);
  await f.advance(1);
  assert.equal(f.updater.checks, 2);
  assert.equal(f.service.getState().status, 'available');
});

test('one startup check and one per hour, independent of later manual checks', async () => {
  const f = fixture();
  f.service.start();
  f.service.start();
  assert.equal(f.timers.size, 1);
  await f.advance(5000);
  assert.equal(f.updater.checks, 1);
  await f.advance(30 * 60 * 1000);
  await f.service.check();
  await f.advance(30 * 60 * 1000 - 1);
  assert.equal(f.updater.checks, 2);
  await f.advance(1);
  assert.equal(f.updater.checks, 3);
  await f.advance(60 * 60 * 1000);
  assert.equal(f.updater.checks, 4);
  assert.equal(f.updater.downloads, 0);
  f.service.dispose();
  assert.equal(f.timers.size, 0);
});

test('each launch checks again despite a recent result and a legacy deadline', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envora-restart-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const preferencesPath = path.join(dir, 'updates.json');
  fs.writeFileSync(preferencesPath, JSON.stringify({
    autoCheck: false, checkedVersion: '1.1.94', nextAutomaticAt: Date.parse('2026-12-09T07:00:00Z'),
    lastResult: { status: 'not-available', info: {} },
  }));
  for (let launch = 0; launch < 2; launch++) {
    const f = fixture({ preferencesPath });
    f.service.start();
    await f.advance(5000);
    assert.equal(f.updater.checks, 1);
    assert.equal(f.timers.size, 1);
    f.service.dispose();
  }
});

test('a manual check during startup does not cause a second request at five seconds', async () => {
  const f = fixture();
  f.service.start();
  await f.advance(2000);
  await f.service.check();
  await f.advance(3000);
  assert.equal(f.updater.checks, 1);
  await f.advance(60 * 60 * 1000 - 3000);
  assert.equal(f.updater.checks, 2);
});

test('persists only update preferences and revalidates restored download metadata', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envora-update-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const preferencesPath = path.join(dir, 'updates.json');
  const userData = path.join(dir, 'workspace.data');
  fs.writeFileSync(userData, 'existing environments and accounts');
  const f = fixture({ preferencesPath });
  await f.service.check();
  assert.equal(fs.readFileSync(userData, 'utf8'), 'existing environments and accounts');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(preferencesPath))).sort(),
    ['checkedVersion', 'lastCheckedAt', 'lastResult']);
  const resumed = fixture({ preferencesPath });
  assert.equal(resumed.service.getState().status, 'available');
  assert.throws(() => resumed.service.install(), /先完成新版下载/);
  assert.equal((await resumed.service.download()).status, 'downloaded');
  assert.equal(resumed.updater.checks, 1);
});

test('changed installed version invalidates persisted version result', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'envora-update-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const preferencesPath = path.join(dir, 'updates.json');
  const f = fixture({ preferencesPath });
  await f.service.check();
  const newer = fixture({ preferencesPath, currentVersion: '1.1.95' });
  assert.equal(newer.service.getState().status, 'idle');
  assert.equal(newer.service.getState().lastCheckedAt, '');
});

test('unsupported builds do not check, download or install', async () => {
  const f = fixture({ supported: false });
  f.service.start();
  await f.advance(12 * 60 * 60 * 1000);
  assert.equal((await f.service.check()).status, 'unsupported');
  assert.equal((await f.service.download()).status, 'unsupported');
  assert.throws(() => f.service.install(), /先完成新版下载/);
  assert.equal(f.updater.checks, 0);
  assert.equal(f.updater.downloads, 0);
});

test('release notes are bounded plain text and returned state does not mutate service', async () => {
  const { updater, service } = fixture();
  updater.info = { ...INFO, releaseNotes: [{ version: '1.1.95', note: '<script>alert(1)</script>' + 'a'.repeat(40000) }] };
  const state = await service.check();
  assert.equal(state.releaseNotes.length, 32768);
  assert.match(state.releaseNotes, /<script>/, 'the UI receives inert text, not interpreted markup');
  state.status = 'downloaded';
  assert.equal(service.getState().status, 'available');
});

test('installation error remains visible and never enables install before a verified download', async () => {
  const { updater, service } = fixture();
  await service.check();
  await service.download();
  updater.installImplementation = () => updater.emit('error', new Error('EACCES'));
  const result = service.install();
  assert.equal(result.status, 'error');
  assert.equal(result.errorAction, 'install');
  assert.match(result.error, /重启软件后再试/);
  assert.equal(result.requiresRestart, true);
  assert.throws(() => service.install(), /重新打开软件/);
  assert.equal((await service.check()).errorAction, 'install');
  assert.equal((await service.download()).errorAction, 'install');
  assert.equal(updater.checks, 1);
  assert.equal(updater.downloads, 1);
});

test('dispose cancels active download, suppresses late events and removes listeners', async () => {
  const { updater, service, events } = fixture();
  await service.check();
  const gate = defer();
  updater.downloadImplementation = () => gate.promise;
  const pending = service.download();
  await tick();
  const count = events.length;
  service.dispose();
  assert.equal(updater.tokens[0].cancelled, true);
  updater.emit('error', new Error('request aborted'));
  gate.reject(new Error('cancelled'));
  await pending;
  await tick();
  assert.equal(events.length, count);
  assert.equal(updater.listenerCount('error'), 0);
  assert.equal(updater.listenerCount('download-progress'), 0);
});
