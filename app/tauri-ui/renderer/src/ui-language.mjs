import { ref } from 'vue';

// Keep a single selection even when the translation catalog is reloaded.
export const languageKey = 'envora.language';
export const languageNames = { 'zh-CN': '简体中文', 'en-US': 'English' };
export const uiLanguage = ref('zh-CN');

export function applyLanguage(value) {
  uiLanguage.value = Object.hasOwn(languageNames, value) ? value : 'zh-CN';
  document.documentElement.lang = uiLanguage.value;
}

export async function changeLanguage(value) {
  if (value === uiLanguage.value || !Object.hasOwn(languageNames, value)) return;
  const previous = uiLanguage.value;
  applyLanguage(value);
  try {
    localStorage.setItem(languageKey, value);
    if (window.envoraPersistentPreferencesReady) {
      await window.kernel.saveSoftwarePreferences({ uiPreferences: { [languageKey]: value } });
    }
  } catch (error) {
    if (uiLanguage.value === value) {
      applyLanguage(previous);
      localStorage.setItem(languageKey, previous);
    }
    throw error;
  }
}
