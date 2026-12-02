'use strict';
const fs = require('node:fs');
const path = require('node:path');

function acquireClientInstance(app) {
  // Electron normally scopes its instance lock to userData. Use one lock
  // directory for this Windows user, even across installs and data directories.
  const userData = app.getPath('userData');
  const lockDirectory = path.join(app.getPath('appData'), 'Envora', 'instance-lock');
  fs.mkdirSync(lockDirectory, { recursive: true });
  try {
    app.setPath('userData', lockDirectory);
    return app.requestSingleInstanceLock();
  } finally {
    app.setPath('userData', userData);
  }
}

module.exports = { acquireClientInstance };
