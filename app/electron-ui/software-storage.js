const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CACHE_NAMES = ['Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'ShaderCache', 'GrShaderCache'];
const SOFTWARE_DISK_CACHE_BYTES = 16 * 1024 * 1024;
const UI_VALUES = { 'envora.sidebar': ['expanded', 'collapsed'], 'envora.table-density': ['comfortable', 'compact'] };

function resolveStorageLocations(locations, realpath = fs.realpathSync.native) {
  const result = { ...locations };
  for (const key of ['rootDirectory', 'configuredRootDirectory', 'installationDirectory', 'dataDirectory', 'cacheDirectory', 'configuredCacheDirectory', 'environmentDirectory', 'kernelDirectory']) {
    if (!result[key]) continue;
    // Packaged launchers can virtualize AppData. Explorer runs outside that
    // filesystem view and needs the physical location returned by Windows.
    try { result[key] = realpath(result[key]); } catch { result[key] = path.resolve(result[key]); }
  }
  return result;
}

function createSoftwareStorage(userData) {
  const file = path.join(userData, 'software-settings.json');
  const marker = '.envora-cache';
  let activeDirectory = userData;
  let startupError = '';
  function read() {
    let value = {};
    try { value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch {}
    return { ...value, minimizeToTray: value.minimizeToTray !== false, cacheDirectory: typeof value.cacheDirectory === 'string' ? value.cacheDirectory : '', uiPreferences: value.uiPreferences || {} };
  }
  function write(patch) {
    const value = { ...read(), ...patch };
    fs.mkdirSync(userData, { recursive: true });
    const temp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx' });
      fs.renameSync(temp, file);
    } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
    return value;
  }
  function prepare(directory) {
    if (!path.isAbsolute(directory)) throw new Error('请选择绝对路径的文件夹。');
    fs.mkdirSync(directory, { recursive: true });
    // Custom locations belong to Envora; never adopt an unrelated nonempty directory.
    if (directory !== userData && !fs.existsSync(path.join(directory, marker)) && fs.readdirSync(directory).length) {
      throw new Error('该目录已有其他文件，请选择其他位置。');
    }
    const probe = path.join(directory, `.write-test-${crypto.randomUUID()}`);
    fs.writeFileSync(probe, '', { flag: 'wx' });
    fs.unlinkSync(probe);
    if (directory !== userData) fs.writeFileSync(path.join(directory, marker), 'Envora software cache\n');
  }
  return {
    read,
    savePreferences(input) {
      const patch = {};
      if (typeof input.minimizeToTray === 'boolean') patch.minimizeToTray = input.minimizeToTray;
      if (input.uiPreferences && typeof input.uiPreferences === 'object') {
        patch.uiPreferences = { ...read().uiPreferences };
        for (const [key, values] of Object.entries(UI_VALUES)) {
          if (values.includes(input.uiPreferences[key])) patch.uiPreferences[key] = input.uiPreferences[key];
        }
      }
      return write(patch);
    },
    configure(app) {
      app.commandLine.appendSwitch('disk-cache-size', String(SOFTWARE_DISK_CACHE_BYTES));
      const requested = read().cacheDirectory;
      if (!requested) return;
      try {
        prepare(requested);
        // sessionData also owns Chromium's Local State encryption key. Moving it
        // makes existing safeStorage values unreadable. Relocate only disk cache.
        app.commandLine.appendSwitch('disk-cache-dir', path.join(requested, 'Cache'));
        activeDirectory = requested;
      } catch (error) { startupError = `缓存目录暂时无法使用，已使用默认位置：${error.message}`; }
    },
    choose(parent) {
      if (!path.isAbsolute(parent)) throw new Error('请选择有效文件夹。');
      const target = path.join(path.resolve(parent), 'EnvoraCache');
      prepare(target);
      write({ cacheDirectory: target });
      return target;
    },
    reset() { write({ cacheDirectory: '' }); },
    locations() {
      const configured = read().cacheDirectory || userData;
      return { dataDirectory: userData, cacheDirectory: activeDirectory, configuredCacheDirectory: configured, cacheRestartRequired: path.resolve(configured).toLowerCase() !== path.resolve(activeDirectory).toLowerCase(), cacheLocationError: startupError };
    },
    cacheTargets() {
      // Include legacy caches, but never scan the shared system cache directory.
      return [...new Set([activeDirectory, userData])].flatMap(root => CACHE_NAMES.map(name => path.join(root, name))).filter(target => fs.existsSync(target));
    },
  };
}
module.exports = { createSoftwareStorage, resolveStorageLocations, SOFTWARE_DISK_CACHE_BYTES };
