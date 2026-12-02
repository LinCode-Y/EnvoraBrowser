'use strict';
const fs = require('node:fs');
const path = require('node:path');
const metadata = require('./bundled-kernel.json');

function developmentKernelExecutable({ packaged, development, executable }, exists = fs.existsSync) {
  if (packaged || !development) return '';
  if (!executable || !path.isAbsolute(executable) || !exists(executable) || !exists(path.join(path.dirname(executable), 'chrome.dll'))) {
    throw new Error('请先运行 node scripts/setup-kernel.cjs，或通过 ENVORA_DEV_CHROME 指定内核 chrome.exe 路径。');
  }
  return path.resolve(executable);
}

function bundledKernel(resourcesPath, projectRoot, packaged) {
  const archive = packaged
    ? path.join(resourcesPath, 'kernels', metadata.fileName)
    : path.join(projectRoot, 'kernel', 'packages', metadata.fileName);
  return fs.existsSync(archive) ? { ...metadata, archive, builtIn: true } : null;
}
function matchesBundledArchive(kernel, bundled) {
  return Boolean(bundled && kernel?.version === bundled.version &&
    (kernel.platform || 'windows-x64') === bundled.platform &&
    kernel.checksum === bundled.checksum);
}
function mergeBundledCatalog(remote, bundled) {
  const rows = remote.map(item => ({ ...item, builtIn: matchesBundledArchive(item, bundled) }));
  if (bundled && !rows.some(item => item.version === bundled.version &&
      (item.platform || 'windows-x64') === bundled.platform)) {
    const { archive, ...publicMetadata } = bundled;
    rows.push(publicMetadata);
  }
  return rows;
}
module.exports = { bundledKernel, matchesBundledArchive, mergeBundledCatalog, developmentKernelExecutable };
