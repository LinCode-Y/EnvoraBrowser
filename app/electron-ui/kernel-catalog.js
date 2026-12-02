'use strict';

function kernelCatalogKey(kernel) {
  const version = String(kernel?.version || '').trim().toLowerCase();
  const platform = String(kernel?.platform || 'windows-x64').trim().toLowerCase();
  return version ? `${platform}\u0000${version}` : `id\u0000${String(kernel?.id || '')}`;
}

function kernelUpdatedAt(kernel) {
  const value = Date.parse(String(kernel?.updatedAt || kernel?.createdAt || ''));
  return Number.isFinite(value) ? value : 0;
}

function uniqueKernelCatalog(kernels) {
  const ordered = (Array.isArray(kernels) ? kernels : [])
    .map((kernel, index) => ({ kernel, index }))
    .sort((left, right) => kernelUpdatedAt(right.kernel) - kernelUpdatedAt(left.kernel) || left.index - right.index);
  const seen = new Set();
  return ordered
    .filter(({ kernel }) => {
      const key = kernelCatalogKey(kernel);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(({ kernel }) => kernel);
}

module.exports = { kernelCatalogKey, uniqueKernelCatalog };
