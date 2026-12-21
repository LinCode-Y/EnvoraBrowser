// A rejected IPC call can have nested error prefixes. Keep the original error
// intact for diagnostics and strip the transport details only for display.
const errorPrefix = /^(?:Error invoking remote method (?:'[^']*'|"[^"]*"):\s*|Error:\s*)+/i;

export function cleanIpcError(error, fallback = '操作失败，请稍后重试') {
  const raw = typeof error === 'string' ? error : error?.message;
  if (typeof raw !== 'string') return fallback;
  const message = raw.trim().replace(errorPrefix, '').split(/\r?\n\s+at\s+/, 1)[0].trim();
  if (!message || /^(?:Error invoking remote method\b|No handler registered for\b|(?:TypeError|ReferenceError|SyntaxError):|Cannot read properties of (?:undefined|null)\b)/i.test(message)) {
    return fallback;
  }
  return message;
}
