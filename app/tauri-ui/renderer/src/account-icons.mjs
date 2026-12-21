// Platform fallbacks use bundled assets, so imported accounts need no network
// request or resave before their website icon can be displayed.
export function builtInAccountIcon(value, chatgptIcon) {
  try {
    const text = String(value || '').trim();
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return ['chatgpt.com', 'chat.openai.com'].includes(host) ? chatgptIcon : '';
  } catch { return ''; }
}

export function savedAccountIcon(value) {
  const icon = String(value || '').trim();
  return icon.length <= 400000 && /^data:image\/(?:png|jpe?g|gif|webp|avif|x-icon|vnd\.microsoft\.icon|svg\+xml)(?:;base64)?,/i.test(icon) ? icon : '';
}
