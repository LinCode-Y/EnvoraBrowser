<script setup>
import { computed } from 'vue';
import { Activity, CircleCheck, CircleAlert, LoaderCircle, RefreshCw, Play } from '@lucide/vue';
import { countryFlagUrl } from '../country-flags.mjs';

const props = defineProps({
  checking: Boolean,
  result: Object,
  error: String,
});
defineEmits(['check']);

const address = computed(() => props.result?.ip || props.result?.exitIp);
const flag = computed(() => countryFlagUrl(props.result?.country));
const location = computed(() => {
  const { country, region, city } = props.result || {};
  const parts = [country?.trim().toUpperCase(), region, city]
    .map(value => value?.trim()).filter(Boolean);
  return parts.filter((value, i) =>
    parts.findIndex(part => part.toLowerCase() === value.toLowerCase()) === i
  ).join(' · ');
});
const state = computed(() => {
  if (props.checking) return 'checking';
  if (props.error) return 'failed';
  if (props.result?.cached) return 'cached';
  return address.value ? 'connected' : 'idle';
});
const labels = {
  idle: '连接测试', checking: '连接测试', connected: '连接正常',
  cached: '上次检测结果', failed: '连接失败',
};
const retry = computed(() => ['connected', 'failed'].includes(state.value));
</script>

<template>
  <div class="proxy-test-box" :class="state">
    <div class="test-header">
      <div class="test-status" role="status">
        <CircleCheck v-if="state === 'connected'" :size="18" fill="currentColor" stroke="white" />
        <CircleAlert v-else-if="state === 'failed'" :size="17" />
        <Activity v-else :size="17" />
        <b>{{ $t(labels[state]) }}</b>
        <span v-if="state === 'connected' && Number(result.latency) > 0" class="latency">
          {{ $t('延迟') }} {{ result.latency }} ms
        </span>
      </div>
      <el-button class="proxy-check-button" :disabled="checking" @click="$emit('check')">
        <LoaderCircle v-if="checking" class="test-spinner" :size="14" />
        <RefreshCw v-else-if="retry" :size="14" />
        <Play v-else :size="14" fill="currentColor" />
        {{ checking ? $t('检测中…') : retry ? $t('重新检测') : $t('检测代理') }}
      </el-button>
    </div>
    <dl v-if="state === 'connected' || state === 'cached'" class="proxy-result-card">
      <dt>{{ $t('出口 IP') }}</dt>
      <dd class="address">{{ address }}</dd>
      <dt>{{ $t('归属地') }}</dt>
      <dd><img v-if="flag" :src="flag" alt="" /><span>{{ location || '—' }}</span></dd>
    </dl>
    <p v-else-if="state === 'failed'" role="alert">{{ $t(error) }}</p>
  </div>
</template>

<style scoped>
.proxy-test-box {
  --envora-chinese-letter-spacing: .5px;
  min-width: 0;
  padding: 10px 15px;
  background: var(--envora-canvas);
  color: var(--envora-ink);
  border: 1px solid var(--envora-panel-border);
  border-radius: 10px;
  line-height: 20px;
}
.proxy-test-box:is(.connected, .failed, .cached) { background: var(--envora-white); }
.test-header, .test-status, dd {
  display: flex;
  align-items: center;
  gap: 8px;
}
.test-header { justify-content: space-between; }
.test-status { flex-wrap: wrap; row-gap: 3px; font-size: 14px; }
.test-status b { font-weight: 600; }
.test-status > svg, .checking .test-status { color: var(--envora-blue); }
.connected .test-status, .connected .test-status > svg { color: #11845e; }
.failed .test-status, .failed .test-status > svg { color: #bc4556; }
.latency {
  margin-left: 4px;
  padding-left: 12px;
  border-left: 1px solid var(--envora-panel-border);
  font-size: 13px;
  line-height: 14px;
  font-variant-numeric: tabular-nums;
  color: var(--envora-muted);
  white-space: nowrap;
}
.test-header .proxy-check-button {
  flex: none;
  min-width: 102px;
  height: 32px;
  padding: 0 12px;
  font-size: 13px;
  color: var(--envora-blue);
}
.proxy-check-button svg { margin-right: 6px; }
@media (prefers-reduced-motion: no-preference) {
  .test-spinner { animation: proxy-spin .85s linear infinite; }
}
@keyframes proxy-spin { to { transform: rotate(360deg); } }
.proxy-result-card, p {
  margin: 10px 0 0;
  padding: 12px 0 4px;
  border-top: 1px solid var(--envora-panel-border);
  overflow-wrap: anywhere;
  font-size: 13px;
}
.proxy-result-card {
  display: grid;
  grid-template-columns: 62px minmax(0, 1fr);
  gap: 8px 10px;
}
dt, p { color: var(--envora-muted); }
dt { font-size: 13px; }
dd { margin: 0; min-width: 0; text-align: left; font-weight: 500; }
.address {
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  user-select: text;
}
dd img { width: 20px; height: 14px; border-radius: 3px; flex: none; }
</style>
