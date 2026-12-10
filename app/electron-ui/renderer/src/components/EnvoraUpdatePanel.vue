<script setup>
import { computed } from 'vue';
import { Download, RefreshRight, CircleCheck, Warning, Upload } from '@element-plus/icons-vue';

const props = defineProps({
  state: { type: Object, required: true },
  currentVersion: { type: String, default: '' },
  busy: { type: String, default: '' },
  preferencesBusy: Boolean,
  dialog: Boolean,
});
const emit = defineEmits(['action', 'auto-check', 'dismiss']);
const status = computed(() => props.state.status);
const isReady = computed(() => status.value === 'downloaded');
const installFailed = computed(() => status.value === 'error' && props.state.errorAction === 'install');
const canDownload = computed(() => status.value === 'available' || (status.value === 'error' && props.state.errorAction === 'download'));
const percent = computed(() => Math.round(Math.max(0, Math.min(100, Number(props.state.progress?.percent) || 0))));
const statusTitle = computed(() => ({
  idle: '检查是否有可用更新', checking: '正在检查新版本', available: `发现新版本 v${props.state.version}`,
  'not-available': '当前已是最新版本', downloading: `正在下载 v${props.state.version}`,
  downloaded: '下载完成，可以安装了', installing: '正在准备安装', error: '更新暂未完成', unsupported: '暂不支持软件内更新',
}[status.value] || '软件更新'));
const statusIcon = computed(() => ['downloaded', 'not-available'].includes(status.value) ? CircleCheck : status.value === 'error' ? Warning : Download);
const primary = computed(() => {
  if (isReady.value) return { action: 'install', label: '重启并安装', icon: Upload };
  if (canDownload.value) return { action: 'download', label: status.value === 'error' ? '重新下载' : '立即下载', icon: Download };
  return { action: 'check', label: status.value === 'checking' ? '正在检查' : '检查更新', icon: RefreshRight };
});
function bytes(value) {
  const amount = Math.max(0, Number(value) || 0);
  if (amount < 1024) return `${Math.round(amount)} B`;
  if (amount < 1024 ** 2) return `${(amount / 1024).toFixed(1)} KB`;
  if (amount < 1024 ** 3) return `${(amount / 1024 ** 2).toFixed(1)} MB`;
  return `${(amount / 1024 ** 3).toFixed(2)} GB`;
}
function date(value) {
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
</script>

<template>
  <article class="software-settings-card software-update-card" :class="{ 'update-in-dialog': dialog }">
    <div class="software-settings-card-head">
      <span><Download /></span>
      <div><b>{{ dialog ? 'Envora' : '软件更新' }}</b><small>当前版本 {{ state.currentVersion || currentVersion ? `v${state.currentVersion || currentVersion}` : '—' }}</small></div>
    </div>
    <div class="update-summary" :class="{ 'update-summary-error': status === 'error', 'update-summary-ready': isReady }" role="status" aria-live="polite">
      <component :is="statusIcon" aria-hidden="true" />
      <div><b>{{ statusTitle }}</b><span v-if="state.version && isReady">v{{ state.version }}</span><small v-if="state.releaseDate && (canDownload || isReady)">发布于 {{ date(state.releaseDate) }}</small></div>
    </div>
    <p v-if="state.error && ['error', 'unsupported'].includes(status)" class="update-error" role="alert">{{ state.error }}</p>
    <div v-if="status === 'downloading'" class="update-download-progress">
      <el-progress :percentage="percent" :stroke-width="7" aria-label="更新下载进度" />
      <div class="update-download-details"><span>{{ bytes(state.progress?.transferred) }}<template v-if="state.progress?.total"> / {{ bytes(state.progress.total) }}</template></span><span v-if="state.progress?.bytesPerSecond">{{ bytes(state.progress.bytesPerSecond) }}/s</span></div>
    </div>
    <p v-if="status === 'downloading'" class="update-hint">下载期间可以继续使用，安装将在你确认后进行。</p>
    <p v-else-if="isReady" class="update-hint">请先关闭正在运行的浏览器环境。升级会保留环境、登录数据和设置。</p>
    <p v-else-if="status === 'installing'" class="update-hint">软件即将退出，安装完成后重新打开。</p>
    <details v-if="state.releaseNotes && (state.version || status === 'available')" class="update-release-notes" :open="dialog">
      <summary>更新说明</summary>
      <div>{{ state.releaseNotes }}</div>
    </details>
    <div class="update-actions">
      <el-button v-if="status === 'downloading'" :loading="busy === 'cancel'" :disabled="busy === 'cancel'" @click="emit('action', 'cancel')">取消下载</el-button>
      <el-button v-else type="primary" :icon="primary.icon" :loading="Boolean(busy) || status === 'checking' || status === 'installing'" :disabled="!state.supported || status === 'installing' || installFailed || Boolean(busy)" @click="emit('action', primary.action)">{{ installFailed ? '请重新打开软件后再试' : status === 'installing' ? '正在准备安装' : primary.label }}</el-button>
      <el-button v-if="dialog && status !== 'installing'" @click="emit('dismiss')">{{ isReady ? '稍后安装' : status === 'downloading' ? '后台下载' : '稍后' }}</el-button>
      <span v-if="state.lastCheckedAt && !dialog" class="update-last-checked">上次检查 {{ date(state.lastCheckedAt) }}</span>
    </div>
    <div class="software-setting-row update-auto-check">
      <div><b>自动检查更新</b><small>启动后及运行期间定期检查</small></div>
      <el-switch :model-value="state.autoCheck" :loading="preferencesBusy" :disabled="!state.supported || preferencesBusy || status === 'installing'" aria-label="自动检查更新" @change="emit('auto-check', $event)" />
    </div>
  </article>
</template>

<style scoped>
.software-update-card { grid-column: 1 / -1; }
.software-update-card .software-settings-card-head small { display: block; margin-top: 4px; color: var(--envora-muted, #61758f); font-size: 12px; }
.update-in-dialog { padding: 0; border: 0; border-radius: 0; }
.update-summary { display: flex; align-items: center; gap: 12px; margin-top: 20px; padding: 16px; border: 1px solid #e4eaf6; border-radius: 10px; background: #f6f8fd; color: #4267a5; }
.update-summary > svg { width: 22px; height: 22px; flex-shrink: 0; }
.update-summary > div { min-width: 0; }
.update-summary b { font-size: 14px; font-weight: 600; }
.update-summary span { margin-left: 10px; font-size: 13px; }
.update-summary small { display: block; margin-top: 5px; font-size: 12px; color: var(--envora-muted, #61758f); }
.update-summary-ready { color: #368367; background: #f1f9f5; border-color: #dceee3; }
.update-summary-error { color: #a16e32; background: #fff9f0; border-color: #f2e6cf; }
.update-error { margin: 12px 0 0; font-size: 13px; line-height: 1.7; color: #b04f4f; overflow-wrap: anywhere; }
.update-download-progress { margin-top: 18px; }
.update-download-details { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-top: 7px; color: var(--envora-muted, #61758f); font-size: 12px; font-variant-numeric: tabular-nums; }
.update-hint { margin: 12px 0 0; line-height: 1.7; font-size: 12px; color: var(--envora-muted, #61758f); }
.update-release-notes { margin-top: 16px; color: var(--envora-text, #536984); font-size: 13px; }
.update-release-notes summary { cursor: pointer; color: #4267a5; }
.update-release-notes > div { max-height: 220px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; margin-top: 12px; line-height: 1.8; padding-right: 8px; }
.update-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 18px; }
.update-actions :deep(.el-button + .el-button) { margin-left: 0; }
.update-last-checked { margin-left: auto; font-size: 12px; color: var(--envora-muted, #61758f); }
.update-auto-check { margin-top: 20px; padding-top: 16px; border-top: 1px solid #edf1f7; }
.update-auto-check small { display: block; margin-top: 4px; }
@media (max-width: 620px) { .update-last-checked { width: 100%; margin-left: 0; } }
</style>
