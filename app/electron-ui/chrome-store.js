'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const yauzl = require('yauzl');
const MAX_DOWNLOAD = 128 * 1024 * 1024;

function chromeStoreExtensionId(value) {
  const text = String(value || '').trim();
  if (/^[a-p]{32}$/i.test(text)) return text.toLowerCase();
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    if (!['chromewebstore.google.com', 'chrome.google.com'].includes(url.hostname)) return '';
    return url.pathname.match(/^\/(?:webstore\/)?detail\/(?:[^/]+\/)?([a-p]{32})\/?$/i)?.[1].toLowerCase() || '';
  } catch { return ''; }
}

function fields(buffer) {
  let offset = 0;
  const result = [];
  function varint() {
    let value = 0;
    for (let shift = 0; shift < 35 && offset < buffer.length; shift += 7) {
      const byte = buffer[offset++];
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128)) return value;
    }
    throw new Error('插件包头损坏。');
  }
  while (offset < buffer.length) {
    const tag = varint();
    const wire = tag % 8;
    if (wire === 0) { varint(); continue; }
    if (wire !== 2) throw new Error('插件包头格式不受支持。');
    const length = varint();
    if (offset + length > buffer.length) throw new Error('插件包头不完整。');
    result.push({ number: Math.floor(tag / 8), value: buffer.subarray(offset, offset + length) });
    offset += length;
  }
  return result;
}

function extensionId(key) {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)
    .replace(/[0-9a-f]/g, hex => String.fromCharCode(97 + parseInt(hex, 16)));
}

function unpackCrx(buffer, expectedId) {
  if (buffer.length < 12 || buffer.toString('ascii', 0, 4) !== 'Cr24' || buffer.readUInt32LE(4) !== 3) {
    throw new Error('商城未返回有效的 CRX3 插件包。');
  }
  const size = buffer.readUInt32LE(8);
  if (size > 1024 * 1024 || 12 + size >= buffer.length) throw new Error('插件包头不完整或过大。');
  const header = fields(buffer.subarray(12, 12 + size));
  const signed = header.find(field => field.number === 10000)?.value;
  if (!signed) throw new Error('插件包缺少签名。');
  const crxId = fields(signed).find(field => field.number === 1)?.value;
  if (!crxId || crxId.length !== 16 || crxId.toString('hex').replace(/[0-9a-f]/g, hex => String.fromCharCode(97 + parseInt(hex, 16))) !== expectedId) {
    throw new Error('下载的插件与商城 ID 不一致。');
  }
  const archive = buffer.subarray(12 + size);
  const signedSize = Buffer.alloc(4);
  signedSize.writeUInt32LE(signed.length);
  for (const proof of header.filter(field => field.number === 2 || field.number === 3)) {
    const parts = fields(proof.value);
    const key = parts.find(field => field.number === 1)?.value;
    const signature = parts.find(field => field.number === 2)?.value;
    if (!key || !signature || extensionId(key) !== expectedId) continue;
    const verifier = crypto.createVerify('SHA256');
    for (const part of [Buffer.from('CRX3 SignedData\0'), signedSize, signed, archive]) verifier.update(part);
    if (verifier.verify({ key, format: 'der', type: 'spki' }, signature)) return { archive, key: key.toString('base64') };
  }
  throw new Error('插件包签名校验失败。');
}

async function extractArchive(buffer, destination) {
  const root = path.resolve(destination);
  await fs.promises.mkdir(root, { recursive: true });
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true }, (error, zip) => {
      if (error) return reject(error);
      let bytes = 0;
      let count = 0;
      const fail = error => { zip.close(); reject(error); };
      zip.on('error', fail);
      zip.on('end', resolve);
      zip.on('entry', entry => {
        (async () => {
          bytes += entry.uncompressedSize;
          if (++count > 20000 || bytes > 512 * 1024 * 1024) throw new Error('插件解压大小超出限制。');
          const name = entry.fileName;
          const relative = name.replace(/\/$/, '');
          if (!relative || relative.split('/').some(part => !part || part === '.' || part === '..' || /[\\:<>"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error('插件包含无效文件路径。');
          if (((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) throw new Error('插件不允许包含目录链接。');
          const target = path.resolve(root, relative);
          if (!target.startsWith(root + path.sep)) throw new Error('插件文件路径越界。');
          if (name.endsWith('/')) await fs.promises.mkdir(target, { recursive: true });
          else {
            await fs.promises.mkdir(path.dirname(target), { recursive: true });
            const stream = await new Promise((resolve, reject) => zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(stream)));
            await pipeline(stream, fs.createWriteStream(target, { flags: 'wx' }));
          }
          zip.readEntry();
        })().catch(fail);
      });
      zip.readEntry();
    });
  });
}

async function downloadChromeStoreExtension(input, { destination, version, fetchImpl = fetch }) {
  const id = chromeStoreExtensionId(input);
  if (!id) throw new Error('请输入有效的谷歌商城插件链接或 32 位插件 ID。');
  const url = new URL('https://clients2.google.com/service/update2/crx');
  url.search = new URLSearchParams({ response: 'redirect', prodversion: version, acceptformat: 'crx3', x: `id=${id}&installsource=ondemand&uc` }).toString();
  let response;
  try { response = await fetchImpl(url.href, { signal: AbortSignal.timeout(120000) }); }
  catch { throw new Error('无法连接谷歌商城，请检查网络后重试。'); }
  if (!response.ok || response.status === 204 || !response.body) throw new Error(`商城下载失败（${response.status}），请检查插件是否仍可获取。`);
  if (Number(response.headers.get('content-length')) > MAX_DOWNLOAD) { await response.body.cancel(); throw new Error('插件下载大小超出限制。'); }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_DOWNLOAD) throw new Error('插件下载大小超出限制。');
      chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const { archive, key } = unpackCrx(Buffer.concat(chunks), id);
  await extractArchive(archive, destination);
  const manifestPath = path.join(destination, 'manifest.json');
  const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
  if (!manifest.name || !manifest.version || ![2, 3].includes(manifest.manifest_version)) throw new Error('插件 manifest.json 无效。');
  manifest.key = key;
  await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return { id, manifest };
}

module.exports = { chromeStoreExtensionId, extensionId, unpackCrx, extractArchive, downloadChromeStoreExtension };
