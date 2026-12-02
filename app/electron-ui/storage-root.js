const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const REGISTRY = 'storage-root.json';
const PATH_KEYS = new Set(['profilePath', 'configPath', 'previousProfilePath', 'executable', 'path']);
function samePath(a, b) { return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase(); }
function within(root, value) {
  const relative = path.relative(root, value);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}
function physicalPath(value) {
  const absolute = path.resolve(value);
  if (fs.existsSync(absolute)) return fs.realpathSync.native(absolute);
  if (path.dirname(absolute) === absolute) throw Error('目标磁盘不可用，请检查磁盘连接。');
  return path.join(physicalPath(path.dirname(absolute)), path.basename(absolute));
}

function createStorageRoot(defaultDirectory, { beforeMigrate = () => {} } = {}) {
  const file = path.join(defaultDirectory, REGISTRY);
  let state = { activeDirectory: defaultDirectory, previousDirectories: [] };
  let startupError = '';
  if (fs.existsSync(file)) {
    state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof state.activeDirectory !== 'string' || !path.isAbsolute(state.activeDirectory)
      || !Array.isArray(state.previousDirectories) || state.previousDirectories.some(value => typeof value !== 'string' || !path.isAbsolute(value))
      || (state.pendingDirectory !== undefined && (typeof state.pendingDirectory !== 'string' || !path.isAbsolute(state.pendingDirectory)))) {
      throw Error('存储主目录配置损坏，请保留数据并检查配置。');
    }
  }
  function save(next) {
    fs.mkdirSync(defaultDirectory, { recursive: true });
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(next, null, 2), { flag: 'wx' });
      fs.renameSync(temp, file);
      state = next;
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  }
  function validate(target) {
    const source = physicalPath(state.activeDirectory);
    target = physicalPath(target);
    if (within(source, target) || within(target, source)) throw Error('请选择当前主目录之外的文件夹，不能使用它的上级或子目录。');
    if (fs.existsSync(target) && (!fs.statSync(target).isDirectory() || fs.readdirSync(target).length)) throw Error('目标 EnvoraData 目录已有文件，请选择其他位置，避免覆盖数据。');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const probe = path.join(path.dirname(target), `.envora-write-${crypto.randomUUID()}`);
    fs.writeFileSync(probe, '', { flag: 'wx' });
    fs.unlinkSync(probe);
    return target;
  }
  function copyTree(source, destination, sourceRoot, targetRoot) {
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) {
      const resolved = fs.realpathSync.native(source);
      if (!within(sourceRoot, resolved)) throw Error('数据目录包含指向外部的链接，请先整理后再迁移。');
      fs.symlinkSync(path.join(targetRoot, path.relative(sourceRoot, resolved)), destination, fs.statSync(source).isDirectory() ? 'junction' : 'file');
    } else if (stat.isDirectory()) {
      fs.mkdirSync(destination, { recursive: true });
      for (const name of fs.readdirSync(source)) {
        if (samePath(source, sourceRoot) && [REGISTRY, 'instance-lock', 'SingletonLock', 'SingletonCookie', 'SingletonSocket'].includes(name)) continue;
        copyTree(path.join(source, name), path.join(destination, name), sourceRoot, targetRoot);
      }
    } else {
      fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
    }
  }
  return {
    configure(app) {
      if (!samePath(state.activeDirectory, defaultDirectory) && !fs.existsSync(state.activeDirectory)) throw Error('存储主目录不可用，请连接对应磁盘后重试。为保护已有数据，没有创建空工作区。');
      fs.mkdirSync(state.activeDirectory, { recursive: true });
      if (state.pendingDirectory) {
        let staging;
        let stagingParent;
        let committedTarget;
        try {
          beforeMigrate(state.activeDirectory);
          const target = validate(state.pendingDirectory);
          stagingParent = path.dirname(target);
          staging = fs.mkdtempSync(path.join(stagingParent, '.envora-migration-'));
          const source = physicalPath(state.activeDirectory);
          copyTree(source, staging, source, target);
          const settingsFile = path.join(staging, 'software-settings.json');
          const settings = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, '')) : {};
          // Legacy external caches are disposable. New cache writes follow the root.
          fs.writeFileSync(settingsFile, JSON.stringify({ ...settings, cacheDirectory: '' }, null, 2));
          if (fs.existsSync(target)) fs.rmdirSync(target); // validated empty directory only
          fs.renameSync(staging, target);
          staging = null;
          committedTarget = target;
          save({ activeDirectory: target, previousDirectories: [...new Set([...state.previousDirectories, state.activeDirectory, source])] });
          startupError = '';
        } catch (error) {
          // Only remove staging created by this operation; the source is never deleted.
          if (staging && samePath(path.dirname(staging), stagingParent) && path.basename(staging).startsWith('.envora-migration-')) {
            try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
          }
          startupError = `主目录迁移未完成，继续使用原目录：${error.message}${committedTarget ? ' 新目录副本已保留，请选择其他空目录重试。' : ''}`;
        }
      }
      app.setPath('userData', state.activeDirectory);
      // Copying Local State together with session data preserves safeStorage's key.
      app.setPath('sessionData', state.activeDirectory);
    },
    choose(parent) {
      if (!path.isAbsolute(parent)) throw Error('请选择有效文件夹。');
      const target = physicalPath(path.join(parent, 'EnvoraData'));
      if (samePath(target, state.activeDirectory)) { this.cancel(); return; }
      validate(target);
      save({ ...state, pendingDirectory: target });
      startupError = '';
    },
    cancel() { const { pendingDirectory, ...next } = state; save(next); startupError = ''; },
    remap(value) {
      const visit = (item, key) => {
        if (typeof item === 'string' && PATH_KEYS.has(key) && path.isAbsolute(item)) {
          if (within(state.activeDirectory, item)) return item;
          for (const previous of state.previousDirectories) {
            if (within(previous, item)) return path.join(state.activeDirectory, path.relative(previous, item));
          }
        }
        if (Array.isArray(item)) return item.map(entry => visit(entry, key));
        if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([name, entry]) => [name, visit(entry, name)]));
        return item;
      };
      return visit(value, '');
    },
    locations() {
      return { rootDirectory: state.activeDirectory, configuredRootDirectory: state.pendingDirectory || state.activeDirectory, rootRestartRequired: !!state.pendingDirectory, rootLocationError: startupError };
    }
  };
}
module.exports = { createStorageRoot };
