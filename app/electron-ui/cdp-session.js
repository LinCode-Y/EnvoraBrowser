'use strict';

class CdpSession {
  constructor(url, { onEvent = () => {}, WebSocketClass = WebSocket, timeoutMs = 5000 } = {}) {
    Object.assign(this, { url, onEvent, WebSocketClass, timeoutMs });
    this.pending = new Map();
    this.nextId = 1;
    this.socket = null;
    this.connecting = null;
    this.disposed = false;
  }

  connect() {
    if (this.disposed) return Promise.reject(new Error('CDP session closed'));
    if (this.socket?.readyState === 1) return Promise.resolve();
    if (this.connecting) return this.connecting;
    const socket = new this.WebSocketClass(this.url);
    this.socket = socket;
    const task = new Promise((resolve, reject) => {
      let failed = false;
      const fail = error => {
        if (failed) return;
        failed = true;
        clearTimeout(timer);
        reject(error);
        if (this.socket === socket) {
          this.socket = null;
          for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
          this.pending.clear();
        }
        try { socket.close(); } catch {}
      };
      const timer = setTimeout(() => fail(new Error('CDP connection timed out')), this.timeoutMs);
      socket.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      socket.addEventListener('error', () => fail(new Error('CDP connection failed')));
      socket.addEventListener('close', () => fail(new Error('CDP connection closed')));
      socket.addEventListener('message', event => {
        if (this.socket !== socket) return;
        let message;
        try { message = JSON.parse(String(event.data)); } catch { return; }
        if (message.id) {
          const item = this.pending.get(message.id);
          if (!item) return;
          this.pending.delete(message.id);
          clearTimeout(item.timer);
          if (message.error) item.reject(new Error(message.error.message || 'CDP command failed'));
          else item.resolve(message.result || {});
        } else {
          try { this.onEvent(message); } catch {}
        }
      });
    }).finally(() => { if (this.connecting === task) this.connecting = null; });
    this.connecting = task;
    return task;
  }

  async command(method, params = {}) {
    await this.connect();
    if (this.disposed || this.socket?.readyState !== 1) throw new Error('CDP session closed');
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('CDP command timed out'));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.socket.send(JSON.stringify({ id, method, params })); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  close() {
    this.disposed = true;
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('CDP session closed'));
    }
    this.pending.clear();
    try { this.socket?.close(); } catch {}
  }
}

module.exports = { CdpSession };
