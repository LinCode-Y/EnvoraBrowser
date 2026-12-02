const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createEnvironmentStorage } = require('./environment-storage');
const { legacyStorageIdentity } = require('./legacy-storage-identity');

function openLocalWorkspace(userData, safeStorage, remap = value => value) {
  const root = path.join(userData, 'local-environments');
  const decode = bytes => remap(JSON.parse(safeStorage.decryptString(bytes)));
  function initialData() {
    const settingsPath = path.join(userData, 'cloud-settings.json');
    if (!fs.existsSync(settingsPath)) return;
    const previous = JSON.parse(fs.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
    if (!previous.workspace?.id || !previous.user?.id) return;
    const key = crypto.createHash('sha256').update([
      legacyStorageIdentity(previous.serverUrl), previous.workspace.id, previous.user.id
    ].join('|')).digest('hex');
    const source = path.join(root, key + '.data');
    if (!fs.existsSync(source)) return;
    const cached = decode(fs.readFileSync(source));
    for (const [id, entry] of Object.entries(cached.entries)) {
      if (entry.ownerId && entry.ownerId !== previous.user.id) delete cached.entries[id];
      else {
        entry.ownerId = 'local';
        entry.previousProfilePath = entry.runtime?.profilePath;
        delete entry.runtime;
      }
    }
    cached.previousWorkspaceId = previous.workspace.id;
    const workspaceKey = 'workspace-' + String(previous.workspace.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    const extensions = path.join(userData, 'workspaces', workspaceKey, 'extensions.json');
    const destination = path.join(userData, 'workspaces', 'workspace-local', 'extensions.json');
    if (fs.existsSync(extensions) && !fs.existsSync(destination)) {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(extensions, destination, fs.constants.COPYFILE_EXCL);
    }
    return cached;
  }
  return createEnvironmentStorage({
    root,
    encode: value => safeStorage.encryptString(JSON.stringify(value)), decode, initialData
  });
}
module.exports = { openLocalWorkspace };
