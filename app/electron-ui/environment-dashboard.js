'use strict';
const { CdpSession } = require('./cdp-session');
const chatgptIcon = 'data:image/x-icon;base64,' + require('node:fs').readFileSync(require('node:path').join(__dirname, 'assets/platform-chatgpt.ico')).toString('base64');
const watchers = new Map();
const isDashboard = value => {
  try { const url = new URL(value); return url.protocol === 'chrome-untrusted:' && url.hostname === 'environment'; }
  catch { return false; }
};
function safeAccountUrl(value) {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return ['https:', 'http:'].includes(url.protocol) && url.hostname && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}
function safeAccountIcon(value) {
  const icon = String(value || '').trim();
  // Reuse the manager's saved image; the dashboard never fetches external icons.
  return icon.length <= 400000 && /^data:image\/(?:png|jpe?g|gif|webp|avif|x-icon|vnd\.microsoft\.icon|svg\+xml)(?:;base64)?,/i.test(icon) ? icon : '';
}
async function dashboardPayload(row, now = Date.now()) {
  const { generateTotp } = await import('./renderer/src/totp.mjs');
  const { builtInAccountIcon } = await import('./renderer/src/account-icons.mjs');
  const source = Array.isArray(row.accounts) && row.accounts.length ? row.accounts : [row];
  const accounts = await Promise.all(source.filter(a => a.accountName || a.platformName || a.accountUrl || a.accountUsername || a.accountTotpSecret).map(async (a, index) => {
    let totp = null, totpError = false;
    if (a.accountTotpSecret) {
      try { totp = await generateTotp(a.accountTotpSecret, now); } catch { totpError = true; }
    }
    const url = safeAccountUrl(String(a.accountUrl || ''));
    return { id: String(a.id || index), name: String(a.accountName || a.platformName || a.accountPlatform || (url ? new URL(url).hostname : '平台账号')),
      platform: String(a.platformName || a.accountPlatform || (url ? new URL(url).hostname : '未设置')),
      username: String(a.accountUsername || ''), url, icon: safeAccountIcon(a.accountIcon) || builtInAccountIcon(url, chatgptIcon), totp, totpError };
  }));
  return { id: String(row.environmentId || row.shortId || String(row.id || '').slice(0, 8)), name: String(row.name || '未命名环境'),
    number: String(row.number || ''), tags: Array.isArray(row.tags) ? row.tags.map(String) : [],
    proxyType: String(row.proxyType || 'none'),
    network: { ip: row.exitIp || '', country: row.country || '', region: row.proxyRegion || '', city: row.proxyCity || row.city || '', latitude: row.proxyLatitude ?? '', longitude: row.proxyLongitude ?? '' },
    group: String(row.groupName || row.group || '未分组'), note: String(row.notes || row.note || row.remark || ''), accounts };
}
function dashboardExpression(payload) {
  // Guard again in the renderer: a target may navigate between discovery and evaluation.
  return `(() => { if (location.protocol !== 'chrome-untrusted:' || location.hostname !== 'environment' || typeof window.updateEnvironmentDashboard !== 'function') return false; window.updateEnvironmentDashboard(${JSON.stringify(payload)}); return true; })()`;
}
function stopEnvironmentDashboard(id) {
  const watcher = watchers.get(String(id));
  if (!watcher) return;
  watcher.stopped = true; clearTimeout(watcher.timer);
  for (const session of watcher.sessions.values()) session.close();
  watchers.delete(String(id));
}
function startEnvironmentDashboard(row, getRow) {
  const id = String(row.id || ''), port = Number(row.automationPort);
  if (!id || !port || watchers.has(id)) return;
  const state = { stopped: false, sessions: new Map(), failures: 0, targets: [], nextDiscovery: 0 };
  watchers.set(id, state);
  async function tick() {
    try {
      if (Date.now() >= state.nextDiscovery) {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
        if (!response.ok) throw new Error('Dashboard discovery failed');
        // The chrome:// host is script-free. Deliver directly to its isolated
        // chrome-untrusted:// frame; legacy standalone dashboards still work.
        state.targets = (await response.json()).filter(t => ['page', 'iframe'].includes(t.type) && isDashboard(t.url) && t.webSocketDebuggerUrl);
        state.nextDiscovery = Date.now() + 3000;
        const urls = new Set(state.targets.map(t => t.webSocketDebuggerUrl));
        for (const [url, session] of state.sessions) if (!urls.has(url)) { session.close(); state.sessions.delete(url); }
      }
      if (state.stopped) return;
      if (state.targets.length) {
        const payload = await dashboardPayload(getRow() || row);
        if (state.stopped) return;
        for (const target of state.targets) {
          const url = target.webSocketDebuggerUrl;
          let session = state.sessions.get(url);
          if (!session) { session = new CdpSession(url); state.sessions.set(url, session); }
          try { await session.command('Runtime.evaluate', { expression: dashboardExpression(payload), returnByValue: true }); }
          catch { session.close(); state.sessions.delete(url); state.nextDiscovery = 0; }
        }
      }
      state.failures = 0;
    } catch { if (++state.failures >= 5) { stopEnvironmentDashboard(id); return; } }
    if (!state.stopped) { state.timer = setTimeout(tick, 1000); state.timer.unref?.(); }
  }
  void tick();
}
module.exports = { dashboardPayload, dashboardExpression, isDashboard, safeAccountUrl, startEnvironmentDashboard, stopEnvironmentDashboard };
