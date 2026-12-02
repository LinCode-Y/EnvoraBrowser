'use strict';

const { createHash } = require('node:crypto');
const { parse } = require('tldts');
const { CdpSession } = require('./cdp-session');
const watchers = new Map();
const legacyDomains = { amazon: 'amazon.com', google: 'accounts.google.com', facebook: 'facebook.com', instagram: 'instagram.com', tiktok: 'tiktok.com', x: 'x.com', ebay: 'ebay.com', walmart: 'walmart.com' };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function accountUrl(value) {
  const text = String(value || '').trim();
  if (!text || (/^[a-z][a-z\d+.-]*:/i.test(text) && !/^https?:\/\//i.test(text))) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname) return null;
    return url;
  } catch { return null; }
}

function environmentAccounts(row) {
  return (Array.isArray(row.accounts) && row.accounts.length ? row.accounts : [row]).map(account => ({
    url: accountUrl(account.accountUrl || legacyDomains[account.accountPlatform]),
    username: String(account.accountUsername || ''), password: String(account.accountPassword || ''),
    secret: String(account.accountTotpSecret || '')
  })).filter(account => account.url).map(account => ({ ...account, url: account.url.origin + '/' }));
}

// TOTP matching is deliberately narrower than native password suggestions:
// cross-host codes only on HTTPS, with public AND private suffix boundaries.
function sameTotpSite(saved, current) {
  const a = accountUrl(saved), b = accountUrl(current);
  if (!a || !b || a.protocol !== b.protocol || a.port !== b.port) return false;
  if (a.origin === b.origin) return true;
  if (a.protocol !== 'https:') return false;
  const isGoogle = host => host === 'google.com' || host.endsWith('.google.com');
  if (isGoogle(a.hostname) || isGoogle(b.hostname)) {
    const allowed = host => ['accounts.google.com', 'myaccount.google.com'].some(domain => host === domain || host.endsWith(`.${domain}`));
    return allowed(a.hostname) && allowed(b.hostname);
  }
  const left = parse(a.hostname, { allowPrivateDomains: true });
  const right = parse(b.hostname, { allowPrivateDomains: true });
  return Boolean(left.domain && (left.isIcann || left.isPrivate) && left.domain === right.domain);
}

function passwordRecords(accounts) {
  const groups = new Map();
  for (const account of accounts.filter(a => a.password)) {
    const key = JSON.stringify([account.url, account.username]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(account);
  }
  const records = [], conflicts = [];
  for (const group of groups.values()) {
    if (new Set(group.map(a => a.password)).size !== 1) { conflicts.push(records.length + conflicts.length); continue; }
    const { url, username, password } = group[0];
    records.push({ url, username, password });
  }
  return { records, conflicts };
}

// Runs ONLY inside our temporary, hidden chrome://password-manager page.
// Chromium handles encryption and profile storage; no SQL or plaintext files.
async function importPasswords(records) {
  if (location.origin !== 'chrome://password-manager' || !chrome.passwordsPrivate) throw new Error('Password manager unavailable');
  const api = chrome.passwordsPrivate;
  const result = { added: 0, updated: 0, conflicts: 0, failed: 0 };
  const matches = (entry, record) => !entry.isPasskey && entry.username === record.username &&
    entry.affiliatedDomains.some(domain => domain.signonRealm === record.url);
  for (const record of records) {
    try {
      const entries = (await api.getSavedPasswordList()).filter(entry => matches(entry, record));
      if (entries.length) {
        // Editing a grouped credential can change other sites or a Google
        // account store too. Never broaden a profile-local write that way.
        if (entries.length !== 1 || entries[0].storedIn !== 'DEVICE' ||
            entries[0].affiliatedDomains.some(domain => domain.signonRealm !== record.url)) {
          result.conflicts++; continue;
        }
        await api.changeCredential({ ...entries[0], password: record.password });
        result.updated++;
      } else {
        await api.addPassword({ ...record, note: '', useAccountStore: false });
        // addPassword acknowledges the queued write. Wait for the store's
        // observer before closing the temporary WebUI and reporting success.
        let saved = false;
        for (let n = 0; n < 40; n++) {
          if ((await api.getSavedPasswordList()).some(entry => matches(entry, record) && entry.storedIn === 'DEVICE')) { saved = true; break; }
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        if (!saved) throw new Error('Password write not observed');
        result.added++;
      }
    } catch { result.failed++; }
  }
  return result;
}

async function syncEnvironmentPasswords(port, accounts, state = {}) {
  const { records, conflicts } = passwordRecords(accounts);
  if (!records.length) return { added: 0, updated: 0, conflicts: conflicts.length, failed: 0 };
  let browser, page, targetId;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) });
    const version = await response.json();
    if (state.stopped) throw new Error('Credential sync stopped');
    browser = new CdpSession(version.webSocketDebuggerUrl, { timeoutMs: 15000 });
    state.browser = browser;
    ({ targetId } = await browser.command('Target.createTarget', { url: 'chrome://password-manager/passwords', hidden: true }));
    page = new CdpSession(`ws://127.0.0.1:${port}/devtools/page/${targetId}`, { timeoutMs: Math.max(15000, records.length * 2500) });
    state.page = page;
    let ready = false;
    for (let n = 0; n < 50 && !state.stopped; n++) {
      try {
        const result = await page.command('Runtime.evaluate', { expression: "location.origin === 'chrome://password-manager' && !!globalThis.chrome?.passwordsPrivate", returnByValue: true });
        if (result.result?.value) { ready = true; break; }
      } catch { /* Navigation may replace the initial context. */ }
      await pause(100);
    }
    if (!ready || state.stopped) throw new Error('Password manager unavailable');
    const reply = await page.command('Runtime.evaluate', {
      expression: `(${importPasswords.toString()})(${JSON.stringify(records)})`, awaitPromise: true, returnByValue: true
    });
    if (reply.exceptionDetails || !reply.result?.value) throw new Error('Password sync failed');
    return { ...reply.result.value, conflicts: reply.result.value.conflicts + conflicts.length };
  } finally {
    if (targetId) await browser?.command('Target.closeTarget', { targetId }).catch(() => {});
    page?.close(); browser?.close();
    state.page = null; state.browser = null;
  }
}

// No passwords or TOTP seed ever enter website JavaScript. Only a short-lived
// code is delivered, after a host check, and checked again before touching DOM.
function fillTotp({ origin, code, expiresAt }) {
  if (location.origin !== origin || window.top !== window || Date.now() + 5000 >= expiresAt) return 0;
  const key = '__envoraTotpFieldsV1';
  let state = window[key];
  if (!state) {
    state = { touched: new WeakSet(), filled: new WeakSet() };
    Object.defineProperty(window, key, { value: state });
    state.listener = event => {
      if (event.isTrusted) state.touched.add(event.composedPath()[0]);
    };
  }
  // document.open() can clear listeners without replacing the Window.
  document.removeEventListener('input', state.listener, true);
  document.addEventListener('input', state.listener, true);
  const roots = [document], inputs = [];
  for (const root of roots) {
    inputs.push(...root.querySelectorAll('input'));
    for (const el of root.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  }
  const visible = el => {
    if (el.disabled || el.readOnly || !['text', 'tel', 'number', 'password'].includes(el.type) || !el.getClientRects().length) return false;
    for (let node = el; node; node = node.parentElement || node.getRootNode()?.host) {
      const style = getComputedStyle(node);
      if (style.visibility !== 'visible' || style.display === 'none' || Number(style.opacity) === 0) return false;
    }
    return true;
  };
  const semantic = el => [el.name, el.id, el.autocomplete, el.placeholder, el.getAttribute('aria-label'), ...Array.from(el.labels || [], label => label.textContent)].join(' ');
  const excluded = /captcha|recaptcha|hcaptcha|sms|e-?mail|phone|短信|邮件|邮箱|图形|图片|手机/i;
  const isOtp = el => !excluded.test(semantic(el)) && !/current-password|new-password/.test(el.autocomplete) &&
    (el.autocomplete.split(/\s+/).includes('one-time-code') || /(?:^|[^a-z])(?:totp|otp|2fa)(?:[^a-z]|$)|(?:totp|otp)(?:code|input|token)|authenticator|two.?factor|动态码|动态验证码|身份验证|验证器/i.test(semantic(el)));
  const eligible = inputs.filter(visible);
  const seeds = eligible.filter(isOtp);
  const groups = [];
  for (const seed of seeds) {
    const scope = seed.form || seed.parentElement;
    if (!scope) continue;
    if (scope.tagName === 'FORM' && new URL(scope.action || location.href, location.href).origin !== origin) continue;
    // Explicit delivery context means this is an SMS/email challenge, not TOTP.
    if (/sent.{0,40}(email|phone|sms)|短信|发送.{0,20}(邮箱|邮件|手机)|图形验证码|图片验证码/i.test(scope.innerText || '')) continue;
    let fields = [seed];
    if (seed.maxLength === 1) {
      fields = eligible.filter(el => el.maxLength === 1 && (el.form || el.parentElement) === scope &&
        !excluded.test(semantic(el)) && (isOtp(el) || ['numeric', 'decimal'].includes(el.inputMode) || el.type === 'tel'));
      if (fields.length !== code.length) continue;
    } else if (seed.maxLength > 0 && seed.maxLength < code.length) continue;
    if (!groups.some(group => group[0] === fields[0])) groups.push(fields);
  }
  if (groups.length !== 1) return 0;
  const fields = groups[0];
  if (fields.some(el => el.value || state.touched.has(el) || state.filled.has(el))) return 0;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  fields.forEach((el, index) => {
    state.filled.add(el);
    setter.call(el, fields.length === 1 ? code : code[index]);
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return fields.length;
}

function totpExpression(origin, code) {
  return `(${fillTotp.toString()})(${JSON.stringify({ origin, ...code })})`;
}

function stopEnvironmentCredentials(id) {
  const state = watchers.get(String(id));
  if (!state) return;
  state.stopped = true;
  clearTimeout(state.timer);
  state.page?.close(); state.browser?.close();
  for (const session of state.sessions.values()) session.close();
  watchers.delete(String(id));
}

function startEnvironmentCredentials(row, getRow, onStatus = () => {}) {
  const id = String(row.id || ''), port = Number(row.automationPort);
  if (!id || !port) return Promise.resolve();
  const existing = watchers.get(id);
  if (existing?.port === port) return existing.ready;
  stopEnvironmentCredentials(id);
  const state = { port, stopped: false, sessions: new Map(), revision: '', retryAt: 0, failures: 0, initial: true };
  watchers.set(id, state);
  async function tick() {
    try {
      const current = state.initial ? row : getRow();
      state.initial = false;
      if (!current || Number(current.automationPort) !== port) { stopEnvironmentCredentials(id); return; }
      const accounts = environmentAccounts(current);
      // Hash is memory-only, never persisted or logged.
      const revision = createHash('sha256').update(JSON.stringify(accounts.map(({ secret, ...account }) => account))).digest('hex');
      if (revision !== state.revision && Date.now() >= state.retryAt) {
        try {
          const result = await syncEnvironmentPasswords(port, accounts, state);
          if (state.stopped) return;
          onStatus(result);
          if (!result.failed) state.revision = revision;
        } catch { if (!state.stopped) onStatus({ failed: 1, added: 0, updated: 0, conflicts: 0 }); }
        state.retryAt = Date.now() + 15000;
      }
      if (state.stopped) return;
      const withTotp = accounts.filter(account => account.secret);
      if (withTotp.length) {
        const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
        const targets = (await response.json()).filter(target => target.type === 'page' && accountUrl(target.url) && target.webSocketDebuggerUrl);
        const live = new Set(targets.map(target => target.webSocketDebuggerUrl));
        for (const [url, session] of state.sessions) if (!live.has(url)) { session.close(); state.sessions.delete(url); }
        const { generateTotp } = await import('./renderer/src/totp.mjs');
        for (const target of targets) {
          // Ambiguous accounts require manual choice; never pick accounts[0].
          const candidates = accounts.filter(account => sameTotpSite(account.url, target.url));
          const identities = new Set(candidates.map(account => JSON.stringify([account.username, account.secret])));
          if (identities.size !== 1 || !candidates[0]?.secret) continue;
          let code;
          try { code = await generateTotp(candidates[0].secret); } catch { continue; }
          if (Date.now() + 5000 >= code.expiresAt || state.stopped) continue;
          const url = target.webSocketDebuggerUrl;
          let session = state.sessions.get(url);
          if (!session) { session = new CdpSession(url); state.sessions.set(url, session); }
          try { await session.command('Runtime.evaluate', { expression: totpExpression(new URL(target.url).origin, code), returnByValue: true }); }
          catch { session.close(); state.sessions.delete(url); }
        }
      } else {
        for (const session of state.sessions.values()) session.close();
        state.sessions.clear();
      }
      state.failures = 0;
    } catch { if (++state.failures >= 5) { stopEnvironmentCredentials(id); return; } }
    if (!state.stopped) { state.timer = setTimeout(tick, 2000); state.timer.unref?.(); }
  }
  state.ready = tick();
  return state.ready;
}

module.exports = { accountUrl, environmentAccounts, sameTotpSite, passwordRecords, importPasswords, syncEnvironmentPasswords,
  fillTotp, totpExpression, startEnvironmentCredentials, stopEnvironmentCredentials };
