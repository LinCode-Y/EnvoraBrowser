'use strict';

function normalizeTaskKey(value) {
  return String(value || '').trim().toLowerCase();
}

function createKernelInstallCoordinator() {
  const tasks = new Map();

  function run(kernelId, factory) {
    const key = normalizeTaskKey(kernelId);
    if (!key) throw new Error('kernelId is required');
    const active = tasks.get(key);
    if (active) return { joined: true, promise: active };

    const promise = Promise.resolve().then(factory);
    tasks.set(key, promise);
    const clear = () => {
      if (tasks.get(key) === promise) tasks.delete(key);
    };
    // Register both handlers directly so cleanup never creates an unhandled
    // rejected promise of its own.
    promise.then(clear, clear);
    return { joined: false, promise };
  }

  return {
    run,
    has(kernelId) { return tasks.has(normalizeTaskKey(kernelId)); },
    get size() { return tasks.size; }
  };
}

module.exports = { createKernelInstallCoordinator, normalizeTaskKey };
