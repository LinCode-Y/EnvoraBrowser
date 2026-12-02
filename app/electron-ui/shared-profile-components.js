const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// These directories live at the Chromium user-data root, outside the named
// profile that contains cookies, sessions, site storage and extension state.
// Only large immutable/versioned payload files inside them are deduplicated;
// their small manifests and updater state remain private to each environment.
const SHARED_COMPONENT_DIRECTORIES = Object.freeze([
  'OptGuideOnDeviceModel',
  'component_crx_cache',
  'SODALanguagePacks',
  'TranslateKit',
  'SODA',
  'WasmTtsEngine',
  'WidevineCdm'
]);

const DEFAULT_MINIMUM_BYTES = 1024 * 1024;
const SAMPLE_BYTES = 64 * 1024;
const REPLACEMENT_MARKER = '.envora-dedupe-';
const REPLACEMENT_MARKERS = [REPLACEMENT_MARKER];

function safeNamespace(value) {
  return String(value || 'default').trim().replace(/[^a-zA-Z0-9_.-]/g, '_').slice(0, 100) || 'default';
}

function regularFiles(root) {
  const files = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(absolutePath);
      else if (entry.isFile() && !REPLACEMENT_MARKERS.some(marker => entry.name.includes(marker))) files.push(absolutePath);
      // Never follow junctions or symbolic links supplied by a profile.
    }
  }
  return files;
}

function recoverInterruptedReplacements(root) {
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolutePath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const markerIndex = REPLACEMENT_MARKERS.map(marker => entry.name.indexOf(marker)).find(index => index > 0) ?? -1;
      if (markerIndex <= 0) continue;
      const originalPath = path.join(current, entry.name.slice(0, markerIndex));
      if (!fs.existsSync(originalPath)) fs.renameSync(absolutePath, originalPath);
    }
  }
}

function sampledFileSignature(filePath, size) {
  const handle = fs.openSync(filePath, 'r');
  const hash = crypto.createHash('sha256');
  hash.update(String(size));
  try {
    const offsets = [...new Set([
      0,
      Math.max(0, Math.floor(size / 2) - Math.floor(SAMPLE_BYTES / 2)),
      Math.max(0, size - SAMPLE_BYTES)
    ])];
    for (const offset of offsets) {
      const length = Math.min(SAMPLE_BYTES, size - offset);
      if (length <= 0) continue;
      const buffer = Buffer.allocUnsafe(length);
      const bytesRead = fs.readSync(handle, buffer, 0, length, offset);
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(handle);
  }
  return hash.digest('hex').slice(0, 24);
}

function samePhysicalFile(firstPath, secondPath) {
  const first = fs.statSync(firstPath, { bigint: true });
  const second = fs.statSync(secondPath, { bigint: true });
  return first.dev === second.dev && first.ino === second.ino;
}

function fullFileHash(filePath) {
  const handle = fs.openSync(filePath, 'r');
  const hash = crypto.createHash('sha256');
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytes;
    while ((bytes = fs.readSync(handle, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, bytes));
  } finally { fs.closeSync(handle); }
  return hash.digest('hex');
}

function replaceWithHardLink(sourcePath, canonicalPath) {
  if (samePhysicalFile(sourcePath, canonicalPath)) return false;
  const temporaryPath = `${sourcePath}${REPLACEMENT_MARKER}${process.pid}-${crypto.randomUUID()}`;
  fs.renameSync(sourcePath, temporaryPath);
  try {
    fs.linkSync(canonicalPath, sourcePath);
    fs.unlinkSync(temporaryPath);
    return true;
  } catch (error) {
    try { fs.unlinkSync(sourcePath); } catch {}
    fs.renameSync(temporaryPath, sourcePath);
    throw error;
  }
}

function deduplicateProfileComponents(options) {
  const userDataDir = path.resolve(String(options?.userDataDir || ''));
  const sharedRoot = path.resolve(String(options?.sharedRoot || ''));
  const minimumBytes = Math.max(1, Number(options?.minimumBytes) || DEFAULT_MINIMUM_BYTES);
  if (!options?.userDataDir || !options?.sharedRoot || userDataDir === sharedRoot) {
    throw new Error('A distinct user-data directory and shared-component root are required.');
  }

  const namespaceRoot = path.join(sharedRoot, safeNamespace(options.namespace));
  const result = {
    scannedFiles: 0,
    candidateFiles: 0,
    createdCanonicalFiles: 0,
    linkedFiles: 0,
    alreadyLinkedFiles: 0,
    bytesSaved: 0,
    errors: []
  };

  const selected = options.components || SHARED_COMPONENT_DIRECTORIES;
  for (const componentName of SHARED_COMPONENT_DIRECTORIES.filter(name => selected.includes(name))) {
    const componentRoot = path.join(userDataDir, componentName);
    let rootStat;
    try { rootStat = fs.lstatSync(componentRoot); } catch { continue; }
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) continue;
    recoverInterruptedReplacements(componentRoot);

    for (const sourcePath of regularFiles(componentRoot)) {
      result.scannedFiles += 1;
      try {
        const sourceStat = fs.statSync(sourcePath);
        if (!sourceStat.isFile() || sourceStat.size < minimumBytes) continue;
        result.candidateFiles += 1;
        const relativePath = path.relative(componentRoot, sourcePath);
        if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) continue;
        // Share only the versioned public DRM binary, never license or updater state.
        if (componentName === 'WidevineCdm' && !/^\d+(?:\.\d+){3}[\\/]_platform_specific[\\/]win_(?:x64|x86|arm64)[\\/]widevinecdm\.dll$/i.test(relativePath)) continue;
        const signature = sampledFileSignature(sourcePath, sourceStat.size);
        let canonicalPath = path.join(
          namespaceRoot,
          componentName,
          path.dirname(relativePath),
          `${path.basename(relativePath)}.${sourceStat.size}.${signature}.shared`
        );
        fs.mkdirSync(path.dirname(canonicalPath), { recursive: true });
        if (!fs.existsSync(canonicalPath)) {
          fs.linkSync(sourcePath, canonicalPath);
          result.createdCanonicalFiles += 1;
          continue;
        }
        if (samePhysicalFile(sourcePath, canonicalPath)) {
          result.alreadyLinkedFiles += 1;
          continue;
        }
        // Sampling is only a lookup accelerator. Every distinct physical file
        // must match the complete payload before it can replace another file.
        const sourceHash = fullFileHash(sourcePath);
        if (sourceHash !== fullFileHash(canonicalPath)) {
          canonicalPath += `.${sourceHash}`;
          if (!fs.existsSync(canonicalPath)) {
            fs.linkSync(sourcePath, canonicalPath);
            result.createdCanonicalFiles += 1;
            continue;
          }
          if (samePhysicalFile(sourcePath, canonicalPath)) { result.alreadyLinkedFiles += 1; continue; }
          if (sourceHash !== fullFileHash(canonicalPath)) throw new Error('Shared component content verification failed.');
        }
        if (replaceWithHardLink(sourcePath, canonicalPath)) {
          result.linkedFiles += 1;
          result.bytesSaved += sourceStat.size;
        }
      } catch (error) {
        result.errors.push({ file: sourcePath, code: error?.code || '', message: error?.message || String(error) });
      }
    }
  }
  return result;
}

module.exports = {
  DEFAULT_MINIMUM_BYTES,
  SHARED_COMPONENT_DIRECTORIES,
  deduplicateProfileComponents,
  safeNamespace
};
