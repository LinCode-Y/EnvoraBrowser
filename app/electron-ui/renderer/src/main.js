import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import './style.css';
import './envora-theme.css';
import './envora-overlays.css';
import './envora-buttons.css';
import App from './App.vue';
import WindowSyncPanel from './WindowSyncPanel.vue';
import EnvoraText from './components/EnvoraText';
function mountApp(root) {
  const app = createApp(root);
  app.component('EnvoraText', EnvoraText);
  app.use(ElementPlus, { locale: zhCn }).mount('#app');
}
async function start() {
  if(new URLSearchParams(location.search).get('window')==='sync'){mountApp(WindowSyncPanel);return;}
  // Keep persistent UI preferences outside the replaceable Chromium cache folder.
  try {
    const settings = await window.kernel.getSoftwarePreferences();
    // An older running main process needs a restart before it supports partial saves.
    if (settings.uiPreferences && typeof settings.uiPreferences === 'object') {
      window.envoraPersistentPreferencesReady = true;
      const preferences = {};
      for (const key of ['envora.sidebar', 'envora.table-density']) {
        const value = settings.uiPreferences[key] || localStorage.getItem(key);
        if (value) {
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
