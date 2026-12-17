'use strict';

const path = require('node:path');

// A native abort cannot be caught in JS. Only accept a result after the
// dedicated process has exited cleanly, before publishing any files.
function runExtensionTask(task, {
  fork = require('electron').utilityProcess.fork,
  timeout = task.type === 'store' ? 180000 : 60000,
} = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = fork(path.join(__dirname, 'extension-worker.js'), [], {
        serviceName: 'Envora Extension Import', stdio: 'ignore'
      });
    } catch (cause) {
      return reject(new Error('无法启动插件处理进程，请重试。', { cause }));
    }
    let result;
    let failure;
    function stop(error) {
      failure = error;
      try { child.kill(); } catch {}
      // A failed launch or termination may produce no exit notification.
      clearTimeout(timer);
      timer = setTimeout(() => reject(failure), 2000);
    }
    let timer = setTimeout(() => {
      stop(new Error('插件处理超时，请检查插件大小和文件夹位置后重试。'));
    }, timeout);
    child.on('error', () => {
      failure ||= new Error('插件处理进程发生错误，请重新尝试。');
    });
    child.once('exit', code => {
      clearTimeout(timer);
      if (failure) return reject(failure);
      if (code !== 0 || !result) {
        const error = new Error('插件处理进程异常退出，请检查插件后重试。其他功能可继续使用。');
        error.code = code;
        return reject(error);
      }
      if (!result.ok) return reject(new Error(result.error || '无法读取插件，请检查文件后重试。'));
      resolve(result.value);
    });
    function send(data) {
      if (failure) return;
      try { child.postMessage(data); }
      catch {
        stop(new Error('无法与插件处理进程通信，请重试。'));
      }
    }
    child.once('message', message => {
      result = message;
      send('close');
    });
    child.once('spawn', () => send(task));
  });
}

module.exports = { runExtensionTask };
