'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createUpdateInstallGuard, assertProtectedPathsOutsideInstallation } = require('../update-install-guard');

function fixture(t, overrides = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'envora-update-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const installation = path.join(root, 'app');
  const data = path.join(root, 'data');
  fs.mkdirSync(installation);
  fs.mkdirSync(data);
  const events = [];
  let state = { status: 'downloaded' };
  const guard = createUpdateInstallGuard({
    getState: () => state,
    getBusy: async () => { events.push('busy-check'); return false; },
    confirm: async () => { events.push('confirm'); return true; },
    flush: async () => { events.push('flush'); },
    install: () => { events.push('install'); state = { status: 'installing' }; },
    setLaunchBlocked: value => events.push(value ? 'lock' : 'unlock'),
    getInstallationDirectory: () => installation,
    getProtectedPaths: () => [data],
    ...overrides,
  });
  return { guard, events, root, installation, data };
}

test('installation requires confirmation, repeated safety checks and completed flush', async t => {
  const { guard, events } = fixture(t);
  assert.deepEqual(await guard.run(), { started: true, canceled: false });
  assert.deepEqual(events, ['lock', 'busy-check', 'confirm', 'busy-check', 'flush', 'busy-check', 'install']);
  assert.equal(guard.isBusy(), true);
  await guard.run();
  assert.equal(events.filter(value => value === 'install').length, 1);
  guard.release();
  assert.equal(events.at(-1), 'unlock');
});

test('an update that has not downloaded can never prompt or install', async t => {
  const { guard, events } = fixture(t, { getState: () => ({ status: 'available' }) });
  await assert.rejects(guard.run(), /先完成新版下载/);
  assert.deepEqual(events, ['lock', 'unlock']);
  assert.equal(guard.isBusy(), false);
});

test('running browsers block installation before confirmation', async t => {
  const { guard, events } = fixture(t, { getBusy: async () => true });
  await assert.rejects(guard.run(), /全部关闭/);
  assert.deepEqual(events, ['lock', 'unlock']);
});

test('canceling the native confirmation restores launching and leaves data intact', async t => {
  const { guard, events, data } = fixture(t, { confirm: async () => false });
  const identity = path.join(data, 'identity.fixture');
  fs.writeFileSync(identity, 'unchanged identity');
  assert.deepEqual(await guard.run(), { started: false, canceled: true });
  assert.equal(events.at(-1), 'unlock');
  assert.equal(events.includes('install'), false);
  assert.equal(fs.readFileSync(identity, 'utf8'), 'unchanged identity');
});

test('a browser discovered after confirmation prevents installing', async t => {
  let checks = 0;
  const { guard, events } = fixture(t, { getBusy: async () => ++checks > 1 });
  await assert.rejects(guard.run(), /全部关闭/);
  assert.equal(events.includes('install'), false);
  assert.equal(events.at(-1), 'unlock');
});

test('process discovery failures fail closed and restore launching', async t => {
  const { guard, events } = fixture(t, { getBusy: async () => { throw Error('process query failed'); } });
  await assert.rejects(guard.run(), /process query failed/);
  assert.equal(events.includes('install'), false);
  assert.equal(events.at(-1), 'unlock');
});

test('flush failures leave downloaded update available for retry', async t => {
  let fail = true;
  const { guard, events } = fixture(t, { flush: async () => { if (fail) throw Error('disk busy'); } });
  await assert.rejects(guard.run(), /disk busy/);
  assert.equal(events.includes('install'), false);
  assert.equal(events.at(-1), 'unlock');
  fail = false;
  assert.equal((await guard.run()).started, true);
});

test('concurrent install clicks share one confirmation and one installation', async t => {
  let resolveConfirmation;
  let confirmations = 0;
  const confirmed = new Promise(resolve => { resolveConfirmation = resolve; });
  const { guard, events } = fixture(t, { confirm: () => { confirmations++; return confirmed; } });
  const first = guard.run();
  const second = guard.run();
  assert.equal(first, second);
  resolveConfirmation(true);
  await Promise.all([first, second]);
  assert.equal(confirmations, 1);
  assert.equal(events.filter(value => value === 'install').length, 1);
});

test('an install error restores the launch gate', async t => {
  const { guard, events } = fixture(t, { install: () => false });
  await assert.rejects(guard.run(), /未能启动更新安装/);
  assert.equal(events.at(-1), 'unlock');
  assert.equal(guard.isBusy(), false);
});

test('installation rejects data and not-yet-created data underneath its directory', t => {
  const { installation, data } = fixture(t);
  assert.throws(() => assertProtectedPathsOutsideInstallation(installation, [installation]), /安装目录内/);
  assert.throws(() => assertProtectedPathsOutsideInstallation(installation, [{ path: path.join(installation, 'future', 'EnvoraData'), label: '浏览器环境' }]), /浏览器环境位于/);
  assert.doesNotThrow(() => assertProtectedPathsOutsideInstallation(installation, [data, `${installation}-data`]));
});

test('a junction cannot conceal data inside the installation directory', t => {
  const { installation, root } = fixture(t);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(installation, alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => assertProtectedPathsOutsideInstallation(installation, [path.join(alias, 'future', 'EnvoraData')]), /安装目录内/);
});
