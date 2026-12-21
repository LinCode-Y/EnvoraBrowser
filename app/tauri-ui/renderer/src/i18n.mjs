import { uiLanguage } from './ui-language.mjs';
import english from './locales/en.json' with { type: 'json' };

export { uiLanguage };

// Translate UI copy only. Profile names, notes, account data and model values
// never go through this lookup.
export function t(key, ...args) {
  const message = uiLanguage.value === 'en-US' && Object.hasOwn(english, key) ? english[key] : key;
  if (!args.length) return message;
  return message.replace(/\{(\d+)\}/g, (_, index) => args[index]);
}
