'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeExportedCookie, parseEnvironmentCookies, cookieInputs, shouldImportCookies
} = require('../cookie-parser');

const base = {
  name: 'example', value: 'synthetic', domain: '.example.test', path: '/account',
  secure: true, httpOnly: true
};
const expires = 1893456000.125;

for (const [cdp, disk] of [['None', 'no_restriction'], ['Strict', 'strict'], ['Lax', 'lax'], [undefined, 'unspecified']]) {
  test('window close and manager close agree for SameSite ' + disk, () => {
    const fromDisk = normalizeExportedCookie({ ...base, expirationDate: expires, sameSite: disk });
    const fromBrowser = normalizeExportedCookie({ ...base, expires, sameSite: cdp });
    assert.deepEqual(fromDisk, fromBrowser);
    assert.deepEqual(normalizeExportedCookie(fromDisk), fromDisk);
    assert.deepEqual(parseEnvironmentCookies(JSON.stringify([fromDisk])), [
      { ...base, expires, ...(cdp ? { sameSite: cdp } : {}) }
    ]);
  });
}

test('session cookies and Netscape zero expiry stay session-only', () => {
  for (const input of [{ expires: -1 }, { session: true, expires }, {}, { expirationDate: 0 }]) {
    assert.deepEqual(normalizeExportedCookie({ ...base, ...input }), base);
  }
  for (const text of [JSON.stringify([{ ...base, expires: -1 }]), '.example.test\tTRUE\t/\tTRUE\t0\tname\ttest']) {
    assert.equal(parseEnvironmentCookies(text)[0].expires, undefined);
  }
});

test('legacy profiles never replay a snapshot over a rotated or removed cookie', () => {
  const saved = { environmentCookies: JSON.stringify([base]) };
  assert.equal(shouldImportCookies(saved, true), false);
  for (const key of ['cookiesExportedAt', 'cookiesImportedAt', 'lastOpenedAt']) {
    assert.equal(shouldImportCookies({ ...saved, [key]: '2026-12-01' }, false), false);
  }
  assert.equal(shouldImportCookies(saved, false), true);
});

test('a pending manual import belongs only to the edited environment and is consumed once', () => {
  const a = { cookieImportPending: true, cookiesExportedAt: '2026-12-01' };
  const b = { ...a, cookieImportPending: false };
  assert.equal(shouldImportCookies(a, true), true);
  assert.equal(shouldImportCookies(b, true), false);
  a.cookieImportPending = false;
  assert.equal(shouldImportCookies(a, true), false);
  assert.equal(shouldImportCookies(a, false), false);
});

test('account input is used on creation but not resurrected by an empty profile snapshot', () => {
  const accountCookies = JSON.stringify([base]);
  const accountUrl = 'https://example.test';
  const row = { accounts: [{ accountCookies, accountUrl }] };
  assert.deepEqual(cookieInputs(row), [[accountCookies, accountUrl]]);
  row.environmentCookies = '[]';
  assert.deepEqual(cookieInputs(row).flatMap(args => parseEnvironmentCookies(...args)), []);
});
