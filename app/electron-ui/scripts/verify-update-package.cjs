'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const yaml = require('js-yaml');
const asar = require('@electron/asar');
const source = path.resolve(__dirname, '..');
const directory = path.resolve(process.argv[2] || path.join(source, 'release'));
const version = require(path.join(source, 'package.json')).version;
const digest = (file, algorithm = 'sha256', encoding = 'hex') => crypto.createHash(algorithm).update(fs.readFileSync(file)).digest(encoding);
const manifest = yaml.load(fs.readFileSync(path.join(directory, 'latest.yml'), 'utf8'));
assert.equal(manifest.version, version);
assert.equal(manifest.files.length, 1);
const entry = manifest.files[0];
assert.equal(entry.url, `Envora-Setup-${version}.exe`);
const installer = path.join(directory, entry.url);
assert.equal(entry.size, fs.statSync(installer).size);
assert.equal(entry.sha512, digest(installer, 'sha512', 'base64'));
assert.equal(manifest.path, entry.url);
assert.equal(manifest.sha512, entry.sha512);
const blockmap = `${installer}.blockmap`;
assert.ok(fs.statSync(blockmap).size > 0);

const resources = path.join(directory, 'win-unpacked', 'resources');
const feed = yaml.load(fs.readFileSync(path.join(resources, 'app-update.yml'), 'utf8'));
assert.equal(feed.provider, 'github');
assert.equal(feed.owner, 'LinCode-Y');
assert.equal(feed.repo, 'EnvoraBrowser');
assert.equal(feed.private, false);
const archive = path.join(resources, 'app.asar');
const extract = name => asar.extractFile(archive, path.normalize(name));
assert.equal(JSON.parse(extract('package.json')).version, version);
for (const name of ['main.js', 'preload.js', 'app-update.js', 'update-install-guard.js', 'storage-root.js', 'software-storage.js', 'local-workspace.js', 'environment-storage.js', 'client-instance.js']) {
  assert.deepEqual(extract(name), fs.readFileSync(path.join(source, name)), `Packaged source mismatch: ${name}`);
}
assert.equal(JSON.parse(extract('node_modules/electron-updater/package.json')).version, '6.8.11');
const kernel = JSON.parse(extract('bundled-kernel.json'));
assert.equal(digest(path.join(resources, 'kernels', kernel.fileName)), kernel.checksum);
assert.equal(yaml.load(fs.readFileSync(path.join(source, 'electron-builder.yml'), 'utf8')).nsis.deleteAppDataOnUninstall, false);
const names = [entry.url, `${entry.url}.blockmap`, 'latest.yml'];
fs.writeFileSync(path.join(directory, 'SHA256SUMS.txt'), names.map(name => `${digest(path.join(directory, name))}  ${name}`).join('\n') + '\n');
const report = { version, feed: `${feed.owner}/${feed.repo}`, installerBytes: entry.size, installerSha256: digest(installer), updateManifestVerified: true, packagedSourcesMatch: true, kernelChecksumVerified: true, installedOrExecuted: false };
fs.writeFileSync(path.join(directory, 'update-package-verification.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
