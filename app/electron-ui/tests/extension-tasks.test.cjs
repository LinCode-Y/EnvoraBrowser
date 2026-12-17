'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { runExtensionTask } = require('../extension-tasks');

function run(send, timeout = 1000) {
  const child = new EventEmitter();
  child.postMessage = data => queueMicrotask(() => send(child, data));
  child.kill = () => setImmediate(() => child.emit('exit', 1));
  const result = runExtensionTask({ type: 'local' }, { fork: () => child, timeout });
  child.emit('spawn');
  return result;
}

test('requires a complete reply and a clean worker exit', async () => {
  const value = await run((child, data) => {
    if (data === 'close') child.emit('exit', 0);
    else child.emit('message', { ok: true, value: { name: '测试插件' } });
  });
  assert.equal(value.name, '测试插件');
});

test('native exit without a reply is reported, even for exit code zero', async () => {
  for (const code of [0, 0xc0000409]) {
    await assert.rejects(run(child => child.emit('exit', code)), /异常退出/);
  }
});

test('an exit after a success reply still prevents committing the extension', async () => {
  await assert.rejects(run((child, data) => {
    if (data === 'close') child.emit('exit', 7);
    else child.emit('message', { ok: true, value: {} });
  }), /异常退出/);
});

test('a utility process error cannot become an unhandled error event', async () => {
  await assert.rejects(run(child => {
    child.emit('error', 'FatalError');
    child.emit('exit', 1);
  }), /发生错误/);
});

test('invalid manifest messages reach the UI unchanged', async () => {
  await assert.rejects(run((child, data) => {
    if (data === 'close') child.emit('exit', 0);
    else child.emit('message', { ok: false, error: 'manifest.json 无效' });
  }), /manifest.json 无效/);
});

test('stalled workers are stopped and return a timeout error', async () => {
  await assert.rejects(run(() => {}, 20), /超时/);
});

test('launch and IPC failures are recoverable', async () => {
  await assert.rejects(runExtensionTask({}, { fork() { throw new Error('spawn'); } }), /无法启动/);
  const child = new EventEmitter();
  child.postMessage = () => { throw new Error('closed'); };
  child.kill = () => setImmediate(() => child.emit('exit', 1));
  const result = runExtensionTask({}, { fork: () => child });
  child.emit('spawn');
  await assert.rejects(result, /通信/);
});
