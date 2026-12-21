const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function decodeBase32(value) {
  const secret = value.replace(/[\s-]/g, '').toUpperCase().replace(/=+$/, '');
  if (!secret || !/^[A-Z2-7]+$/.test(secret) || ![0, 2, 4, 5, 7].includes(secret.length % 8)) {
    throw new Error('请输入有效的 Base32 2FA 密钥');
  }
  let buffer = 0;
  let bits = 0;
  const bytes = [];
  for (const character of secret) {
    buffer = (buffer << 5) | alphabet.indexOf(character);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
      buffer &= (1 << bits) - 1;
    }
  }
  if (buffer !== 0 || bytes.length < 10) throw new Error('2FA 密钥不完整，请检查后重新填写');
  return Uint8Array.from(bytes);
}

export function parseTotpInput(input) {
  let secret = String(input || '').trim();
  let algorithm = 'SHA1';
  let digits = 6;
  let period = 30;
  if (/^otpauth:/i.test(secret)) {
    let uri;
    try { uri = new URL(secret); } catch { throw new Error('2FA 链接格式不正确'); }
    if (uri.protocol !== 'otpauth:' || uri.hostname !== 'totp') throw new Error('仅支持 TOTP 动态验证码链接');
    secret = uri.searchParams.get('secret') || '';
    algorithm = (uri.searchParams.get('algorithm') || 'SHA1').toUpperCase();
    digits = Number(uri.searchParams.get('digits') || 6);
    period = Number(uri.searchParams.get('period') || 30);
  }
  if (!['SHA1', 'SHA256', 'SHA512'].includes(algorithm)) throw new Error('不支持此 2FA 算法');
  if (![6, 8].includes(digits)) throw new Error('验证码仅支持 6 位或 8 位');
  if (!Number.isInteger(period) || period < 1 || period > 300) throw new Error('2FA 刷新间隔须为 1 至 300 秒');
  return { key: decodeBase32(secret), algorithm: algorithm.replace('SHA', 'SHA-'), digits, period };
}

// RFC 6238: use the Unix time step as an eight-byte HOTP counter.
export async function generateTotp(input, now = Date.now()) {
  const { key, algorithm, digits, period } = parseTotpInput(input);
  if (!Number.isFinite(now) || now < 0) throw new Error('系统时间无效');
  const counter = Math.floor(now / 1000 / period);
  const message = new Uint8Array(8);
  new DataView(message.buffer).setBigUint64(0, BigInt(counter));
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: algorithm }, false, ['sign']);
  const digest = new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', cryptoKey, message));
  const offset = digest[digest.length - 1] & 15;
  const binary = new DataView(digest.buffer).getUint32(offset) & 0x7fffffff;
  return {
    code: String(binary % (10 ** digits)).padStart(digits, '0'),
    remaining: period - (Math.floor(now / 1000) % period),
    expiresAt: (counter + 1) * period * 1000,
  };
}
