'use strict';

function createTaskQueue(limit) {
  const pending = [];
  let active = 0;
  const drain = () => {
    while (active < limit && pending.length) {
      const item = pending.shift();
      active += 1;
      Promise.resolve().then(item.work).then(item.resolve, item.reject).finally(() => {
        active -= 1;
        drain();
      });
    }
  };
  return {
    run(work) {
      return new Promise((resolve, reject) => { pending.push({ work, resolve, reject }); drain(); });
    },
    get active() { return active; },
    get pending() { return pending.length; }
  };
}

// Cache the process snapshot, not the matches for one page of environments.
function createTimedSnapshot(load, { ttlMs = 15000, now = Date.now } = {}) {
  let value, expiresAt = 0, inFlight = null, generation = 0;
  return {
    invalidate() { expiresAt = 0; generation += 1; },
    async get() {
      if (value !== undefined && now() < expiresAt) return value;
      if (inFlight) return inFlight;
      const startedGeneration = generation;
      const task = Promise.resolve().then(load).then(result => {
        value = result;
        expiresAt = startedGeneration === generation ? now() + ttlMs : 0;
        return result;
      }).finally(() => { if (inFlight === task) inFlight = null; });
      inFlight = task;
      return task;
    }
  };
}

module.exports = { createTaskQueue, createTimedSnapshot };
