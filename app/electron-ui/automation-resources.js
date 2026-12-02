'use strict';

const crypto = require('node:crypto');
const accountFields = ['platformName', 'accountName', 'accountUrl', 'accountUsername', 'accountPassword', 'accountTotpSecret', 'accountCookies'];
const proxyFields = ['name', 'type', 'host', 'port', 'username', 'password'];
function fail(status, message) { throw Object.assign(new Error(message), { status }); }
function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '请求内容必须是对象。');
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) fail(400, `不支持的字段：${key}`);
    if (key !== 'port' && typeof body[key] !== 'string') fail(400, `${key} 必须是字符串。`);
  }
  return { ...body };
}
function accountRows(row) {
  const source = row.accounts?.length ? row.accounts : accountFields.some(key => row[key]) ? [row] : [];
  return source.map((account, index) => {
    const values = Object.fromEntries(accountFields.map(key => [key, account[key] || '']));
    if (!values.accountUrl && account.accountPlatform) {
      const domains = { amazon: 'amazon.com', google: 'accounts.google.com', facebook: 'facebook.com', instagram: 'instagram.com', tiktok: 'tiktok.com', x: 'x.com', ebay: 'ebay.com', walmart: 'walmart.com' };
      values.accountUrl = domains[account.accountPlatform] ? `https://${domains[account.accountPlatform]}` : account.accountPlatform;
    }
    const id = account.id || `legacy-${crypto.createHash('sha256').update(JSON.stringify([row.id, index, values])).digest('hex').slice(0, 24)}`;
    return { ...values, id };
  });
}
function safeAccount(account) {
  const { accountPassword, accountTotpSecret, accountCookies, ...result } = account;
  return { ...result, hasPassword: Boolean(accountPassword), hasTotp: Boolean(accountTotpSecret), hasCookies: Boolean(accountCookies) };
}
function validateProxy(input) {
  if (!['number', 'string'].includes(typeof input.port)) fail(400, '代理端口必须是数字。');
  const result = { ...input, type: input.type || 'http', host: String(input.host || '').trim(), port: Number(input.port) };
  if (!['http', 'socks5'].includes(result.type)) fail(400, '代理类型必须是 http 或 socks5。');
  if (!result.host || /[\s/@?#]/.test(result.host)) fail(400, '请输入有效的代理主机，不包含协议或认证信息。');
  if (!Number.isInteger(result.port) || result.port < 1 || result.port > 65535) fail(400, '代理端口必须是 1 到 65535 的整数。');
  return result;
}

// Serialize resource requests so two account edits cannot overwrite each other.
function createResourceApi(deps) {
  let pending = Promise.resolve();
  async function dispatch({ method, pathname, body, url }) {
    const binding = pathname.match(/^\/api\/v1\/environments\/([^/]+)\/proxy$/);
    if (binding) {
      const batch = binding[1] === 'batch';
      if (!(batch ? ['POST'] : ['PATCH', 'DELETE']).includes(method)) fail(405, '请求方法不支持。');
      const proxyId = method === 'DELETE' ? '' : body?.proxyId;
      if (typeof proxyId !== 'string') fail(400, 'proxyId 必须为代理 ID 字符串，空字符串表示解除代理。');
      if (batch && (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 500 || body.ids.some(id => typeof id !== 'string' || !id.trim()))) fail(400, 'ids 必须包含 1 到 500 个环境 ID。');
      
      await deps.refreshProxies();
      if (proxyId && !deps.readProxies().some(proxy => proxy.id === proxyId)) fail(404, '代理不存在。');
      const ids = [...new Set((batch ? body.ids : [decodeURIComponent(binding[1])]).map(deps.resolveEnvironmentId))];
      // Validate the whole selection before applying a batch.
      for (const id of ids) {
        const row = await deps.loadEnvironment(id);
        deps.ensureEnvironmentWriteAccess(row);
        if (row.status === 'running' || row.automationPort) fail(409, '请先关闭所选环境再更换代理。');
      }
      const results = [];
      for (const id of ids) {
        try {
          await deps.bindProxy(id, proxyId);
          results.push({ id, success: true });
        } catch (error) {
          if (!batch) throw error;
          results.push({ id, success: false, message: String(error.message || error) });
        }
      }
      return batch ? { results, updated: results.filter(item => item.success).length, failed: results.filter(item => !item.success).length } : { id: ids[0], proxyId };
    }
    const accounts = pathname.match(/^\/api\/v1\/environments\/([^/]+)\/accounts(?:\/([^/]+))?$/);
    if (accounts) {
      const allowed = accounts[2] ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST'];
      if (!allowed.includes(method)) fail(405, '请求方法不支持。');
      const id = deps.resolveEnvironmentId(decodeURIComponent(accounts[1]));
      const row = await deps.loadEnvironment(id);
      const rows = accountRows(row);
      const accountId = accounts[2] && decodeURIComponent(accounts[2]);
      const index = accountId ? rows.findIndex(item => item.id === accountId) : -1;
      if (accountId && index < 0) fail(404, '账号不存在，请重新获取账号列表。');
      if (method === 'GET') return accountId ? safeAccount(rows[index]) : rows.map(safeAccount);
      deps.ensureEnvironmentWriteAccess(row);
      let result;
      if (method === 'DELETE') { rows.splice(index, 1); result = { deleted: 1 }; }
      else {
        const input = fields(body, accountFields);
        if (method === 'POST') {
          if (!accountFields.some(key => input[key]?.trim())) fail(400, '账号内容不能为空。');
          result = { ...Object.fromEntries(accountFields.map(key => [key, ''])), ...input, id: crypto.randomUUID() };
          rows.push(result);
        } else { result = { ...rows[index], ...input }; rows[index] = result; }
      }
      // Clear old single-account fields to prevent a deleted account reappearing.
      await deps.saveAccounts(id, { accounts: rows, ...Object.fromEntries(accountFields.map(key => [key, ''])), accountPlatform: '' });
      return method === 'DELETE' ? result : safeAccount(result);
    }
    const proxies = pathname.match(/^\/api\/v1\/proxies(?:\/([^/]+))?(?:\/(check))?$/);
    if (!proxies) fail(404, '接口不存在。');
    const proxyId = proxies[1] && decodeURIComponent(proxies[1]);
    const importing = proxyId === 'import' && !proxies[2];
    const allowed = importing || proxies[2] ? ['POST'] : proxyId ? ['GET', 'PATCH', 'DELETE'] : ['GET', 'POST'];
    if (!allowed.includes(method)) fail(405, '请求方法不支持。');
    await deps.refreshProxies();
    const rows = deps.readProxies();
    if (importing) {
      if (!body || Object.keys(body).some(key => key !== 'proxies') || !Array.isArray(body.proxies) || !body.proxies.length || body.proxies.length > 500) fail(400, 'proxies 必须包含 1 到 500 个代理。');
      const inputs = body.proxies.map(item => validateProxy(fields(item, proxyFields)));
      return deps.importProxies(inputs);
    }
    const proxy = proxyId && rows.find(item => item.id === proxyId);
    if (proxyId && !proxy) fail(404, '代理不存在。');
    if (proxies[2]) return deps.checkProxy(proxy);
    if (method === 'GET') {
      if (proxy) return proxy;
      const keyword = (url.searchParams.get('q') || '').trim().toLowerCase();
      const filtered = rows.filter(item => !keyword || [item.name, item.host, item.country].some(value => String(value || '').toLowerCase().includes(keyword)));
      if (!url.searchParams.has('page') && !url.searchParams.has('pageSize')) return filtered;
      const page = Number(url.searchParams.get('page') || 1), pageSize = Number(url.searchParams.get('pageSize') || 50);
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500) fail(400, 'page 必须为正整数，pageSize 必须为 1 到 500。');
      return { items: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize };
    }
    if (method === 'DELETE') { await deps.deleteProxy(proxyId); return { deleted: 1 }; }
    const input = validateProxy({ ...(proxy || {}), ...fields(body, proxyFields) });
    return deps.saveProxy(input);
  }
  return function handle(request) {
    if (!/^\/api\/v1\/(proxies(?:\/|$)|environments\/[^/]+\/(accounts(?:\/|$)|proxy$))/.test(request.pathname)) return null;
    const result = pending.then(() => dispatch(request));
    pending = result.catch(() => {});
    return result;
  };
}

module.exports = { createResourceApi };
