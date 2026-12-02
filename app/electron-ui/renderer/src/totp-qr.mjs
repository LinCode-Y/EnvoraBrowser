import jsQR from 'jsqr';
import { parseTotpInput } from './totp.mjs';

export function decodeTotpQrPixels(pixels, width, height) {
  const result = jsQR(pixels, width, height, { inversionAttempts: 'attemptBoth' });
  if (!result?.data) throw new Error('未识别到二维码，请选择清晰、完整的二维码图片');
  const value = result.data.trim();
  try { parseTotpInput(value); }
  catch { throw new Error('此二维码不是有效的 2FA 验证器二维码'); }
  return value;
}

export async function readTotpQrFile(file) {
  if (!file || !/^image\/(png|jpeg|webp|bmp|gif)$/.test(file.type)) throw new Error('请选择 PNG、JPG、WebP、BMP 或 GIF 图片');
  if (file.size > 10 * 1024 * 1024) throw new Error('二维码图片不能超过 10 MB');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('图片无法读取，请重新选择二维码图片'); }
  try {
    const scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return decodeTotpQrPixels(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
  } finally { bitmap.close(); }
}
