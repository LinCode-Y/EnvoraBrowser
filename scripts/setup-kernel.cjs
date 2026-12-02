'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const metadata = require('../app/electron-ui/bundled-kernel.json');
const archive = path.join(root, 'kernel', 'packages', metadata.fileName);
const target = path.join(root, 'data', 'browser-kernels', metadata.id);
const hash = async file => {
  const digest = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
};
async function validArchive(file) {
  return fs.existsSync(file) && fs.statSync(file).size === metadata.sizeBytes &&
    await hash(file) === metadata.checksum;
}

(async () => {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('This runtime supports Windows x64 only.');
  }
  fs.mkdirSync(path.dirname(archive), { recursive: true });
  if (!await validArchive(archive)) {
    const url = `https://github.com/LinCode-Y/EnvoraBrowser/releases/download/v1.1.92/${metadata.fileName}`;
    console.log(`Downloading ${metadata.fileName}`);
    const response = await fetch(url, { signal: AbortSignal.timeout(600000) });
    if (!response.ok || !response.body) throw new Error(`Kernel download failed: HTTP ${response.status}`);
    const temporary = archive + '.download';
    await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temporary));
    if (!await validArchive(temporary)) throw new Error('Kernel checksum mismatch; the download was not installed.');
    fs.renameSync(temporary, archive);
  }
  const dll = path.join(target, 'chrome.dll');
  if (!fs.existsSync(dll) || await hash(dll) !== metadata.chromeDllSha256 || !fs.existsSync(path.join(target, 'chrome.exe'))) {
    fs.mkdirSync(target, { recursive: true });
    // Paths are passed through environment variables, never interpolated as PowerShell code.
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      'Expand-Archive -LiteralPath $env:ENVORA_KERNEL_ARCHIVE -DestinationPath $env:ENVORA_KERNEL_TARGET -Force'],
    { windowsHide: true, stdio: 'inherit', env: { ...process.env, ENVORA_KERNEL_ARCHIVE: archive, ENVORA_KERNEL_TARGET: target } });
  }
  if (await hash(dll) !== metadata.chromeDllSha256) throw new Error('Extracted runtime checksum mismatch.');
  console.log(`Kernel ready: ${path.join(target, 'chrome.exe')}`);
})().catch(error => { console.error(error.message); process.exitCode = 1; });
