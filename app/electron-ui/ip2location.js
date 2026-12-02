'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { isIP } = require('node:net');

const endpoint = 'https://api.ip2location.io/';

function run(file, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, maxBuffer: 256 * 1024 }, (error, stdout) =>
      error ? reject(new Error(file === 'curl.exe' ? '无法连接 IP2Location，请检查网络或代理。' : '无法读写本机加密密钥。')) : resolve(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function dpapi(operation, bytes) {
  const script = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
    "$bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd());" +
    `[Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${operation}($bytes,$null,'CurrentUser')))`;
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], bytes.toString('base64'))
    .then(encoded => Buffer.from(encoded, 'base64'));
}

function keyStore(directory) {
  const file = path.join(directory, 'ip2location.dpapi');
  return {
    file,
    has: () => fs.existsSync(file),
    async read() {
      if (!fs.existsSync(file)) return '';
      return (await dpapi('Unprotect', fs.readFileSync(file))).toString('utf8');
    },
    async save(value) {
      if (typeof value !== 'string') throw new Error('请输入有效的 API Key。');
      const key = value.trim();
      if (!key) { fs.rmSync(file, { force: true }); return; }
      if (!/^[A-Za-z0-9_-]{1,256}$/.test(key)) throw new Error('API Key 格式无效，请检查后重试。');
      const blob = await dpapi('Protect', Buffer.from(key));
      fs.mkdirSync(directory, { recursive: true });
      const temp = file + '.' + randomUUID();
      try { fs.writeFileSync(temp, blob, {flag:'wx'}); fs.renameSync(temp, file); }
      finally { fs.rmSync(temp, {force:true}); }
    }
  };
}

async function queryProxy(input, key) {
  const scheme = input.type === 'socks5' ? 'socks5h' : 'http';
  const host = isIP(input.host) === 6 ? '[' + input.host + ']' : input.host;
  const proxy = `${scheme}://${host}:${Number(input.port)}`;
  const args = ['--disable', '--silent', '--show-error', '--fail', '--max-time', '15',
    '--proxy', proxy, '--noproxy', '', '--header', '@-'];
  if (input.username) args.push('--proxy-user', input.username + ':' + (input.password || ''));
  args.push(endpoint);
  const output = await run('curl.exe', args, key ? 'Authorization: Bearer ' + key + '\n' : '');
  try { return JSON.parse(output); } catch { throw new Error('IP2Location 返回了无效数据。'); }
}

function locationTimezone(data) {
  const name = [data.time_zone_info?.olson, data.time_zone].find(value =>
    typeof value === 'string' && /^(UTC$|[A-Za-z_]+\/)/.test(value));
  if (name) {
    try { new Intl.DateTimeFormat('en', {timeZone:name}); return name; } catch {}
  }
  if (typeof data.latitude !== 'number' || typeof data.longitude !== 'number' ||
      !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude) ||
      Math.abs(data.latitude) > 90 || Math.abs(data.longitude) > 180) return '';
  const zones = require('geo-tz/all').find(data.latitude, data.longitude);
  if (zones.length < 2) return zones[0] || '';
  return zones.find(zone => {
    const offset = new Intl.DateTimeFormat('en', {timeZone:zone, timeZoneName:'longOffset'})
      .formatToParts().find(part => part.type === 'timeZoneName')?.value;
    return (offset === 'GMT' ? '+00:00' : offset?.slice(3)) === data.time_zone;
  }) || zones[0];
}

async function lookupProxy(input, readKey, query = queryProxy) {
  const startedAt = Date.now();
  async function attempt(key) {
    const data = await query(input, key);
    if (data?.error || !isIP(data?.ip || '')) throw new Error('IP2Location 未返回有效的出口 IP。');
    return {ip:data.ip, country:data.country_code || '', region:data.region_name || '', city:data.city_name || '',
      timezone:locationTimezone(data), latitude:data.latitude ?? '', longitude:data.longitude ?? '',
      zipcode:data.zip_code || '', isp:data.isp || data.as || '', latency:Date.now() - startedAt};
  }
  try { return await attempt(''); }
  catch (error) {
    const key = await readKey();
    if (!key) throw error;
    return attempt(key);
  }
}

module.exports = { endpoint, keyStore, lookupProxy, locationTimezone };
