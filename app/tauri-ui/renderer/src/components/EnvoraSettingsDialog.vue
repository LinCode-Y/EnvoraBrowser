<script setup>
import { reactive, ref } from "vue";
import { Settings, Monitor, FolderOpen, HardDrive, Globe, RefreshCw, Sun, Moon } from "@lucide/vue";
import { ElMessage, cleanIpcError } from "../envora-message";
import EnvoraDialog from "./EnvoraDialog.vue";
import { t } from "../i18n.mjs";
import { changeLanguage, languageNames, uiLanguage } from "../ui-language.mjs";
import { changeTheme, theme } from "../theme.mjs";

const open = defineModel({ default: false });
const sections = [
  { id: "general", title: "常规设置", icon: Monitor },
  { id: "storage", title: "存储位置", icon: FolderOpen },
  { id: "cache", title: "缓存管理", icon: HardDrive },
  { id: "ip", title: "IP 查询", icon: Globe },
];
const pane = ref(null);
const active = ref(sections[0].id);
async function setTheme(value) {
  try { await changeTheme(value); }
  catch { ElMessage.error("主题设置保存失败"); }
}
async function setLanguage(value) {
  try { await changeLanguage(value); }
  catch { ElMessage.error("语言设置保存失败"); }
}

function openSettings() {
  active.value = sections[0].id;
  void loadSoftwareSettings();
}

function sectionStops() {
  const { children, scrollHeight, clientHeight } = pane.value;
  const end = scrollHeight - clientHeight;
  // Reserve room to scroll between the last headings even when both are visible.
  const step = Math.min(80, end / (sections.length - 1));
  return Array.from(children, (section, index) =>
    Math.min(section.offsetTop, end - (sections.length - 1 - index) * step),
  );
}

function goToSection(id) {
  const container = pane.value;
  const index = sections.findIndex(section => section.id === id);
  active.value = id;
  container.children[index].focus({ preventScroll: true });
  container.scrollTo({ top: sectionStops()[index], behavior: "auto" });
}

function syncSection() {
  const stops = sectionStops();
  const index = stops.findLastIndex((top, i) =>
    i === 0 || pane.value.scrollTop >= top - Math.min(32, (top - stops[i - 1]) / 2),
  );
  active.value = sections[index].id;
}

const softwarePreferences = reactive({ minimizeToTray: true, hasIpLocationKey: false });
const ipLocationKey = ref("");
const ipLocationKeySaving = ref(false);
async function saveIpLocationKey(clear = false) {
  ipLocationKeySaving.value = true;
  try {
    softwarePreferences.hasIpLocationKey = await window.kernel.saveIpLocationKey(clear ? "" : ipLocationKey.value.trim());
    ipLocationKey.value = "";
    ElMessage.success(clear ? "API Key 已清除" : "API Key 已保存");
  } catch (error) { ElMessage.error(cleanIpcError(error, "保存 API Key 失败")); }
  finally { ipLocationKeySaving.value = false; }
}
const softwareStorage = reactive({ environmentCacheBytes: 0, appCacheBytes: 0, cleanableEnvironments: 0, stoppedEnvironments: 0, runningEnvironments: 0 });
const softwareSettingsLoading = ref(false);
const environmentCacheClearing = ref(false);
const appCacheClearing = ref(false);
const storageLocations = reactive({});
const rootLocationSaving = ref(false);
const storageDirectoryRows = [
  { key: 'environmentDirectory', label: '浏览器环境' },
  { key: 'kernelDirectory', label: '浏览器内核' },
  { key: 'cacheDirectory', label: '软件缓存' },
  { key: 'installationDirectory', label: '软件安装位置' },
];
async function changeStorageRootDirectory(cancel = false) {
  if (rootLocationSaving.value) return;
  rootLocationSaving.value = true;
  try {
    const locations = await (cancel ? window.kernel.cancelStorageRootDirectory() : window.kernel.chooseStorageRootDirectory());
    if (!locations) return;
    Object.assign(storageLocations, locations);
    ElMessage.success(locations.rootRestartRequired ? '主目录已保存，下次启动时迁移数据' : '已保留当前主目录');
  } catch (error) {
    ElMessage.error(cleanIpcError(error, '修改存储主目录失败'));
  } finally { rootLocationSaving.value = false; }
}
async function openStorageDirectory(key) {
  try { await window.kernel.openSoftwareStorageDirectory(key); }
  catch (error) { ElMessage.error(cleanIpcError(error, '打开目录失败')); }
}
function formatSettingsBytes(value) {
  const bytes = Number(value) || 0;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
async function loadSoftwareSettings() {
  softwareSettingsLoading.value = true;
  try {
    Object.assign(softwarePreferences, await window.kernel.getSoftwarePreferences());
    Object.assign(softwareStorage, await window.kernel.getSoftwareStorageSummary());
    if (window.kernel.getSoftwareStorageLocations) Object.assign(storageLocations, await window.kernel.getSoftwareStorageLocations());
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "读取软件设置失败"));
  } finally {
    softwareSettingsLoading.value = false;
  }
}
async function saveSoftwarePreference() {
  try {
    Object.assign(softwarePreferences, await window.kernel.saveSoftwarePreferences({ minimizeToTray: softwarePreferences.minimizeToTray }));
    ElMessage.success("设置已保存");
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "保存设置失败"));
  }
}
async function clearAllEnvironmentCaches() {
  if (environmentCacheClearing.value) return;
  environmentCacheClearing.value = true;
  try {
    const result = await window.kernel.clearAllEnvironmentCaches();
    await loadSoftwareSettings();
    const summary = t("已清理 {0} 个环境，释放 {1}", result.succeeded, formatSettingsBytes(result.clearedBytes));
    if (result.failed) {
      const reason = result.failures?.[0]?.message;
      ElMessage.warning(t("{0}；{1} 个环境未完成清理{2}", summary, result.failed, reason ? `：${reason}` : ''));
    } else if (result.succeeded) ElMessage.success(summary);
    else ElMessage.info('暂无可清理的环境缓存');
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "环境缓存清理失败"));
  } finally {
    environmentCacheClearing.value = false;
  }
}
async function clearSoftwareCache() {
  appCacheClearing.value = true;
  try {
    const result = await window.kernel.clearSoftwareCache();
    await loadSoftwareSettings();
    ElMessage.success(t("软件缓存已清理，释放 {0}", formatSettingsBytes(result.clearedBytes)));
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "软件缓存清理失败"));
  } finally {
    appCacheClearing.value = false;
  }
}
</script>

<template>
  <EnvoraDialog
    v-model="open"
    class="software-settings-dialog"
    :title="$t('软件设置')"
    width="906px"
    align-center
    destroy-on-close
    :close-on-click-modal="false"
    @open="openSettings"
  >
    <template #header="{ titleId }">
      <div class="settings-heading">
        <span><Settings :size="20" aria-hidden="true" /></span>
        <b :id="titleId">{{ $t('软件设置') }}</b>
      </div>
    </template>
    <div class="settings-layout">
      <nav :aria-label="$t('设置分类')">
        <button
          v-for="item in sections" :key="item.id"
          type="button"
          :aria-controls="'settings-' + item.id"
          :aria-current="active === item.id ? 'location' : undefined"
          @click="goToSection(item.id)"
        >
          <component :is="item.icon" :size="17" :stroke-width="1.8" aria-hidden="true" />
          {{ $t(item.title) }}
        </button>
      </nav>
      <div v-loading="softwareSettingsLoading" class="settings-content">
        <div ref="pane" class="settings-scroll" @scroll="syncSection">
          <section
            v-for="item in sections" :key="item.id"
            :id="'settings-' + item.id" :aria-labelledby="'settings-heading-' + item.id"
            :class="{ 'is-current': active === item.id }" tabindex="-1"
          >
            <div class="settings-section-head">
              <h2 :id="'settings-heading-' + item.id">{{ $t(item.title) }}</h2>
              <el-button v-if="item.id === 'cache'" text :disabled="environmentCacheClearing || appCacheClearing" @click="loadSoftwareSettings">
                <RefreshCw :size="14" aria-hidden="true" />{{ $t('刷新') }}
              </el-button>
            </div>
            <template v-if="item.id === 'general'">
              <div class="software-setting-row">
                <b id="appearance-label">{{ $t('外观主题') }}</b>
                <div class="theme-picker" role="group" aria-labelledby="appearance-label">
                  <button type="button" :aria-pressed="theme === 'light'" @click="setTheme('light')">
                    <Sun :size="16" />{{ $t('浅色') }}
                  </button>
                  <button type="button" :aria-pressed="theme === 'dark'" @click="setTheme('dark')">
                    <Moon :size="16" />{{ $t('深色') }}
                  </button>
                </div>
              </div>
              <div class="software-setting-row">
                <div><b>{{ $t('界面语言') }}</b><small>{{ $t('仅更改软件界面语言，不影响浏览器环境。') }}</small></div>
                <el-select class="language-select" :model-value="uiLanguage" :aria-label="$t('界面语言')" @update:model-value="setLanguage">
                  <template #label>{{ languageNames[uiLanguage] }}</template>
                  <el-option v-for="(label, code) in languageNames" :key="code" :label="label" :value="code" />
                </el-select>
              </div>
              <div class="software-setting-row">
                <div><b>{{ $t('关闭窗口时最小化到系统托盘') }}</b><small>{{ $t('关闭主窗口后，软件将继续在后台运行。') }}</small></div>
                <el-switch v-model="softwarePreferences.minimizeToTray" :aria-label="$t('最小化到系统托盘')" @change="saveSoftwarePreference" />
              </div>
            </template>
            <template v-else-if="item.id === 'storage'">
              <div class="storage-root-field">
                <label for="storage-root-directory">{{ $t('存储主目录') }}</label>
                <div class="storage-root-control">
                  <el-input id="storage-root-directory" :model-value="storageLocations.configuredRootDirectory || ''" readonly :placeholder="$t('正在读取存储位置')" :title="storageLocations.configuredRootDirectory" />
                  <el-button type="primary" :loading="rootLocationSaving" :disabled="!storageLocations.rootDirectory" @click="changeStorageRootDirectory()">{{ $t('更改主目录') }}</el-button>
                  <el-button :disabled="!storageLocations.rootDirectory || rootLocationSaving" @click="openStorageDirectory('rootDirectory')">{{ $t('打开当前目录') }}</el-button>
                </div>
              </div>
              <div class="storage-root-contents"><span>{{ $t('软件数据') }}</span><span>{{ $t('浏览器环境') }}</span><span>{{ $t('浏览器内核') }}</span><span>{{ $t('扩展与缓存') }}</span></div>
              <p class="storage-location-note">{{ $t('更改主目录后，下次启动时将数据迁移至 EnvoraData，并保留原目录备份。') }}</p>
              <div v-if="storageLocations.rootRestartRequired" class="storage-location-pending" role="status">
                <div><b>{{ $t('下次启动时迁移') }}</b><span>{{ $t('当前仍使用：') }}{{ storageLocations.rootDirectory }}</span></div>
                <el-button text :disabled="rootLocationSaving" @click="changeStorageRootDirectory(true)">{{ $t('取消更改') }}</el-button>
              </div>
              <p v-if="storageLocations.rootLocationError" class="storage-location-error" role="alert">{{ storageLocations.rootLocationError }}</p>
              <details class="storage-directory-details">
                <summary>{{ $t('查看目录详情') }}</summary>
                <div class="storage-directory-list">
                  <div v-for="row in storageDirectoryRows" :key="row.key" class="storage-directory-row">
                    <label>{{ $t(row.label) }}</label>
                    <span class="storage-directory-path" :title="storageLocations[row.key]">{{ storageLocations[row.key] || $t('尚未创建') }}</span>
                    <el-button text :disabled="!storageLocations[row.key]" @click="openStorageDirectory(row.key)">{{ $t('打开') }}</el-button>
                  </div>
                </div>
                <p class="storage-location-note">{{ $t('软件安装位置由安装程序管理。旧版单独设置的缓存位置会在迁移主目录后统一。') }}</p>
                <p v-if="storageLocations.cacheLocationError" class="storage-location-error">{{ storageLocations.cacheLocationError }}</p>
              </details>
            </template>
            <template v-else-if="item.id === 'cache'">
              <p class="settings-note">{{ $t('环境关闭后自动清理缓存，保留登录数据。') }}</p>
              <div class="software-setting-row">
                <div>
                  <b>{{ $t('环境缓存') }} <strong>{{ formatSettingsBytes(softwareStorage.environmentCacheBytes) }}</strong></b>
                  <small>{{ $t('页面、代码与图形缓存 ·') }} {{ softwareStorage.cleanableEnvironments ? $t('{0} 个环境可清理', softwareStorage.cleanableEnvironments) : $t('暂无缓存可清理') }}</small>
                  <small v-if="softwareStorage.runningEnvironments">{{ $t('跳过') }} {{ softwareStorage.runningEnvironments }} {{ $t('个运行中环境') }}</small>
                </div>
                <el-button :loading="environmentCacheClearing" :disabled="!softwareStorage.cleanableEnvironments || appCacheClearing" @click="clearAllEnvironmentCaches">{{ $t('清理环境缓存') }}</el-button>
              </div>
              <div class="software-setting-row">
                <div>
                  <b>{{ $t('软件缓存') }} <strong>{{ formatSettingsBytes(softwareStorage.appCacheBytes) }}</strong></b>
                  <small>{{ $t('清理临时文件，保留软件设置和浏览器内核。') }}</small>
                </div>
                <el-button :loading="appCacheClearing" :disabled="environmentCacheClearing || !softwareStorage.appCacheBytes" @click="clearSoftwareCache">{{ $t('清理软件缓存') }}</el-button>
              </div>
            </template>
            <template v-else-if="item.id === 'ip'">
              <p class="settings-note">{{ $t('默认查询失败时，使用 IP2Location 查询 IP 归属地。') }}</p>
              <div class="storage-root-field">
                <label for="ip-location-key">{{ $t('备用 API Key') }} <span class="settings-optional">{{ $t('选填') }}</span></label>
                <div class="ip-location-control">
                  <el-input id="ip-location-key" v-model="ipLocationKey" type="password" autocomplete="off"
                    :disabled="ipLocationKeySaving"
                    :placeholder="softwarePreferences.hasIpLocationKey ? $t('已保存，输入新 Key 可替换') : $t('输入 IP2Location API Key')"
                    @keyup.enter="ipLocationKey.trim() && !ipLocationKeySaving && saveIpLocationKey()" />
                  <el-button type="primary" :loading="ipLocationKeySaving" :disabled="!ipLocationKey.trim()" @click="saveIpLocationKey()">{{ $t('保存') }}</el-button>
                  <el-button v-if="softwarePreferences.hasIpLocationKey" :disabled="ipLocationKeySaving" @click="saveIpLocationKey(true)">{{ $t('清除') }}</el-button>
                </div>
              </div>
            </template>
          </section>
        </div>
      </div>
    </div>
  </EnvoraDialog>
</template>

<style scoped>
.settings-heading, .settings-section-head, .software-setting-row {
  display: flex;
  align-items: center;
  gap: 12px;
}
.settings-heading { color: var(--envora-ink); }
.settings-heading > span {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  color: var(--envora-blue);
  background: var(--envora-blue-soft);
}
.settings-layout {
  display: grid;
  grid-template-columns: 184px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  height: min(546px, calc(100dvh - 126px));
  --envora-chinese-letter-spacing: .5px;
}
nav {
  display: block;
  margin: 0;
  padding: 18px 12px;
  background: var(--envora-canvas);
  border-right: 1px solid var(--envora-panel-border);
  overflow: auto;
}
nav button {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  height: 42px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 9px;
  color: var(--envora-text);
  background: transparent;
  font: inherit;
  cursor: pointer;
}
nav button + button { margin-top: 6px; }
nav button:hover { background: var(--envora-edit-hover); color: var(--envora-edit-ink); }
nav button[aria-current] {
  background: white;
  border-color: var(--envora-panel-border);
  box-shadow: 0 2px 6px rgba(var(--envora-blue-rgb), .08);
  color: var(--envora-blue);
  font-weight: 600;
}
.settings-content { min-height: 0; }
.settings-scroll {
  position: relative;
  height: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  padding: 0 28px;
  scrollbar-width: thin;
  scrollbar-color: #cddbf1 transparent;
}
.settings-scroll > section { padding: 24px 0; outline: 0; }
.settings-scroll > section + section { border-top: 1px solid var(--envora-panel-border); }
.settings-section-head { justify-content: space-between; }
.settings-section-head h2 {
  position: relative;
  margin: 0;
  color: var(--envora-ink);
  font-size: 17px;
  font-weight: 600;
  line-height: 24px;
}
.is-current h2::before {
  content: "";
  position: absolute;
  left: -13px;
  top: 4px;
  height: 16px;
  width: 3px;
  border-radius: 2px;
  background: var(--envora-blue);
}
.settings-section-head .el-button { height: 26px; padding: 0 6px; color: var(--envora-blue); }
.settings-section-head svg { margin-right: 6px; }
.settings-note, .software-setting-row small {
  color: var(--envora-muted);
  font-size: 12px;
  line-height: 1.6;
}
.settings-note { margin: 7px 0 0; }
.software-setting-row { justify-content: space-between; gap: 16px; margin-top: 16px; }
.software-setting-row .language-select { width: 154px; flex: 0 0 154px; }
.theme-picker {
  display: flex;
  width: 154px;
  box-sizing: border-box;
  padding: 3px;
  border: 1px solid var(--envora-border);
  border-radius: 9px;
  background: var(--envora-canvas);
}
.theme-picker button {
  flex: 1;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--envora-muted);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.theme-picker button:hover { color: var(--envora-ink); }
.theme-picker button[aria-pressed="true"] {
  color: var(--envora-blue);
  background: var(--envora-white);
  border-color: var(--el-color-primary-light-7);
  box-shadow: 0 2px 5px rgba(var(--envora-shadow-rgb), .15);
  font-weight: 600;
}
.software-setting-row + .software-setting-row { padding-top: 16px; border-top: 1px solid #edf2fa; }
.software-setting-row > div:first-child { display: grid; gap: 5px; }
.software-setting-row b { color: var(--envora-ink); font-size: 14px; font-weight: 500; }
.software-setting-row strong { margin-left: 8px; font-weight: 600; color: var(--envora-blue); font-variant-numeric: tabular-nums; }
@media (max-width: 780px) {
  .settings-layout { grid-template-columns: 140px minmax(0, 1fr); }
  nav { padding-inline: 8px; }
  nav button { padding-inline: 10px; gap: 8px; }
  .settings-scroll { padding-inline: 20px; }
}
</style>
