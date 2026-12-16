const { app, BrowserWindow, ipcMain, screen, safeStorage, shell, dialog, Menu, Tray, session, globalShortcut, net: electronNet } = require('electron');
if(app.isPackaged && process.argv.some(arg=>/^--(inspect|inspect-brk|remote-debugging-port|remote-debugging-pipe)(=|$)/.test(arg)))app.exit(1);
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { chromeStoreExtensionId, downloadChromeStoreExtension } = require('./chrome-store');
const { authorizeLocalRequest } = require('./local-api-auth');
const { openLocalWorkspace } = require('./local-workspace');
const net = require('net');
const http = require('http');
const { createResourceApi } = require('./automation-resources');
const { createBrowserShutdown, hasProfileDirectory, profileProcesses, windowsProcesses } = require('./browser-shutdown');
const closingEnvironmentTasks = new Map();
const environmentAutoCacheTasks = new Map();
const { deduplicateProfileComponents } = require('./shared-profile-components');
const { applyBrowserCacheBudget } = require('./browser-cache-policy');
const { createKernelInstallCoordinator } = require('./kernel-install-coordinator');
const { createTaskQueue, createTimedSnapshot } = require('./performance-tasks');
const { windowPlacements } = require('./window-layout');
const { createWindowSyncConsole } = require('./window-sync-console');
const { CdpSession } = require('./cdp-session');
const { endpoint: ipLocationEndpoint, keyStore, lookupProxy } = require('./ip2location');
const { startEnvironmentDashboard, stopEnvironmentDashboard } = require('./environment-dashboard');
const { startEnvironmentCredentials, stopEnvironmentCredentials } = require('./environment-credentials');
const { bundledKernel } = require('./bundled-kernel');
const {
  cookieIdentity, parseEnvironmentCookies, normalizeExportedCookie, shouldImportCookies, cookieInputs
} = require('./cookie-parser');
const { createLauncherProfile } = require('./launcher-output');
const {
  centeredBrowserWindowBounds,
  nativeBrowserWindowBounds,
  normalizeScaleFactor
} = require('./browser-window-bounds');
const {
  blankDocumentRecoveryDecision,
  blankDocumentRecoveryUrl,
  blankDocumentSnapshotExpression,
  normalizedHostname,
  isSameSiteHostname
} = require('./blank-document-recovery');
const { parseBatchEnvironmentWorkbook } = require('./batch-environment-xlsx');
const { environmentExportRecord, writeRecordsToTemplate } = require('./batch-environment-export');
const {
  chromiumBrandVersionLists,
  chromiumDesktopUserAgent,
  chromiumReducedVersion,
  gtx1050RendererForSeed,
  normalizeLegacyGraphicsProfile,
  applyDefaultFontPolicy,
  applyDefaultMediaPolicy,
  applyDefaultHardwarePrivacy,
  normalizeHardwareConcurrency,
  shouldAutofillLocale,
  systemFontForLocale,
  voicesForProfile
} = require('./fingerprint-profile');
const KERNEL_FULL_VERSION = require('./bundled-kernel.json').version;
const launchingEnvironmentIds = new Set();
const environmentLaunchTasks = new Map();
const environmentLaunchQueue = createTaskQueue(3);
const environmentProcesses = new Map();
const blankDocumentWatchers = new Map();
const componentDedupeTasks = new Map();
const kernelInstallCoordinator = createKernelInstallCoordinator();
let platformIsQuitting = false;
let platformQuitReady = false;
let platformQuitTask = null;
let appUpdateService = null;
let updateInstallGuard = null;
let updateLaunchBlocked = false;
let updateInstallAttempt = false;
let automationApiServer = null;
let windowSyncSession = null;
let mainWindow = null;
let tray = null;
const batchEnvironmentTemplatePath = path.join(__dirname, 'assets', 'Envora-批量创建环境模板.xlsx');
// Use a fresh development identity when previewing a replaced icon so the
// Windows taskbar does not reuse the previous AppUserModelID icon cache.
const WINDOWS_APP_ID = process.argv.includes('--dev')
  ? 'com.envora.manager.dev.icon004'
  : 'com.envora.manager';

function logDirectory() { return path.join(app.getPath('userData'), 'logs'); }
function logFilePath() { return path.join(logDirectory(), `envora-${new Date().toISOString().slice(0, 10)}.log`); }
function safeLogValue(value) {
  if (value instanceof Error) return { name: value.name, message: value.message, code: value.code, stack: value.stack };
  if (!value || typeof value !== 'object') return value;
  const copy = Array.isArray(value) ? [] : {};
  for (const [key, item] of Object.entries(value)) {
    copy[key] = /token|password|authorization|cookie/i.test(key) ? '[REDACTED]' : safeLogValue(item);
  }
  return copy;
}
function appLog(level, event, details = {}) {
  try {
    fs.mkdirSync(logDirectory(), { recursive: true });
    const record = { time: new Date().toISOString(), level, event, pid: process.pid, ...safeLogValue(details) };
    fs.appendFileSync(logFilePath(), `${JSON.stringify(record)}\n`, 'utf8');
  } catch {}
}

function normalizedWebsiteUrl(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    return ['http:', 'https:'].includes(parsed.protocol) ? parsed : null;
  } catch {
    return null;
  }
}

process.on('uncaughtExceptionMonitor', error => appLog('error', 'process.uncaught-exception', { error }));
process.on('unhandledRejection', error => appLog('error', 'process.unhandled-rejection', { error }));

app.setName('Envora');
const hasSingleInstanceLock = require('./client-instance').acquireClientInstance(app);
if (!hasSingleInstanceLock) {
  app.exit(0);
  return;
} else {
  app.on('second-instance', () => app.whenReady().then(showMainWindow));
}

// Apply a pending root migration before opening encrypted stores or Chromium sessions.
const initialUserDataDirectory = app.getPath('userData');
let storageRoot;
try {
  storageRoot = require('./storage-root').createStorageRoot(app.getPath('userData'), {
    beforeMigrate(directory) {
      if (process.platform !== 'win32') return;
      const output = require('child_process').execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process -Filter \"Name = 'chrome.exe'\" | Select-Object -ExpandProperty CommandLine"
      ], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
      if (output.toLowerCase().includes(directory.toLowerCase())) throw Error('仍有浏览器环境在运行，请关闭后重新启动软件。');
    }
  });
  storageRoot.configure(app);
} catch (error) {
  dialog.showErrorBox('无法打开存储主目录', String(error.message || error));
  app.exit(1);
  return;
}
const softwareStorageSettings = require('./software-storage').createSoftwareStorage(app.getPath('userData'));
const ipLocationKeys = keyStore(app.getPath('userData'));
if (hasSingleInstanceLock) softwareStorageSettings.configure(app);

function publishEnvironmentStatus(id, status, details = {}) {
  runningEnvironmentProcessSnapshot.invalidate();
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('environment:status-changed', { id, status, ...details });
  }
}

function markEnvironmentStopped(id) {
  stopBlankDocumentWatcher(id);
  if (closingEnvironmentTasks.has(String(id))) return;
  const exitedPid = environmentProcesses.get(String(id))?.pid || 0;
  environmentProcesses.delete(String(id));
  const rows = readEnvironments();
  const row = rows.find(item => String(item.id) === String(id));
  if (!row || row.status === 'stopped') return;
  row.status = 'stopped';
  row.automationPort = 0;
  writeEnvironments(rows);
  publishEnvironmentStatus(row.id, 'stopped');
  void autoCleanEnvironmentCache(id, exitedPid);
  // A quick restart must wait for this profile's final disk read, as it does
  // for a close initiated from the environment list.
  const task = (async () => {
    try {
      const cached = await readEnvironmentCachedCookies(id);
      if (cached.cached && Array.isArray(cached.cookies)) {
        const portableCookies = cached.cookies.map(normalizeExportedCookie).filter(Boolean);
        await saveLocalCookies(id, JSON.stringify(portableCookies), portableCookies.length);
      }
    } catch (error) {
      appLog('warn', 'environment.cached-cookies-save-after-process-exit-failed', { environmentId: String(id), error });
    }
    await deduplicateEnvironmentComponents(row);
    return row;
  })().finally(() => closingEnvironmentTasks.delete(String(id)));
  closingEnvironmentTasks.set(String(id), task);
}

// Electron can outlive the terminal process that launched it. In that case the
// inherited stdout/stderr pipes are closed; ignore only that expected EPIPE so
// later IPC errors do not crash the main process while trying to print them.
for (const stream of [process.stdout, process.stderr]) {
  stream?.on?.('error', (error) => {
    if (error?.code !== 'EPIPE') throw error;
  });
}

const projectRoot = path.resolve(__dirname, '..', '..');
const liveRenderer = !app.isPackaged && process.argv.includes('--dev');
const useLocalClientStorage = app.isPackaged || liveRenderer;
const packagedResources = process.resourcesPath;
const includedKernel = bundledKernel(packagedResources, projectRoot, app.isPackaged);
const launcher = app.isPackaged
  ? path.join(packagedResources, 'launcher', 'start_environments.ps1')
  : path.join(projectRoot, 'app', 'start_environments.ps1');
function kernelCacheRoot() {
  // Keep the source checkout's runtime next to its generated profiles.
  // Packaged applications continue to use their own per-user cache.
  return useLocalClientStorage
    ? path.join(app.getPath('userData'), 'browser-kernels')
    : path.join(projectRoot, 'data', 'browser-kernels');
}
function kernelManifestPath(id) {
  const directory = id === includedKernel?.id ? id + '-' + includedKernel.checksum.slice(0, 12) : String(id);
  return path.join(kernelCacheRoot(), directory.replace(/[^a-zA-Z0-9_.-]/g, '_'), 'manifest.json');
}
function kernelMatchesReference(kernel, reference) {
  const rawWanted = String(reference || '').trim().toLowerCase();
  const wanted = rawWanted.match(/^(?:chromium|chrome)[-_ ](\d+)$/)?.[1] || rawWanted;
  if (!wanted) return false;
  const id = String(kernel?.id || '').trim().toLowerCase();
  const version = String(kernel?.version || '').trim().toLowerCase();
  const name = String(kernel?.name || '').trim().toLowerCase();
  if (wanted === id || wanted === version) return true;
  if (/^\d+$/.test(wanted) && (version.startsWith(`${wanted}.`) || name === `chromium ${wanted}` || name === `chrome ${wanted}`)) return true;
  return false;
}
function localKernelExecutable(id) {
  if (!id) return '';
  try {
    const manifest = readJsonFile(kernelManifestPath(id));
    if (fs.existsSync(manifest.executable)) return manifest.executable;
  } catch {}
  try {
    if (!fs.existsSync(kernelCacheRoot())) return '';
    for (const entry of fs.readdirSync(kernelCacheRoot(), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const manifest = readJsonFile(path.join(kernelCacheRoot(), entry.name, 'manifest.json'));
        if (id === includedKernel?.id && manifest.checksum !== includedKernel.checksum) continue;
        if (kernelMatchesReference(manifest, id) && fs.existsSync(manifest.executable)) return manifest.executable;
      } catch {}
    }
  } catch {}
  return '';
}
function findFileRecursive(root, targetName) {
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.toLowerCase() === targetName.toLowerCase()) return full;
    }
  }
  return '';
}
function findMainChromeExecutable(root) {
  const chromeDll = findFileRecursive(root, 'chrome.dll');
  if (!chromeDll) return '';
  const executable = path.join(path.dirname(chromeDll), 'chrome.exe');
  return fs.existsSync(executable) ? executable : '';
}
const generatedBaseRoot = useLocalClientStorage
  ? path.join(app.getPath('userData'), 'runtime_profiles', 'generated')
  : path.join(projectRoot, 'data', 'profiles', 'generated');

function sharedComponentsRoot() {
  return path.join(path.dirname(generatedBaseRoot), 'shared-components');
}

function deduplicateEnvironmentComponents(row, kernelId = row?.kernel) {
  const userDataDir = row?.profilePath ? path.join(row.profilePath, 'profile') : '';
  if (!userDataDir || !fs.existsSync(userDataDir)) return Promise.resolve(null);
  const key = path.normalize(userDataDir).toLowerCase();
  if (componentDedupeTasks.has(key)) return componentDedupeTasks.get(key);
  const task = Promise.resolve().then(() => {
    const result = deduplicateProfileComponents({
      userDataDir,
      sharedRoot: sharedComponentsRoot(),
      namespace: kernelId || 'default'
    });
    appLog(result.errors.length ? 'warn' : 'info', 'environment.shared-components-deduplicated', {
      environmentId: String(row.id || ''), kernelId: String(kernelId || ''), ...result
    });
    return result;
  }).catch(error => {
    appLog('warn', 'environment.shared-components-deduplication-failed', {
      environmentId: String(row?.id || ''), kernelId: String(kernelId || ''), error
    });
    return null;
  }).finally(() => componentDedupeTasks.delete(key));
  componentDedupeTasks.set(key, task);
  return task;
}

function apiSettingsFile() { return path.join(app.getPath('userData'), 'api-settings.json'); }
function softwareSettingsFile() { return path.join(app.getPath('userData'), 'software-settings.json'); }
function readSoftwareSettings() {
  return { ...softwareStorageSettings.read(), hasIpLocationKey: ipLocationKeys.has() };
}
function saveSoftwareSettings(input = {}) {
  return softwareStorageSettings.savePreferences(input);
}
function workspaceDataRoot() { return path.join(app.getPath('userData'), 'workspaces', 'workspace-local'); }
const generatedRoot = path.join(generatedBaseRoot, 'workspace-local');
function extensionsFile() { return path.join(workspaceDataRoot(), 'extensions.json'); }
function extensionsRoot() { return path.join(app.getPath('userData'), 'browser-extensions'); }
function readJsonFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return storageRoot.remap(JSON.parse(text));
}
function writeJsonFile(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2), 'utf8');
}

// Account-scoped encrypted records remain available locally when cloud storage expires.
let environmentRuntimeRows = null;
let groupRuntimeRows = [];
let proxyRuntimeRows = [];
const environmentLastOpenedAt = new Map();
const environmentStorage = openLocalWorkspace(app.getPath('userData'), safeStorage, value => storageRoot.remap(value));

const {
  environmentNetworkDetails,
  mergeEnvironmentRecord,
  mergeEnvironmentPageRows,
  mergeCompleteEnvironmentRows
} = require('./environment-record-merge');

function rememberEnvironmentLastOpenedAt(id, value) {
  const key = String(id || '');
  const timestamp = String(value || '').trim();
  if (!key || !timestamp) return environmentLastOpenedAt.get(key) || null;
  const nextTime = new Date(timestamp).getTime();
  const current = environmentLastOpenedAt.get(key);
  const currentTime = new Date(current || 0).getTime();
  if (Number.isFinite(nextTime) && (!Number.isFinite(currentTime) || nextTime > currentTime)) {
    environmentLastOpenedAt.set(key, timestamp);
  }
  return environmentLastOpenedAt.get(key) || timestamp;
}

function resolveExtensionMessage(value, manifest, extensionPath) {
  const match = String(value || '').match(/^__MSG_([^_].*?)__$/i);
  if (!match || !extensionPath) return String(value || '');
  const localeRoot = path.join(extensionPath, '_locales');
  const preferred = ['zh_CN', 'zh_TW', manifest?.default_locale, 'en', 'en_US'].filter(Boolean);
  try {
    for (const locale of [...preferred, ...fs.readdirSync(localeRoot)]) {
      const file = path.join(localeRoot, locale, 'messages.json');
      if (!fs.existsSync(file)) continue;
      const messages = readJsonFile(file);
      const key = Object.keys(messages).find(item => item.toLowerCase() === match[1].toLowerCase());
      if (key && messages[key]?.message) return String(messages[key].message);
    }
  } catch {}
  return String(value || '');
}
function extensionManifestInfo(extensionPath) {
  const manifest = readJsonFile(path.join(extensionPath, 'manifest.json'));
  return {
    manifest,
    name: resolveExtensionMessage(manifest.name, manifest, extensionPath) || manifest.name || '',
    description: resolveExtensionMessage(manifest.description, manifest, extensionPath) || ''
  };
}
function readExtensions() {
  try {
    const rows = readJsonFile(extensionsFile());
    let changed = false;
    for (const row of rows) {
      if (!row.path || !fs.existsSync(path.join(row.path, 'manifest.json'))) continue;
      try {
        const info = extensionManifestInfo(row.path);
        if (/^__MSG_/i.test(String(row.name || '')) || row.name !== info.name) { row.name = info.name; changed = true; }
        if (/^__MSG_/i.test(String(row.description || '')) || row.description !== info.description) { row.description = info.description; changed = true; }
      } catch {}
    }
    if (changed) writeExtensions(rows);
    return rows;
  } catch { return []; }
}
function writeExtensions(rows) { writeJsonFile(extensionsFile(), rows); }
function findManifestDirectory(root) {
  if (fs.existsSync(path.join(root, 'manifest.json'))) return root;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const found = findManifestDirectory(path.join(root, entry.name));
    if (found) return found;
  }
  return '';
}
function extensionIconDataUrl(extensionPath) {
  try {
    const manifest = readJsonFile(path.join(extensionPath, 'manifest.json'));
    const icons = manifest.icons || manifest.action?.default_icon || manifest.browser_action?.default_icon || {};
    let iconReference = typeof icons === 'string' ? icons : Object.entries(icons)
      .sort((a, b) => Number(b[0]) - Number(a[0]))[0]?.[1];
    if (!iconReference) return '';
    iconReference = String(iconReference).replace(/^\/+/, '');
    const iconPath = path.resolve(extensionPath, iconReference);
    if (!iconPath.startsWith(path.resolve(extensionPath)) || !fs.existsSync(iconPath)) return '';
    const data = fs.readFileSync(iconPath);
    if (data.length > 1024 * 1024) return '';
    const extension = path.extname(iconPath).toLowerCase();
    const mime = extension === '.svg' ? 'image/svg+xml' : extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : extension === '.webp' ? 'image/webp' : 'image/png';
    return `data:${mime};base64,${data.toString('base64')}`;
  } catch { return ''; }
}
function extensionPublicRow(row) {
  const installed = Boolean(row.path && fs.existsSync(path.join(row.path, 'manifest.json')));
  return { ...row, installed, iconDataUrl: installed ? extensionIconDataUrl(row.path) : '' };
}
async function extractExtensionArchive(archivePath, destination) {
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  await runPowerShell(`Expand-Archive -LiteralPath ${psQuote(archivePath)} -DestinationPath ${psQuote(destination)} -Force`);
  const manifestDir = findManifestDirectory(destination);
  if (!manifestDir) throw new Error('插件包中没有找到 manifest.json。');
  if (path.normalize(manifestDir) !== path.normalize(destination)) {
    const temporary = `${destination}-content`;
    fs.rmSync(temporary, { recursive: true, force: true });
    fs.renameSync(manifestDir, temporary);
    fs.rmSync(destination, { recursive: true, force: true });
    fs.renameSync(temporary, destination);
  }
  return readJsonFile(path.join(destination, 'manifest.json'));
}
function synchronizeUserAgentClientHints(config) {
  if (!config?.userAgent?.uaCH) return false;
  const previousUa = String(config.userAgent.ua || '');
  const fullVersion = KERNEL_FULL_VERSION;
  const majorVersion = fullVersion.split('.')[0];
  const desktopUa = chromiumDesktopUserAgent(fullVersion);
  config.userAgent.ua = desktopUa;
  config.userAgent.navigatorPlatform = 'Win32';
  const uaCH = config.userAgent.uaCH;
  const changed = previousUa !== desktopUa ||
    uaCH.fullVersion !== fullVersion ||
    !Array.isArray(uaCH.brands) || uaCH.brands.some(item =>
      item?.brand === 'Google Chrome' || (item?.brand === 'Chromium' && String(item.version) !== majorVersion)
    );
  uaCH.fullVersion = fullVersion;
  uaCH.platform = 'Windows';
  uaCH.platformVersion = '15.0.0';
  uaCH.architecture = 'x86';
  uaCH.bitness = '64';
  uaCH.wow64 = false;
  uaCH.mobile = false;
  uaCH.model = '';
  const nativeBrandVersions = chromiumBrandVersionLists(fullVersion);
  if (nativeBrandVersions) {
    uaCH.brands = nativeBrandVersions.brands;
    uaCH.fullVersionList = nativeBrandVersions.fullVersionList;
  }
  return changed;
}

function allocateUniqueDesktopUserAgent(preferredUa, usedUserAgents = new Set()) {
  const requested = String(preferredUa || '').trim();
  // A browser version is executable identity, not a per-profile entropy
  // source. Chromium reduces the ordinary desktop UA to major.0.0.0 while
  // UA-CH retains the installed executable's full version. Reusing that pair
  // across profiles is normal and internally consistent.
  const template = requested || chromiumDesktopUserAgent(KERNEL_FULL_VERSION);
  const reducedVersion = chromiumReducedVersion(KERNEL_FULL_VERSION);
  return template.replace(
    /((?:Chrome|Chromium)\/)\d+(?:\.\d+){0,3}/i,
    `$1${reducedVersion}`
  );
}

function normalizeFingerprintConfig(config) {
  if (!config || typeof config !== 'object') return config;
  // Every environment must keep a unique 64-bit seed. Do not map profiles to
  // a fixed seed pool: doing so links otherwise independent environments.
  const currentSeed = String(config.seed || '').trim().toLowerCase();
  config.seed = /^[0-9a-f]{16}$/.test(currentSeed)
    ? currentSeed
    : crypto.randomBytes(8).toString('hex');
  const language = String(config.locale?.language || '').trim();
  // Generic font families must follow the selected locale. New cloud
  // environments previously kept `false` here even for en-* profiles, while
  // healthy profiles use `true`. That inconsistent combination is detected as
  // fingerprint masking, so enforce it at every persistence boundary.
  // Only normalize generic font families for profiles that explicitly opted
  // into font spoofing. Conservative profiles should expose the browser's
  // native font behavior instead of gaining a masking surface at launch.
  if (language && Object.prototype.hasOwnProperty.call(config, 'normalizeGenericFonts')) {
    config.normalizeGenericFonts = /^en(?:-|$)/i.test(language);
  }
  // Preserve the explicit font policy while selecting the Windows UI family
  // for the configured script. Traditional Chinese must not use the Simplified
  // Chinese UI family. Browser language alone does not prove the host UI locale.
  if (language && Object.prototype.hasOwnProperty.call(config, 'systemFont')) {
    config.systemFont = systemFontForLocale(language);
  }
  // Keep Windows UA-CH on the platform version used by the validated
  // Chromium 153 profiles. The generator previously advertised 19.0.0 while
  // the same kernel's known-good profiles advertise 15.0.0, creating an
  // avoidable cross-profile/OS inconsistency on newly created environments.
  if (config.userAgent?.uaCH?.platform === 'Windows') {
    config.userAgent.uaCH.platformVersion = '15.0.0';
  }
  config.hardwareConcurrency = normalizeHardwareConcurrency(config.hardwareConcurrency);
  // The bundled 158 kernel now applies consistent per-profile rect offsets
  // across Element and Range. Migrate the former forced-off recipe on load,
  // including old cloud revisions, so existing environments gain isolation.
  config.clientRectsNoise = true;
  applyDefaultFontPolicy(config);
  applyDefaultMediaPolicy(config);
  applyDefaultHardwarePrivacy(config);
  // Normalize only retired built-in GPU tuples at every load boundary. Custom
  // renderers remain untouched; old profiles receive the same validated
  // identity now emitted for newly created environments.
  normalizeLegacyGraphicsProfile(config);
  synchronizeUserAgentClientHints(config);
  return config;
}
function readEnvironments() {
  if (environmentRuntimeRows) {
    // Numbers are display order, not identities. Deletion/restore can change
    // them while a runtime row remains cached (including running rows).
    const entries = environmentStorage.current().data.entries;
    for (const row of environmentRuntimeRows) {
      const entry = entries[String(row.id)];
      if (entry && !entry.deletedAt) row.number = entry.number;
    }
    return environmentRuntimeRows;
  }
  const rows = environmentStorage.runtimeRows();
  for (const row of rows) {
    row.profilePath ||= path.join(generatedRoot, 'env-' + row.id.replace(/[^a-zA-Z0-9-]/g, ''));
    row.configPath ||= path.join(row.profilePath, 'config.json');
    if (!fs.existsSync(row.configPath)) writeJsonFile(row.configPath, environmentStorage.get(row.id).payload.config);
  }
  environmentRuntimeRows = rows;
  return rows;
}

// Keep the original profile intact when opening a cached environment with the local kernel.
async function prepareLocalProfile(row) {
  const entry = environmentStorage.get(row.id);
  if (!entry.previousProfilePath) return;
  const source = path.join(entry.previousProfilePath, 'profile');
  const destination = path.join(row.profilePath, 'profile');
  if (fs.existsSync(source) && !fs.existsSync(destination)) {
    const staging = await fs.promises.mkdtemp(path.join(row.profilePath, '.import-'));
    try {
      await fs.promises.cp(source, staging, { recursive: true,
        filter: async file => !(await fs.promises.lstat(file)).isSymbolicLink()
      });
      await fs.promises.rename(staging, destination);
    } finally {
      await fs.promises.rm(staging, { recursive: true, force: true });
    }
  }
  delete entry.previousProfilePath;
  environmentStorage.save();
}

function writeEnvironments(rows) {
  environmentRuntimeRows = Array.isArray(rows) ? rows : [];
  environmentStorage.rememberRuntime(environmentRuntimeRows);
}
// Parallel launches must never write back a stale full environment list.
// Merge only the environment being changed into the latest on-disk snapshot.
function persistEnvironmentRow(row) {
  const latest = readEnvironments();
  const index = latest.findIndex(item => String(item.id) === String(row.id));
  if (index < 0) return row;
  latest[index] = { ...latest[index], ...row };
  writeEnvironments(latest);
  return latest[index];
}
function readGroups() {
  return groupRuntimeRows;
}
function writeGroups(groups) {
  groupRuntimeRows = Array.isArray(groups) ? groups : [];
}
function readProxies() {
  return proxyRuntimeRows;
}
function writeProxies(proxies) {
  proxyRuntimeRows = Array.isArray(proxies) ? proxies : [];
}
function localeForCountry(country) {
  const code = String(country || '').trim().toUpperCase();
  const locales = {
    US: 'en-US', GB: 'en-GB', CA: 'en-CA', AU: 'en-AU', NZ: 'en-NZ',
    CN: 'zh-CN', HK: 'zh-HK', TW: 'zh-TW', JP: 'ja-JP', KR: 'ko-KR',
    DE: 'de-DE', FR: 'fr-FR', ES: 'es-ES', IT: 'it-IT', PT: 'pt-PT',
    BR: 'pt-BR', MX: 'es-MX', RU: 'ru-RU', IN: 'en-IN', SG: 'en-SG',
    NL: 'nl-NL', BE: 'nl-BE', AT: 'de-AT', CH: 'de-CH', PL: 'pl-PL',
    SE: 'sv-SE', NO: 'nb-NO', DK: 'da-DK', FI: 'fi-FI', CZ: 'cs-CZ',
    GR: 'el-GR', TR: 'tr-TR', UA: 'uk-UA', RO: 'ro-RO', HU: 'hu-HU',
    TH: 'th-TH', VN: 'vi-VN', ID: 'id-ID', MY: 'ms-MY', PH: 'en-PH',
    SA: 'ar-SA', AE: 'ar-AE', IL: 'he-IL', AR: 'es-AR', CL: 'es-CL',
    CO: 'es-CO', PE: 'es-PE', IE: 'en-IE', ZA: 'en-ZA'
  };
  return locales[code] || (code ? `en-${code}` : 'en-US');
}
function readApiSettings() {
  let settings;
  try { settings = readJsonFile(apiSettingsFile()); } catch { settings = {}; }
  const normalized = {
    enabled: settings.enabled === true,
    host: '127.0.0.1',
    port: Number(settings.port) || 51888
  };
  if (JSON.stringify(settings) !== JSON.stringify(normalized)) {
    fs.mkdirSync(path.dirname(apiSettingsFile()), { recursive: true });
    writeJsonFile(apiSettingsFile(), normalized);
  }
  return normalized;
}
function saveApiSettings(input = {}) {
  const current = readApiSettings();
  const port = Number(input.port ?? current.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('API 端口必须在 1024 到 65535 之间。');
  const settings = {
    enabled: input.enabled !== false,
    host: '127.0.0.1',
    port
  };
  fs.mkdirSync(path.dirname(apiSettingsFile()), { recursive: true });
  writeJsonFile(apiSettingsFile(), settings);
  return settings;
}

function listBrowserKernels() {
  if (!includedKernel) throw new Error('找不到随附的本地 Chromium 内核包');
  const { archive, ...metadata } = includedKernel;
  return [{ ...metadata, installed: Boolean(localKernelExecutable(metadata.id)) }];
}
async function ensureKernelSandboxAccess(executable) {
  const root = path.dirname(executable);
  const marker = path.join(root, '.sandbox-access-ready');
  if (fs.existsSync(marker)) return executable;
  // Chromium's Windows sandbox launches renderer processes as AppContainer
  // identities. Kernels extracted below AppData can inherit an ACL that lets
  // the desktop user run chrome.exe but denies those sandboxed child
  // processes, causing the browser to crash immediately after DevTools opens.
  await runProcess('icacls.exe', [
    root,
    '/grant',
    '*S-1-15-2-1:(OI)(CI)RX',
    '*S-1-15-2-2:(OI)(CI)RX',
    '/T', '/C', '/Q'
  ]);
  fs.writeFileSync(marker, new Date().toISOString(), 'utf8');
  return executable;
}

async function performBrowserKernelInstall() {
  const [kernel] = listBrowserKernels();
  const existing = localKernelExecutable(kernel.id);
  if (existing) return ensureKernelSandboxAccess(existing);
  const digest = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(includedKernel.archive)) digest.update(chunk);
  if (digest.digest('hex') !== kernel.checksum) throw new Error('本地内核包校验失败');
  const root = path.dirname(kernelManifestPath(kernel.id));
  fs.mkdirSync(kernelCacheRoot(), { recursive: true });
  const staging = fs.mkdtempSync(path.join(kernelCacheRoot(), '.install-'));
  try {
    await runProcess('tar.exe', ['-xf', includedKernel.archive, '-C', staging]);
    const candidate = findMainChromeExecutable(staging);
    if (!candidate) throw new Error('本地内核包缺少 Chromium 可执行文件');
    const executable = path.join(root, path.relative(staging, candidate));
    writeJsonFile(path.join(staging, 'manifest.json'), { ...kernel, executable });
    if (fs.existsSync(root)) throw new Error('本地内核安装目录不完整，请先清理损坏的内核');
    fs.renameSync(staging, root);
    return await ensureKernelSandboxAccess(executable);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function installBrowserKernel() {
  const developmentChrome = require('./bundled-kernel').developmentKernelExecutable({
    packaged: app.isPackaged, development: liveRenderer, executable: process.env.ENVORA_DEV_CHROME,
  });
  if (developmentChrome) return Promise.resolve(developmentChrome);
  const kernelId = includedKernel?.id;
  const task = kernelInstallCoordinator.run(kernelId, performBrowserKernelInstall);
  if (task.joined) {
    appLog('info', 'kernel.install-joined', { kernelId: String(kernelId) });
  }
  return task.promise;
}

ipcMain.handle('app:version', () => app.getVersion());

function requireUpdateWindow(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('请在软件主窗口操作更新。');
  }
  if (!appUpdateService) throw new Error('更新服务正在启动，请稍后重试。');
  return appUpdateService;
}
ipcMain.handle('app-update:state', event => requireUpdateWindow(event).getState());
ipcMain.handle('app-update:check', event => requireUpdateWindow(event).check({ manual: true }));
ipcMain.handle('app-update:download', event => requireUpdateWindow(event).download());
ipcMain.handle('app-update:cancel', event => requireUpdateWindow(event).cancel());
ipcMain.handle('app-update:preferences', (event, input) => requireUpdateWindow(event).setPreferences({ autoCheck: input?.autoCheck }));
ipcMain.handle('app-update:install', async event => {
  requireUpdateWindow(event);
  await updateInstallGuard.run();
  return appUpdateService.getState();
});

async function updateHasBusyEnvironments() {
  if (environmentLaunchTasks.size || launchingEnvironmentIds.size || closingEnvironmentTasks.size || kernelInstallCoordinator.size) return true;
  const rows = readEnvironments();
  let processes;
  try { processes = await windowsProcesses(); }
  catch { throw new Error('无法确认浏览器是否已退出，请稍后重试安装。'); }
  if (rows.some(row => row.profilePath && profileProcesses(processes, path.join(row.profilePath, 'profile')).length)) return true;
  // Also guard a process that is still starting before its command line is visible.
  if ([...environmentProcesses.values()].some(child => child.exitCode === null && !child.killed)) return true;
  return (await Promise.all(rows.filter(row => row.automationPort).map(row => isPortOpen(row.automationPort)))).some(Boolean);
}

function initializeAppUpdates() {
  const supported = app.isPackaged && process.platform === 'win32';
  const updater = supported ? require('electron-updater').autoUpdater : null;
  if (updater) {
    updater.logger = {
      info: message => appLog('info', 'application.update', { message: String(message) }),
      warn: message => appLog('warn', 'application.update', { message: String(message) }),
      error: message => appLog('error', 'application.update', { message: String(message) }),
      debug: () => {}
    };
  }
  appUpdateService = require('./app-update').createAppUpdateService({
    updater, currentVersion: app.getVersion(), supported,
    preferencesPath: path.join(app.getPath('userData'), 'app-update-settings.json'),
    onState(state) {
      if (updateInstallAttempt && state.status === 'error') {
        platformIsQuitting = false;
        platformQuitReady = false;
        updateInstallGuard?.release();
        if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
        // Suppress only an already queued updater quit, not the user's next
        // normal exit after an installer launch failure.
        setImmediate(() => { updateInstallAttempt = false; });
      }
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app-update:state-changed', state);
    }
  });
  updateInstallGuard = require('./update-install-guard').createUpdateInstallGuard({
    getState: () => appUpdateService.getState(),
    getBusy: updateHasBusyEnvironments,
    setLaunchBlocked: value => { updateLaunchBlocked = value; },
    getInstallationDirectory: () => path.dirname(app.getPath('exe')),
    getProtectedPaths: () => {
      const locations = softwareStorageLocations();
      return [
        initialUserDataDirectory, app.getPath('sessionData'),
        ...['rootDirectory', 'configuredRootDirectory', 'dataDirectory', 'cacheDirectory', 'configuredCacheDirectory', 'environmentDirectory', 'kernelDirectory'].map(key => locations[key]),
        ...readEnvironments().flatMap(row => [row.profilePath, row.configPath, row.previousProfilePath]),
        ...environmentStorage.entries().flatMap(entry => [entry.runtime?.profilePath, entry.runtime?.configPath, entry.previousProfilePath]),
        ...readExtensions().map(extension => extension.path)
      ].filter(Boolean);
    },
    confirm: async () => {
      const options = {
        type: 'question', title: '重启并安装更新',
        message: `安装 Envora v${appUpdateService.getState().version}？`,
        detail: '软件将退出并安装更新，完成后重新打开。原来的环境、账号、代理和设置会保留。',
        buttons: ['稍后安装', '重启并安装'], defaultId: 0, cancelId: 0, noLink: true
      };
      const result = await dialog.showMessageBox(mainWindow, options);
      return result.response === 1;
    },
    flush: async () => {
      await Promise.all([...environmentAutoCacheTasks.values(), ...componentDedupeTasks.values()]);
      session.defaultSession.flushStorageData();
      await session.defaultSession.cookies.flushStore();
    },
    install: () => {
      // electron-updater starts NSIS before app.quit(). Complete all checks and
      // flushes first, then bypass the normal asynchronous browser shutdown.
      platformIsQuitting = true;
      platformQuitReady = true;
      updateInstallAttempt = true;
      try { return appUpdateService.install(); }
      catch (error) {
        platformIsQuitting = false;
        platformQuitReady = false;
        throw error;
      }
    }
  });
  appUpdateService.start();
}
ipcMain.handle('kernels:download', async () => { await installBrowserKernel(); return listBrowserKernels(); });
ipcMain.handle('kernels:list', () => listBrowserKernels());
ipcMain.handle('extensions:list', () => readExtensions().map(extensionPublicRow));
const extensionStoreTasks = new Map();
async function installExtensionFromStore(source) {
  const storeId = chromeStoreExtensionId(source);
  if (!storeId) throw new Error('请输入有效的谷歌商城插件链接或 32 位插件 ID。');
  if (extensionStoreTasks.has(storeId)) return extensionStoreTasks.get(storeId);
  const task = (async () => {
    const existing = readExtensions().find(row => row.storeId === storeId && row.path && fs.existsSync(path.join(row.path, 'manifest.json')));
    if (existing) return readExtensions().map(extensionPublicRow);
    const id = crypto.randomUUID();
    const destination = path.join(extensionsRoot(), id);
    try {
      const { manifest } = await downloadChromeStoreExtension(storeId, {
        destination, version: KERNEL_FULL_VERSION,
        fetchImpl: (url, options) => electronNet.fetch(url, options),
      });
      const info = extensionManifestInfo(destination);
      const rows = readExtensions();
      rows.unshift({ id, storeId, name: info.name, version: manifest.version, description: info.description, source: 'store', path: destination, enabled: true, createdAt: new Date().toISOString() });
      writeExtensions(rows);
      return rows.map(extensionPublicRow);
    } catch (error) {
      fs.rmSync(destination, { recursive: true, force: true });
      throw error;
    }
  })();
  extensionStoreTasks.set(storeId, task);
  try { return await task; } finally { extensionStoreTasks.delete(storeId); }
}
ipcMain.handle('extensions:install-store', (_event, source) => installExtensionFromStore(source));
async function installExtensionFromSource(source) {
  source = String(source || '').trim();
  if (!source || !fs.existsSync(source)) throw new Error('所选插件文件夹不存在。');
  if (!fs.statSync(source).isDirectory()) throw new Error('请选择已解压的插件文件夹。');
  const id = crypto.randomUUID();
  const destination = path.join(extensionsRoot(), id);
  fs.mkdirSync(extensionsRoot(), { recursive: true });
  let manifest;
  try {
    const manifestDir = findManifestDirectory(source);
    if (!manifestDir) throw new Error('所选文件夹中没有找到 manifest.json。');
    fs.cpSync(manifestDir, destination, { recursive: true });
    manifest = readJsonFile(path.join(destination, 'manifest.json'));
    const info = extensionManifestInfo(destination);
    const rows = readExtensions();
    rows.unshift({ id, name: info.name || path.basename(source, path.extname(source)), version: manifest.version || '', description: info.description, source: 'upload', fileName: path.basename(source), path: destination, enabled: true, createdAt: new Date().toISOString() });
    writeExtensions(rows);
    return rows.map(extensionPublicRow);
  } catch (error) {
    fs.rmSync(destination, { recursive: true, force: true });
    throw error;
  }
}
ipcMain.handle('extensions:select-folder', async () => {
  const picked = await dialog.showOpenDialog({
    title: '选择本地插件文件夹',
    properties: ['openDirectory']
  });
  return picked.canceled ? '' : String(picked.filePaths[0] || '');
});
ipcMain.handle('extensions:upload-source', (_event, source) => installExtensionFromSource(source));
ipcMain.handle('extensions:upload', async () => {
  const picked = await dialog.showOpenDialog({
    title: '选择本地插件文件夹',
    properties: ['openDirectory']
  });
  if (picked.canceled || !picked.filePaths[0]) return null;
  return installExtensionFromSource(picked.filePaths[0]);
});
ipcMain.handle('extensions:update', (_event, input = {}) => {
  const rows = readExtensions();
  const row = rows.find(item => String(item.id) === String(input.id));
  if (!row) throw new Error('插件不存在。');
  if (Object.prototype.hasOwnProperty.call(input, 'enabled')) row.enabled = Boolean(input.enabled);
  if (input.name != null) row.name = String(input.name).trim() || row.name;
  row.updatedAt = new Date().toISOString();
  writeExtensions(rows);
  return rows.map(extensionPublicRow);
});
ipcMain.handle('extensions:delete', (_event, id) => {
  const rows = readExtensions();
  const row = rows.find(item => String(item.id) === String(id));
  if (row?.path && path.resolve(row.path).startsWith(path.resolve(extensionsRoot()))) fs.rmSync(row.path, { recursive: true, force: true });
  const next = rows.filter(item => String(item.id) !== String(id));
  writeExtensions(next);
  return next.map(extensionPublicRow);
});

function runProcess(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let errorText = '';
    child.stderr.on('data', chunk => { errorText += chunk.toString(); });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(errorText.trim() || `${command} 执行失败 (${code})`)));
  });
}

function environmentProfileDirectory(row) {
  const userDir = path.join(row.profilePath, 'profile');
  const profileDirectory = row.profileDirectory || `Environment-${String(row.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'Profile'}`;
  return { userDir, profileDirectory, absolutePath: path.join(userDir, profileDirectory) };
}

function environmentRecord(row) {
  const config = readJsonFile(row.configPath);
  const safeRow = { ...row };
  for (const key of ['status', 'automationPort', 'output', 'profilePath', 'configPath', 'isFavorite']) delete safeRow[key];
  return { row: safeRow, config };
}
function saveLocalEnvironment(id) {
  const row = readEnvironments().find(item => item.id === id);
  if (!row) throw new Error('环境不存在。');
  const result = environmentStorage.local('/environments', {
    method: 'POST', body: { id, payload: environmentRecord(row) }
  });
  row.number = result.number;
  row.name = environmentStorage.get(id).payload.row.name;
  persistEnvironmentRow(row);
  return result;
}
async function saveLastOpenedAt(id, timestamp) {
  const row = ensureEnvironmentConfigAvailable(id);
  row.lastOpenedAt = rememberEnvironmentLastOpenedAt(id, timestamp);
  return saveLocalEnvironment(id);
}
async function saveLocalCookies(id, serializedCookies, cookieCount) {
  const row = ensureEnvironmentConfigAvailable(id);
  // An edit made while this window was open is for the next launch.
  if (row.cookieImportPending) return;
  row.environmentCookies = serializedCookies;
  row.cookieImportPending = false;
  row.cookieCount = cookieCount;
  row.cookiesExportedAt = new Date().toISOString();
  return saveLocalEnvironment(id);
}
function bootstrapWorkspaceResources() {
  const { resources } = environmentStorage.local('/sync');
  writeGroups(resources.groups);
  writeProxies(resources.proxies);
}
function saveLocalResources() {
  return environmentStorage.local('/sync', { method: 'POST', body: {
    resources: { groups: readGroups(), proxies: readProxies() }
  } });
}
function saveLocalEnvironmentGroup(id, groupId) {
  const row = readEnvironments().find(item => item.id === id);
  if (!row) throw new Error('环境不存在。');
  row.groupId = groupId;
  return saveLocalEnvironment(id);
}
function ensureEnvironmentWriteAccess(row) { environmentStorage.get(row.id); }
function ensureEnvironmentConfigAvailable(id) {
  const row = readEnvironments().find(item => item.id === id);
  if (!row) throw new Error('本机环境不存在。');
  if (!fs.existsSync(row.configPath)) writeJsonFile(row.configPath, environmentStorage.get(id).payload.config);
  return row;
}
function allocateAutomationPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}
function isPortOpen(port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host: '127.0.0.1', port: Number(port) });
    const done = value => { socket.destroy(); resolve(value); };
    socket.setTimeout(500);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}
const runningEnvironmentProcessSnapshot = createTimedSnapshot(async () => {
  const startedAt = Date.now();
  const script = String.raw`@(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | ForEach-Object { if ($_.CommandLine -notmatch '(?:^|\s)--type=' -and $_.CommandLine -match '(?:^|\s)--remote-debugging-port=(\d+)(?=\s|$)') { $port=[int]$Matches[1]; $p=Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; if ($p) { [pscustomobject]@{ commandLine=$_.CommandLine; port=$port; hasWindow=($p.MainWindowHandle -ne 0); startedAt=$_.CreationDate.ToUniversalTime().ToString('o') } } } }) | ConvertTo-Json -Compress`;
  const parsed = JSON.parse(String(await runPowerShell(script)).trim() || '[]');
  const processes = Array.isArray(parsed) ? parsed : [parsed];
  appLog('info', 'environment.process-discovery', { processCount: processes.length, elapsedMs: Date.now() - startedAt });
  return processes;
});
async function discoverRunningEnvironmentPorts(rows) {
  const candidates = rows.filter(row => !Number(row.automationPort) && row.profilePath
    && !environmentLaunchTasks.has(String(row.id)) && !closingEnvironmentTasks.has(String(row.id)));
  if (!candidates.length || process.platform !== 'win32') return new Map();
    let processes = [];
    try {
      processes = await runningEnvironmentProcessSnapshot.get();
    } catch (error) {
      appLog('warn', 'environment.running-discovery-failed', { error });
      return new Map();
    }
    const found = new Map();
    for (const row of candidates) {
      const userDataDir = path.join(row.profilePath, 'profile');
      const processRow = processes.find(item => hasProfileDirectory(item.commandLine, userDataDir));
      if (processRow && Number(processRow.port)) found.set(String(row.id), processRow);
    }
    return found;
}
// A Chromium process launched without a startup window can outlive its last tab.
const windowLifetimeTimers = new Map();
function watchEnvironmentWindow(row) {
  const id = String(row.id);
  const port = Number(row.automationPort);
  if (!port || windowLifetimeTimers.get(id)?.port === port) return;
  clearInterval(windowLifetimeTimers.get(id)?.timer);
  const userDataDir = path.join(row.profilePath, 'profile');
  const watch = { port, checking: false, emptyChecks: 0 };
  const isCurrent = () => windowLifetimeTimers.get(id) === watch &&
    readEnvironments().some(item => String(item.id) === id && Number(item.automationPort) === port);
  watch.timer = setInterval(async () => {
    if (!isCurrent()) {
      clearInterval(watch.timer);
      if (windowLifetimeTimers.get(id) === watch) windowLifetimeTimers.delete(id);
      return;
    }
    if (watch.checking || environmentLaunchTasks.has(id) || closingEnvironmentTasks.has(id) || platformIsQuitting) return;
    watch.checking = true;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
      if (!response.ok) { watch.emptyChecks = 0; return; }
      const targets = await response.json();
      if (!Array.isArray(targets) || targets.some(target => target.type === 'page')) { watch.emptyChecks = 0; return; }
      if (++watch.emptyChecks < 2) return;
      runningEnvironmentProcessSnapshot.invalidate();
      const processes = await runningEnvironmentProcessSnapshot.get();
      const owned = processes.find(item => Number(item.port) === port && hasProfileDirectory(item.commandLine, userDataDir));
      if (owned?.hasWindow === false && isCurrent() && !environmentLaunchTasks.has(id) && !closingEnvironmentTasks.has(id)) {
        await closeEnvironment(id);
      }
    } catch {
      // An unavailable DevTools endpoint alone says nothing about the window.
      watch.emptyChecks = 0;
    } finally {
      watch.checking = false;
    }
  }, 2000);
  watch.timer.unref?.();
  windowLifetimeTimers.set(id, watch);
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitForPortOpen(port, timeoutMs = 45000, browserProcess = null) {
  const deadline = Date.now() + timeoutMs;
  let bootstrapExitedAt = 0;
  while (Date.now() < deadline) {
    if (await isPortOpen(port)) return true;
    if (browserProcess && (browserProcess.exitCode !== null || browserProcess.signalCode)) {
      if (!bootstrapExitedAt) bootstrapExitedAt = Date.now();
      if (Date.now() - bootstrapExitedAt >= 5000) return false;
    }
    await delay(150);
  }
  return false;
}
async function stopStaleEnvironmentProcesses(userDataDir) {
  if (process.platform !== 'win32' || !userDataDir) return;
  const escapedPath = String(userDataDir).replace(/`/g, '``').replace(/\$/g, '\\');
  const script = `$target=${psQuote(escapedPath)}; Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($target,[StringComparison]::OrdinalIgnoreCase) -ge 0 } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; Start-Sleep -Milliseconds 250`;
  await runPowerShell(script).catch(error => appLog('warn', 'environment.stale-process-cleanup-failed', { userDataDir, error }));
}
async function waitForBrowserWindow(port, timeoutMs = 10000) {
  const timeoutSeconds = Math.max(2, Math.ceil(timeoutMs / 1000));
  const visibleWindowApi = 'using System; using System.Runtime.InteropServices; public static class GoogleKernelVisibleWindow { [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd); }';
  const script = `Add-Type -TypeDefinition ${psQuote(visibleWindowApi)} -ErrorAction SilentlyContinue; $deadline=(Get-Date).AddSeconds(${timeoutSeconds}); do { $window=Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'chrome.exe' -and $_.CommandLine -like ${psQuote(`*--remote-debugging-port=${port}*`)} } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } | Where-Object { $_.MainWindowHandle -ne 0 -and [GoogleKernelVisibleWindow]::IsWindowVisible($_.MainWindowHandle) } | Select-Object -First 1; if($window){ Start-Sleep -Milliseconds 180; 'READY'; exit 0 }; Start-Sleep -Milliseconds 120 } while((Get-Date) -lt $deadline); exit 1`;
  try {
    return String(await runPowerShell(script)).includes('READY');
  } catch {
    return false;
  }
}
function evaluateInTarget(webSocketDebuggerUrl, expression, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketDebuggerUrl);
    const requestId = 1;
    const timer = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('target evaluation timed out'));
    }, Math.max(1000, Number(timeoutMs) || 5000));
    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ id: requestId, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
    });
    socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(String(event.data));
        if (message.id !== requestId) return;
        clearTimeout(timer);
        socket.close();
        resolve(message.result?.result?.value);
      } catch (error) {
        clearTimeout(timer);
        try { socket.close(); } catch {}
        reject(error);
      }
    });
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('target connection failed'));
    });
  });
}
function sendCdpCommand(webSocketDebuggerUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(webSocketDebuggerUrl);
    const requestId = 7;
    const timer = setTimeout(() => { try { socket.close(); } catch {} reject(new Error('CDP command timed out')); }, 5000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ id: requestId, method, params })));
    socket.addEventListener('message', event => {
      try {
        const message = JSON.parse(String(event.data));
        if (message.id !== requestId) return;
        clearTimeout(timer); socket.close();
        if (message.error) reject(new Error(message.error.message || 'CDP command failed'));
        else resolve(message.result || {});
      } catch (error) { clearTimeout(timer); try { socket.close(); } catch {} reject(error); }
    });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP target connection failed')); });
  });
}
async function getSyncPageTarget(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!response.ok) throw new Error('无法连接环境调试端口。');
  const targets = await response.json();
  const pages = targets.filter(item => item.type === 'page' && item.webSocketDebuggerUrl);
  const visibility = await Promise.all(pages.map(async target => {
    try {
      const result = await sendCdpCommand(target.webSocketDebuggerUrl, 'Runtime.evaluate', {
        expression: `({ visibility: document.visibilityState, focused: document.hasFocus() })`,
        returnByValue: true,
      });
      return { target, state: result?.result?.value || {} };
    } catch { return { target, state: {} }; }
  }));
  return visibility.find(item => item.state.focused)?.target
    || visibility.find(item => item.state.visibility === 'visible')?.target
    || pages.find(item => /^https?:/i.test(item.url || ''))
    || pages.find(item => /^chrome(?:-untrusted)?:\/\/environment(?:\/|$)/i.test(item.url || ''))
    || pages.find(item => !/^chrome-untrusted:/i.test(item.url || ''))
    || pages[0];
}
async function getSyncPageTargets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`);
  if (!response.ok) return [];
  const targets = await response.json();
  return targets.filter(item => item.type === 'page' && item.webSocketDebuggerUrl);
}

function environmentDashboardRow(id) {
  const row = readEnvironments().find(item => String(item.id) === String(id));
  if (!row) return null;
  return { ...row, groupName: readGroups().find(group => String(group.id) === String(row.groupId))?.name || '未分组' };
}

function stopBlankDocumentWatcher(id, preserveCredentials = false) {
  stopEnvironmentDashboard(id);
  if (!preserveCredentials) stopEnvironmentCredentials(id);
  const key = String(id);
  const watcher = blankDocumentWatchers.get(key);
  if (watcher) {
    clearInterval(watcher.timer);
    watcher.state.stopped = true;
    for (const entry of watcher.state.targets.values()) entry.session.close();
    watcher.state.targets.clear();
  }
  blankDocumentWatchers.delete(key);
}

function startBlankDocumentWatcher(row) {
  const key = String(row?.id || '');
  const port = Number(row?.automationPort) || 0;
  if (!key || !port) return;
  if (!row.startUrl) return;
  stopBlankDocumentWatcher(key, true);
  const state = { checking: false, stopped: false, targets: new Map(), nextDiscoveryAt: 0,
    candidateId: '', consecutive: 0, recoveryTimes: [], suppressionLoggedUntil: 0 };
  const timer = setInterval(async () => {
    if (state.stopped || state.checking || closingEnvironmentTasks.has(key) || launchingEnvironmentIds.has(key)) return;
    state.checking = true;
    try {
      if (Date.now() >= state.nextDiscoveryAt) {
        const targets = (await getSyncPageTargets(port)).filter(item => /^https?:/i.test(String(item.url || ''))
          && isSameSiteHostname(normalizedHostname(item.url), normalizedHostname(row.startUrl)));
        if (state.stopped) return;
        state.nextDiscoveryAt = Date.now() + 5000;
        const targetIds = new Set(targets.map(target => target.id));
        for (const [id, entry] of state.targets) {
          if (!targetIds.has(id)) { entry.session.close(); state.targets.delete(id); }
        }
        for (const target of targets) {
          let entry = state.targets.get(target.id);
          if (entry && entry.target.webSocketDebuggerUrl !== target.webSocketDebuggerUrl) {
            entry.session.close(); state.targets.delete(target.id); entry = null;
          }
          if (!entry) {
            entry = { target, nextCheckAt: 0, fastUntil: Date.now() + 10000, enabled: false };
            entry.session = new CdpSession(target.webSocketDebuggerUrl, { onEvent: event => {
              if (['Page.frameNavigated', 'Page.loadEventFired', 'Page.frameStartedLoading'].includes(event.method)) {
                entry.nextCheckAt = 0;
                entry.fastUntil = Date.now() + 10000;
                if (event.method === 'Page.frameNavigated' && !event.params?.frame?.parentId) {
                  entry.target = { ...entry.target, url: event.params?.frame?.url || entry.target.url };
                  state.candidateId = ''; state.consecutive = 0;
                }
              }
            } });
            state.targets.set(target.id, entry);
          } else entry.target = target;
        }
      }
      if (!state.targets.size) { state.candidateId = ''; state.consecutive = 0; return; }
      let candidate = null;
      let lastEvaluationError = null;
      let evaluatedTargets = 0;
      for (const entry of state.targets.values()) {
        if (Date.now() < entry.nextCheckAt) continue;
        const target = entry.target;
        entry.nextCheckAt = Date.now() + (Date.now() < entry.fastUntil ? 1000 : 5000);
        try {
          if (!entry.enabled) { await entry.session.command('Page.enable'); entry.enabled = true; }
          if (state.stopped) return;
          const result = await entry.session.command('Runtime.evaluate', {
            expression: blankDocumentSnapshotExpression, returnByValue: true
          });
          if (state.stopped) return;
          const raw = result?.result?.value;
          evaluatedTargets += 1;
          const snapshot = JSON.parse(String(raw || '{}'));
          const recoveryUrl = blankDocumentRecoveryUrl(snapshot, target.url, row.startUrl);
          if (recoveryUrl) {
              candidate = { target, snapshot, recoveryUrl };
              entry.nextCheckAt = 0;
            break;
          }
        } catch (error) {
          lastEvaluationError = error;
          entry.session.close();
          state.targets.delete(target.id);
          state.nextDiscoveryAt = 0;
        }
      }
      if (!candidate) {
        if (evaluatedTargets) { state.candidateId = ''; state.consecutive = 0; }
        if (!evaluatedTargets && lastEvaluationError) throw lastEvaluationError;
        return;
      }
      const { target, snapshot, recoveryUrl } = candidate;
      const candidateId = String(target.id || target.webSocketDebuggerUrl || target.url);
      if (state.candidateId === candidateId) state.consecutive += 1;
      else { state.candidateId = candidateId; state.consecutive = 1; }
      if (state.consecutive < 2) return;
      const now = Date.now();
      const decision = blankDocumentRecoveryDecision(state.recoveryTimes, now);
      state.recoveryTimes = decision.recoveryTimes;
      if (!decision.allowed) {
        state.consecutive = 0;
        if (now >= state.suppressionLoggedUntil) {
          state.suppressionLoggedUntil = now + decision.retryAfterMs;
          appLog('warn', 'environment.blank-document-recovery-delayed', {
            environmentId: key,
            url: target.url,
            retryAfterMs: decision.retryAfterMs
          });
        }
        return;
      }
      state.suppressionLoggedUntil = 0;
      appLog('warn', 'environment.blank-document-detected', { environmentId: key, url: target.url, htmlLength: snapshot.htmlLength });
      await sendCdpCommand(target.webSocketDebuggerUrl, 'Page.navigate', { url: recoveryUrl });
      state.candidateId = '';
      state.consecutive = 0;
      appLog('info', 'environment.blank-document-recovered', { environmentId: key, port, recoveryUrl });
    } catch (error) {
      appLog('warn', 'environment.blank-document-check-failed', { environmentId: key, error });
    } finally {
      state.checking = false;
    }
  }, 1000);
  timer.unref?.();
  blankDocumentWatchers.set(key, { timer, state });
}
async function createSyncPageTarget(port, url = 'chrome://newtab/') {
  const requestedUrl = String(url || '');
  const targetUrl = /^https?:/i.test(requestedUrl) ? requestedUrl : 'about:blank';
  return createBrowserPageTarget(port, targetUrl);
}
async function createBrowserPageTarget(port, url) {
  const response = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' });
  if (!response.ok) throw new Error(`无法创建浏览器标签页（HTTP ${response.status}）。`);
  return response.json();
}
async function ensureEnvironmentStartPages(port, startUrl) {
  const pages = await getSyncPageTargets(port);
  const dashboards = pages.filter(page => /^chrome(?:-untrusted)?:\/\/environment(?:\/|$)/i.test(page.url || ''));
  let current = dashboards.find(page => /^chrome:\/\/environment(?:\/|$)/i.test(page.url || ''));
  if (!current) current = await createBrowserPageTarget(port, 'chrome://environment/');
  // Older launches inserted a fresh dashboard into every restored session.
  // Deduplicate only this internal page; keep all business tabs and history.
  for (const duplicate of dashboards.filter(page => page !== current)) {
    const response = await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(duplicate.id)}`);
    if (!response.ok) appLog('warn', 'environment.dashboard-deduplicate-failed', { port, targetId: duplicate.id });
  }
  if (startUrl && !pages.some(page => page.url === startUrl.href)) {
    await createBrowserPageTarget(port, startUrl.href);
  }
  // Do this last: restoring or opening a configured website can steal selection.
  // The native workbench activation also moves it ahead of regular website tabs.
  const activated = await fetch(`http://127.0.0.1:${port}/json/activate/${encodeURIComponent(current.id)}`);
  if (!activated.ok) throw new Error('无法显示环境工作台，请重新打开环境。');
}
class SyncCdpChannel {
  constructor(url, onEvent) {
    this.url = url;
    this.onEvent = onEvent;
    this.nextId = 1;
    this.pending = new Map();
    this.socket = null;
  }
  connect() {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(this.url);
      this.socket = socket;
      const timer = setTimeout(() => reject(new Error('同步连接超时。')), 5000);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      socket.addEventListener('message', event => {
        let message;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message.id && this.pending.has(message.id)) {
          const pending = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) pending.reject(new Error(message.error.message || '同步命令失败。'));
          else pending.resolve(message.result || {});
          return;
        }
        this.onEvent?.(message);
      });
      socket.addEventListener('close', () => {
        for (const pending of this.pending.values()) pending.reject(new Error('同步连接已断开。'));
        this.pending.clear();
      });
      socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('同步连接失败。')); });
    });
  }
  command(method, params = {}) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('同步连接不可用。'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.socket?.close(); } catch {} }
}
function syncMouseButton(button) {
  return button === 1 ? 'middle' : button === 2 ? 'right' : 'left';
}
async function dispatchSyncEvent(route, event) {
  const commands = [];
  if (event.kind === 'pointer') {
    const type = event.type === 'pointerdown' ? 'mousePressed' : event.type === 'pointerup' ? 'mouseReleased' : 'mouseMoved';
    await Promise.allSettled(route.followers.map(async channel => {
      let x = event.x; let y = event.y;
      if (event.selector) {
        const selector = JSON.stringify(event.selector);
        const relativeX = Number.isFinite(Number(event.relativeX)) ? Math.min(1, Math.max(0, Number(event.relativeX))) : 0.5;
        const relativeY = Number.isFinite(Number(event.relativeY)) ? Math.min(1, Math.max(0, Number(event.relativeY))) : 0.5;
        const position = await channel.command('Runtime.evaluate', { expression: `(() => { try { const element=document.querySelector(${selector}); if(!element)return null; const rect=element.getBoundingClientRect(); if(!rect.width||!rect.height)return null; element.scrollIntoView({block:'nearest',inline:'nearest'}); const next=element.getBoundingClientRect(); return {x:next.left+next.width*${relativeX},y:next.top+next.height*${relativeY}}; } catch { return null; } })()`, returnByValue: true });
        const value = position?.result?.value;
        if (Number.isFinite(value?.x) && Number.isFinite(value?.y)) { x = value.x; y = value.y; }
      }
      await channel.command('Input.dispatchMouseEvent', { type, x, y, button: syncMouseButton(event.button), buttons: event.buttons || 0, clickCount: 0 });
    }));
    return;
  } else if (event.kind === 'click') {
    const selector = JSON.stringify(event.selector || '');
    const expression = `(() => { try { const element=document.querySelector(${selector}); if(!element)return false; element.scrollIntoView({block:'nearest',inline:'nearest'}); element.click(); return true; } catch { return false; } })()`;
    await Promise.allSettled(route.followers.map(channel => channel.command('Runtime.evaluate', { expression, returnByValue: true })));
    return;
  } else if (event.kind === 'wheel') {
    commands.push(['Input.dispatchMouseEvent', { type: 'mouseWheel', x: event.x, y: event.y, deltaX: event.deltaX || 0, deltaY: event.deltaY || 0 }]);
  } else if (event.kind === 'key') {
    const type = event.type === 'keyup' ? 'keyUp' : 'keyDown';
    const params = { type, key: event.key, code: event.code, windowsVirtualKeyCode: event.keyCode || 0, nativeVirtualKeyCode: event.keyCode || 0, modifiers: event.modifiers || 0 };
    if (type === 'keyDown' && event.key?.length === 1 && !(event.modifiers & 2)) params.text = event.key;
    commands.push(['Input.dispatchKeyEvent', params]);
  } else if (event.kind === 'input') {
    const payload = JSON.stringify({ selector: event.selector || '', value: event.value ?? '', checked: event.checked, type: event.type || 'input', selectionStart: event.selectionStart, selectionEnd: event.selectionEnd, tag: event.tag || '', name: event.name || '', inputType: event.inputType || '', fieldIndex: event.fieldIndex ?? -1, contentEditable: Boolean(event.contentEditable) });
    const expression = `(() => {
      const data=${payload};
      const fields=[...document.querySelectorAll('input,textarea,select,[contenteditable="true"],[contenteditable=""]')];
      let element=null;
      try { if(data.selector) element=document.querySelector(data.selector); } catch {}
      if(!element && data.name) element=fields.find(item=>item.name===data.name&&item.localName===data.tag&&(!data.inputType||item.type===data.inputType));
      if(!element && data.fieldIndex>=0) element=fields[data.fieldIndex];
      if(!element) return false;
      element.focus({preventScroll:true});
      if(data.contentEditable) {
        element.textContent=String(data.value ?? '');
      } else {
        if(typeof data.checked==='boolean' && 'checked' in element) {
          const owner=element instanceof HTMLInputElement?HTMLInputElement.prototype:null;
          const setter=owner&&Object.getOwnPropertyDescriptor(owner,'checked')?.set;
          setter?setter.call(element,data.checked):(element.checked=data.checked);
        }
        if('value' in element) {
          const owner=element instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:element instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;
          const setter=Object.getOwnPropertyDescriptor(owner,'value')?.set;
          setter?setter.call(element,String(data.value ?? '')):(element.value=String(data.value ?? ''));
        }
      }
      try { element.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,inputType:'insertText',data:null})); } catch { element.dispatchEvent(new Event('beforeinput',{bubbles:true})); }
      try { element.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:null})); } catch { element.dispatchEvent(new Event('input',{bubbles:true})); }
      if(data.type==='change') element.dispatchEvent(new Event('change',{bubbles:true}));
      if(typeof element.setSelectionRange==='function'&&Number.isFinite(data.selectionStart)) try { element.setSelectionRange(data.selectionStart,data.selectionEnd); } catch {}
      return true;
    })()`;
    // Newly rendered framework inputs may not exist in a follower at exactly
    // the same millisecond. Retry briefly and verify that the final value was
    // applied instead of silently dropping the event.
    await Promise.allSettled(route.followers.map(async channel => {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const result = await channel.command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: false });
        if (result?.result?.value === true) return;
        await delay(35 * (attempt + 1));
      }
    }));
    return;
  } else if (event.kind === 'navigate' && /^https?:/i.test(event.url || '')) {
    commands.push(['Page.navigate', { url: event.url }]);
  }
  if (!commands.length) return;
  await Promise.allSettled(route.followers.map(channel => commands.reduce((promise, [method, params]) => promise.then(() => channel.command(method, params)), Promise.resolve())));
}
const windowSyncCaptureScript = `(() => {
  if (window.__googleKernelSyncInstalled) return;
  window.__googleKernelSyncInstalled = true;
  const send = payload => { try { window.__googleKernelWindowSync(JSON.stringify(payload)); } catch {} };
  const selectorFor = element => {
    if (!(element instanceof Element)) return '';
    if (element.id) return '#' + CSS.escape(element.id);
    const parts=[]; let node=element;
    while(node&&node.nodeType===1&&node!==document.documentElement){ let part=node.localName; const siblings=node.parentElement?[...node.parentElement.children].filter(item=>item.localName===node.localName):[]; if(siblings.length>1)part+=':nth-of-type('+(siblings.indexOf(node)+1)+')'; parts.unshift(part); node=node.parentElement; }
    return parts.join(' > ');
  };
  let lastMove = 0;
  const pointerPayload = event => { const target=event.target instanceof Element?event.target:null; const rect=target?.getBoundingClientRect(); return {kind:'pointer',type:event.type,x:event.clientX,y:event.clientY,button:event.button,buttons:event.buttons,selector:selectorFor(target),relativeX:rect?.width?(event.clientX-rect.left)/rect.width:.5,relativeY:rect?.height?(event.clientY-rect.top)/rect.height:.5}; };
  addEventListener('pointerdown', event => send(pointerPayload(event)), true);
  addEventListener('pointerup', event => send(pointerPayload(event)), true);
  addEventListener('click', event => send({kind:'click',selector:selectorFor(event.target)}), true);
  addEventListener('pointermove', event => { const now = performance.now(); if (event.buttons && now-lastMove>25) { lastMove=now; send(pointerPayload(event)); } }, true);
  addEventListener('wheel', event => send({kind:'wheel',x:event.clientX,y:event.clientY,deltaX:event.deltaX,deltaY:event.deltaY}), {capture:true,passive:true});
  const key = event => send({kind:'key',type:event.type,key:event.key,code:event.code,keyCode:event.keyCode,modifiers:(event.altKey?1:0)|(event.ctrlKey?2:0)|(event.metaKey?4:0)|(event.shiftKey?8:0)});
  addEventListener('keydown', key, true); addEventListener('keyup', key, true);
  const finalInputTimers=new WeakMap();
  const input = event => {
    const target=event.target;
    if(!target||(!('value' in target)&&!target.isContentEditable))return;
    const fields=[...document.querySelectorAll('input,textarea,select,[contenteditable="true"],[contenteditable=""]')];
    send({kind:'input',type:event.type,selector:selectorFor(target),value:target.isContentEditable?target.textContent:target.value,checked:'checked' in target?!!target.checked:undefined,selectionStart:target.selectionStart,selectionEnd:target.selectionEnd,tag:target.localName||'',name:target.name||'',inputType:target.type||'',fieldIndex:fields.indexOf(target),contentEditable:!!target.isContentEditable});
    clearTimeout(finalInputTimers.get(target));
    finalInputTimers.set(target,setTimeout(()=>{
      const current=[...document.querySelectorAll('input,textarea,select,[contenteditable="true"],[contenteditable=""]')];
      send({kind:'input',type:'change',selector:selectorFor(target),value:target.isContentEditable?target.textContent:target.value,checked:'checked' in target?!!target.checked:undefined,selectionStart:target.selectionStart,selectionEnd:target.selectionEnd,tag:target.localName||'',name:target.name||'',inputType:target.type||'',fieldIndex:current.indexOf(target),contentEditable:!!target.isContentEditable});
    },90));
  };
  addEventListener('input', input, true); addEventListener('change', input, true); addEventListener('compositionend', input, true); addEventListener('blur', input, true);
})();`;
async function attachWindowSyncRoute(session, masterTarget, followerTargets) {
  const route = { masterTargetId: masterTarget.id, followerTargetIds: followerTargets.map(target => target.id), master: null, followers: [], dispatchQueue: Promise.resolve() };
  const enqueue = event => {
    route.dispatchQueue = route.dispatchQueue
      .then(() => windowSyncSession === session ? dispatchSyncEvent(route, event) : undefined)
      .catch(() => {});
  };
  const master = new SyncCdpChannel(masterTarget.webSocketDebuggerUrl, message => {
    if (windowSyncSession !== session) return;
    if (message.method === 'Runtime.bindingCalled' && message.params?.name === '__googleKernelWindowSync') {
      try { session.eventCount += 1; session.lastEventAt = new Date().toISOString(); enqueue(JSON.parse(message.params.payload || '{}')); } catch {}
    } else if (message.method === 'Page.frameNavigated' && !message.params?.frame?.parentId) {
      enqueue({ kind: 'navigate', url: message.params?.frame?.url || '' });
    }
  });
  route.master = master;
  route.followers = followerTargets.map(target => new SyncCdpChannel(target.webSocketDebuggerUrl));
  session.routes.set(masterTarget.id, route);
  await Promise.all([master.connect(), ...route.followers.map(channel => channel.connect())]);
  await master.command('Runtime.enable'); await master.command('Page.enable');
  await master.command('Runtime.addBinding', { name: '__googleKernelWindowSync' });
  await master.command('Page.addScriptToEvaluateOnNewDocument', { source: windowSyncCaptureScript });
  await master.command('Runtime.evaluate', { expression: windowSyncCaptureScript });
  await Promise.all(route.followers.flatMap(channel => [channel.command('Runtime.enable'), channel.command('Page.enable'), channel.command('Input.setIgnoreInputEvents', { ignore: false })]));
  session.routes.set(masterTarget.id, route);
  return route;
}
async function closeMappedFollowerTab(port, targetId) {
  const targets = await getSyncPageTargets(port);
  if (targets.length <= 1 || !targets.some(target => target.id === targetId)) return false;
  const replacement = targets.find(target => target.id !== targetId);
  if (replacement) {
    await fetch(`http://127.0.0.1:${port}/json/activate/${encodeURIComponent(replacement.id)}`, { method: 'PUT' }).catch(() => {});
  }
  const response = await fetch(`http://127.0.0.1:${port}/json/close/${encodeURIComponent(targetId)}`, { method: 'PUT' });
  return response.ok;
}
async function refreshWindowSyncTabs(session) {
  if (session.refreshing || windowSyncSession !== session) return;
  session.refreshing = true;
  try {
      const liveRows=readEnvironments();
    if([session.masterId,...session.followerIds].some(id=>!liveRows.some(r=>r.id===id&&r.status==='running'))){await stopWindowSync();return;}
    const masterTargets = await getSyncPageTargets(session.masterPort);
    if(!masterTargets.length)throw new Error('主控窗口已关闭');
    if (windowSyncSession !== session) return;
    const currentMasterIds = new Set(masterTargets.map(target => target.id));
    for (const masterTarget of masterTargets) {
      if (session.knownMasterTargetIds.has(masterTarget.id)) continue;
      session.knownMasterTargetIds.add(masterTarget.id);
      const followerTargets = await Promise.all(session.followerPorts.map(port => createSyncPageTarget(port, masterTarget.url)));
      if (windowSyncSession !== session) return;
      await attachWindowSyncRoute(session, masterTarget, followerTargets);
      appLog('info', 'window-sync.tab-created', {
        masterId: session.masterId,
        masterTargetId: masterTarget.id,
        followerTargetIds: followerTargets.map(target => target.id),
      });
    }
    for (const [targetId, route] of [...session.routes.entries()]) {
      if (currentMasterIds.has(targetId)) continue;
      route.master.close();
      route.followers.forEach(channel => channel.close());
      session.routes.delete(targetId);
      session.knownMasterTargetIds.delete(targetId);
      const closedFollowerTargetIds = [];
      for (let index = 0; index < route.followerTargetIds.length; index += 1) {
        if (await closeMappedFollowerTab(session.followerPorts[index], route.followerTargetIds[index])) {
          closedFollowerTargetIds.push(route.followerTargetIds[index]);
        }
      }
      appLog('info', 'window-sync.tab-closed', { masterId: session.masterId, targetId, closedFollowerTargetIds });
    }
    const activeMaster = await getSyncPageTarget(session.masterPort);
    if (windowSyncSession !== session || !activeMaster) return;
    let activeRoute = session.routes.get(activeMaster.id);
    if (!activeRoute) {
      const activeFollowers = await Promise.all(session.followerPorts.map(port => getSyncPageTarget(port)));
      if (activeFollowers.some(target => !target)) return;
      activeRoute = await attachWindowSyncRoute(session, activeMaster, activeFollowers);
    }
    if (session.activeMasterTargetId !== activeMaster.id) {
      session.activeMasterTargetId = activeMaster.id;
      await Promise.allSettled(activeRoute.followerTargetIds.map((id, index) =>
        fetch(`http://127.0.0.1:${session.followerPorts[index]}/json/activate/${encodeURIComponent(id)}`, { method: 'PUT' })));
      appLog('info', 'window-sync.tab-activated', {
        masterId: session.masterId,
        masterTargetId: activeMaster.id,
        followerTargetIds: activeRoute.followerTargetIds,
      });
    }
    session.failures=0;
  } catch (error) {
    session.failures=(session.failures||0)+1;
    if((error.code==='ENTITLEMENT_REQUIRED'||error.status===403||session.failures>=3) && windowSyncSession===session)await stopWindowSync();
    appLog('warn', 'window-sync.refresh-failed', { masterId: session.masterId, error });
  } finally { session.refreshing = false; }
}
async function stopWindowSync() {
  const session = windowSyncSession;
  windowSyncSession = null;
  windowSyncConsole.unregister();
  if (!session) return { active: false };
  if (session.tabTimer) clearInterval(session.tabTimer);
  if (session.routes) for (const route of session.routes.values()) { route.master.close(); route.followers.forEach(channel => channel.close()); }
  else { session.master?.close(); session.followers?.forEach(channel => channel.close()); }
  return { active: false };
}
async function startWindowSync(input = {}) {
  if (windowSyncStarting) throw new Error('同步正在启动，请稍候');
  windowSyncStarting = true;
  try { return await startWindowSyncSession(input); } finally { windowSyncStarting = false; }
}
let windowSyncStarting = false;
async function startWindowSyncSession(input = {}) {
  const masterId = String(input.masterId || '');
  const followerIds = [...new Set(Array.isArray(input.followerIds) ? input.followerIds.map(String) : [])].filter(id => id && id !== masterId);
  if (!masterId || !followerIds.length) throw new Error('请选择一个主控环境和至少一个跟随环境。');
  if(followerIds.length>99)throw new Error('一次最多同步 100 个环境');
  const rows = readEnvironments();
  const masterRow = rows.find(row => row.id === masterId);
  const followerRows = followerIds.map(id => rows.find(row => row.id === id)).filter(Boolean);
  if (!masterRow || followerRows.length !== followerIds.length) throw new Error('同步环境不存在，请刷新后重试。');
  const allRows = [masterRow, ...followerRows];
  allRows.forEach(row => ensureEnvironmentWriteAccess(row));
  if (allRows.some(row => row.status !== 'running' || !row.automationPort)) throw new Error('主控和跟随环境必须全部处于运行状态。');
  const masterTarget = await getSyncPageTarget(masterRow.automationPort);
  const followerTargets = await Promise.all(followerRows.map(row => getSyncPageTarget(row.automationPort)));
  if (!masterTarget || followerTargets.some(target => !target)) throw new Error('没有找到可同步的网页标签页。');
  await stopWindowSync();
  const initialMasterTargets = await getSyncPageTargets(masterRow.automationPort);
  const initialFollowerTargets = await Promise.all(followerRows.map(row => getSyncPageTargets(row.automationPort)));
  const session = { masterId, followerIds, masterPort: masterRow.automationPort, followerPorts: followerRows.map(row => row.automationPort), routes: new Map(), knownMasterTargetIds: new Set(initialMasterTargets.map(target => target.id)), activeMasterTargetId: masterTarget.id, startedAt: new Date().toISOString(), eventCount: 0, lastEventAt: '', refreshing: false, tabTimer: null };
  try {
    await attachWindowSyncRoute(session, masterTarget, followerTargets);
    const usedFollowerIds = initialFollowerTargets.map((_targets, index) => new Set([followerTargets[index].id]));
    for (const target of initialMasterTargets) {
      if (target.id === masterTarget.id) continue;
      const pairedFollowers = [];
      for (let index = 0; index < session.followerPorts.length; index += 1) {
        const candidates = initialFollowerTargets[index];
        const unused = candidates.filter(candidate => !usedFollowerIds[index].has(candidate.id));
        let paired = unused.find(candidate => String(candidate.url || '') === String(target.url || '')) || unused[0];
        if (!paired) paired = await createSyncPageTarget(session.followerPorts[index], target.url);
        usedFollowerIds[index].add(paired.id);
        pairedFollowers.push(paired);
      }
      await attachWindowSyncRoute(session, target, pairedFollowers);
    }
    windowSyncSession = session;
    // Keep mapped tabs aligned while preserving the final tab in every window.
    session.tabTimer = setInterval(() => void refreshWindowSyncTabs(session), 750);
    windowSyncConsole.register();
    appLog('info', 'window-sync.started', { masterId, followerIds, routeCount: session.routes.size });
    return { active: true, masterId, followerIds, startedAt: session.startedAt, eventCount: 0, lastEventAt: '' };
  } catch (error) {
    for (const route of session.routes.values()) { route.master.close(); route.followers.forEach(channel => channel.close()); }
    appLog('warn', 'window-sync.start-failed', { masterId, followerIds, error });
    throw error;
  }
}
function windowSyncStatus() {
  if (!windowSyncSession) return { active: false, masterId: '', followerIds: [] };
  return { active: true, masterId: windowSyncSession.masterId, followerIds: windowSyncSession.followerIds, startedAt: windowSyncSession.startedAt, eventCount: windowSyncSession.eventCount || 0, lastEventAt: windowSyncSession.lastEventAt || '' };
}
async function decryptChromiumMasterKey(userDataDir) {
  const localStatePath = path.join(userDataDir, 'Local State');
  if (!fs.existsSync(localStatePath)) throw new Error('本地浏览器密钥文件不存在。');
  const localState = readJsonFile(localStatePath);
  const encodedKey = String(localState?.os_crypt?.encrypted_key || '');
  if (!encodedKey) throw new Error('本地浏览器密钥为空。');
  let protectedKey = Buffer.from(encodedKey, 'base64');
  if (protectedKey.subarray(0, 5).toString('ascii') === 'DPAPI') protectedKey = protectedKey.subarray(5);
  const output = await runPowerShell(
    `$bytes=[Convert]::FromBase64String(${psQuote(protectedKey.toString('base64'))});` +
    `Add-Type -AssemblyName System.Security;` +
    `$plain=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);` +
    `[Convert]::ToBase64String($plain)`
  );
  const key = Buffer.from(String(output || '').trim(), 'base64');
  if (key.length !== 32) throw new Error('无法解密本地浏览器密钥。');
  return key;
}
function decryptChromiumCookieValue(encryptedValue, plainValue, hostKey, masterKey) {
  if (plainValue) return String(plainValue);
  const encrypted = Buffer.from(encryptedValue || []);
  const version = encrypted.subarray(0, 3).toString('ascii');
  if (!['v10', 'v11'].includes(version) || encrypted.length < 31) return '';
  try {
    const nonce = encrypted.subarray(3, 15);
    const payload = encrypted.subarray(15, -16);
    const tag = encrypted.subarray(-16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey, nonce);
    decipher.setAuthTag(tag);
    let plain = Buffer.concat([decipher.update(payload), decipher.final()]);
    const hostDigest = crypto.createHash('sha256').update(String(hostKey || '')).digest();
    if (plain.length >= hostDigest.length && plain.subarray(0, hostDigest.length).equals(hostDigest)) {
      plain = plain.subarray(hostDigest.length);
    }
    return plain.toString('utf8');
  } catch {
    return '';
  }
}
function chromiumCookieTime(value) {
  try {
    const microseconds = BigInt(String(value || '0'));
    if (microseconds <= 0n) return 0;
    return Number(microseconds - 11644473600000000n) / 1000000;
  } catch {
    return 0;
  }
}
async function readEnvironmentCachedCookies(id) {
  const row = readEnvironments().find(item => String(item.id) === String(id));
  if (!row) throw new Error('环境不存在。');
  const userDataDir = path.join(row.profilePath, 'profile');
  const profileDirectory = String(row.profileDirectory || `Environment-${String(row.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'Profile'}`);
  const cookieCandidates = [
    path.join(userDataDir, profileDirectory, 'Network', 'Cookies'),
    path.join(userDataDir, 'Default', 'Network', 'Cookies'),
    path.join(userDataDir, profileDirectory, 'Cookies'),
    path.join(userDataDir, 'Default', 'Cookies')
  ];
  const cookiesPath = cookieCandidates.find(candidate => fs.existsSync(candidate));
  if (!cookiesPath) return { cached: false, cookies: [] };
  const masterKey = await decryptChromiumMasterKey(userDataDir);
  const { DatabaseSync } = require('node:sqlite');
  const database = new DatabaseSync(cookiesPath, { readOnly: true });
  try {
    const records = database.prepare(
      `SELECT host_key,name,value,encrypted_value,path,CAST(expires_utc AS TEXT) AS expires_utc,is_secure,is_httponly,has_expires,samesite FROM cookies ORDER BY last_access_utc DESC`
    ).all();
    const sameSiteNames = { '-1': 'unspecified', '0': 'no_restriction', '1': 'lax', '2': 'strict' };
    const cookies = records.map(record => {
      const cookie = {
        domain: String(record.host_key || ''),
        path: String(record.path || '/'),
        name: String(record.name || ''),
        value: decryptChromiumCookieValue(record.encrypted_value, record.value, record.host_key, masterKey),
        secure: Boolean(record.is_secure),
        httpOnly: Boolean(record.is_httponly),
        sameSite: sameSiteNames[String(record.samesite)] || 'unspecified'
      };
      const expirationDate = chromiumCookieTime(record.expires_utc);
      if (record.has_expires && expirationDate > 0) cookie.expirationDate = expirationDate;
      return cookie;
    }).filter(cookie => cookie.name && cookie.domain);
    return { cached: true, cookies };
  } finally {
    database.close();
  }
}
async function exportEnvironmentCookies(port, row) {
  if (!Number(port)) throw new Error('浏览器调试端口不可用。');
  const target = await getSyncPageTarget(port);
  if (!target?.webSocketDebuggerUrl) throw new Error('没有找到可导出 Cookie 的网页。');
  const result = await sendCdpCommand(target.webSocketDebuggerUrl, 'Network.getAllCookies');
  if (!Array.isArray(result?.cookies)) throw new Error('浏览器没有返回 Cookie 数据。');
  // Commit only after shutdown succeeds. A late result from a timed-out
  // export must not overwrite a newer session or a pending manual import.
  const cookies = result.cookies.map(normalizeExportedCookie).filter(Boolean);
  const serializedCookies = JSON.stringify(cookies);
  appLog('info', 'environment.cookies-exported', {
    environmentId: String(row.id || ''), cookieCount: cookies.length
  });
  return { serializedCookies, cookieCount: cookies.length };
}
async function importEnvironmentCookies(port, row, hasNativeStore) {
  if (!shouldImportCookies(row, hasNativeStore)) {
    appLog('info', 'environment.cookies-import-skipped', { environmentId: String(row.id), reason: 'native-profile' });
    return { imported: false };
  }
  const cookies = cookieInputs(row).flatMap(([text, url]) => parseEnvironmentCookies(text, url));
  if (!cookies.length) {
    row.cookieImportPending = false;
    appLog('info', 'environment.cookies-import-skipped', { environmentId: String(row.id || ''), reason: 'no-cookies' });
    return { imported: false, cookieCount: 0 };
  }
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await response.json();
      const target = targets.find(item => item.webSocketDebuggerUrl && item.type === 'page');
      if (target) {
        await sendCdpCommand(target.webSocketDebuggerUrl, 'Network.setCookies', { cookies });
        let verification = await sendCdpCommand(target.webSocketDebuggerUrl, 'Network.getAllCookies');
        let actualCookies = Array.isArray(verification?.cookies) ? verification.cookies : [];
        let actualKeys = new Set(actualCookies.map(cookieIdentity));
        let missing = cookies.filter(cookie => !actualKeys.has(cookieIdentity(cookie)));
        // Chromium can silently skip an item in a batch. Retry each missing
        // cookie separately so one incompatible record does not hide the rest.
        for (const cookie of missing) {
          await sendCdpCommand(target.webSocketDebuggerUrl, 'Network.setCookie', cookie).catch(() => null);
        }
        if (missing.length) {
          verification = await sendCdpCommand(target.webSocketDebuggerUrl, 'Network.getAllCookies');
          actualCookies = Array.isArray(verification?.cookies) ? verification.cookies : [];
          actualKeys = new Set(actualCookies.map(cookieIdentity));
          missing = cookies.filter(cookie => !actualKeys.has(cookieIdentity(cookie)));
        }
        const acceptedCount = cookies.length - missing.length;
        row.cookieImportPending = false;
        row.cookieCount = acceptedCount;
        row.cookiesImportedAt = new Date().toISOString();
        const rows = readEnvironments();
        const savedRow = rows.find(item => item.id === row.id);
        if (savedRow) {
          savedRow.cookieImportPending = false;
          savedRow.cookieCount = row.cookieCount;
          savedRow.cookiesImportedAt = row.cookiesImportedAt;
          writeEnvironments(rows);
        }
        appLog(missing.length ? 'warn' : 'info', missing.length ? 'environment.cookies-import-partial' : 'environment.cookies-imported', {
          environmentId: String(row.id || ''), requestedCount: cookies.length, acceptedCount,
          rejected: missing.map(cookie => ({ domain: cookie.domain || '', name: cookie.name || '', path: cookie.path || '/' }))
        });
        return { imported: true, cookieCount: acceptedCount, requestedCount: cookies.length, rejectedCount: missing.length };
      }
    } catch {}
    await delay(250);
  }
  throw new Error('浏览器 Cookie 导入超时。');
}
function watchEnvironmentCredentials(row) {
  return startEnvironmentCredentials(row, () => readEnvironments().find(item => String(item.id) === String(row.id)), result => {
    const failed = result.failed || result.conflicts;
    appLog(failed ? 'warn' : 'info', 'environment.password-store-sync', { environmentId: String(row.id), ...result });
    const current = readEnvironments().find(item => String(item.id) === String(row.id));
    if (current) {
      current.passwordSyncStatus = failed ? 'partial' : 'synced';
      row.passwordSyncStatus = current.passwordSyncStatus;
      persistEnvironmentRow(current);
      publishEnvironmentStatus(row.id, current.status, { passwordSyncStatus: current.passwordSyncStatus });
    }
  });
}
function psQuote(value) { return `'${String(value).replace(/'/g, "''")}'`; }
function runPowerShell(script) {
  script = '[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);$OutputEncoding=[Console]::OutputEncoding;' + script;
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      windowsHide: true, cwd: projectRoot
    });
    let stdout = '', stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => stdout += d);
    child.stderr.on('data', d => stderr += d);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(stdout) : reject(new Error(stderr || stdout || `PowerShell exited ${code}`)));
  });
}
function syncWindowRows(ids) {
  const all = readEnvironments();
  return ids.map(id => {
    const row = all.find(r => String(r.id) === String(id));
    if (!row || row.status !== 'running' || !Number.isInteger(Number(row.automationPort)) || Number(row.automationPort) < 1 || Number(row.automationPort) > 65535) throw new Error('所选环境已关闭或不存在，请重新启动同步');
    ensureEnvironmentWriteAccess(row); return row;
  });
}
async function manipulateSyncWindows(ids, action, placements = []) {
  const rows = syncWindowRows(ids);
  if (action === 'show') {
    for (const row of rows) await focusEnvironmentWindow(row.id);
  } else {
    const bounds = action === 'uniform' ? defaultBrowserWindowBounds() : null;
    for (const [index, row] of rows.entries()) {
      if (!await resetEnvironmentWindowBounds(row.automationPort, bounds || placements[index], true))
        throw new Error('无法调整浏览器窗口');
    }
  }
  return {arranged:rows.length,message:`已${action==='arrange'?'排列':action==='uniform'?'统一大小：':'显示'} ${rows.length} 个窗口`};
}
async function arrangeEnvironmentWindows(input = {}) {
  const ids = [...new Set(Array.isArray(input.ids) ? input.ids.map(String) : [])];
  syncWindowRows(ids);
  const display = input.displayId ? screen.getAllDisplays().find(d=>String(d.id)===String(input.displayId)) : screen.getPrimaryDisplay();
  if(!display)throw new Error('所选显示器已断开，请重新选择');
  const area=process.platform==='win32'?screen.dipToScreenRect(null,display.workArea):display.workArea;
  const placements=windowPlacements(area,ids.length,{mode:input.mode||'tile',autoSize:input.autoSize!==false,width:Number(input.width||900),height:Number(input.height||650),scaleFactor:display.scaleFactor||1});
  return manipulateSyncWindows(ids,'arrange',placements);
}
const windowSyncConsole = createWindowSyncConsole({app,BrowserWindow,ipcMain,screen,globalShortcut,
  getStatus:windowSyncStatus,getRows:readEnvironments,authorize:() => environmentStorage.current(),arrange:arrangeEnvironmentWindows,
  uniform:ids=>manipulateSyncWindows(ids,'uniform'),show:ids=>manipulateSyncWindows(ids,'show'),stop:stopWindowSync,
  text:async value=>{if(typeof value!=='string'||!value.trim()||value.length>10000)throw new Error('请输入 1 至 10000 字符');const current=windowSyncSession;if(!current)throw new Error('同步已停止');syncWindowRows([current.masterId,...current.followerIds]);const target=await getSyncPageTarget(current.masterPort);if(!target)throw new Error('未找到主控标签页');await sendCdpCommand(target.webSocketDebuggerUrl,'Input.insertText',{text:value});},
  openTab:async value=>{let url;try{url=new URL(String(value));}catch{throw new Error('请输入完整的 HTTP 或 HTTPS 网址');}if(!['http:','https:'].includes(url.protocol))throw new Error('仅支持 HTTP 或 HTTPS 网址');const current=windowSyncSession;if(!current)throw new Error('同步已停止');syncWindowRows([current.masterId,...current.followerIds]);await createSyncPageTarget(current.masterPort,url.href);await refreshWindowSyncTabs(current);},
  reload:async()=>{const current=windowSyncSession;if(!current)throw new Error('同步已停止');syncWindowRows([current.masterId,...current.followerIds]);const target=await getSyncPageTarget(current.masterPort);const route=current.routes.get(target?.id);if(!route)throw new Error('当前标签页尚未建立同步，请稍后重试');await Promise.all([route.master,...route.followers].map(channel=>channel.command('Page.reload')));}
});
async function focusEnvironmentWindow(id) {
  const row = readEnvironments().find(item => String(item.id) === String(id));
  if (!row || row.status !== 'running' || !row.automationPort) throw new Error('该环境当前没有运行中的浏览器窗口。');
  const definition = 'using System; using System.Runtime.InteropServices; public static class GoogleKernelFocusWindow { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd); }';
  const script = `Add-Type -TypeDefinition ${psQuote(definition)} -ErrorAction SilentlyContinue; $window=Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'chrome.exe' -and $_.CommandLine -like ${psQuote(`*--remote-debugging-port=${row.automationPort}*`)} } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if(-not $window){ throw '未找到浏览器窗口' }; [GoogleKernelFocusWindow]::ShowWindow($window.MainWindowHandle,9) | Out-Null; [GoogleKernelFocusWindow]::SetForegroundWindow($window.MainWindowHandle) | Out-Null`;
  await runPowerShell(script);
  return { id: row.id, focused: true };
}

function defaultBrowserWindowBounds(_slot = 0, deviceScaleFactor = 1) {
  return centeredBrowserWindowBounds(screen.getPrimaryDisplay().workArea, deviceScaleFactor);
}

async function resetEnvironmentWindowBounds(port, bounds = defaultBrowserWindowBounds(), allowNativeFallback = true, deviceScaleFactor = 1) {
  let browserWindowRestored = false;
  // Restore Chromium's own persisted window state first. A profile can remember
  // `minimized`/off-screen bounds; in that case the debugging port and pages are
  // alive while Windows has no visible main window.
  try {
    const [versionResponse, targetsResponse] = await Promise.all([
      fetch(`http://127.0.0.1:${port}/json/version`),
      fetch(`http://127.0.0.1:${port}/json/list`)
    ]);
    const version = await versionResponse.json();
    const targets = await targetsResponse.json();
    const target = targets.find(item => item.type === 'page' && item.id);
    if (version.webSocketDebuggerUrl && target?.id) {
      const result = await sendCdpCommand(version.webSocketDebuggerUrl, 'Browser.getWindowForTarget', { targetId: target.id });
      if (result.windowId) {
        await sendCdpCommand(version.webSocketDebuggerUrl, 'Browser.setWindowBounds', {
          windowId: result.windowId,
          bounds: { windowState: 'normal', left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }
        });
        browserWindowRestored = true;
      }
    }
  } catch {}
  if (browserWindowRestored) return true;
  if (!allowNativeFallback) return false;
  const nativeBounds = nativeBrowserWindowBounds(bounds, deviceScaleFactor);
  const definition = 'using System; using System.Runtime.InteropServices; public static class EnvoraResetWindow { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow); [DllImport("user32.dll", SetLastError=true)] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int W, int H, bool repaint); }';
  const script = `Add-Type -TypeDefinition ${psQuote(definition)} -ErrorAction SilentlyContinue; $window=Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'chrome.exe' -and $_.CommandLine -like ${psQuote(`*--remote-debugging-port=${port}*`)} } | ForEach-Object { Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue } | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1; if($window){ [EnvoraResetWindow]::ShowWindow($window.MainWindowHandle,9) | Out-Null; [EnvoraResetWindow]::MoveWindow($window.MainWindowHandle,${nativeBounds.x},${nativeBounds.y},${nativeBounds.width},${nativeBounds.height},$true) | Out-Null }`;
  await runPowerShell(script);
  return true;
}
async function waitForCdpBrowserWindow(port, bounds, timeoutMs = 3000, deviceScaleFactor = 1) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isPortOpen(port))) return false;
    if (await resetEnvironmentWindowBounds(port, bounds, false, deviceScaleFactor).catch(() => false)) return true;
    await delay(100);
  }
  return false;
}
function createWindow() {
  if (platformIsQuitting) return null;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  const win = new BrowserWindow({
    width: Math.min(1500, width), height: Math.min(1000, height),
    minWidth: Math.min(1120, width), minHeight: Math.min(700, height),
    maximizable: true,
    backgroundColor: '#f5f7fb', title: 'Envora',
    icon: path.join(__dirname, 'assets', 'envora-icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#fafbfc', symbolColor: '#25343a', height: 40 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, devTools: !app.isPackaged }
  });
  win.on('close', event => {
    if (platformQuitReady) return;
    event.preventDefault();
    if (platformIsQuitting) return;
    if (!readSoftwareSettings().minimizeToTray) {
      app.quit();
      return;
    }
    win.hide();
    appLog('info', 'application.hidden-to-tray');
  });
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  mainWindow = win;
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',event=>event.preventDefault());
  win.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (level < 2) return;
    try { fs.appendFileSync(path.join(app.getPath('userData'), 'renderer-errors.log'), `${new Date().toISOString()} [${level}] ${message} (${sourceId}:${line})\n`); } catch {}
  });
  const devServerUrl = liveRenderer ? 'http://127.0.0.1:5173' : '';
  if (devServerUrl) win.loadURL(devServerUrl);
  else win.loadFile(path.join(__dirname,'dist/index.html'));
  return win;
}

function showMainWindow() {
  if (platformIsQuitting) return;
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

async function createTray() {
  if (tray && !tray.isDestroyed()) return tray;
  const icon = path.join(__dirname, 'assets', 'envora-icon.ico');
  if (platformIsQuitting) return null;
  tray = new Tray(icon);
  tray.setToolTip('Envora');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '显示界面', click: showMainWindow },
    { type: 'separator' },
    { label: '退出软件', click: () => app.quit() }
  ]));
  tray.on('click', showMainWindow);
  tray.on('double-click', showMainWindow);
  return tray;
}

ipcMain.handle('window:set-maximizable', (event, enabled) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return false;
  if (!enabled && win.isMaximized()) win.unmaximize();
  win.setMaximizable(Boolean(enabled));
  return win.isMaximizable();
});

async function closeAllEnvironmentBrowsers() {
  await Promise.allSettled([...environmentLaunchTasks.values()]);
  const rows = readEnvironments();
  for (const row of rows.filter(item => item.status === 'running' || item.automationPort)) {
    await closeEnvironment(row.id).catch(() => {});
  }
  await Promise.allSettled([...closingEnvironmentTasks.values(), ...environmentAutoCacheTasks.values()]);
}

function apiJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-API-Key',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS'
  });
  response.end(JSON.stringify(payload));
}
function readApiBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) reject(new Error('请求内容不能超过 1MB。'));
    });
    request.on('end', () => {
      if (!body.trim()) return resolve({});
      try { resolve(JSON.parse(body)); } catch { reject(new Error('请求内容必须是有效的 JSON。')); }
    });
    request.on('error', reject);
  });
}
function normalizeApiCreateInput(body = {}) {
  let proxyData = body.proxy && typeof body.proxy === 'object' ? body.proxy : {};
  const requestedProxyId = body.proxyLibraryId || proxyData.id || '';
  if (requestedProxyId) {
    const libraryProxy = readProxies().find(proxy => proxy.id === requestedProxyId);
    if (!libraryProxy) throw new Error('引用的代理不存在。');
    proxyData = { ...libraryProxy, ...proxyData, id: requestedProxyId };
  }
  const proxyType = String(body.proxyType || proxyData.type || 'none').toLowerCase();
  const host = String(body.host || proxyData.host || '').trim();
  const port = Number(body.port || proxyData.port || 0);
  const username = String(body.username || proxyData.username || '');
  const password = String(body.password || proxyData.password || '');
  let proxy = typeof body.proxy === 'string' ? body.proxy : 'none';
  if (proxyType !== 'none') {
    if (!host || !port) throw new Error('使用代理时必须填写 host 和 port。');
    proxy = [host, port, username, password].join(':');
  }
  const vendor = String(body.vendor || 'random').toLowerCase();
  const model = String(body.model || 'auto').toLowerCase();
  const webRtcInput = String(body.webRtcMode || 'disable').toLowerCase();
  const webRtcMode = webRtcInput === 'disabled' ? 'disable' : webRtcInput;
  const allowedVendors = ['real', 'backend', 'random', 'amd', 'intel', 'nvidia'];
  const allowedModels = ['auto', 'uhd620', 'uhd630', 'uhd730', 'uhd770', 'irisxe', 'gtx1050', 'gtx1050ti', 'gtx1650', 'gtx1660', 'rtx2060', 'rtx3050', 'rtx3060', 'rtx3070', 'rtx4060', 'rtx4070', 'rtx4080', 'rx580', 'rx5600xt', 'rx5700xt', 'rx6600', 'rx6700xt', 'rx6800xt', 'rx7600', 'rx7800xt'];
  const allowedWebRtcModes = ['proxy_only', 'disable', 'default'];
  if (!allowedVendors.includes(vendor)) throw new Error(`vendor 参数无效，可选值：${allowedVendors.join(', ')}`);
  if (!allowedModels.includes(model)) throw new Error(`model 参数无效，可选值：${allowedModels.join(', ')}`);
  if (!allowedWebRtcModes.includes(webRtcMode)) throw new Error(`webRtcMode 参数无效，可选值：${allowedWebRtcModes.join(', ')}`);
  const normalized = {
    ...body, proxy, proxyType,
    proxyLibraryId: requestedProxyId,
    name: String(body.name || '').trim(), groupId: body.groupId || '',
    os: body.os || 'windows',
    vendor, model,
    startUrl: String(body.startUrl || '').trim(),
    webRtcMode, canvasMode: body.canvasMode || 'auto',
    audioIsolation: body.audioIsolation || 'auto', portScanProtection: body.portScanProtection || 'auto'
  };
  delete normalized.target;
  return normalized;
}
function normalizeApiUpdateInput(id, body = {}) {
  const input = { id, ...body };
  const changed = new Set(Object.keys(body));
  if (Object.prototype.hasOwnProperty.call(body, 'userAgent')) {
    input.ua = String(body.userAgent || '');
    changed.delete('userAgent');
    changed.add('ua');
  }
  const proxyData = body.proxy && typeof body.proxy === 'object' ? body.proxy : null;
  if (proxyData) {
    input.proxyLibraryId = proxyData.id || body.proxyLibraryId || '';
    input.proxyType = String(proxyData.type || body.proxyType || 'none').toLowerCase();
    input.host = String(proxyData.host || body.host || '').trim();
    input.port = Number(proxyData.port || body.port || 0);
    input.username = String(proxyData.username || body.username || '');
    input.password = String(proxyData.password || body.password || '');
    changed.delete('proxy');
    for (const key of ['proxyLibraryId', 'proxyType', 'host', 'port', 'username', 'password']) changed.add(key);
  } else if (body.proxy === 'none') {
    input.proxyType = 'none';
    changed.delete('proxy');
    changed.add('proxyType');
  }
  if (input.proxyLibraryId && (!input.host || !input.port)) {
    const libraryProxy = readProxies().find(proxy => proxy.id === input.proxyLibraryId);
    if (!libraryProxy) throw new Error('引用的代理不存在。');
    Object.assign(input, {
      proxyType: libraryProxy.type || 'http', host: libraryProxy.host || '', port: Number(libraryProxy.port || 0),
      username: libraryProxy.username || '', password: libraryProxy.password || ''
    });
    for (const key of ['proxyType', 'host', 'port', 'username', 'password']) changed.add(key);
  }
  input.changedFields = [...changed];
  return input;
}
function updateEnvironmentFromApi(id, body = {}) {
  return updateEnvironmentConfig(normalizeApiUpdateInput(id, body));
}
async function updateEnvironmentFromApiAndSync(id, body = {}) {
  await ensureEnvironmentConfigAvailable(id);
  const row = updateEnvironmentFromApi(id, body);
  await saveLocalEnvironment(row.id);
  return row;
}
function environmentApiSummary(row) {
  const accounts = Array.isArray(row.accounts) ? row.accounts : [];
  return {
    id: String(row.id || '').slice(0, 8),
    number: row.number || 0,
    name: row.name || '',
    groupId: row.groupId || '',
    status: row.status || 'stopped',
    automationPort: row.status === 'running' ? Number(row.automationPort) || 0 : 0,
    proxy: {
      id: row.proxyId || '',
      type: row.proxyType || 'none',
      address: row.proxyHost || '',
      exitIp: row.exitIp || '',
      country: row.country || '',
      status: row.proxyCheckStatus || 'unchecked'
    },
    accountPlatforms: accounts.map(account => account.platformName || account.accountName || account.accountUrl || '').filter(Boolean),
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes || '',
    createdAt: row.createdAt || null,
    lastOpenedAt: row.lastOpenedAt || null
  };
}
function environmentApiDetail(row) {
  const hidden = new Set(['profilePath', 'configPath', 'output', 'target', 'proxyPassword', 'accountPassword', 'accountTotpSecret', 'accountCookies', 'environmentCookies']);
  const detail = Object.fromEntries(Object.entries(row).filter(([key]) => !hidden.has(key)));
  detail.accounts = (Array.isArray(row.accounts) ? row.accounts : []).map(account => {
    const { accountPassword, accountTotpSecret, accountCookies, ...safeAccount } = account;
    return safeAccount;
  });
  detail.proxy = environmentApiSummary(row).proxy;
  detail.id = String(row.id || '').slice(0, 8);
  delete detail.proxyUsername;
  delete detail.proxyHost;
  delete detail.proxyType;
  delete detail.proxyId;
  return detail;
}
function resolveEnvironmentApiId(inputId) {
  const id = String(inputId || '').trim().toLowerCase();
  if (!id) throw new Error('环境 ID 不能为空。');
  const matches = readEnvironments().filter(row => String(row.id || '').toLowerCase() === id || String(row.id || '').toLowerCase().startsWith(id));
  if (!matches.length) throw new Error(`未找到环境：${inputId}`);
  if (matches.length > 1) throw new Error(`环境短 ID “${inputId}”不唯一，请使用更长的 ID。`);
  return matches[0].id;
}
const handleResourceApi = createResourceApi({
  resolveEnvironmentId: resolveEnvironmentApiId,
  loadEnvironment: id => ensureEnvironmentConfigAvailable(id),
  ensureEnvironmentWriteAccess,
  
  saveAccounts: async (id, body) => {
    const row = updateEnvironmentFromApi(id, body);
    await saveLocalEnvironment(row.id);
  },
  bindProxy: (id, proxyId) => updateEnvironmentFromApiAndSync(id, proxyId ? { proxyLibraryId: proxyId } : { proxy: 'none' }),
  refreshProxies: bootstrapWorkspaceResources,
  readProxies,
  saveProxy: saveLibraryProxy,
  importProxies: importLibraryProxies,
  deleteProxy: deleteLibraryProxy,
  checkProxy: checkLibraryProxy
});
async function openSavedEnvironment(id) {
  const row = await openEnvironment(id);
  await saveLastOpenedAt(row.id, row.lastOpenedAt).catch(error => {
    appLog('warn', 'environment.automation-runtime-sync-failed', { environmentId: String(id), error });
  });
  return row;
}
async function handleAutomationApi(request, response, settings) {
  if (updateLaunchBlocked) return apiJson(response, 503, { error: '正在准备安装更新，请稍后重试。' });
  const url = new URL(request.url, `http://${settings.host}:${settings.port}`);
  try {
    authorizeLocalRequest(request,readApiSettings());
    if (request.method === 'OPTIONS') return apiJson(response, 204, {});
    const body = ['POST', 'PUT', 'PATCH'].includes(request.method) ? await readApiBody(request) : {};
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const resourceResult = handleResourceApi({ method: request.method, pathname, body, url });
    if (resourceResult) return apiJson(response, 200, { code: 0, data: await resourceResult });
    let data;
    if (request.method === 'GET' && pathname === '/api/v1/status') data = { service: 'Envora Automation API', version: '1.0', running: true };
    else if (request.method === 'GET' && pathname === '/api/v1/window-sync/status') data = windowSyncStatus();
    else if (request.method === 'POST' && pathname === '/api/v1/window-sync/start') data = await startWindowSync(body);
    else if (request.method === 'POST' && pathname === '/api/v1/window-sync/stop') data = await stopWindowSync();
    else if (request.method === 'GET' && pathname === '/api/v1/environments') data = readEnvironments().map(environmentApiSummary);
    else if (request.method === 'GET' && pathname === '/api/v1/groups') { await bootstrapWorkspaceResources(); data = readGroups(); }
    else if (request.method === 'POST' && pathname === '/api/v1/environments') data = environmentApiDetail(await createSavedEnvironment(normalizeApiCreateInput(body)));
    else if (request.method === 'POST' && pathname === '/api/v1/environments/action') {
      if (!['start', 'stop', 'delete'].includes(body.action)) throw new Error('action 必须为 start、stop 或 delete。');
      if (!Array.isArray(body.ids) || !body.ids.length || body.ids.some(id => typeof id !== 'string' || !id.trim())) throw new Error('ids 必须是非空环境 ID 字符串数组。');
      const results = [];
      for (const requestedId of [...new Set(body.ids.map(id => id.trim()))]) {
        try {
          const id = resolveEnvironmentApiId(requestedId);
          if (!readEnvironments().some(row => row.id === id)) throw new Error('环境不存在。');
          let result;
          if (body.action === 'start') result = environmentApiSummary(await openSavedEnvironment(id));
          else if (body.action === 'stop') result = environmentApiSummary(await closeEnvironment(id));
          else result = await removeEnvironment(id);
          results.push({ id: requestedId, success: true, data: result });
        } catch (error) { results.push({ id: requestedId, success: false, message: String(error.message || error) }); }
      }
      data = { action: body.action, total: results.length, succeeded: results.filter(item => item.success).length, failed: results.filter(item => !item.success).length, results };
    }
    else if (request.method === 'POST' && pathname === '/api/v1/environments/batch/start') data = (await Promise.all((body.ids || []).map(id => openSavedEnvironment(resolveEnvironmentApiId(id))))).map(environmentApiSummary);
    else if (request.method === 'POST' && pathname === '/api/v1/environments/batch/stop') data = (await Promise.all((body.ids || []).map(id => closeEnvironment(resolveEnvironmentApiId(id))))).map(environmentApiSummary);
    else if (request.method === 'POST' && pathname === '/api/v1/environments/batch/delete') { for (const id of body.ids || []) await removeEnvironment(resolveEnvironmentApiId(id)); data = { deleted: (body.ids || []).length }; }
    else {
      const match = pathname.match(/^\/api\/v1\/environments\/([^/]+)(?:\/(start|stop))?$/);
      if (!match) return apiJson(response, 404, { code: 404, message: '接口不存在。' });
      const id = resolveEnvironmentApiId(decodeURIComponent(match[1]));
      if (request.method === 'GET' && !match[2]) {
        const row = await ensureEnvironmentConfigAvailable(id);
        if (!row) throw new Error('环境不存在。');
        data = environmentApiDetail(row);
      } else if (request.method === 'PATCH' && !match[2]) data = environmentApiDetail(await updateEnvironmentFromApiAndSync(id, body));
      else if (request.method === 'DELETE' && !match[2]) data = await removeEnvironment(id);
      else if (request.method === 'POST' && match[2] === 'start') data = environmentApiSummary(await openSavedEnvironment(id));
      else if (request.method === 'POST' && match[2] === 'stop') data = environmentApiSummary(await closeEnvironment(id));
      else return apiJson(response, 405, { code: 405, message: '请求方法不支持。' });
    }
    return apiJson(response, 200, { code: 0, data });
  } catch (error) {
    const status = [400, 401, 403, 404, 405, 409, 503].includes(error?.status) ? error.status : 400;
    return apiJson(response, status, { code: status, message: String(error?.message || error) });
  }
}
async function restartAutomationApi() {
  if (automationApiServer) await new Promise(resolve => automationApiServer.close(resolve));
  automationApiServer = null;
  const settings = readApiSettings();
  if (!settings.enabled) return settings;
  automationApiServer = http.createServer((request, response) => handleAutomationApi(request, response, settings));
  automationApiServer.on('clientError', (_error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); });
  await new Promise((resolve, reject) => {
    automationApiServer.once('error', error => reject(new Error(error.code === 'EADDRINUSE' ? '端口已被占用，请更换端口或选择空闲端口。' : error.message)));
    automationApiServer.listen(settings.port, settings.host, resolve);
  });
  return settings;
}

if (hasSingleInstanceLock) app.whenReady().then(async () => {
  if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID);
  appLog('info', 'application.ready', {
    version: app.getVersion(), packaged: app.isPackaged, platform: process.platform,
    arch: process.arch, osRelease: require('os').release(), userData: app.getPath('userData'), resources: process.resourcesPath
  });
  initializeAppUpdates();
  createTray();
  createWindow();
  bootstrapWorkspaceResources();
  await restartAutomationApi().catch(error => appLog('error', 'automation-api.start-failed', { error }));
});
app.on('window-all-closed', () => {});
app.on('activate', showMainWindow);
function handlePlatformBeforeQuit(event) {
  if (updateInstallAttempt && appUpdateService?.getState().status === 'error') {
    event.preventDefault();
    updateInstallAttempt = false;
    platformIsQuitting = false;
    platformQuitReady = false;
    updateInstallGuard?.release();
    showMainWindow();
    return;
  }
  if (platformQuitReady) return;
  event.preventDefault();
  if (platformQuitTask) return;
  platformIsQuitting = true;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  // A launch waiting for a download confirmation must not keep shutdown alive
  // after its window is hidden. Queued launches already reject while quitting.
  appLog('info', 'application.quit-start');
  platformQuitTask = Promise.resolve().then(() => closeAllEnvironmentBrowsers())
    .catch(error => appLog('error', 'application.quit-cleanup-failed', { error }))
    .finally(() => {
      platformQuitReady = true;
      appLog('info', 'application.quit-ready');
      setImmediate(() => app.quit());
    });
}
app.on('before-quit', handlePlatformBeforeQuit);
app.on('will-quit', () => {
  appUpdateService?.dispose();
  if (tray && !tray.isDestroyed()) tray.destroy();
  tray = null;
});

ipcMain.handle('environments:runtime', async () => {
  const visible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized());
  if (!visible) return { visible: false, rows: [] };
  const rows = readEnvironments();
  const discovered = await discoverRunningEnvironmentPorts(rows);
  await Promise.all(rows.map(async row => {
    const id = String(row.id);
    if (environmentLaunchTasks.has(id) || launchingEnvironmentIds.has(id) || closingEnvironmentTasks.has(id)) return;
    const recovered = discovered.get(id);
    if (recovered) {
      row.automationPort = Number(recovered.port);
      row.lastOpenedAt = rememberEnvironmentLastOpenedAt(id,
        mergeEnvironmentRecord(row, { lastOpenedAt: recovered.startedAt }).lastOpenedAt);
      row.status = 'running';
      watchEnvironmentWindow(row);
      if (!blankDocumentWatchers.has(id)) startBlankDocumentWatcher(row);
      startEnvironmentDashboard(row, () => environmentDashboardRow(id));
      void watchEnvironmentCredentials(row);
    }
    if (!row.automationPort || await isPortOpen(row.automationPort)) return;
    if (environmentProcesses.get(id)?.exitCode === null) return;
    // A cached positive result must not keep an externally closed browser
    // alive in the UI. Confirm its process again before marking it stopped.
    runningEnvironmentProcessSnapshot.invalidate();
    const fresh = await discoverRunningEnvironmentPorts([{ ...row, automationPort: 0 }]);
    if (!fresh.has(id)) markEnvironmentStopped(id);
  }));
  return { visible: true, rows: rows.map(row => ({
    id: row.id, status: row.status, automationPort: row.automationPort || 0, lastOpenedAt: row.lastOpenedAt,
    network: environmentNetworkDetails(row)
  })) };
});
ipcMain.handle('environment:favorite', async (_event, input = {}) => {
  return environmentStorage.local(`/environments/${encodeURIComponent(String(input.id || ''))}/favorite`, {
    method: 'PUT', body: { favorite: input.favorite === true }
  });
});
ipcMain.handle('environments:list', async (_event, input = {}) => {
  const params = new URLSearchParams({
    page: String(Math.max(1, Number(input.page) || 1)),
    pageSize: String(Math.min(100, Math.max(1, Number(input.pageSize) || 20))),
    favoritesOnly: String(input.favoritesOnly === true),
    query: String(input.query || ''),
    nameQuery: String(input.nameQuery || ''),
    idQuery: String(input.idQuery || ''),
    ipQuery: String(input.ipQuery || ''),
    accountQuery: String(input.accountQuery || ''),
    notesQuery: String(input.notesQuery || ''),
    groupId: String(input.groupId || '__all__')
  });
  const pageResult = environmentStorage.local(`/environments?${params}`);
  const currentById = new Map(readEnvironments().map(row => [String(row.id), row]));
  const rows = (Array.isArray(pageResult?.rows) ? pageResult.rows : []).map(meta => {
    const cloudRow = meta.row || { id: meta.id, name: meta.name, number: meta.number };
    const existing = currentById.get(String(meta.id)) || {};
    const folderName = `env-${String(meta.id).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 36)}`;

    return {
      ...mergeEnvironmentRecord(existing, cloudRow),
      id: String(meta.id),
      number: Number(meta.number ?? cloudRow.number) || 0,
      name: String(meta.name || cloudRow.name || ''),
      groupId: meta.groupId || cloudRow.groupId || '',
      profilePath: existing.profilePath || path.join(generatedRoot, folderName),
      configPath: existing.configPath || path.join(existing.profilePath || path.join(generatedRoot, folderName), 'config.json'),
      status: existing.status || 'stopped',
      automationPort: Number(existing.automationPort) || 0,
      output: existing.output || '',
      cloudPermission: meta.permission || 'viewer',
      cloudOwnerId: meta.ownerId || '',
      cloudOwnerName: meta.ownerName || '',
      cloudAssignedCount: Number(meta.assignedCount) || 0,
      cloudLease: meta.lease || null
    };
  });
  const discovered = await discoverRunningEnvironmentPorts(rows);
  for (const row of rows) {
    const active = discovered.get(String(row.id));
    if (!active) continue;
    row.automationPort = Number(active.port);
    row.status = 'running';
    row.lastOpenedAt = rememberEnvironmentLastOpenedAt(row.id,
      mergeEnvironmentRecord(row, { lastOpenedAt: active.startedAt }).lastOpenedAt);
    watchEnvironmentWindow(row);
    if (!blankDocumentWatchers.has(String(row.id))) startBlankDocumentWatcher(row);
    void saveLastOpenedAt(row.id, row.lastOpenedAt).catch(error => {
      appLog('warn', 'environment.recovered-last-opened-at.sync-failed', { environmentId: String(row.id), error });
    });
  }
  let statusChanged = false;
  const runningStates = await Promise.all(rows.map(row => row.automationPort ? isPortOpen(row.automationPort) : false));
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const recentlyStarted = row.status === 'running' && Date.now() - new Date(row.lastOpenedAt || 0).getTime() < 8000;
    // A Chromium window can survive a manager restart while its debugging
    // endpoint is temporarily unavailable. The matching browser process is
    // still authoritative for the visible running state.
    const running = discovered.has(String(row.id)) || runningStates[index] || recentlyStarted;
    const status = running ? 'running' : 'stopped';
    if (row.status !== status) { row.status = status; statusChanged = true; }
    if (!running && row.automationPort) { row.automationPort = 0; statusChanged = true; }
  }
  // This response is one page (and may also be filtered). Merge it into the
  // latest runtime table instead of replacing all environments with that page.
  const activeRows = rows.filter(row => {
    const entry = environmentStorage.current().data.entries[row.id];
    if (!entry || entry.deletedAt) return false;
    Object.assign(row, entry.payload.row, { id: entry.id, number: entry.number });
    return true;
  });
  writeEnvironments(mergeEnvironmentPageRows(readEnvironments(), activeRows));
  const visibleRows = activeRows.map(row => {
  try {
    const proxy = readJsonFile(row.configPath).proxy || {};
    return {
      ...row,
      proxyType: proxy.enabled === false ? 'none' : (proxy.scheme || proxy.type || 'http'),
      proxyUsername: proxy.username || '',
      proxyPassword: proxy.password || '',
      proxyId: proxy.libraryId || row.proxyId || ''
    };
  } catch {
    return row;
  }
  });
  const favorites = new Set((pageResult?.rows || []).filter(meta => meta.isFavorite === true).map(meta => String(meta.id)));
  return { ...pageResult, storageMode:'local', rows: visibleRows.map(row => ({ ...row, isFavorite: favorites.has(String(row.id)) })) };
});
ipcMain.handle('groups:list', async () => {
  const [data, environments] = await Promise.all([
    environmentStorage.local('/sync', {}),
    environmentStorage.local('/environments', {})
  ]);
  const groups = Array.isArray(data.resources?.groups) ? [...data.resources.groups] : [];
  const environmentCounts = new Map();
  for (const environment of Array.isArray(environments) ? environments : []) {
    const groupId = String(environment?.groupId || '');
    if (groupId) environmentCounts.set(groupId, (environmentCounts.get(groupId) || 0) + 1);
  }
  for (const group of groups) group.environmentCount = environmentCounts.get(String(group.id)) || 0;
  const knownIds = new Set(groups.map(group => String(group.id)));
  for (const environment of Array.isArray(environments) ? environments : []) {
    const groupId = String(environment?.groupId || '');
    if (!groupId || knownIds.has(groupId)) continue;
    groups.push({
      id: groupId,
      name: String(environment.groupName || '所属分组'),
      remark: '',
      referenceOnly: true,
      environmentCount: environmentCounts.get(groupId) || 0
    });
    knownIds.add(groupId);
  }
  writeGroups(groups);
  return groups;
});
ipcMain.handle('proxies:list', async (_event, input = {}) => {
  const data = await environmentStorage.local('/sync', {});
  const proxies = Array.isArray(data.resources?.proxies) ? data.resources.proxies : [];
  writeProxies(proxies);
  if (!input.includeBindings) return proxies;
  const rows = readEnvironments();
  return proxies.map(proxy => ({
    ...proxy, bindingCount: rows.filter(row => environmentUsesLibraryProxy(row, proxy)).length
  }));
});
ipcMain.handle('api:free-port', async () => {
  const port = await new Promise((resolve, reject) => {
    const probe = require('net').createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => { const port = probe.address().port; probe.close(() => resolve(port)); });
  });
  saveApiSettings({ enabled: true, port });
  await restartAutomationApi();
  return { ...readApiSettings(), running: Boolean(automationApiServer?.listening) };
});
ipcMain.handle('api:settings', () => ({ ...readApiSettings(), running: Boolean(automationApiServer?.listening) }));
ipcMain.handle('api:save-settings', async (_event, input) => {
  const settings = saveApiSettings(input);
  await restartAutomationApi();
  return { ...settings, running: Boolean(automationApiServer?.listening) };
});
ipcMain.handle('local:recycle-bin', async () => {
  return environmentStorage.local('/recycle-bin/environments', {});
});
ipcMain.handle('local:restore-environment', async (_event, id) => {
  const result = environmentStorage.local(`/recycle-bin/environments/${encodeURIComponent(id)}/restore`, { method: 'POST' });
  const previous = environmentRuntimeRows || [];
  environmentRuntimeRows = null;
  const running = new Map(previous.map(row => [row.id, row]));
  writeEnvironments(readEnvironments().map(row => running.get(row.id) || row));
  return result;
});
ipcMain.handle('local:purge-environment', (_event, id) => {
  const entry = environmentStorage.get(id);
  if (!entry.deletedAt) throw new Error('请先将环境移入回收站');
  const target = entry.runtime?.profilePath;
  if (target && path.dirname(path.resolve(target)) === path.resolve(generatedRoot))
    fs.rmSync(target, { recursive: true, force: true });
  return environmentStorage.local(`/recycle-bin/environments/${encodeURIComponent(id)}`, { method: 'DELETE' });
});
async function saveLibraryProxy(input) {
  const host = String(input.host || '').trim();
  const port = Number(input.port);
  if (!host || !port) throw new Error('请输入代理主机和端口。');
  const proxies = readProxies();
  const changedEnvironmentIds = [];
  let proxy = proxies.find(item => item.id === input.id);
  const values = {
    name: String(input.name || `${host}:${port}`).trim(), type: input.type || 'http', host, port,
    username: input.username || '', password: input.password || '', exitIp: input.exitIp || '',
    country: input.country || '', status: input.status || 'unchecked', latency: Number(input.latency) || 0,
    updatedAt: new Date().toISOString()
  };
  if (proxy) Object.assign(proxy, values);
  else { proxy = { id: crypto.randomUUID(), createdAt: new Date().toISOString(), ...values }; proxies.unshift(proxy); }
  writeProxies(proxies);
  if (input.id) {
    const rows = readEnvironments();
    let changed = false;
    for (const row of rows) {
      let config;
      try { config = readJsonFile(row.configPath); } catch { continue; }
      if ((config.proxy?.libraryId || row.proxyId || '') !== proxy.id) continue;
      config.proxy = {
        ...(config.proxy || {}), enabled: true, libraryId: proxy.id,
        scheme: proxy.type === 'socks5' ? 'socks5' : 'http', host: proxy.host,
        port: Number(proxy.port), username: proxy.username || '', password: proxy.password || ''
      };
      writeJsonFile(row.configPath, config);
      Object.assign(row, {
        proxyId: proxy.id, proxyType: proxy.type, proxyHost: `${proxy.host}:${proxy.port}`,
        proxyUsername: proxy.username || '', proxyPassword: proxy.password || '',
        exitIp: proxy.exitIp || row.exitIp || '', country: proxy.country || row.country || ''
      });
      changedEnvironmentIds.push(row.id);
      changed = true;
    }
    if (changed) writeEnvironments(rows);
  }
  await saveLocalResources();
  await Promise.all(changedEnvironmentIds.map(id => saveLocalEnvironment(id)));
  return proxy;
}
ipcMain.handle('proxies:save', async (_event, input) => saveLibraryProxy(input));
async function importLibraryProxies(inputs) {
  const proxies = readProxies();
  const created = [];
  for (const input of Array.isArray(inputs) ? inputs : []) {
    const host = String(input.host || '').trim();
    const port = Number(input.port);
    if (!host || !port || port < 1 || port > 65535) continue;
    const type = input.type || 'http';
    const duplicate = proxies.some(proxy =>
      proxy.type === type && proxy.host === host && Number(proxy.port) === port && proxy.username === (input.username || '')
    );
    if (duplicate) continue;
    const proxy = {
      id: crypto.randomUUID(), name: String(input.name || `${host}:${port}`).trim(),
      type, host, port, username: input.username || '', password: input.password || '',
      exitIp: '', country: '', status: 'unchecked', latency: 0,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
    };
    proxies.unshift(proxy); created.push(proxy);
  }
  writeProxies(proxies);
  await saveLocalResources();
  return { added: created.length, skipped: (Array.isArray(inputs) ? inputs.length : 0) - created.length };
}
ipcMain.handle('proxies:save-many', async (_event, inputs) => importLibraryProxies(inputs));
async function deleteLibraryProxy(id) {
  writeProxies(readProxies().filter(proxy => proxy.id !== id));
  await saveLocalResources();
  return true;
}
ipcMain.handle('proxies:delete', async (_event, id) => deleteLibraryProxy(id));
ipcMain.handle('proxies:delete-many', async (_event, ids) => {
  const selected = new Set(Array.isArray(ids) ? ids : []);
  const proxies = readProxies();
  const remaining = proxies.filter(proxy => !selected.has(proxy.id));
  writeProxies(remaining);
  await saveLocalResources();
  return { deleted: proxies.length - remaining.length };
});
ipcMain.handle('proxies:update-many', async (_event, inputs) => {
  const updates = new Map((Array.isArray(inputs) ? inputs : []).map(input => [input.id, input]));
  const proxies = readProxies();
  for (const proxy of proxies) {
    const update = updates.get(proxy.id);
    if (update) Object.assign(proxy, update, { id: proxy.id, updatedAt: new Date().toISOString() });
  }
  writeProxies(proxies);
  await saveLocalResources();
  return { updated: updates.size };
});
function environmentUsesLibraryProxy(row, proxy) {
  let libraryId = String(row.proxyId || '');
  if (!Object.prototype.hasOwnProperty.call(row, 'proxyId')) {
    try { libraryId = String(readJsonFile(row.configPath)?.proxy?.libraryId || libraryId); } catch {}
  }
  if (libraryId) return libraryId === String(proxy.id);
  return row.proxyHost === `${proxy.host}:${Number(proxy.port)}`
    && String(row.proxyType || '').toLowerCase() === String(proxy.type || '').toLowerCase()
    && String(row.proxyUsername || '') === String(proxy.username || '');
}
ipcMain.handle('proxies:bindings', async (_event, id) => {
  const proxy = readProxies().find(item => String(item.id) === String(id));
  if (!proxy) throw new Error('代理不存在。');
  const rows = readEnvironments();
  return rows.map(row => ({
    id: row.id,
    name: String(row.name || '').trim() || String(row.id || '').slice(0, 8),
    shortId: String(row.id || '').slice(0, 8),
    groupId: row.groupId || '',
    status: row.status || 'stopped',
    bound: environmentUsesLibraryProxy(row, proxy)
  }));
});
ipcMain.handle('proxies:update-bindings', async (_event, input = {}) => {
  const proxy = readProxies().find(item => String(item.id) === String(input.proxyId || ''));
  if (!proxy) throw new Error('代理不存在。');
  const desiredIds = new Set((Array.isArray(input.environmentIds) ? input.environmentIds : []).map(String));
  let rows = readEnvironments();
  const accessibleIds = new Set(rows.map(row => String(row.id)));
  if ([...desiredIds].some(id => !accessibleIds.has(id))) throw new Error('所选环境已删除或没有操作权限，请重新打开关联窗口。');
  const changedIds = rows
    .filter(row => environmentUsesLibraryProxy(row, proxy) !== desiredIds.has(String(row.id)))
    .map(row => row.id);
  for (const id of changedIds) {
    const row = await ensureEnvironmentConfigAvailable(id);
    ensureEnvironmentWriteAccess(row);
    if (row.status === 'running' || row.automationPort) await closeEnvironment(row.id);
  }
  rows = readEnvironments();
  for (const row of rows) {
    if (!changedIds.includes(row.id)) continue;
    const config = readJsonFile(row.configPath);
    if (desiredIds.has(String(row.id))) {
      config.proxy = {
        ...(config.proxy || {}), enabled: true, libraryId: proxy.id,
        scheme: proxy.type === 'socks5' ? 'socks5' : 'http', host: proxy.host,
        port: Number(proxy.port), username: proxy.username || '', password: proxy.password || '',
        killSwitch: true, probeUrl: ipLocationEndpoint, probeTimeoutMs: 15000
      };
      Object.assign(row, {
        proxyId: proxy.id, proxyType: proxy.type, proxyHost: `${proxy.host}:${Number(proxy.port)}`,
        proxyUsername: proxy.username || '', proxyPassword: proxy.password || '',
        exitIp: proxy.exitIp || '', country: proxy.country || '', proxyCheckStatus: proxy.status || 'unchecked'
      });
    } else {
      config.proxy = { enabled: false };
      Object.assign(row, {
        proxyId: '', proxyType: 'none', proxyHost: '直连', proxyUsername: '', proxyPassword: '',
        exitIp: '', country: '', city: '', proxyCheckStatus: 'unchecked'
      });
    }
    writeJsonFile(row.configPath, config);
  }
  if (changedIds.length) writeEnvironments(rows);
  await Promise.all(changedIds.map(id => saveLocalEnvironment(id)));
  return { updated: changedIds.length, bound: desiredIds.size };
});
ipcMain.handle('groups:save', async (_event, input) => {
  const name = String(input.name || '').trim();
  const remark = String(input.remark || '').trim().slice(0, 200);
  if (!name) throw new Error('请输入分组名称。');
  const groups = readGroups();
  if (groups.some(group => group.name === name && group.id !== input.id)) throw new Error('分组名称已存在。');
  let group = groups.find(item => item.id === input.id);
  if (group) Object.assign(group, { name, remark });
  else {
    group = {
      id: crypto.randomUUID(),
      name,
      remark,
      createdById: 'local',
      createdByName: '本机',
      createdAt: new Date().toISOString()
    };
    groups.push(group);
  }
  const previousGroups = readGroups();
  writeGroups(groups);
  try {
    await saveLocalResources();
  } catch (error) {
    writeGroups(previousGroups);
    throw error;
  }
  return group;
});
ipcMain.handle('groups:delete', async (_event, id) => {
  const previousGroups = readGroups();
  writeGroups(previousGroups.filter(group => group.id !== id));
  const rows = readEnvironments();
  const affectedRows = rows.filter(row => row.groupId === id);
  affectedRows.forEach(row => { row.groupId = ''; });
  writeEnvironments(rows);
  try {
    await saveLocalResources();
  } catch (error) {
    writeGroups(previousGroups);
    affectedRows.forEach(row => { row.groupId = id; });
    writeEnvironments(rows);
    throw error;
  }
  await Promise.all(affectedRows.map(row => saveLocalEnvironmentGroup(row.id, '')));
  return true;
});
ipcMain.handle('groups:merge', async (_event, input = {}) => {
  const sourceId = String(input.sourceId || '');
  const targetId = String(input.targetId || '');
  if (!sourceId || !targetId || sourceId === targetId) throw new Error('请选择其他分组作为合并目标。');
  const previousGroups = readGroups();
  const source = previousGroups.find(group => String(group.id) === sourceId);
  const target = previousGroups.find(group => String(group.id) === targetId);
  if (!source || !target) throw new Error('原分组或目标分组不存在。');
  const rows = readEnvironments();
  const affectedRows = rows.filter(row => String(row.groupId || '') === sourceId);
  affectedRows.forEach(row => ensureEnvironmentWriteAccess(row));
  affectedRows.forEach(row => { row.groupId = targetId; });
  writeEnvironments(rows);
  writeGroups(previousGroups.filter(group => String(group.id) !== sourceId));
  try {
    await saveLocalResources();
    await Promise.all(affectedRows.map(row => saveLocalEnvironment(row.id)));
  } catch (error) {
    affectedRows.forEach(row => { row.groupId = sourceId; });
    writeEnvironments(rows);
    writeGroups(previousGroups);
    try { saveLocalResources(); } catch (rollbackError) { appLog('error', 'groups.restore-failed', { error: rollbackError }); }
    throw error;
  }
  return { moved: affectedRows.length, sourceName: source.name, targetName: target.name };
});
ipcMain.handle('environment:assign-group', async (_event, input) => {
  const rows = readEnvironments();
  const row = rows.find(item => item.id === input.id);
  if (!row) throw new Error('环境不存在。');
  ensureEnvironmentWriteAccess(row);
  row.groupId = input.groupId || '';
  writeEnvironments(rows);
  await saveLocalEnvironment(row.id);
  return row;
});
ipcMain.handle('environment:update', async (_event, input) => {
  const rows = readEnvironments();
  const row = rows.find(item => item.id === input.id);
  if (!row) throw new Error('环境不存在。');
  ensureEnvironmentWriteAccess(row);
  const name = String(input.name || '').trim();
  row.name = name;
  row.groupId = input.groupId || '';
  row.startUrl = String(input.startUrl ?? '').trim();
  writeEnvironments(rows);
  await saveLocalEnvironment(row.id);
  return row;
});
ipcMain.handle('environment:get', async (_event, id) => {
  const row = await ensureEnvironmentConfigAvailable(id);
  appLog('info', 'environment.detail.loaded', { environmentId: String(id), accountCount: Array.isArray(row.accounts) ? row.accounts.length : 0 });
  return { row, config: readJsonFile(row.configPath) };
});
const graphicsProfiles = {
  rx6600: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6600 (0x000073FF) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-2' },
  rx580: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, Radeon RX 580 Series (0x000067DF) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'gcn-4' },
  rx5600xt: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 5600 XT (0x0000731F) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-1' },
  rx6700xt: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6700 XT (0x000073DF) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-2' },
  rx7600: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-3' },
  uhd620: { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'intel', architecture: 'gen-9.5' },
  uhd630: { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E92) Direct3D11 vs_5_0 ps_5_0, D3D11-27.20.100.8681)', webgpuVendor: 'intel', architecture: 'gen-9' },
  uhd730: { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 730 (0x00004692) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'intel', architecture: 'gen-12.1' },
  uhd770: { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) UHD Graphics 770 (0x00004680) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'intel', architecture: 'gen-12.2' },
  irisxe: { vendor: 'Google Inc. (Intel)', renderer: 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'intel', architecture: 'gen-12lp' },
  gtx1050: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1050 (0x00001C81) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'pascal' },
  gtx1650: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 (0x00001F82) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'turing' },
  gtx1660: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 (0x00002184) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'turing' },
  rtx2060: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 (0x00001F08) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'turing' },
  rtx3050: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 (0x00002507) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'ampere' },
  rtx3060: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002503) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'ampere' },
  rtx3070: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'ampere' },
  rtx4060: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 (0x00002882) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'ada' },
  rtx4070: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'ada' },
  rtx4080: { vendor: 'Google Inc. (NVIDIA)', renderer: 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4080 (0x00002704) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'nvidia', architecture: 'ada' },
  rx5700xt: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 5700 XT (0x0000731F) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-1' },
  rx6800xt: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 6800 XT (0x000073BF) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-2' },
  rx7800xt: { vendor: 'Google Inc. (AMD)', renderer: 'ANGLE (AMD, AMD Radeon RX 7800 XT (0x0000747E) Direct3D11 vs_5_0 ps_5_0, D3D11)', webgpuVendor: 'amd', architecture: 'rdna-3' },
};
function applyGraphicsConfig(config, row, vendor, model) {
  let selectedModel = model;
  // 1.1.39 briefly exposed a GTX 1050 Ti workaround. Keep its API value as a
  // compatibility alias, but persist and report the original GTX 1050 family.
  if (selectedModel === 'gtx1050ti') selectedModel = 'gtx1050';
  if (!graphicsProfiles[selectedModel] && vendor && !['real', 'backend'].includes(vendor)) {
    const candidates = Object.keys(graphicsProfiles).filter(key => vendor === 'random' || graphicsProfiles[key].webgpuVendor === vendor);
    const seedNumber = [...String(config.seed || row.id || '')].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    selectedModel = candidates[seedNumber % candidates.length];
  }
  if (vendor === 'real') {
    config.webgl = { unmaskedVendor: 'Google Inc. (AMD)', unmaskedRenderer: 'ANGLE (AMD, AMD Radeon(TM) Graphics (0x000013C0) Direct3D11 vs_5_0 ps_5_0, D3D11)' };
    config.webgpu = { vendor: 'amd', architecture: 'rdna-2' };
    row.renderer = config.webgl.unmaskedRenderer;
    return;
  }
  const graphics = graphicsProfiles[selectedModel];
  if (!graphics) return;
  const renderer = selectedModel === 'gtx1050'
    ? gtx1050RendererForSeed(config.seed)
    : graphics.renderer;
  config.webgl = { unmaskedVendor: graphics.vendor, unmaskedRenderer: renderer };
  config.webgpu = { vendor: graphics.webgpuVendor, architecture: graphics.architecture };
  row.renderer = renderer;
  row.model = selectedModel;
}
function updateEnvironmentConfig(input) {
  const rows = readEnvironments();
  const row = rows.find(item => item.id === input.id);
  if (!row) throw new Error('环境不存在。');
  const config = readJsonFile(row.configPath);
  const changed = new Set(Array.isArray(input.changedFields) ? input.changedFields : []);
  const has = key => !Array.isArray(input.changedFields) || changed.has(key);
  if (has('name')) row.name = String(input.name ?? '').trim();
  row.kernel = includedKernel.id;
  if (has('groupId')) row.groupId = input.groupId || '';
  if (has('startUrl')) row.startUrl = String(input.startUrl ?? '').trim();
  if (has('notes')) row.notes = input.notes || '';
  if (has('tags')) row.tags = Array.isArray(input.tags) ? input.tags.map(tag => String(tag).trim()).filter(Boolean).slice(0, 20) : [];
  if (has('accountPlatform')) row.accountPlatform = input.accountPlatform || '';
  if (has('platformName')) row.platformName = input.platformName || '';
  if (has('accountName')) row.accountName = input.accountName || '';
  const previousCookies = cookieInputs(row);
  if (has('accountUrl')) row.accountUrl = input.accountUrl || '';
  if (has('accountUsername')) row.accountUsername = input.accountUsername || '';
  if (has('accountPassword')) row.accountPassword = input.accountPassword || '';
  if (has('accountTotpSecret')) row.accountTotpSecret = input.accountTotpSecret || '';
  if (has('accountCookies')) row.accountCookies = input.accountCookies || '';
  if (has('environmentCookies')) row.environmentCookies = input.environmentCookies || '';
  if (has('accounts')) row.accounts = Array.isArray(input.accounts) ? input.accounts : [];
  const nextCookies = cookieInputs(row);
  if (has('environmentCookies') && !String(row.environmentCookies).trim()) {
    // Clearing the form must not reactivate old account-level credentials.
    row.cookieImportPending = false;
  } else if (JSON.stringify(previousCookies) !== JSON.stringify(nextCookies)) {
    row.cookieImportPending = nextCookies.length > 0;
  }
  if (has('vendor') || has('webglMode')) row.vendor = input.vendor || row.vendor;
  if (has('model') || has('webglMode')) row.model = input.model || row.model;
  if (has('vendor') || has('model') || has('webglMode')) applyGraphicsConfig(config, row, row.vendor, row.model);
  row.nativeResolution = true;
  if (has('preserveSession')) row.preserveSession = Boolean(input.preserveSession);
  config.userAgent = config.userAgent || {};
  if (has('ua')) config.userAgent.ua = input.ua || config.userAgent.ua;
  if (has('cpuThreads') && Number(input.cpuThreads)) {
    config.hardwareConcurrency = Number(input.cpuThreads);
    row.cpu = Number(input.cpuThreads);
  }
  if (has('memoryGB') && Number(input.memoryGB)) {
    config.deviceMemory = Number(input.memoryGB);
    row.memory = Number(input.memoryGB);
  }
  if (has('localeOverride')) {
    config.localeMode = input.localeOverride ? 'manual' : 'auto';
    row.localeMode = config.localeMode;
    if (input.localeOverride) {
      config.locale = { language: input.localeOverride, acceptLanguage: `${input.localeOverride},${input.localeOverride.split('-')[0]}` };
      row.locale = input.localeOverride;
    }
  }
  if (has('timezoneOverride')) {
    config.timezoneMode = input.timezoneOverride ? 'manual' : 'auto';
    row.timezoneMode = config.timezoneMode;
    if (input.timezoneOverride) config.timezone = input.timezoneOverride;
  }
  if (has('webRtcMode')) config.webrtc = { ...(config.webrtc || {}), mode: input.webRtcMode || 'proxy_only' };
  if (has('canvasMode') && input.canvasMode && input.canvasMode !== 'auto') config.canvas = { ...(config.canvas || {}), mode: input.canvasMode === 'on' ? 'renderer-noise' : input.canvasMode };
  if (has('audioIsolation') && input.audioIsolation && input.audioIsolation !== 'auto') config.audioNoise = input.audioIsolation === 'on';
  if (has('portScanProtection') && input.portScanProtection && input.portScanProtection !== 'auto') config.portScan = { enabled: input.portScanProtection === 'on' };
  config.voices = voicesForProfile(config.locale?.language || row.locale || 'en-US', config.seed);
  const proxyChanged = ['proxyType', 'host', 'port', 'username', 'password', 'proxyLibraryId'].some(has);
  if (proxyChanged && input.proxyType === 'none') {
    config.proxy = { enabled: false };
    Object.assign(row, { proxyId: '', proxyType: 'none', proxyHost: '直连', proxyUsername: '', proxyPassword: '', exitIp: '' });
  } else if (proxyChanged) {
    if (!String(input.host || '').trim() || !Number.isInteger(Number(input.port)) || Number(input.port) < 1 || Number(input.port) > 65535) {
      throw new Error('修改代理时必须填写有效的 host 和 port。');
    }
    config.proxy = { ...(config.proxy || {}), enabled: true, libraryId: input.proxyLibraryId || '', scheme: input.proxyType === 'socks5' ? 'socks5' : 'http', host: input.host, port: Number(input.port), username: input.username || '', password: input.password || '', killSwitch: true, probeUrl: ipLocationEndpoint, probeTimeoutMs: 15000 };
    Object.assign(row, { proxyId: input.proxyLibraryId || '', proxyType: input.proxyType, proxyHost: `${input.host}:${Number(input.port)}`, proxyUsername: input.username || '', proxyPassword: input.password || '' });
  }
  normalizeFingerprintConfig(config);
  row.cpu = config.hardwareConcurrency || row.cpu;
  writeJsonFile(row.configPath, config);
  writeEnvironments(rows);
  return row;
}
ipcMain.handle('environment:update-config', async (_event, input) => {
  const current = await ensureEnvironmentConfigAvailable(input.id);
  if (!current) throw new Error('环境不存在。');
  ensureEnvironmentWriteAccess(current);
  const changed = new Set(Array.isArray(input.changedFields) ? input.changedFields : []);
  const proxyChanged = ['proxyType', 'host', 'port', 'username', 'password', 'proxyLibraryId']
    .some(key => !Array.isArray(input.changedFields) || changed.has(key));
  // Proxy settings are process-start configuration. Keeping an already running
  // Chromium process here creates a split state: the file contains the new
  // proxy while its network service still uses the old route and DNS context.
  if (proxyChanged && (current.status === 'running' || current.automationPort)) {
    await closeEnvironment(current.id);
  }
  const row = updateEnvironmentConfig(input);
  if (proxyChanged) {
    // Do not carry geo-derived values from the previous exit. Resolve the new
    // route immediately so timezone, locale and geolocation are coherent before
    // the next browser process reads the fingerprint config.
    Object.assign(row, {
      exitIp: '', country: '', city: '', proxyTimezone: '', proxyCity: '',
      proxyRegion: '', proxyLatitude: '', proxyLongitude: '',
      proxyCheckStatus: 'unchecked'
    });
    persistEnvironmentRow(row);
    await validateEnvironmentProxy(row);
    persistEnvironmentRow(row);
  }
  await saveLocalEnvironment(row.id);
  return row;
});
async function checkLibraryProxy(input) {
  if (!input.host || !input.port) throw new Error('请输入代理主机和端口。');
  return lookupProxy(input, ipLocationKeys.read);
}
ipcMain.handle('proxy:check', async (_event, input) => checkLibraryProxy(input));
async function createEnvironment(input) {
  input = { ...input, kernel: includedKernel?.id };
  const selectedChromeExe = await installBrowserKernel(input.kernel);
  const requestedUserAgent = String(input.userAgent || '').trim();
  const usedUserAgents = new Set(readEnvironments().map(row => {
    try { return String(readJsonFile(row.configPath)?.userAgent?.ua || '').trim(); } catch { return ''; }
  }).filter(Boolean));
  const generatedUserAgent = allocateUniqueDesktopUserAgent(requestedUserAgent, usedUserAgents);
  input.userAgent = generatedUserAgent;
  const args = [
    `& ${psQuote(launcher)}`,
    `-ChromePath ${psQuote(selectedChromeExe)}`,
    `-Proxy ${psQuote(input.proxy)}`, `-ProxyType ${psQuote(input.proxyType === 'socks5' ? 'socks5' : input.proxyType === 'none' ? 'auto' : 'http')}`, '-Count 1',
    `-GraphicsVendor ${psQuote(input.vendor)}`, `-GraphicsModel ${psQuote(input.model)}`,
    '-AngleBackend d3d11', '-NoLaunch', `-StartUrl ${psQuote(input.startUrl || '')}`
  ];
  args.push(`-UserAgentOverride ${psQuote(input.userAgent)}`);
  args.push('-NativeResolution');
  if (input.preserveSession) args.push('-PreserveSession');
  if (input.cpuThreads) args.push(`-CpuThreads ${Number(input.cpuThreads)}`);
  if (input.memoryGB) args.push(`-MemoryGB ${Number(input.memoryGB)}`);
  if (input.localeOverride) args.push(`-LocaleOverride ${psQuote(input.localeOverride)}`);
  if (input.timezoneOverride) args.push(`-TimezoneOverride ${psQuote(input.timezoneOverride)}`);
  args.push(`-CanvasMode ${psQuote(input.canvasMode === 'on' ? 'renderer-noise' : input.canvasMode || 'auto')}`);
  args.push(`-AudioIsolation ${psQuote(input.audioIsolation || 'auto')}`);
  args.push(`-WebRtcMode ${psQuote(input.webRtcMode || 'proxy_only')}`);
  args.push(`-PortScanProtection ${psQuote(input.portScanProtection || 'auto')}`);
  const profile = await createLauncherProfile(generatedRoot, requestRoot =>
    runPowerShell([...args, `-ProfilesRoot ${psQuote(requestRoot)}`].join(' ')));
  const { output } = profile;
  const configPath = path.join(profile.path, 'config.json');
  const config = readJsonFile(configPath);
  config.localeMode = input.localeOverride ? 'manual' : 'auto';
  config.timezoneMode = input.timezoneOverride ? 'manual' : 'auto';
  if (config.proxy?.enabled && input.proxyLibraryId) {
    config.proxy.libraryId = input.proxyLibraryId;
  }
  normalizeFingerprintConfig(config);
  writeJsonFile(configPath, config);
  const rows = [...readEnvironments()];
  const usedShortIds = new Set([...environmentStorage.entries(), ...rows]
    .map(item => String(item.id).slice(0, 8).toLowerCase()));
  let shortId = '';
  do { shortId = crypto.randomBytes(4).toString('hex'); } while (usedShortIds.has(shortId));
  const row = {
    id: shortId, number: 0, name: String(input.name || '').trim(),
    groupId: input.groupId || '',
    createdAt: new Date().toISOString(), lastOpenedAt: null, status: 'stopped',
    profilePath: profile.path, configPath, kernel: input.kernel || '', os: input.os || 'windows', vendor: input.vendor, model: input.model,
    proxyId: input.proxyLibraryId || '', proxyType: input.proxyType || 'http',
    proxyUsername: config.proxy?.username || '', proxyPassword: config.proxy?.password || '',
    proxyHost: config.proxy?.enabled ? `${config.proxy.host}:${config.proxy.port}` : '直连', exitIp: parseExitIp(output),
    city: config.geolocation ? `${config.timezone || ''}` : '', locale: config.locale?.language || '',
    renderer: config.webgl?.unmaskedRenderer || '真实显卡', cpu: config.hardwareConcurrency || '真实',
    memory: config.deviceMemory || '真实', startUrl: input.startUrl,
    notes: input.notes || '', tags: Array.isArray(input.tags) ? input.tags : [], nativeResolution: true,
    accountName: input.accountName || '', accountUrl: input.accountUrl || '', accountUsername: input.accountUsername || '', accountPassword: input.accountPassword || '', accountTotpSecret: input.accountTotpSecret || '', accountCookies: input.accountCookies || '', environmentCookies: input.environmentCookies || '', accounts: Array.isArray(input.accounts) ? input.accounts : [],
    preserveSession: Boolean(input.preserveSession),
    localeMode: config.localeMode, timezoneMode: config.timezoneMode,
    automationPort: 0, output
  };
  row.cookieImportPending = cookieInputs(row).length > 0;
  // Numbering is allocated from the active rows in the encrypted workspace.
  rows.unshift(row); writeEnvironments(rows); return row;
}
async function createSavedEnvironment(input) {
  const row = await createEnvironment(input);
  try {
    saveLocalEnvironment(row.id);
  } catch (error) {
    writeEnvironments(readEnvironments().filter(item => String(item.id) !== String(row.id)));
    const resolvedRoot = path.resolve(generatedRoot);
    const resolvedProfile = path.resolve(row.profilePath);
    if (path.dirname(resolvedProfile) === resolvedRoot && fs.existsSync(resolvedProfile)) {
      fs.rmSync(resolvedProfile, { recursive: true, force: true });
    }
    throw error;
  }
  return row;
}
ipcMain.handle('environment:create', async (_event, input) => createSavedEnvironment(input));
ipcMain.handle('environment:batch-template-export', async () => {
  if (!fs.existsSync(batchEnvironmentTemplatePath)) {
    throw new Error('内置 Excel 模板缺失，请重新安装或更新 Envora。');
  }
  const options = {
    title: '导出批量创建环境模板',
    defaultPath: path.join(app.getPath('downloads'), 'Envora-批量创建环境模板.xlsx'),
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
  };
  const picked = mainWindow
    ? await dialog.showSaveDialog(mainWindow, options)
    : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return null;
  const destination = path.extname(picked.filePath).toLowerCase() === '.xlsx'
    ? picked.filePath
    : `${picked.filePath}.xlsx`;
  fs.copyFileSync(batchEnvironmentTemplatePath, destination);
  return destination;
});
ipcMain.handle('environment:batch-export', async (_event, ids = []) => {
  const selectedIds = [...new Set((Array.isArray(ids) ? ids : []).map(id => String(id || '')).filter(Boolean))];
  if (!selectedIds.length) throw new Error('请先选择需要导出的环境。');
  const options = {
    title: '批量导出环境',
    defaultPath: path.join(app.getPath('downloads'), `Envora-环境导出-${new Date().toISOString().slice(0, 10)}.xlsx`),
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
  };
  const picked = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  if (picked.canceled || !picked.filePath) return null;
  const destination = path.extname(picked.filePath).toLowerCase() === '.xlsx' ? picked.filePath : `${picked.filePath}.xlsx`;
  const groupsById = new Map(readGroups().map(group => [String(group.id), group.name]));
  const records = [];
  let omittedCookies = 0;
  const concurrency = Math.min(8, selectedIds.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (cursor < selectedIds.length) {
      const index = cursor++;
      const id = selectedIds[index];
      const row = await ensureEnvironmentConfigAvailable(id);
      const config = readJsonFile(row.configPath);
      const record = environmentExportRecord(row, config, groupsById.get(String(row.groupId)) || '未分组');
      omittedCookies += record.cookieResult.omitted;
      records.push({ index, ...record });
    }
  }));
  records.sort((a, b) => a.index - b.index);
  await writeRecordsToTemplate(batchEnvironmentTemplatePath, destination, records);
  return { destination, count: records.length, omittedCookies };
});
ipcMain.handle('environment:batch-file-select', async () => {
  const options = {
    title: '选择批量创建环境 Excel',
    properties: ['openFile'],
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }],
  };
  const picked = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (picked.canceled || !picked.filePaths?.[0]) return null;
  return parseBatchEnvironmentWorkbook(picked.filePaths[0]);
});
ipcMain.handle('environment:batch-file-import', (_event, filePath) =>
  parseBatchEnvironmentWorkbook(filePath));

function parseExitIp(text) {
  const match = text.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/); return match ? match[0] : '';
}

async function validateEnvironmentProxy(row) {
  const { proxy } = readJsonFile(row.configPath);
  if (!proxy || proxy.enabled === false) return;
  const port = Number(proxy.port);
  if (!String(proxy.host || '').trim() || !Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('环境代理的主机或端口无效');
}
async function resolveEnvironmentLaunchGeo(row, config) {
  const autoTimezone = (config.timezoneMode || row.timezoneMode || 'auto') === 'auto';
  const autoLocale = shouldAutofillLocale(config, row);
  publishEnvironmentStatus(row.id, 'launching', { progress: 60, launchMessage: '正在检测出口 IP' });
  try {
    const proxy = config.proxy;
    const info = proxy?.host && proxy.enabled !== false
      ? await checkLibraryProxy({ ...proxy, type: proxy.scheme })
      : await lookupProxy(null, ipLocationKeys.read, async (_route, key) => {
          const response = await electronNet.fetch(ipLocationEndpoint, {
            cache: 'no-store', credentials: 'omit', redirect: 'error',
            signal: AbortSignal.timeout(8000),
            headers: key ? { Authorization: 'Bearer ' + key } : {},
          });
          if (!response.ok) throw new Error('IP2Location HTTP ' + response.status);
          return response.json();
        });
    Object.assign(row, {
      exitIp: info.ip,
      country: /^[A-Za-z]{2}$/.test(String(info.country || '').trim()) ? info.country.trim().toUpperCase() : '',
      city: info.city || '',
      proxyTimezone: info.timezone || '',
      proxyCity: info.city || '',
      proxyRegion: info.region || '',
      proxyLatitude: info.latitude ?? '',
      proxyLongitude: info.longitude ?? '',
      proxyCheckedAt: new Date().toISOString(),
      proxyCheckStatus: 'active'
    });
    // Apply each available field independently: a missing timezone must not
    // discard a valid country, and failed detection must preserve the locale.
    if (autoTimezone && info.timezone) config.timezone = info.timezone;
    if (autoLocale && /^[A-Za-z]{2}$/.test(String(info.country || '').trim())) {
      const language = localeForCountry(info.country);
      config.locale = { language, acceptLanguage: `${language},${language.split('-')[0]}` };
      config.localeMode = 'auto';
      row.localeMode = 'auto';
      row.locale = language;
    }
    if ((autoTimezone && !info.timezone) || (autoLocale && !/^[A-Za-z]{2}$/.test(String(info.country || '').trim()))) {
      publishEnvironmentStatus(row.id, 'launching', { progress: 62, launchMessage: '出口信息不完整，未匹配项沿用当前设置' });
    }
  } catch (error) {
    row.proxyCheckStatus = 'failed';
    appLog('warn', 'environment.geo-lookup-failed', { environmentId: row.id, error });
    if (config.proxy && config.proxy.enabled !== false) {
      throw new Error('代理检测未通过，已取消启动。请检查代理连接、认证信息或检测服务后重试。');
    }
    publishEnvironmentStatus(row.id, 'launching', { progress: 62, launchMessage: '出口检测不可用，沿用当前语言和时区' });
  }
}
function openEnvironment(id) {
  if (updateLaunchBlocked || platformIsQuitting) return Promise.reject(new Error('正在准备安装更新或退出软件，暂时无法启动环境。'));
  const key = String(id);
  if (environmentLaunchTasks.has(key)) return environmentLaunchTasks.get(key);
  publishEnvironmentStatus(key, 'launching', { progress: 6, launchMessage: '等待启动' });
  const task = environmentLaunchQueue.run(async () => {
    if (platformIsQuitting) throw new Error('客户端正在退出，已取消排队启动。');
    return openEnvironmentOnce(id);
  }).finally(() => { if (environmentLaunchTasks.get(key) === task) environmentLaunchTasks.delete(key); });
  environmentLaunchTasks.set(key, task);
  appLog('info', 'environment.launch.queued', { environmentId: key, active: environmentLaunchQueue.active, pending: environmentLaunchQueue.pending });
  return task;
}
async function openEnvironmentOnce(id) {
  if (closingEnvironmentTasks.has(String(id))) await closingEnvironmentTasks.get(String(id));
  let rows = readEnvironments(); let row = rows.find(x => x.id === id);
  if (!row) throw new Error('环境不存在。');
  if (row.automationPort && await isPortOpen(row.automationPort)) {
    row.status = 'running';
    row.lastOpenedAt = new Date().toISOString();
    rememberEnvironmentLastOpenedAt(row.id, row.lastOpenedAt);
    persistEnvironmentRow(row);
    publishEnvironmentStatus(row.id, 'running', { lastOpenedAt: row.lastOpenedAt });
    void watchEnvironmentCredentials(row);
    return row;
  }
  if (launchingEnvironmentIds.has(id)) return row;
  launchingEnvironmentIds.add(id);
  const launchStartedAt = Date.now();
  const launchContext = { environmentId: String(id), environmentName: row.name || '', packaged: app.isPackaged };
  appLog('info', 'environment.launch.start', launchContext);
  try {
    publishEnvironmentStatus(row.id, 'launching', { progress: 12, launchMessage: '正在读取环境配置' });
    row = await ensureEnvironmentConfigAvailable(id);
    rows = readEnvironments();
    row = rows.find(item => String(item.id) === String(id)) || row;
    const kernelId = includedKernel?.id;
    row.kernel = kernelId;
    publishEnvironmentStatus(row.id, 'launching', { progress: 22, launchMessage: '正在准备浏览器内核' });
    appLog('info', 'environment.launch.kernel-resolved', { ...launchContext, kernelId });
    writeEnvironments(rows);
    const selectedChromeExe = await installBrowserKernel();
    publishEnvironmentStatus(row.id, 'launching', { progress: 38, launchMessage: '浏览器运行环境已就绪' });
    appLog('info', 'environment.launch.runtime-ready', { ...launchContext, chrome: selectedChromeExe, elapsedMs: Date.now() - launchStartedAt });
    await prepareLocalProfile(row);
    const fingerprintConfig = readJsonFile(row.configPath);
    normalizeFingerprintConfig(fingerprintConfig);
    if (fingerprintConfig.proxy?.probeUrl === "https://ip-scan.adspower.net/sys/config/ip/get-visitor-ip") fingerprintConfig.proxy.probeUrl = ipLocationEndpoint;
    row.cpu = fingerprintConfig.hardwareConcurrency || row.cpu;
    // normalizeFingerprintConfig enables the bundled kernel's consistent
    // Client Rects isolation for both existing and newly generated profiles.
    // Respect an explicit conservative-mode opt-out. Forcing audio noise back
    // on here made a clean config become masked again on every launch.
    if (typeof fingerprintConfig.audioNoise !== 'boolean') fingerprintConfig.audioNoise = false;
    row.nativeResolution = true;
    delete fingerprintConfig.deviceScaleFactor;
    writeJsonFile(row.configPath, fingerprintConfig);
    persistEnvironmentRow(row);
    row.automationPort = await allocateAutomationPort();
    appLog('info', 'environment.launch.port-allocated', { ...launchContext, port: row.automationPort });
    const userDir = path.join(row.profilePath, 'profile');
    const profileDirectory = `Environment-${String(row.id).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'Profile'}`;
    const legacyProfileDir = path.join(userDir, 'Default');
    const isolatedProfileDir = path.join(userDir, profileDirectory);
    fs.mkdirSync(userDir, { recursive: true });
    applyBrowserCacheBudget(userDir);
    row.profileDirectory = profileDirectory;
    // Every member works from an independent local copy. The newest completed
    // snapshot has already been synchronized in parallel with the kernel check.
    // Older environments used the same profile directory name (Default). Preserve
    // their cache while giving Chromium a unique Windows taskbar group identity.
    if (!fs.existsSync(isolatedProfileDir) && fs.existsSync(legacyProfileDir)) {
      fs.renameSync(legacyProfileDir, isolatedProfileDir);
    }
    // Chromium can create an empty database as soon as it starts. Check the
    // environment's own directory before launch, including migrated profiles.
    const hasNativeStore = fs.existsSync(path.join(isolatedProfileDir, 'Network', 'Cookies'))
      || fs.existsSync(path.join(isolatedProfileDir, 'Cookies'));
    const environmentName = String(row.name || '').trim() || '未命名环境';
    const enabledExtensions = readExtensions().filter(item => item.enabled !== false && item.path && fs.existsSync(path.join(item.path, 'manifest.json')));
    // Keep each environment independent and visible. Chromium otherwise restores
    // every profile to the same coordinates, making a parallel launch look like
    // only one browser window was opened.
    const browserDeviceScaleFactor = row.nativeResolution
      ? 1
      : normalizeScaleFactor(fingerprintConfig.deviceScaleFactor);
    const initialWindowBounds = defaultBrowserWindowBounds(
      Math.max(0, Number(row.number) - 1),
      browserDeviceScaleFactor
    );
    const chromiumLogPath = path.join(logDirectory(), `chromium-${String(row.id).replace(/[^a-zA-Z0-9-]/g, '').slice(0, 36)}.log`);
    // The kernel renders the environment number as a compact orange taskbar badge.
    const launchArgs = [`--remote-debugging-address=127.0.0.1`, `--remote-debugging-port=${row.automationPort}`, `--fp-config=${row.configPath}`, `--user-data-dir=${userDir}`, `--profile-directory=${profileDirectory}`, `--environment-name=${environmentName}`, `--environment-badge=${String(row.number || '').trim() || '1'}`, `--window-position=${initialWindowBounds.x},${initialWindowBounds.y}`, `--window-size=${initialWindowBounds.width},${initialWindowBounds.height}`, `--log-file=${chromiumLogPath}`, '--enable-logging', '--disable-background-mode', '--disable-background-networking', '--no-first-run', '--no-default-browser-check'];
    // Omnibox Everywhere owns the search tray icon independently of extension
    // background mode, so --disable-background-mode alone does not hide it.
    launchArgs.push('--disable-features=OmniboxEverywhere,OmniboxEverywhereFre');
    // Browser tab/session recovery is separate from the proxy's PreserveSession
    // setting. Let Chromium restore its native tab history from this profile.
    launchArgs.push('--restore-last-session');
    // QUIC is UDP-based and cannot travel through a SOCKS5 TCP proxy. Letting
    // Chromium try it first adds a timeout/fallback penalty on many page
    // origins, making an otherwise fast proxy feel sluggish.
    launchArgs.push(`--envora-ip-key-file=${ipLocationKeys.file}`);
    if (String(fingerprintConfig.proxy?.scheme || '').toLowerCase() === 'socks5') {
      launchArgs.push('--disable-quic', '--enable-features=NetworkServiceInProcess');
    }
    if (enabledExtensions.length) launchArgs.push(`--load-extension=${enabledExtensions.map(item => item.path).join(',')}`);
    row.status = 'launching';
    persistEnvironmentRow(row);
    publishEnvironmentStatus(row.id, 'launching', { progress: 45, launchMessage: '正在检查代理配置' });
    try {
      // Geo-dependent fingerprint values must be persisted before Chromium
      // reads the profile config. Starting these in parallel makes the first
      // browser process keep the previous proxy's timezone and locale.
      await validateEnvironmentProxy(row);
      publishEnvironmentStatus(row.id, 'launching', { progress: 58, launchMessage: '代理配置已就绪' });
      const launchConfig = readJsonFile(row.configPath);
      await resolveEnvironmentLaunchGeo(row, launchConfig);
      appLog('info', 'environment.launch.network-validated', { ...launchContext, proxyType: row.proxyType || 'direct', elapsedMs: Date.now() - launchStartedAt });
      normalizeFingerprintConfig(launchConfig);
      launchConfig.voices = voicesForProfile(
        launchConfig.locale?.language || row.locale || 'en-US',
        launchConfig.seed
      );
      writeJsonFile(row.configPath, launchConfig);
      // Chromium's Windows UI locale is selected before the fingerprint config
      // is applied. Pass the resolved locale explicitly for menus/settings too.
      launchArgs.push(`--lang=${launchConfig.locale?.language || row.locale || 'en-US'}`);
      persistEnvironmentRow(row);
      // Runtime rows alone are not durable. Save the detected exit together
      // with the resolved config before notifying the list or spawning Chrome.
      await saveLocalEnvironment(row.id);
      publishEnvironmentStatus(row.id, 'launching', { network: environmentNetworkDetails(row) });
    } catch (error) {
      row.status = 'stopped';
      row.automationPort = 0;
      persistEnvironmentRow(row);
      publishEnvironmentStatus(row.id, 'stopped');
      throw error;
    }
    // A previous failed launch can leave a background singleton holding this
    // profile. A new chrome.exe then forwards to it and exits successfully
    // without opening the requested DevTools port.
    await stopStaleEnvironmentProcesses(userDir);
    // Component payloads are versioned and live outside the named profile.
    // Deduplicate them only after stale processes have released their handles;
    // cookies, site storage, sessions and caches remain in the isolated profile.
    await deduplicateEnvironmentComponents(row, kernelId);
    publishEnvironmentStatus(row.id, 'launching', { progress: 68, launchMessage: '正在整理环境数据' });
    const launchExecutable = selectedChromeExe;
    const launchArguments = launchArgs;
    let browserLaunchReady = false;
    fs.mkdirSync(path.dirname(chromiumLogPath), { recursive: true });
    let browserProcess = spawn(launchExecutable, launchArguments, {
      detached: true,
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const appendChromiumOutput = (stream, label) => stream?.on('data', chunk => {
      try { fs.appendFileSync(chromiumLogPath, `[${new Date().toISOString()}] [${label}] ${chunk.toString('utf8')}`, 'utf8'); } catch {}
    });
    appendChromiumOutput(browserProcess.stdout, 'stdout');
    appendChromiumOutput(browserProcess.stderr, 'stderr');
    let kernelManifest = {};
    try { kernelManifest = readJsonFile(path.join(path.dirname(selectedChromeExe), 'manifest.json')); } catch {}
    appLog('info', 'environment.launch.process-created', { ...launchContext, executable: launchExecutable, chrome: selectedChromeExe, kernelChecksum: kernelManifest.checksum || '', chromeSize: fs.statSync(selectedChromeExe).size, port: row.automationPort, childPid: browserProcess.pid || 0, chromiumLogPath });
    environmentProcesses.set(String(row.id), browserProcess);
    publishEnvironmentStatus(row.id, 'launching', { progress: 76, launchMessage: '正在启动浏览器进程' });
    browserProcess.once('exit', (code, signal) => {
      appLog(code === 0 && !signal ? 'info' : 'warn', 'environment.process.exit', { ...launchContext, code, signal });
      if (browserLaunchReady) {
        markEnvironmentStopped(row.id);
        return;
      }
      setTimeout(async () => {
        if (!(await isPortOpen(row.automationPort))) markEnvironmentStopped(row.id);
      }, 5500).unref?.();
    });
    browserProcess.once('error', error => { appLog('error', 'environment.process.error', { ...launchContext, error }); markEnvironmentStopped(row.id); });
    // A clean machine can spend noticeably longer on the first Chromium start
    // while Defender scans the downloaded kernel and Chromium creates its
    // profile databases. Do not kill a healthy cold start after only 12s.
    let portReady = await waitForPortOpen(row.automationPort, 45000, browserProcess).catch(error => {
      appLog('error', 'environment.launch.port-probe-error', { ...launchContext, error });
      return false;
    });
    // Some managed Windows installations allow the browser process itself to
    // start but reject Chromium's sandbox bootstrap before logging is ready.
    // Chromium reports that specific early failure as exit code 3. Retry only
    // that case in compatibility mode; healthy machines keep the sandbox.
    if (!portReady && browserProcess.exitCode === 3) {
      const previousPort = row.automationPort;
      row.automationPort = await allocateAutomationPort();
      const compatibilityArguments = launchArguments
        .map(argument => argument === `--remote-debugging-port=${previousPort}` ? `--remote-debugging-port=${row.automationPort}` : argument)
        .concat('--no-sandbox', '--disable-gpu-sandbox');
      appLog('warn', 'environment.launch.sandbox-compatibility-retry', { ...launchContext, previousPort, port: row.automationPort });
      browserProcess = spawn(launchExecutable, compatibilityArguments, {
        detached: true,
        windowsHide: false,
        stdio: ['ignore', 'pipe', 'pipe']
      });
      appendChromiumOutput(browserProcess.stdout, 'compat-stdout');
      appendChromiumOutput(browserProcess.stderr, 'compat-stderr');
      environmentProcesses.set(String(row.id), browserProcess);
      browserProcess.once('exit', (code, signal) => {
        appLog(code === 0 && !signal ? 'info' : 'warn', 'environment.compatibility-process.exit', { ...launchContext, code, signal });
        if (browserLaunchReady) {
          markEnvironmentStopped(row.id);
          return;
        }
        setTimeout(async () => {
          if (!(await isPortOpen(row.automationPort))) markEnvironmentStopped(row.id);
        }, 1500).unref?.();
      });
      browserProcess.once('error', error => {
        appLog('error', 'environment.compatibility-process.error', { ...launchContext, error });
        markEnvironmentStopped(row.id);
      });
      appLog('info', 'environment.launch.compatibility-process-created', { ...launchContext, executable: launchExecutable, port: row.automationPort, childPid: browserProcess.pid || 0 });
      portReady = await waitForPortOpen(row.automationPort, 15000, browserProcess).catch(error => {
        appLog('error', 'environment.launch.compatibility-port-probe-error', { ...launchContext, error });
        return false;
      });
    }
    if (!portReady) {
      const processExited = browserProcess.exitCode !== null || Boolean(browserProcess.signalCode);
      row.status = 'stopped';
      row.automationPort = 0;
      persistEnvironmentRow(row);
      publishEnvironmentStatus(row.id, 'stopped');
      const error = new Error(processExited ? '浏览器进程启动失败，请查看 Chromium 日志。' : '浏览器启动超过 45 秒，请查看 Chromium 日志。');
      appLog('error', 'environment.launch.devtools-timeout', { ...launchContext, processExited, exitCode: browserProcess.exitCode, signalCode: browserProcess.signalCode, elapsedMs: Date.now() - launchStartedAt });
      throw error;
    }
    appLog('info', 'environment.launch.devtools-ready', { ...launchContext, elapsedMs: Date.now() - launchStartedAt });
    publishEnvironmentStatus(row.id, 'launching', { progress: 86, launchMessage: '浏览器服务已启动' });
    // The local kernel opens the environment dashboard in its first native window.
    const windowReady = await waitForCdpBrowserWindow(row.automationPort, initialWindowBounds, 15000, browserDeviceScaleFactor);
    if (!windowReady) {
      await closeEnvironment(row.id).catch(() => {});
      row.status = 'stopped';
      row.automationPort = 0;
      persistEnvironmentRow(row);
      publishEnvironmentStatus(row.id, 'stopped');
      appLog('error', 'environment.launch.window-timeout', { ...launchContext, elapsedMs: Date.now() - launchStartedAt });
      throw new Error('浏览器窗口未显示，请查看日志文件。');
    }
    await importEnvironmentCookies(row.automationPort, row, hasNativeStore).catch(error => {
      appLog('warn', 'environment.cookies-import-failed', { environmentId: String(row.id), error });
    });
    publishEnvironmentStatus(row.id, 'launching', { progress: 92, launchMessage: '正在恢复环境数据' });
    // Seed this profile's native store before opening the configured login URL.
    await watchEnvironmentCredentials(row);
    const startPage = normalizedWebsiteUrl(row.startUrl);
    await ensureEnvironmentStartPages(row.automationPort, startPage);
    publishEnvironmentStatus(row.id, 'launching', { progress: 96, launchMessage: '浏览器窗口已打开' });
    // Chromium persists window placement inside the profile. Reset it after
    // the native window exists so a previous session cannot override the
    // current screen's centered default bounds.
    await resetEnvironmentWindowBounds(row.automationPort, initialWindowBounds, true, browserDeviceScaleFactor).catch(() => {});
    publishEnvironmentStatus(row.id, 'launching', { progress: 99, launchMessage: '正在完成启动' });
    browserLaunchReady = true;
    row.status = 'running'; row.lastOpenedAt = new Date().toISOString(); rememberEnvironmentLastOpenedAt(row.id, row.lastOpenedAt); persistEnvironmentRow(row); publishEnvironmentStatus(row.id, 'running', { lastOpenedAt: row.lastOpenedAt, progress: 100, launchMessage: '启动完成' });
    watchEnvironmentWindow(row);
    startBlankDocumentWatcher(row);
    startEnvironmentDashboard(row, () => environmentDashboardRow(row.id));
    void watchEnvironmentCredentials(row);
    appLog('info', 'environment.launch.complete', { ...launchContext, port: row.automationPort, elapsedMs: Date.now() - launchStartedAt });
    return row;
  } catch (error) {
    const interruptedProcess = environmentProcesses.get(String(row.id));
    if (interruptedProcess?.exitCode === null) {
      try { interruptedProcess.kill(); } catch {}
    }
    environmentProcesses.delete(String(row.id));
    row.status = 'stopped';
    row.automationPort = 0;
    persistEnvironmentRow(row);
    publishEnvironmentStatus(row.id, 'stopped', { launchMessage: '启动已中断' });
    appLog('error', 'environment.launch.failed', { ...launchContext, elapsedMs: Date.now() - launchStartedAt, error });
    throw error;
  } finally {
    launchingEnvironmentIds.delete(id);
  }
}
ipcMain.handle('environment:open', async (_event, id) => {
  return openSavedEnvironment(id);
});
ipcMain.handle('environment:cached-cookies', (_event, id) => readEnvironmentCachedCookies(id));
ipcMain.handle('window-sync:start', (_event, input) => startWindowSync(input));
ipcMain.handle('window-sync:stop', () => stopWindowSync());
ipcMain.handle('window-sync:status', () => windowSyncStatus());
ipcMain.handle('windows:arrange', (_event, input) => arrangeEnvironmentWindows(input));
ipcMain.handle('environment:focus-window', (_event, id) => focusEnvironmentWindow(id));
const shutdownEnvironmentBrowser = createBrowserShutdown({
  isPortOpen,
  gracefulClose: async port => {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2500) });
    const version = await response.json();
    if (version.webSocketDebuggerUrl) await sendCdpCommand(version.webSocketDebuggerUrl, 'Browser.close');
  }
});
function closeEnvironment(id) {
  const key = String(id);
  if (closingEnvironmentTasks.has(key)) return closingEnvironmentTasks.get(key);
  if (launchingEnvironmentIds.has(id) || environmentLaunchTasks.has(key)) return Promise.reject(Object.assign(new Error('环境正在启动或排队，请启动完成后再关闭。'), { status: 409 }));
  const task = Promise.resolve().then(() => closeEnvironmentOnce(id)).finally(() => {
    if (closingEnvironmentTasks.get(key) === task) closingEnvironmentTasks.delete(key);
  });
  closingEnvironmentTasks.set(key, task);
  return task;
}
async function closeEnvironmentOnce(id) {
  if (typeof stopBlankDocumentWatcher === 'function') stopBlankDocumentWatcher(id);
  const row = readEnvironments().find(x => String(x.id) === String(id));
  if (!row) throw new Error('环境不存在。');
  if (windowSyncSession && (windowSyncSession.masterId === id || windowSyncSession.followerIds.includes(id))) await stopWindowSync();
  const startedAt = Date.now();
  appLog('info', 'environment.close.start', { environmentId: String(id), automationPort: row.automationPort });
  let exportedCookies = null;
  let shutdown;
  try {
    shutdown = await shutdownEnvironmentBrowser({
      userDataDir: row.profilePath ? path.join(row.profilePath, 'profile') : '',
      port: Number(row.automationPort) || 0,
      beforeClose: async port => {
        try {
          exportedCookies = await Promise.race([exportEnvironmentCookies(port, row), delay(3000).then(() => null)]);
        } catch (error) {
          appLog('warn', 'environment.cookies-export-before-close-failed', { environmentId: String(id), error });
        }
      }
    });
  } catch (error) {
    appLog('error', 'environment.close.failed', { environmentId: String(id), error });
    throw error;
  }
  // Re-read: cloud refresh can replace the in-memory row while shutdown awaits I/O.
  const rows = readEnvironments();
  const current = rows.find(item => String(item.id) === String(id)) || row;
  current.status = 'stopped'; current.automationPort = 0;
  row.status = 'stopped'; row.automationPort = 0;
  writeEnvironments(rows);
  publishEnvironmentStatus(id, 'stopped');
  environmentProcesses.delete(String(id));
  appLog('info', 'environment.close.verified', { environmentId: String(id), forced: shutdown.forced, durationMs: Date.now() - startedAt });
  // A verified exit is required before accessing the session files.
  if (exportedCookies) {
    await saveLocalCookies(id, exportedCookies.serializedCookies, exportedCookies.cookieCount).catch(error => {
      appLog('warn', 'environment.cookies-cloud-save-failed', { environmentId: String(id), error });
    });
  }
  await deduplicateEnvironmentComponents(current);
  await autoCleanEnvironmentCache(id);
  appLog('info', 'environment.close.complete', { environmentId: String(id), durationMs: Date.now() - startedAt });
  return current;
}
ipcMain.handle('environment:close', (_event, id) => closeEnvironment(id));
async function duplicateEnvironment(id) {
  const source = await ensureEnvironmentConfigAvailable(id);
  ensureEnvironmentWriteAccess(source);
  const config = readJsonFile(source.configPath);
  normalizeFingerprintConfig(config);
  const names = new Set(readEnvironments().map(item => String(item.name || '').trim().toLowerCase()).filter(Boolean));
  const baseName = String(source.name || '').trim() || `环境 ${String(source.id).slice(0, 8)}`;
  let name = `${baseName} - 副本`;
  for (let suffix = 2; names.has(name.toLowerCase()); suffix += 1) name = `${baseName} - 副本 ${suffix}`;
  const proxy = config.proxy?.enabled
    ? `${config.proxy.host || ''}:${config.proxy.port || ''}:${config.proxy.username || ''}:${config.proxy.password || ''}`
    : 'none';
  return createSavedEnvironment({
    name,
    groupId: source.groupId || '',
    kernel: source.kernel || '',
    os: source.os || 'windows',
    userAgent: config.userAgent?.ua || '',
    proxy,
    proxyType: config.proxy?.enabled ? String(config.proxy.scheme || source.proxyType || 'http').toLowerCase() : 'none',
    proxyLibraryId: source.proxyId || config.proxy?.libraryId || '',
    vendor: source.vendor || 'random',
    model: source.model || 'auto',
    startUrl: source.startUrl || '',
    notes: source.notes || '',
    tags: Array.isArray(source.tags) ? source.tags : [],
    accounts: Array.isArray(source.accounts) ? source.accounts : [],
    accountName: source.accountName || '',
    accountUrl: source.accountUrl || '',
    accountUsername: source.accountUsername || '',
    accountPassword: source.accountPassword || '',
    accountTotpSecret: source.accountTotpSecret || '',
    accountCookies: source.accountCookies || '',
    environmentCookies: source.environmentCookies || '',
    preserveSession: Boolean(source.preserveSession),
    cpuThreads: Number(config.hardwareConcurrency) || undefined,
    memoryGB: Number(config.deviceMemory) || undefined,
    localeOverride: config.localeMode === 'manual' ? config.locale?.language || '' : '',
    timezoneOverride: config.timezoneMode === 'manual' ? config.timezone || '' : '',
    canvasMode: config.canvas?.mode === 'off' ? 'off' : 'on',
    audioIsolation: config.audioNoise === false ? 'off' : 'on',
    webRtcMode: config.webrtc?.mode || 'disable',
    portScanProtection: config.portScan?.enabled === false ? 'off' : 'on'
  });
}
ipcMain.handle('environment:duplicate', (_event, id) => duplicateEnvironment(id));

function directoryByteSize(target) {
  let total = 0;
  let entries = [];
  try { entries = fs.readdirSync(target, { withFileTypes: true }); } catch { return 0; }
  for (const entry of entries) {
    const item = path.join(target, entry.name);
    try {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) total += directoryByteSize(item);
      else if (entry.isFile()) total += fs.statSync(item).size;
    } catch {}
  }
  return total;
}
const environmentCacheNames = new Set(['cache', 'code cache', 'gpucache', 'shadercache', 'grshadercache', 'dawncache', 'dawngraphitecache', 'dawnwebgpucache', 'gpupersistentcache', 'mediacache']);
function environmentCacheTargets(profilePath) {
  const targets = [];
  const visit = (folder, userDataRoot = false) => {
    let entries = [];
    try {
      if (fs.lstatSync(folder).isSymbolicLink()) return;
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const item = path.join(folder, entry.name);
      if (environmentCacheNames.has(entry.name.toLowerCase())) targets.push(item);
      // Only Chromium-owned cache locations. Never descend into site storage,
      // Service Worker, extensions or arbitrary folders named "Cache".
      else if (userDataRoot && /^(Default|Profile \d+|Environment-[a-z0-9]+)$/i.test(entry.name)) visit(item);
    }
  };
  visit(path.join(profilePath, 'profile'), true);
  return [...new Set(targets)];
}
async function clearEnvironmentCache(id) {
  let row = await ensureEnvironmentConfigAvailable(id);
  ensureEnvironmentWriteAccess(row);
  if (row.status === 'running' || row.automationPort || launchingEnvironmentIds.has(String(id))) {
    throw new Error('请先关闭环境后再清理缓存。');
  }
  row = readEnvironments().find(item => String(item.id) === String(id)) || row;
  const resolvedRoot = path.resolve(generatedRoot);
  const resolvedProfile = path.resolve(row.profilePath);
  if (path.dirname(resolvedProfile) !== resolvedRoot) throw new Error('环境目录不在允许清理的范围内。');
  const targets = environmentCacheTargets(resolvedProfile);
  let clearedBytes = 0;
  for (const target of [...new Set(targets)]) {
    clearedBytes += directoryByteSize(target);
    fs.rmSync(target, { recursive: true, force: true });
  }
  appLog('info', 'environment.cache-cleared', { environmentId: String(id), directories: targets.length, clearedBytes });
  return { directories: targets.length, clearedBytes };
}
ipcMain.handle('environment:clear-cache', (_event, id) => clearEnvironmentCache(id));

function softwareCacheTargets() {
  return softwareStorageSettings.cacheTargets();
}
function localEnvironmentCacheState(row) {
  const busy = row.status === 'running' || row.automationPort || launchingEnvironmentIds.has(String(row.id));
  const targets = row.profilePath ? environmentCacheTargets(path.resolve(row.profilePath)) : [];
  return { busy: Boolean(busy), targets, bytes: targets.reduce((sum, target) => sum + directoryByteSize(target), 0) };
}
function clearLocalEnvironmentCache(row) {
  ensureEnvironmentWriteAccess(row);
  const current = localEnvironmentCacheState(row);
  if (current.busy) return { skipped: true, clearedBytes: 0, failures: [] };
  const root = fs.realpathSync.native(generatedRoot);
  const profile = fs.realpathSync.native(row.profilePath);
  if (path.dirname(profile).toLowerCase() !== root.toLowerCase()) throw new Error('环境目录不在允许清理的范围内。');
  let clearedBytes = 0;
  const failures = [];
  for (const target of current.targets) {
    try {
      const physical = fs.realpathSync.native(target);
      const relative = path.relative(profile, physical);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('缓存目录超出环境目录范围。');
      const before = directoryByteSize(target);
      try { fs.rmSync(target, { recursive: true, force: true }); }
      finally { clearedBytes += Math.max(0, before - directoryByteSize(target)); }
    } catch (error) { failures.push(String(error.message || error)); }
  }
  return { skipped: current.bytes === 0, clearedBytes, failures };
}
function autoCleanEnvironmentCache(id, exitedPid = 0) {
  const key = String(id);
  if (environmentAutoCacheTasks.has(key)) return environmentAutoCacheTasks.get(key);
  const task = Promise.resolve().then(async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const row = readEnvironments().find(item => String(item.id) === key);
      if (!row?.profilePath || row.status !== 'stopped' || row.automationPort || launchingEnvironmentIds.has(key)) return;
      const userDataDir = path.join(row.profilePath, 'profile');
      // A closed window/CDP port is insufficient: GPU/network children may
      // still be flushing files. A failed process query must leave caches alone.
      const processes = await windowsProcesses();
      if (processes.some(item => !item.commandLine)) throw new Error('无法确认浏览器进程归属，已保留缓存。');
      const owned = profileProcesses(exitedPid
        ? [...processes, { pid: exitedPid, commandLine: `chrome.exe --user-data-dir="${userDataDir}"` }]
        : processes, userDataDir);
      const active = owned.filter(item => processes.includes(item));
      if (active.length) {
        if (attempt === 5) throw new Error('浏览器子进程尚未退出，已保留缓存。');
        await delay(150);
        continue;
      }
      // Re-read after asynchronous process discovery. Clearing is synchronous
      // so a new launch cannot start between this check and deleting caches.
      const current = readEnvironments().find(item => String(item.id) === key);
      if (!current || current.profilePath !== row.profilePath || current.status !== 'stopped' || current.automationPort || launchingEnvironmentIds.has(key)) return;
      const result = clearLocalEnvironmentCache(current);
      appLog(result.failures.length ? 'warn' : 'info', 'environment.cache-auto-cleared', { environmentId: key, ...result });
      return result;
    }
  }).catch(error => {
    appLog('warn', 'environment.cache-auto-cleanup-skipped', { environmentId: key, error });
  }).finally(() => environmentAutoCacheTasks.delete(key));
  environmentAutoCacheTasks.set(key, task);
  return task;
}
function softwareStorageLocations() {
  return require('./software-storage').resolveStorageLocations({
    ...softwareStorageSettings.locations(),
    ...storageRoot.locations(),
    installationDirectory: app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname,
    environmentDirectory: generatedRoot,
    kernelDirectory: kernelCacheRoot()
  });
}
function softwareStorageSummary() {
  const rows = readEnvironments();
  let environmentCacheBytes = 0;
  let cleanableEnvironments = 0;
  let runningEnvironments = 0;
  for (const row of rows) {
    const { bytes, busy } = localEnvironmentCacheState(row);
    environmentCacheBytes += bytes;
    if (busy) runningEnvironments += 1;
    if (busy || bytes === 0) continue;
    try {
      ensureEnvironmentWriteAccess(row);
      cleanableEnvironments += 1;
    } catch {}
  }
  const appTargets = softwareCacheTargets();
  return {
    environmentCacheBytes,
    appCacheBytes: appTargets.reduce((sum, target) => sum + directoryByteSize(target), 0),
    cleanableEnvironments,
    stoppedEnvironments: rows.length - runningEnvironments,
    runningEnvironments
  };
}
async function clearSoftwareCache() {
  let clearedBytes = 0;
  await session.defaultSession.clearCache();
  for (const target of softwareCacheTargets()) {
    clearedBytes += directoryByteSize(target);
    try { fs.rmSync(target, { recursive: true, force: true }); } catch {}
  }
  appLog('info', 'software.cache-cleared', { clearedBytes });
  return { clearedBytes };
}
let environmentCacheCleanupTask = null;
function clearAllEnvironmentCaches() {
  if (environmentCacheCleanupTask) return environmentCacheCleanupTask;
  environmentCacheCleanupTask = clearLocalEnvironmentCaches().finally(() => { environmentCacheCleanupTask = null; });
  return environmentCacheCleanupTask;
}
async function clearLocalEnvironmentCaches() {
  const rows = readEnvironments();
  // Check for surviving browser processes before touching their profile caches.
  if (process.platform === 'win32') {
    runningEnvironmentProcessSnapshot.invalidate();
    await runningEnvironmentProcessSnapshot.get();
  }
  const running = await discoverRunningEnvironmentPorts(rows);
  const result = { total: 0, succeeded: 0, failed: 0, skipped: 0, clearedBytes: 0, failures: [] };
  const seen = new Set();
  for (const row of rows) {
    const state = localEnvironmentCacheState(row);
    if (state.busy || running.has(String(row.id)) || !state.bytes) { result.skipped += 1; continue; }
    try { ensureEnvironmentWriteAccess(row); } catch { result.skipped += 1; continue; }
    const key = path.resolve(row.profilePath).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.total += 1;
    try {
      const cleaned = clearLocalEnvironmentCache(row);
      result.clearedBytes += cleaned.clearedBytes;
      if (cleaned.failures.length) throw new Error(cleaned.failures[0]);
      if (cleaned.skipped) result.skipped += 1;
      else result.succeeded += 1;
    } catch (error) {
      result.failed += 1;
      result.failures.push({ id: String(row.id), message: String(error.message || error) });
    }
  }
  appLog('info', 'environment.local-cache-cleared', result);
  return result;
}
ipcMain.handle('software:ip-location-key', async (_event, value) => {
  await ipLocationKeys.save(value);
  return ipLocationKeys.has();
});
ipcMain.handle('software:preferences', () => readSoftwareSettings());
ipcMain.handle('software:storage-locations', () => softwareStorageLocations());
ipcMain.handle('software:choose-root-directory', async () => {
  const options = { title: '选择存储主目录的存放位置', defaultPath: path.dirname(storageRoot.locations().configuredRootDirectory), properties: ['openDirectory', 'createDirectory'] };
  const picked = await dialog.showOpenDialog(mainWindow, options);
  if (picked.canceled || !picked.filePaths[0]) return null;
  storageRoot.choose(picked.filePaths[0]);
  return softwareStorageLocations();
});
ipcMain.handle('software:cancel-root-directory', () => {
  storageRoot.cancel();
  return softwareStorageLocations();
});
ipcMain.handle('software:open-storage-directory', async (_event, key) => {
  const locations = softwareStorageLocations();
  if (!['rootDirectory', 'installationDirectory', 'dataDirectory', 'cacheDirectory', 'environmentDirectory', 'kernelDirectory'].includes(key)) throw new Error('未知存储位置。');
  const directory = locations[key];
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) throw new Error('该目录尚未创建或不可用。');
  const error = await shell.openPath(directory);
  if (error) throw new Error(error);
});
ipcMain.handle('software:save-preferences', (_event, input) => saveSoftwareSettings(input));
ipcMain.handle('software:storage-summary', () => softwareStorageSummary());
ipcMain.handle('software:clear-cache', () => clearSoftwareCache());
ipcMain.handle('software:clear-environment-caches', () => clearAllEnvironmentCaches());

async function removeEnvironment(id) {
  const rows = readEnvironments();
  const row = rows.find(x => x.id === id);
  if (!row) throw new Error('环境不存在。');
  ensureEnvironmentWriteAccess(row, true);

  if (row.status === 'running' || row.automationPort) await closeEnvironment(id);
  environmentStorage.local(`/environments/${encodeURIComponent(id)}`, { method: 'DELETE' });
  writeEnvironments(readEnvironments().filter(item => item.id !== id));
  return true;
}
ipcMain.handle('environment:remove', (_event, id) => removeEnvironment(id));
ipcMain.handle('environment:remove-many', async (_event, ids) => {
  const targets = [...new Set(Array.isArray(ids) ? ids : [])];
  for (const id of targets) await removeEnvironment(id);
  return { deleted: targets.length, deletedProfiles: 0 };
});
ipcMain.handle('environment:update-proxy', async (_event, input) => {
  let row = await ensureEnvironmentConfigAvailable(input.id);
  let rows = readEnvironments();
  row = rows.find(x => x.id === input.id) || row;
  if (!row) throw new Error('环境不存在。');
  ensureEnvironmentWriteAccess(row);
  if (row.status === 'running' || row.automationPort) {
    await closeEnvironment(row.id);
    rows = readEnvironments();
    row = rows.find(x => x.id === input.id);
  }
  const config = readJsonFile(row.configPath);
  if (input.type === 'none') {
    config.proxy = { enabled: false };
    row.proxyHost = '直连';
    row.exitIp = '';
    row.proxyId = '';
    row.proxyType = 'none';
    row.proxyUsername = '';
    row.proxyPassword = '';
  } else {
    if (!input.host || !input.port) throw new Error('请输入代理主机和端口。');
    config.proxy = {
      enabled: true,
      libraryId: input.proxyLibraryId || '',
      scheme: input.type === 'socks5' ? 'socks5' : 'http',
      host: input.host,
      port: Number(input.port),
      username: input.username || '',
      password: input.password || '',
      killSwitch: true,
      probeUrl: ipLocationEndpoint,
      probeTimeoutMs: 15000
    };
    row.proxyHost = `${input.host}:${Number(input.port)}`;
    row.proxyId = input.proxyLibraryId || '';
    row.proxyType = input.type;
    row.proxyUsername = input.username || '';
    row.proxyPassword = input.password || '';
    // Saving does not probe the proxy. Only persist fresh metadata produced by
    // an explicit check in the editor; otherwise discard the previous result.
    Object.assign(row, input.checkResultValid ? {
      exitIp: input.exitIp || '',
      country: input.country || '',
      city: input.city || '',
      proxyTimezone: input.timezone || '',
      proxyCity: input.city || '',
      proxyRegion: input.region || '',
      proxyLatitude: input.latitude ?? '',
      proxyLongitude: input.longitude ?? '',
      proxyCheckStatus: 'active'
    } : {
      exitIp: '', country: '', city: '', proxyTimezone: '', proxyCity: '',
      proxyRegion: '', proxyLatitude: '', proxyLongitude: '',
      proxyCheckStatus: 'unchecked'
    });
    if (input.checkResultValid && input.timezone && !/^[+-]/.test(input.timezone) && config.timezoneMode !== 'manual' && row.timezoneMode !== 'manual') {
      config.timezone = input.timezone;
      config.timezoneMode = 'auto';
      row.timezoneMode = 'auto';
    }
    if (input.checkResultValid && /^[A-Za-z]{2}$/.test(String(input.country || '').trim()) && shouldAutofillLocale(config, row)) {
      const language = localeForCountry(input.country);
      config.locale = { language, acceptLanguage: `${language},${language.split('-')[0]}` };
      config.localeMode = 'auto';
      row.localeMode = 'auto';
      row.locale = language;
    }
    if (input.checkResultValid && input.latitude !== '' && input.latitude != null && input.longitude !== '' && input.longitude != null) {
      config.geolocation = {
        ...(config.geolocation || {}), enabled: true,
        latitude: Number(input.latitude), longitude: Number(input.longitude), accuracy: 40
      };
    }
  }
  normalizeFingerprintConfig(config);
  config.voices = voicesForProfile(config.locale?.language || row.locale || 'en-US', config.seed);
  writeJsonFile(row.configPath, config);
  writeEnvironments(rows);
  await saveLocalEnvironment(row.id);
  return row;
});
ipcMain.handle('environment:get-proxy', async (_event, id) => {
  const row = await ensureEnvironmentConfigAvailable(id);
  const proxy = readJsonFile(row.configPath).proxy || {};
  if (!proxy.enabled) return { type: 'none', host: '', port: 0, username: '', password: '' };
  return {
    type: proxy.scheme || 'http',
    host: proxy.host || '',
    port: Number(proxy.port) || 0,
    username: proxy.username || '',
    password: proxy.password || '',
    proxyLibraryId: proxy.libraryId || row.proxyId || '',
    timezone: row.proxyTimezone || '', city: row.proxyCity || '', region: row.proxyRegion || '',
    latitude: row.proxyLatitude ?? '', longitude: row.proxyLongitude ?? ''
  };
});

