// Offline migration only: no requests are made to these historical addresses.
'use strict';

const previousOrigin = 'https://147.224.142.14:51888';
const productionOrigin = 'https://envora.linyop.com';
const clean = value => String(value || '').trim().replace(/\/$/, '');

// Both addresses serve the same database. Keep the existing local store key
// so an upgrade retains unsynchronized edits and profile-dirty markers.
function legacyStorageIdentity(value) {
  const origin = clean(value);
  return origin === productionOrigin ? previousOrigin : origin;
}

module.exports = { legacyStorageIdentity };
