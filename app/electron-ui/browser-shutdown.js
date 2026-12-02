'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execute = promisify(execFile);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function hasProfileDirectory(commandLine, userDataDir) {
  if (!userDataDir) return false;
  const match = String(commandLine || '').match(/(?:^|\s)(?:"--user-data-dir=([^"]+)"|--user-data-dir(?:=|\s+)(?:"([^"]+)"|([^\s]+)))(?=\s|$)/i);
  const normalize = value => path.win32.resolve(value).toLowerCase().replace(/[\\/]+$/, '');
  return Boolean(match && normalize(match[1] || match[2] || match[3]) === normalize(userDataDir));
}

function profileProcesses(processes, userDataDir) {
  const selected = new Set(processes.filter(item => hasProfileDirectory(item.commandLine, userDataDir)).map(item => Number(item.pid)));
  let changed;
  do {
    changed = false;
    for (const item of processes) {
      if (selected.has(Number(item.parentPid)) && !selected.has(Number(item.pid))) {
        selected.add(Number(item.pid)); changed = true;
      }
    }
  } while (changed);
  return processes.filter(item => selected.has(Number(item.pid)));
}

async function windowsProcesses() {
  const script = `@(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" -ErrorAction Stop | ForEach-Object { [pscustomobject]@{pid=$_.ProcessId;parentPid=$_.ParentProcessId;commandLine=$_.CommandLine;created=$_.CreationDate.ToUniversalTime().ToString('o')} }) | ConvertTo-Json -Compress`;
  const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 10000, maxBuffer: 8 * 1024 * 1024 });
  const rows = JSON.parse(stdout.trim() || '[]');
  return Array.isArray(rows) ? rows : [rows];
}

async function forceWindowsProcesses(rows) {
  // Recheck creation time before terminating: a recycled PID is not our process.
  const identities = rows.map(item => ({ pid: Number(item.pid), created: item.created }));
  if (!identities.length) return;
  const payload = Buffer.from(JSON.stringify(identities), 'utf8').toString('base64');
  const script = `$targets=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')) | ConvertFrom-Json; foreach($target in $targets) { $current=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$target.pid) -ErrorAction Stop; if($current -and $current.Name -eq 'chrome.exe' -and $current.CreationDate.ToUniversalTime().ToString('o') -eq $target.created) { Stop-Process -Id $target.pid -Force -ErrorAction Stop } }`;
  await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15000 });
}

function createBrowserShutdown({ listProcesses = windowsProcesses, forceProcesses = forceWindowsProcesses, isPortOpen, gracefulClose, delay = pause, now = Date.now, gracefulMs = 5000, forceMs = 10000 }) {
  return async function shutdown({ userDataDir, port = 0, beforeClose }) {
    if (!userDataDir) throw new Error('缺少环境配置目录，无法安全确认关闭目标。');
    const tracked = new Map();
    const ports = new Set();
    async function inspect() {
      const all = await listProcesses();
      const current = profileProcesses(all, userDataDir);
      for (const item of current) {
        tracked.set(`${item.pid}:${item.created}`, item);
        const match = String(item.commandLine || '').match(/(?:^|\s)--remote-debugging-port=(\d+)(?=\s|$)/);
        if (match && Number(match[1]) > 0) ports.add(Number(match[1]));
      }
      // Remember descendants after the root exits and Windows reparents them.
      const remaining = all.filter(item => tracked.has(`${item.pid}:${item.created}`));
      return remaining;
    }
    let remaining = await inspect();
    // Only send CDP to ports belonging to the exact profile, never to a stale cached port.
    if (beforeClose && ports.size) await beforeClose([...ports][0]);
    for (const ownedPort of ports) {
      try { await gracefulClose(ownedPort); } catch { /* Browser.close may disconnect before replying. */ }
    }
    if (Number.isInteger(Number(port)) && Number(port) > 0) ports.add(Number(port));
    async function waitUntilExited(timeout) {
      const deadline = now() + timeout;
      do {
        remaining = await inspect();
        const open = (await Promise.all([...ports].map(isPortOpen))).some(Boolean);
        if (!remaining.length && !open) return true;
        if (now() >= deadline) return false;
        await delay(150);
      } while (true);
    }
    if (await waitUntilExited(ports.size ? gracefulMs : 0)) return { forced: false, ports: [...ports] };
    await forceProcesses(remaining);
    if (!(await waitUntilExited(forceMs))) {
      throw Object.assign(new Error('浏览器尚未完全退出，关闭失败；未上传缓存，请重试关闭。'), { status: 409 });
    }
    return { forced: true, ports: [...ports] };
  };
}

module.exports = { createBrowserShutdown, hasProfileDirectory, profileProcesses, windowsProcesses };
