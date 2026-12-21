<script setup>
import { computed, onMounted, ref } from "vue";
import { Minus } from "@lucide/vue";

const props = defineProps({ batch: { type: Object, required: true } });
const panel = ref(null);
const items = computed(() => Array.from(props.batch.items.values()));
const stats = computed(() => {
  let totalProgress = 0, success = 0, failed = 0;
  let current;
  for (const item of items.value) {
    if (item.state === "success") success++;
    else if (item.state === "failed") failed++;
    else if (!current || current.progress < item.progress) current = item;
    totalProgress += item.progress;
  }
  const total = items.value.length;
  const done = success + failed;
  return {
    total, done, success, failed, current,
    percent: done === total ? 100 : Math.min(99, Math.floor(totalProgress / total)),
  };
});

onMounted(() => panel.value.showModal());
</script>

<template>
  <dialog ref="panel" class="batch-launch" aria-labelledby="batch-launch-title">
    <div class="launch-orbit" :class="{ complete: !stats.current, warning: !stats.current && stats.failed }"
      :style="{ '--progress': stats.percent }">
      <svg class="launch-ring" viewBox="0 0 224 224" aria-hidden="true">
        <defs>
          <linearGradient id="batch-arc" gradientUnits="userSpaceOnUse" x1="30" y1="45" x2="184" y2="186">
            <stop stop-color="#6862ef" />
            <stop offset=".52" stop-color="#3776fa" />
            <stop offset="1" stop-color="#18c5ed" />
          </linearGradient>
        </defs>
        <circle class="track" cx="112" cy="112" r="98" />
        <circle class="arc" cx="112" cy="112" r="98" pathLength="100" transform="rotate(-90 112 112)" />
        <g v-if="stats.current" class="tip" transform="rotate(-90 112 112)">
          <circle class="pulse" cx="112" cy="112" r="98" pathLength="100" stroke-width="21" />
          <circle cx="112" cy="112" r="98" pathLength="100" stroke-width="12" stroke="white" />
          <circle cx="112" cy="112" r="98" pathLength="100" stroke-width="8" />
        </g>
      </svg>
      <h2 id="batch-launch-title">{{ stats.current ? $t('正在批量启动') : stats.failed ? $t('批量启动已结束') : $t('批量启动完成') }}</h2>
      <div class="percent" role="progressbar" :aria-label="$t('批量启动总进度')" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="stats.percent">
        {{ stats.percent }}<span>%</span>
      </div>
      <div class="batch-counts" role="status">
        <span>{{ $t('已启动') }} <b>{{ stats.success }}</b> / {{ stats.total }}</span>
        <small v-if="stats.failed || batch.skipped">
          <span v-if="stats.failed" class="failed">{{ $t('失败') }} {{ stats.failed }} {{ $t('个') }}</span>
          <span v-if="batch.skipped">{{ $t('已跳过') }} {{ batch.skipped }} {{ $t('个') }}</span>
        </small>
        <small v-else-if="stats.current" :title="stats.current.name">{{ $t(stats.current.message) }}</small>
      </div>
    </div>
    <button type="button" :title="$t('收起进度，继续后台启动')" :aria-label="$t('收起启动进度')" @click="panel.close()">
      <Minus :size="16" aria-hidden="true" />
    </button>
  </dialog>
</template>

<style scoped>
.batch-launch {
  position: fixed;
  inset: 0;
  margin: auto;
  padding: 0;
  width: 224px;
  height: 224px;
  overflow: visible;
  border: none;
  background: transparent;
  color: var(--envora-text);
  font: 13px/1.5 var(--font-sans);
  font-variant-numeric: tabular-nums;
  --envora-chinese-letter-spacing: .4px;
}
.batch-launch::backdrop { background: rgba(38, 65, 111, .09); backdrop-filter: blur(1.5px); }
.launch-orbit {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: radial-gradient(circle at 44% 34%, rgba(255,255,255,.68), rgba(243,249,255,.42) 68%, rgba(216,235,255,.32));
  backdrop-filter: blur(11px) saturate(135%);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,.96), inset 0 0 22px rgba(255,255,255,.55),
    0 14px 42px rgba(38, 84, 166, .15), 0 3px 10px rgba(38, 84, 166, .06);
}
.launch-ring {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
}
.launch-ring circle { fill: none; stroke-linecap: round; }
.track, .arc { stroke-width: 6; }
.track { stroke: rgba(112, 143, 204, .2); }
.arc { stroke: url(#batch-arc); stroke-dasharray: 100; }
.tip { stroke: var(--envora-blue); stroke-dasharray: 0 100; }
.arc, .tip {
  stroke-dashoffset: calc(100 - var(--progress));
  transition: stroke-dashoffset .28s ease-out;
}
.pulse { opacity: .18; animation: pulse 1.4s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: .38; } }
h2 { margin: 0 0 6px; color: var(--envora-text); font-size: 14px; font-weight: 500; }
.percent { color: #244dbb; font-size: 46px; font-weight: 600; line-height: 1.15; letter-spacing: -1.5px; }
.percent span { margin-left: 3px; font-size: 22px; letter-spacing: 0; }
.complete .arc { stroke: #21b485; }
.complete .percent { color: #14855d; }
.warning .arc { stroke: #e7a447; }
.warning .percent { color: #ad6813; }
.batch-counts { min-height: 43px; margin-top: 8px; text-align: center; color: var(--envora-text); }
.batch-counts b { font-size: 14px; color: var(--envora-ink); }
.batch-counts small { margin-top: 4px; display: flex; justify-content: center; gap: 9px; color: var(--envora-muted); font-size: 12px; }
.failed { color: #bc4556; }
button {
  display: grid;
  place-items: center;
  position: absolute;
  top: 0;
  right: 0;
  width: 29px;
  height: 29px;
  padding: 0;
  border: 1px solid white;
  border-radius: 50%;
  background: rgba(255, 255, 255, .86);
  color: var(--envora-muted);
  box-shadow: var(--shadow-md);
  cursor: pointer;
  opacity: 0;
  transition: opacity .15s;
}
.batch-launch:hover button, button:focus-visible { opacity: 1; }
button:hover { background: var(--envora-edit-hover); color: var(--envora-edit-ink); }
</style>
