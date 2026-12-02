'use strict';

function readField(item, ...names) {
  if (!item || typeof item !== 'object') return undefined;
  for (const name of names) {
    if (Object.prototype.hasOwnProperty.call(item, name)) return item[name];
  }
  const keys = new Map(Object.keys(item).map(key => [key.toLowerCase(), key]));
  for (const name of names) {
    const key = keys.get(String(name).toLowerCase());
    if (key !== undefined) return item[key];
  }
  return undefined;
}

function toBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return ['1', 'true', 'yes'].includes(String(value ?? '').trim().toLowerCase());
}

function toUnixSeconds(value) {
  if (value === undefined || value === null || value === '') return 0;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric > 1e12 ? numeric / 1000 : numeric;
  const milliseconds = Date.parse(String(value));
  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds / 1000 : 0;
}

function normalizeSameSite(value) {
  const sameSite = String(value ?? '').trim().toLowerCase();
  if (['2', 'strict'].includes(sameSite)) return 'Strict';
  if (['1', 'lax'].includes(sameSite)) return 'Lax';
  if (['0', 'none', 'no_restriction', 'no-restriction'].includes(sameSite)) return 'None';
  return undefined;
}

function cookieIdentity(cookie) {
  const domain = String(cookie?.domain || cookie?.url || '').replace(/^\./, '').toLowerCase();
  return `${domain}\t${String(cookie?.path || '/')}\t${String(cookie?.name || '')}`;
}

function mergeCookies(savedCookies, liveCookies) {
  const merged = new Map();
  for (const cookie of [...(savedCookies || []), ...(liveCookies || [])]) {
    if (cookie?.name && (cookie.domain || cookie.url)) merged.set(cookieIdentity(cookie), cookie);
  }
  return [...merged.values()];
}

function parseEnvironmentCookies(text, accountUrl) {
  const source = String(text || '').trim();
  if (!source) return [];
  let records = [];
  try {
    const parsed = JSON.parse(source);
    records = Array.isArray(parsed) ? parsed : Array.isArray(parsed.cookies) ? parsed.cookies : [];
  } catch {
    records = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const httpOnly = line.startsWith('#HttpOnly_');
      if (line.startsWith('#') && !httpOnly) return null;
      const fields = (httpOnly ? line.slice('#HttpOnly_'.length) : line).split('\t');
      if (fields.length < 7) return null;
      return { domain: fields[0], path: fields[2], secure: fields[3], expirationDate: fields[4], name: fields[5], value: fields.slice(6).join('\t'), httpOnly };
    }).filter(Boolean);
  }
  let fallbackUrl = '';
  try { fallbackUrl = new URL(/^https?:\/\//i.test(accountUrl || '') ? accountUrl : `https://${accountUrl}`).origin; } catch {}
  return records.map(item => {
    const name = readField(item, 'name');
    if (!item || !name) return null;
    const cookie = {
      name: String(name),
      value: String(readField(item, 'value') ?? ''),
      path: String(readField(item, 'path') || '/'),
      secure: toBoolean(readField(item, 'secure')),
      httpOnly: toBoolean(readField(item, 'httpOnly', 'httponly'))
    };
    const domain = readField(item, 'domain', 'host', 'host_key');
    const url = readField(item, 'url');
    if (domain) cookie.domain = String(domain);
    else if (url) cookie.url = String(url);
    else if (fallbackUrl) cookie.url = fallbackUrl;
    else return null;
    const expires = toUnixSeconds(readField(item, 'expirationDate', 'expires', 'expiry', 'expiration'));
    if (expires > 0) cookie.expires = expires;
    const sameSite = normalizeSameSite(readField(item, 'sameSite', 'samesite'));
    if (sameSite) cookie.sameSite = sameSite;
    return cookie;
  }).filter(Boolean);
}

module.exports = { cookieIdentity, mergeCookies, parseEnvironmentCookies, toBoolean, toUnixSeconds };
