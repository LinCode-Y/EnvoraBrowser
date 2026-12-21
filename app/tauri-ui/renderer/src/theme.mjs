import { ref } from 'vue';

export const themeKey = 'envora.theme';
export const theme = ref('light');

export function applyTheme(value) {
  theme.value = value === 'dark' ? 'dark' : 'light';
  document.documentElement.classList.toggle('dark', theme.value === 'dark');
}

export async function changeTheme(value) {
  if (value === theme.value) return;
  const previous = theme.value;
  applyTheme(value);
  try {
    localStorage.setItem(themeKey, theme.value);
    if (window.envoraPersistentPreferencesReady) {
      await window.kernel.saveSoftwarePreferences({ uiPreferences: { [themeKey]: theme.value } });
    }
  } catch (error) {
    if (theme.value === value) {
      applyTheme(previous);
      localStorage.setItem(themeKey, previous);
    }
    throw error;
  }
}
