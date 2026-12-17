'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { downloadChromeStoreExtension } = require('./chrome-store');

function readJsonFile(file) {
  if (fs.statSync(file).size > 4 * 1024 * 1024) throw new Error('插件配置文件过大。');
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch { throw new Error('无法读取插件配置，请检查 manifest.json 的内容和文件权限。'); }
}

function resolveExtensionMessage(value, manifest, extensionPath) {
  const match = String(value || '').match(/^__MSG_([^_].*?)__$/i);
  if (!match || !extensionPath) return String(value || '');
  const localeRoot = path.join(extensionPath, '_locales');
  const preferred = ['zh_CN', 'zh_TW', manifest?.default_locale, 'en', 'en_US'].filter(Boolean);
  try {
    for (const locale of [...preferred, ...fs.readdirSync(localeRoot)]) {
      if (typeof locale !== 'string' || !/^[a-z0-9_-]+$/i.test(locale)) continue;
      const file = path.join(localeRoot, locale, 'messages.json');
      if (!fs.existsSync(file)) continue;
      const messages = readJsonFile(file);
      const key = Object.keys(messages).find(item => item.toLowerCase() === match[1].toLowerCase());
      if (key && messages[key]?.message) return String(messages[key].message);
    }
  } catch {}
  return String(value || '');
}

function extensionIconDataUrl(extensionPath, manifest) {
  try {
    const icons = manifest.icons || manifest.action?.default_icon || manifest.browser_action?.default_icon || {};
    let iconReference = typeof icons === 'string' ? icons : Object.entries(icons)
      .sort((a, b) => Number(b[0]) - Number(a[0]))[0]?.[1];
    if (!iconReference) return '';
    iconReference = String(iconReference).replace(/^\/+/, '');
    const iconPath = path.resolve(extensionPath, iconReference);
    if (!iconPath.startsWith(path.resolve(extensionPath) + path.sep) || fs.statSync(iconPath).size > 1024 * 1024) return '';
    const data = fs.readFileSync(iconPath);
    if (data.length > 1024 * 1024) return '';
    const extension = path.extname(iconPath).toLowerCase();
    const mime = extension === '.svg' ? 'image/svg+xml' : extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : extension === '.webp' ? 'image/webp' : 'image/png';
    return `data:${mime};base64,${data.toString('base64')}`;
  } catch { return ''; }
}

function inspect(directory) {
  const manifest = readJsonFile(path.join(directory, 'manifest.json'));
  if (![2, 3].includes(manifest?.manifest_version) || typeof manifest.name !== 'string' ||
      !manifest.name.trim() || typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('插件 manifest.json 无效，请检查名称、版本号和清单版本。');
  }
  return {
    name: resolveExtensionMessage(manifest.name, manifest, directory),
    version: manifest.version,
    description: resolveExtensionMessage(manifest.description, manifest, directory),
    iconDataUrl: extensionIconDataUrl(directory, manifest)
  };
}

async function copyLocal(source, destination) {
  if (!source || !(await fs.promises.stat(source)).isDirectory()) throw new Error('请选择已解压的插件文件夹。');
  const stack = [source];
  while (stack.length) {
    const directory = stack.pop();
    if (fs.existsSync(path.join(directory, 'manifest.json'))) {
      // Electron 37 on Windows can abort inside cpSync for non-ASCII paths.
      await fs.promises.cp(directory, destination, {
        recursive: true,
        filter: async file => {
          if ((await fs.promises.lstat(file)).isSymbolicLink()) throw new Error('插件文件夹内不能包含符号链接。');
          return true;
        }
      });
      return;
    }
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    for (const entry of entries.reverse()) {
      if (entry.isDirectory()) stack.push(path.join(directory, entry.name));
    }
  }
  throw new Error('所选文件夹中没有找到 manifest.json。');
}

async function perform(task) {
  if (task.type === 'inspect') {
    return task.paths.map(directory => {
      try { return inspect(directory); } catch { return null; }
    });
  }
  if (task.type === 'store') {
    await downloadChromeStoreExtension(task.storeId, {
      destination: task.destination, version: task.version,
      fetchImpl: (url, options) => require('electron').net.fetch(url, options)
    });
  } else if (task.type === 'local') {
    await copyLocal(task.source, task.destination);
  } else {
    throw new Error('未知的插件操作。');
  }
  return inspect(task.destination);
}

process.parentPort.once('message', async ({ data }) => {
  let reply;
  try { reply = { ok: true, value: await perform(data) }; }
  catch (error) {
    const messages = {
      ENOENT: '找不到插件文件，请重新选择已解压的文件夹。',
      EACCES: '没有权限读取或写入插件文件。', EPERM: '无法访问插件文件，请检查文件权限。',
      ENOSPC: '磁盘空间不足，无法安装插件。'
    };
    reply = { ok: false, error: messages[error.code] || error.message };
  }
  // Wait for acknowledgement so the last IPC message cannot be lost on exit.
  process.parentPort.once('message', () => process.exit(0));
  process.parentPort.postMessage(reply);
});
