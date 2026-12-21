import "../../frontend/kernel.js";
import { createApp, h } from 'vue';
import ElementPlus, { ElConfigProvider } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import en from 'element-plus/es/locale/lang/en';
import { t } from './i18n.mjs';
import { applyLanguage, languageKey, uiLanguage } from './ui-language.mjs';
import { applyTheme, themeKey } from './theme.mjs';
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import './style.css';
import './envora-theme.css';
import './envora-overlays.css';
import './envora-buttons.css';
import './envora-forms.css';
import './envora-dark.css';
import App from './App.vue';
import WindowSyncPanel from './WindowSyncPanel.vue';
import EnvoraText from './components/EnvoraText';
function mountApp(root) {
  const app = createApp({
    setup: () => () => h(ElConfigProvider, {
      locale: uiLanguage.value === 'en-US' ? en : zhCn,
    }, { default: () => h(root) }),
  });
  app.config.globalProperties.$t = t;
  app.component('EnvoraText', EnvoraText);
  app.use(ElementPlus).mount('#app');
}
async function start() {
  try { applyTheme(localStorage.getItem(themeKey)); } catch {}
  try { applyLanguage(localStorage.getItem(languageKey)); } catch {}
  window.addEventListener('storage', event => {
    if (event.key === languageKey) applyLanguage(event.newValue);
    if (event.key === themeKey) applyTheme(event.newValue);
  });
  if(new URLSearchParams(location.search).get('window')==='sync'){mountApp(WindowSyncPanel);return;}
  // Keep persistent UI preferences outside the replaceable Chromium cache folder.
  try {
    const settings = await window.kernel.getSoftwarePreferences();
    // An older running main process needs a restart before it supports partial saves.
    if (settings.uiPreferences && typeof settings.uiPreferences === 'object') {
      window.envoraPersistentPreferencesReady = true;
      const preferences = {};
      for (const key of ['envora.sidebar', 'envora.table-density', languageKey, themeKey]) {
        const value = settings.uiPreferences[key] || localStorage.getItem(key);
        if (value) {
          if (key === languageKey) applyLanguage(value);
          if (key === themeKey) applyTheme(value);
          localStorage.setItem(key, value);
          preferences[key] = value;
        }
      }
      await window.kernel.saveSoftwarePreferences({ uiPreferences: preferences });
    }
  } catch {}
  mountApp(App);
}
start();
