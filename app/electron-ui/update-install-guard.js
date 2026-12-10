'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Resolve existing ancestors as well: a future data directory may be below a
// junction even when the directory itself has not been created yet.
function physicalPath(value) {
  const absolute = path.resolve(value);
  try {
    fs.lstatSync(absolute);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = path.dirname(absolute);
    if (parent === absolute) throw error;
    return path.join(physicalPath(parent), path.basename(absolute));
  }
  // An existing but broken junction is not an ordinary missing directory.
  return fs.realpathSync.native(absolute);
}

function isWithin(directory, candidate) {
  const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
  const relative = path.relative(normalize(directory), normalize(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function assertProtectedPathsOutsideInstallation(installationDirectory, protectedPaths) {
  if (typeof installationDirectory !== 'string' || !path.isAbsolute(installationDirectory)) {
    throw new Error('无法确认软件安装位置，暂时不能安装更新。');
  }
  const installation = physicalPath(installationDirectory);
  for (const entry of protectedPaths || []) {
    const value = typeof entry === 'string' ? entry : entry?.path;
    if (!value) continue;
    if (typeof value !== 'string' || !path.isAbsolute(value)) {
      throw new Error('无法确认数据存储位置，暂时不能安装更新。');
    }
    if (isWithin(installation, physicalPath(value))) {
      const label = typeof entry === 'object' && entry.label ? entry.label : '数据';
      throw new Error(`${label}位于软件安装目录内。请先将数据迁移到安装目录之外并重启软件，再安装更新，以保留原有数据。`);
    }
  }
}

function createUpdateInstallGuard({
  getState,
  getBusy,
  confirm,
  flush,
  install,
  setLaunchBlocked,
  getInstallationDirectory,
  getProtectedPaths,
}) {
  let task = null;
  let started = false;

  function requireDownloaded() {
    if (getState()?.status !== 'downloaded') throw new Error('请先完成新版下载，再重启安装。');
  }

  async function assertSafe() {
    assertProtectedPathsOutsideInstallation(getInstallationDirectory(), getProtectedPaths());
    // Do not infer "no browsers" from a failed process query. The caller must
    // reject if the system process snapshot cannot be obtained.
    if (await getBusy()) throw new Error('仍有浏览器环境正在运行、启动或关闭，请全部关闭后再重启安装。');
  }

  function release() {
    started = false;
    setLaunchBlocked(false);
  }

  async function execute() {
    setLaunchBlocked(true);
    try {
      requireDownloaded();
      await assertSafe();
      if (!await confirm()) return { started: false, canceled: true };
      requireDownloaded();
      await assertSafe();
      // Flush before quitAndInstall: electron-updater starts the installer
      // before it asks Electron to quit, so before-quit is too late for this.
      await flush();
      requireDownloaded();
      await assertSafe();
      const result = await install();
      if (result === false || getState()?.status === 'error') {
        throw new Error(getState()?.error || '未能启动更新安装，请重试。');
      }
      started = true;
      return { started: true, canceled: false };
    } finally {
      if (!started) release();
    }
  }

  return {
    run() {
      if (task) return task;
      if (started) return Promise.resolve({ started: true, canceled: false });
      task = execute().finally(() => { task = null; });
      return task;
    },
    release,
    isBusy: () => task !== null || started,
  };
}

module.exports = { createUpdateInstallGuard, assertProtectedPathsOutsideInstallation };
