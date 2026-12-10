'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const RETRY_INTERVAL = 15 * 60 * 1000;
const MAX_NOTES_LENGTH = 32 * 1024;

function releaseSummary(info = {}) {
  if (!info || typeof info !== 'object') info = {};
  const notes = Array.isArray(info.releaseNotes)
    ? info.releaseNotes.map(item => `${item.version || ''}\n${item.note || ''}`).join('\n\n')
    : String(info.releaseNotes || '');
  return {
    version: String(info.version || '').slice(0, 128),
    releaseDate: String(info.releaseDate || '').slice(0, 128),
    // Render this as text, never as HTML. Limit untrusted feed content before IPC.
    releaseNotes: notes.slice(0, MAX_NOTES_LENGTH),
  };
}

function friendlyError(error, action) {
  const message = String(error?.message || error || '');
  const code = String(error?.code || '');
  if (/sha512|checksum|signature|ERR_UPDATER_INVALID_SIGNATURE/i.test(`${code} ${message}`)) {
    return '安装包校验失败，未安装任何更新。请重新下载。';
  }
  if (/latest\.ya?ml|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|ERR_UPDATER_LATEST_VERSION_NOT_FOUND|ERR_UPDATER_NO_PUBLISHED_VERSIONS/i.test(`${code} ${message}`)) {
    return '暂时无法获取更新信息，最新发行版可能尚未提供更新文件。请稍后重试。';
  }
  if (/ENOSPC|not enough space|disk.*full/i.test(`${code} ${message}`)) return '磁盘空间不足，请释放空间后重新下载。';
  if (/403|429|rate.limit/i.test(`${code} ${message}`)) return '更新服务暂时限制了请求，请稍后重试。';
  if (action === 'install') return '未能启动更新安装，请重启软件后再试。原有环境和数据未被清除。';
  if (/ERR_UPDATER_INVALID_VERSION|ERR_UPDATER_INVALID_UPDATE_INFO|ERR_UPDATER_NO_FILES_PROVIDED/i.test(`${code} ${message}`)) {
    return '更新信息暂时不可用，请稍后重试。';
  }
  return action === 'download'
    ? '下载失败，请检查网络连接后重试。'
    : '暂时无法检查更新，请检查网络连接后重试。';
}

function createAppUpdateService({
  updater,
  currentVersion,
  supported = true,
  preferencesPath,
  onState = () => {},
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  if (!updater && supported) throw new Error('缺少更新服务。');
  let preferences = {};
  try { preferences = JSON.parse(fs.readFileSync(preferencesPath, 'utf8')); } catch {}
  if (!preferences || typeof preferences !== 'object') preferences = {};
  const sameVersion = preferences.checkedVersion === currentVersion;
  const cached = sameVersion && ['available', 'not-available'].includes(preferences.lastResult?.status)
    ? preferences.lastResult : null;
  const savedCheckTime = Date.parse(preferences.lastCheckedAt || '');
  const state = {
    status: supported ? (cached?.status || 'idle') : 'unsupported',
    currentVersion: String(currentVersion),
    ...releaseSummary(cached?.info),
    progress: null,
    error: supported ? '' : '请使用安装版检查更新。',
    errorAction: '',
    autoCheck: preferences.autoCheck !== false,
    lastCheckedAt: sameVersion && Number.isFinite(savedCheckTime) && savedCheckTime <= now()
      ? new Date(savedCheckTime).toISOString() : '',
    supported: Boolean(supported),
    requiresRestart: false,
  };
  let lastResult = cached;
  let nextAutomaticAt = sameVersion && Number.isFinite(preferences.nextAutomaticAt)
    ? Math.min(preferences.nextAutomaticAt, now() + CHECK_INTERVAL) : 0;
  let started = false;
  let disposed = false;
  let timer = null;
  let checkPromise = null;
  let downloadPromise = null;
  let downloadToken = null;
  let downloadReady = false;
  let cancelRequested = false;
  let downloadedEvent = null;
  let verifiedDownload = false;
  let operation = '';
  let operationError = null;
  let failures = 0;

  function getState() {
    return { ...state, progress: state.progress ? { ...state.progress } : null };
  }

  function publish(patch) {
    Object.assign(state, patch);
    if (!disposed) onState(getState());
    return getState();
  }

  function persist(strict = false) {
    if (!preferencesPath) return;
    const temporary = `${preferencesPath}.${crypto.randomUUID()}.tmp`;
    try {
      fs.mkdirSync(path.dirname(preferencesPath), { recursive: true });
      fs.writeFileSync(temporary, JSON.stringify({
        autoCheck: state.autoCheck,
        checkedVersion: currentVersion,
        lastCheckedAt: state.lastCheckedAt,
        nextAutomaticAt,
        lastResult,
      }, null, 2), { flag: 'wx' });
      fs.renameSync(temporary, preferencesPath);
    } catch {
      if (strict) throw new Error('无法保存自动更新设置，请检查数据目录是否可写。');
    } finally {
      try { fs.unlinkSync(temporary); } catch {}
    }
  }

  function arm(delay) {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (!started || disposed || !supported || !state.autoCheck || ['downloaded', 'installing'].includes(state.status)) return;
    timer = setTimer(() => {
      timer = null;
      check({ manual: false }).catch(() => {});
    }, Math.max(1000, delay));
    timer?.unref?.();
  }

  function schedule() { arm(Math.max(1000, nextAutomaticAt - now())); }

  function fail(error, action) {
    verifiedDownload = false;
    if (action === 'install') state.requiresRestart = true;
    return publish({ status: 'error', error: friendlyError(error, action), errorAction: action, progress: null });
  }

  function onError(error) {
    if (disposed) return;
    if (operation === 'install' || state.status === 'installing') {
      fail(error, 'install');
    } else if (operation) {
      // electron-updater emits error and then rejects the same operation.
      operationError = error;
    }
  }

  function onProgress(progress) {
    if (disposed || operation !== 'download' || cancelRequested) return;
    const number = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
    publish({ progress: {
      percent: Math.min(100, number(progress.percent)),
      transferred: number(progress.transferred),
      total: number(progress.total),
      bytesPerSecond: number(progress.bytesPerSecond),
    } });
  }

  function onDownloaded(info) {
    if (!disposed && operation === 'download' && !cancelRequested) downloadedEvent = info;
  }

  if (updater) {
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    updater.disableWebInstaller = true;
    updater.on('error', onError);
    updater.on('download-progress', onProgress);
    updater.on('update-downloaded', onDownloaded);
  }

  async function check({ manual = true } = {}) {
    if (disposed || !supported || state.requiresRestart) return getState();
    if (downloadPromise || ['downloaded', 'installing'].includes(state.status)) return getState();
    if (checkPromise) return checkPromise;
    if (!manual && (!state.autoCheck || now() < nextAutomaticAt)) {
      schedule();
      return getState();
    }
    operation = 'check';
    operationError = null;
    downloadReady = false;
    downloadToken = null;
    publish({ status: 'checking', error: '', errorAction: '', progress: null });
    checkPromise = (async () => {
      await Promise.resolve();
      try {
        const result = await updater.checkForUpdates();
        if (disposed) return getState();
        if (operationError) throw operationError;
        if (!result?.updateInfo) throw new Error('更新服务未返回版本信息。');
        const available = result.isUpdateAvailable === true;
        const info = releaseSummary(result.updateInfo);
        // GitHub's stable channel normally excludes prereleases. Also reject a
        // prerelease version accidentally placed inside a stable release's feed.
        if (available && info.version.split('+')[0].includes('-')) {
          throw Object.assign(new Error('正式更新频道包含预发行版本。'), { code: 'ERR_UPDATER_INVALID_UPDATE_INFO' });
        }
        downloadToken = result.cancellationToken || null;
        downloadReady = available;
        failures = 0;
        nextAutomaticAt = now() + CHECK_INTERVAL;
        lastResult = { status: available ? 'available' : 'not-available', info };
        publish({ status: lastResult.status, ...info, error: '', errorAction: '', lastCheckedAt: new Date(now()).toISOString() });
      } catch (error) {
        if (disposed) return getState();
        failures += 1;
        nextAutomaticAt = now() + Math.min(CHECK_INTERVAL, RETRY_INTERVAL * 2 ** Math.min(failures - 1, 5));
        lastResult = null;
        state.lastCheckedAt = new Date(now()).toISOString();
        fail(error, 'check');
      } finally {
        checkPromise = null;
        operation = '';
        operationError = null;
        if (!disposed) { persist(); schedule(); }
      }
      return getState();
    })();
    return checkPromise;
  }

  async function download() {
    if (disposed || !supported || state.requiresRestart) return getState();
    if (downloadPromise) return downloadPromise;
    if (['downloaded', 'installing'].includes(state.status)) return getState();
    if (checkPromise) await checkPromise;
    // Restored metadata is presentation-only. Recheck to initialize the updater's
    // trusted feed and obtain a fresh cancellation token after a previous cancel.
    if (!downloadReady || !downloadToken || downloadToken.cancelled) await check({ manual: true });
    if (!downloadReady || state.status !== 'available' && !(state.status === 'error' && state.errorAction === 'download')) return getState();
    // Another caller may have started the same download while the check awaited.
    if (downloadPromise) return downloadPromise;
    operation = 'download';
    operationError = null;
    cancelRequested = false;
    downloadedEvent = null;
    verifiedDownload = false;
    publish({ status: 'downloading', error: '', errorAction: '', progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 } });
    downloadPromise = (async () => {
      await Promise.resolve();
      try {
        const files = await updater.downloadUpdate(downloadToken);
        if (disposed) return getState();
        if (cancelRequested) {
          downloadReady = false;
          publish({ status: 'available', progress: null, error: '', errorAction: '' });
        } else {
          if (operationError) throw operationError;
          if (!downloadedEvent || !Array.isArray(files) || !files.length) throw new Error('安装包未完成校验。');
          verifiedDownload = true;
          publish({ status: 'downloaded', ...releaseSummary(downloadedEvent), progress: { ...(state.progress || {}), percent: 100 }, error: '', errorAction: '' });
        }
      } catch (error) {
        if (disposed) return getState();
        if (cancelRequested) {
          downloadReady = false;
          publish({ status: 'available', progress: null, error: '', errorAction: '' });
        } else fail(error, 'download');
      } finally {
        downloadPromise = null;
        operation = '';
        operationError = null;
        if (!disposed) schedule();
      }
      return getState();
    })();
    return downloadPromise;
  }

  async function cancel() {
    if (downloadPromise && operation === 'download') {
      cancelRequested = true;
      downloadToken?.cancel();
      return downloadPromise;
    }
    return getState();
  }

  function install() {
    if (state.requiresRestart) throw new Error('请重新打开软件后再尝试安装更新。');
    if (disposed || !supported || !verifiedDownload || state.status !== 'downloaded') {
      throw new Error('请先完成新版下载，再重启安装。');
    }
    operation = 'install';
    publish({ status: 'installing', error: '', errorAction: '' });
    try { updater.quitAndInstall(true, true); } catch (error) { fail(error, 'install'); }
    return getState();
  }

  function setPreferences(input) {
    if (!input || typeof input.autoCheck !== 'boolean') throw new Error('自动更新设置无效。');
    const previous = state.autoCheck;
    state.autoCheck = input.autoCheck;
    try { persist(true); } catch (error) { state.autoCheck = previous; throw error; }
    publish({ autoCheck: input.autoCheck });
    arm(5000);
    return getState();
  }

  function start() {
    if (started || disposed) return;
    started = true;
    arm(5000);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (timer !== null) clearTimer(timer);
    timer = null;
    cancelRequested = true;
    downloadToken?.cancel();
    // Keep the error listener until pending promises settle: EventEmitter treats
    // an unhandled error as a crash, even while an HTTP request is being aborted.
    Promise.allSettled([checkPromise, downloadPromise]).then(() => {
      updater?.removeListener('error', onError);
      updater?.removeListener('download-progress', onProgress);
      updater?.removeListener('update-downloaded', onDownloaded);
    });
  }

  return { getState, check, download, cancel, install, setPreferences, start, dispose };
}

module.exports = { createAppUpdateService };
