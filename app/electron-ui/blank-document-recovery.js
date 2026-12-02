'use strict';

// Only serialize the full DOM if a cheap lower bound says it can fit in the
// existing 64-character blank-document threshold. This preserves the exact
// final check, including whitespace and hidden text in small documents.
const blankDocumentSnapshotExpression = `(() => {
  const snapshot = {readyState: document.readyState, title: document.title || '', htmlLength: 0, bodyTextLength: 0};
  if (snapshot.readyState !== 'complete' || snapshot.title || !document.documentElement) return JSON.stringify(snapshot);
  const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ALL);
  let node = document.documentElement, minimumLength = 0;
  do {
    minimumLength += node.nodeType === 1 ? node.nodeName.length + 2 : (node.nodeValue || '').length;
    if (minimumLength > 64) return JSON.stringify({...snapshot, htmlLength: 65});
  } while ((node = walker.nextNode()));
  snapshot.htmlLength = document.documentElement.outerHTML.length;
  if (snapshot.htmlLength <= 64) snapshot.bodyTextLength = (document.body?.innerText || '').trim().length;
  return JSON.stringify(snapshot);
})()`;

function normalizedHostname(value) {
  try { return new URL(String(value || '')).hostname.toLowerCase(); } catch { return ''; }
}

function isSameSiteHostname(left, right) {
  const a = String(left || '').replace(/^\./, '').toLowerCase();
  const b = String(right || '').replace(/^\./, '').toLowerCase();
  return Boolean(a && b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)));
}

function isRecoverableBlankDocument(snapshot, targetUrl, startUrl) {
  if (!snapshot || snapshot.readyState !== 'complete') return false;
  if (String(snapshot.title || '') || Number(snapshot.bodyTextLength) !== 0) return false;
  const htmlLength = Number(snapshot.htmlLength);
  if (!Number.isFinite(htmlLength) || htmlLength <= 0 || htmlLength > 64) return false;
  let target;
  try { target = new URL(String(targetUrl || '')); } catch { return false; }
  if (!/^https?:$/.test(target.protocol)) return false;
  const startHostname = normalizedHostname(startUrl);
  return Boolean(startHostname && isSameSiteHostname(target.hostname, startHostname));
}

function blankDocumentRecoveryUrl(snapshot, targetUrl, startUrl) {
  if (!isRecoverableBlankDocument(snapshot, targetUrl, startUrl)) return '';
  try {
    const url = new URL(String(startUrl || ''));
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
}

function blankDocumentRecoveryDecision(recoveryTimes, now = Date.now(), options = {}) {
  const currentTime = Number(now);
  const maxAttempts = Math.max(1, Number(options.maxAttempts) || 3);
  const windowMs = Math.max(1000, Number(options.windowMs) || 60 * 1000);
  const attempts = Array.isArray(recoveryTimes)
    ? recoveryTimes
      .map(Number)
      .filter(value => Number.isFinite(value) && value <= currentTime && currentTime - value < windowMs)
      .sort((left, right) => left - right)
    : [];
  if (attempts.length >= maxAttempts) {
    return {
      allowed: false,
      recoveryTimes: attempts,
      retryAfterMs: Math.max(1, attempts[0] + windowMs - currentTime)
    };
  }
  return {
    allowed: true,
    recoveryTimes: [...attempts, currentTime],
    retryAfterMs: 0
  };
}

module.exports = {
  blankDocumentSnapshotExpression,
  normalizedHostname,
  isSameSiteHostname,
  blankDocumentRecoveryDecision,
  blankDocumentRecoveryUrl,
  isRecoverableBlankDocument
};
