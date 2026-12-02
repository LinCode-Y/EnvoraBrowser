'use strict';

const observedFields = [
  'exitIp', 'country', 'city', 'proxyTimezone', 'proxyCity', 'proxyRegion',
  'proxyLatitude', 'proxyLongitude', 'proxyCheckedAt', 'proxyCheckStatus'
];

// Only detected network metadata crosses the runtime/status IPC boundary.
function environmentNetworkDetails(row) {
  return Object.fromEntries(observedFields
    .filter(field => Object.prototype.hasOwnProperty.call(row, field))
    .map(field => [field, row[field]]));
}

function hasValue(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function newestTimestamp(currentValue, incomingValue) {
  const currentTime = new Date(currentValue || 0).getTime();
  const incomingTime = new Date(incomingValue || 0).getTime();
  if (Number.isFinite(currentTime) && (!Number.isFinite(incomingTime) || currentTime > incomingTime)) {
    return currentValue;
  }
  return incomingValue || currentValue || null;
}

// Cloud business data is authoritative, but an older/partial cloud payload must
// not erase runtime observations collected by this desktop.
function mergeEnvironmentRecord(existing = {}, incoming = {}) {
  const merged = { ...existing, ...incoming };
  merged.lastOpenedAt = newestTimestamp(existing.lastOpenedAt, incoming.lastOpenedAt);
  for (const field of observedFields) {
    if (!hasValue(incoming[field]) && hasValue(existing[field])) merged[field] = existing[field];
  }
  return merged;
}

// A paged cloud response describes only the visible page. It must update the
// matching cached records without replacing the entire local runtime table.
// Replacing that table made an API-created environment disappear whenever the
// UI was showing another page or a filtered result set.
function mergeEnvironmentPageRows(latestRows = [], pageRows = []) {
  const pageById = new Map(pageRows.map(row => [String(row.id), row]));
  const merged = latestRows.map(row => pageById.get(String(row.id)) || row);
  const knownIds = new Set(latestRows.map(row => String(row.id)));
  for (const row of pageRows) {
    if (!knownIds.has(String(row.id))) merged.push(row);
  }
  return merged.sort((a, b) => (Number(b.number) || 0) - (Number(a.number) || 0)
    || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

// A full refresh may overlap a local API creation. Preserve records that were
// added after the refresh took its initial snapshot, plus active browser rows;
// the next cloud refresh will reconcile them after their save is visible.
function mergeCompleteEnvironmentRows(remoteRows = [], initialRows = [], latestRows = []) {
  const merged = [...remoteRows];
  const receivedIds = new Set(remoteRows.map(row => String(row.id)));
  const initialIds = new Set(initialRows.map(row => String(row.id)));
  for (const row of latestRows) {
    const id = String(row.id);
    if (receivedIds.has(id)) continue;
    if (!initialIds.has(id) || row.status === 'running' || row.automationPort) {
      merged.push(row);
      receivedIds.add(id);
    }
  }
  return merged.sort((a, b) => (Number(b.number) || 0) - (Number(a.number) || 0)
    || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
}

module.exports = {
  environmentNetworkDetails,
  mergeEnvironmentRecord,
  mergeEnvironmentPageRows,
  mergeCompleteEnvironmentRows,
  newestTimestamp
};
