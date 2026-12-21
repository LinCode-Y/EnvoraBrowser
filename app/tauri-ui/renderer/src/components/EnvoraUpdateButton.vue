<script setup>
import { t } from "../i18n.mjs";
import { computed } from "vue";

const props = defineProps({
  state: { type: Object, required: true },
  busy: { type: String, default: "" },
});
defineEmits(["check"]);

const checking = computed(() => props.busy === "check" || props.state.status === "checking");
// Keep the version visible while an existing offer is being rechecked.
const caption = computed((previous) => {
  switch (props.state.status) {
    case "checking": return previous || "";
    case "available": return "发现新版";
    case "downloading": return "下载中";
    case "downloaded": return "更新就绪";
    default: return "";
  }
});
const version = computed(() => props.state.version ? `v${props.state.version}` : "");
const label = computed(() => {
  if (checking.value) return "正在检查更新";
  switch (props.state.status) {
    case "available": return t("发现新版本 {0}，点击检查更新", version.value);
    case "downloading": return "查看下载进度";
    case "downloaded": return "更新已就绪，点击查看";
    case "installing": return "正在准备安装";
    default: return "检查更新";
  }
});
</script>

<template>
  <button
    type="button"
    class="software-update-button"
    :class="{ 'has-update': caption, 'is-checking': checking }"
    :title="$t(label)"
    :aria-label="$t(label)"
    :aria-busy="checking"
    :disabled="busy === 'check' || state.status === 'installing'"
    @click="$emit('check')"
  >
    <span class="update-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24">
        <path v-if="!caption || checking" class="update-ring" d="M13.8 2.97a9.2 9.2 0 1 0 7.23 7.23" />
        <path v-if="!caption && !checking" class="update-spark" d="M19 1q.7 3.3 4 4-3.3.7-4 4-.7-3.3-4-4 3.3-.7 4-4Z" />
        <path v-if="state.status === 'downloaded'" d="m7 12 3.3 3.3 6.7-7" />
        <path v-else-if="state.status === 'downloading'" d="M12 7v10m-4-4 4 4 4-4" />
        <path v-else d="M12 16.5v-9m-4 4 4-4 4 4" />
      </svg>
    </span>
    <template v-if="caption">
      <span class="update-caption">{{ $t(caption) }}</span>
      <span v-if="version" class="update-version">{{ version }}</span>
      <svg class="update-more" viewBox="0 0 16 16" aria-hidden="true">
        <path d="m6 4 4 4-4 4" />
      </svg>
    </template>
  </button>
</template>

<style scoped>
.software-update-button {
  --envora-chinese-letter-spacing: .4px;
  box-sizing: border-box;
  height: 36px;
  min-width: 36px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0;
  border: 1px solid #dce7fc;
  border-radius: 18px;
  background: #f4f8ff;
  color: #3169ec;
  font: 600 13px/16px var(--font-sans);
  white-space: nowrap;
  cursor: pointer;
}
.update-mark {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border-radius: 50%;
}
.software-update-button svg {
  width: 100%;
  height: 100%;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.9;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.update-ring { transform-origin: center; }
.update-spark { fill: #16ace9; stroke: none; }
.update-version {
  max-width: 12ch;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #4964b7;
  font-family: "Segoe UI", sans-serif;
  text-box: trim-both text;
  font-variant-numeric: tabular-nums;
}
.software-update-button.has-update {
  padding: 0 9px 0 2px;
  border-color: #d2dfff;
  background: linear-gradient(105deg, #e9f6ff, #eef2ff 70%, #f2f0ff);
  color: #275cd8;
}
.has-update .update-mark {
  width: 30px;
  height: 30px;
  margin-right: 2px;
  color: white;
  background: linear-gradient(135deg, #0db9fc, #386df8 56%, #6554f2);
  box-shadow: 0 2px 4px #355fe52b;
}
.has-update .update-mark svg { stroke-width: 2.2; }
.software-update-button .update-more {
  width: 16px;
  height: 16px;
  stroke-width: 1.6;
}
.software-update-button:hover:not(:disabled) {
  border-color: #adc6ff;
  box-shadow: 0 2px 8px #356df320;
}
.software-update-button:focus-visible { outline: 2px solid var(--envora-blue); outline-offset: 2px; }
.software-update-button:disabled { cursor: wait; }
@media (prefers-reduced-motion: no-preference) {
  .software-update-button { transition: border-color .16s, box-shadow .16s; }
  .update-more { transition: transform .16s; }
  .has-update:hover:not(:disabled) .update-more { transform: translateX(2px); }
  .is-checking .update-ring { animation: update-spin .9s linear infinite; }
}
@keyframes update-spin { to { transform: rotate(360deg); } }
</style>
