<script setup>
import { inject, ref, onMounted, onUnmounted } from "vue";
import { Refresh } from "@element-plus/icons-vue";
import EnvoraSelectionBar from './EnvoraSelectionBar.vue';
const refresh = inject("envoraRefreshTable", () => {});
const refreshing = inject("envoraTableRefreshing", ref(false));
defineProps({ selectedCount: { type: Number, default: 0 }, selecting: Boolean, batchBusy: Boolean });
defineEmits(['select-all', 'clear-selection']);
const toolbar = ref(null);
const selectionBounds = ref({});
let observer;
function updateSelectionBounds() {
  const main = toolbar.value?.closest('main');
  if (!main) return;
  const rect = main.getBoundingClientRect();
  selectionBounds.value = { left: rect.left, width: rect.width, bottom: Math.max(0, window.innerHeight - rect.bottom) + 96 };
}
onMounted(() => {
  updateSelectionBounds();
  observer = new ResizeObserver(updateSelectionBounds);
  if (toolbar.value?.closest('main')) observer.observe(toolbar.value.closest('main'));
  window.addEventListener('resize', updateSelectionBounds);
});
onUnmounted(() => { observer?.disconnect(); window.removeEventListener('resize', updateSelectionBounds); });
</script>
<template>
  <div ref="toolbar" class="envora-toolbar">
    <div class="toolbar-search-content"><slot /></div>
    <div class="toolbar-query-actions"><el-button :icon="Refresh" :loading="refreshing" title="刷新并清空筛选" aria-label="刷新" @click="refresh" /></div>
    <fieldset v-if="selectedCount > 0 && $slots['selection-extra']" class="envora-batch-row" :disabled="selecting || batchBusy" aria-label="其他批量操作"><slot name="selection-extra" /></fieldset>
    <EnvoraSelectionBar v-if="selectedCount > 0 && $slots.batch" :count="selectedCount" :bounds="selectionBounds" :selecting="selecting" :busy="batchBusy" @select-all="$emit('select-all')" @clear="$emit('clear-selection')"><slot name="batch" /></EnvoraSelectionBar>
  </div>
</template>
<style scoped>
.envora-toolbar {
  --envora-control-height: 36px;
  --envora-control-radius: 6px;
  --el-component-size: var(--envora-control-height);
  box-sizing: border-box;
  flex-shrink: 0;
  height: auto !important;
  min-height: 0 !important;
  padding: 14px 16px !important;
  margin: 10px 0 8px !important;
  border: 1px solid var(--envora-border) !important;
  border-radius: 10px !important;
  background: var(--envora-white) !important;
  box-shadow: 0 2px 8px rgba(24, 32, 48, 0.055) !important;
}

.envora-shell .envora-toolbar :deep(.environment-filter-bar) {
  height: auto !important;
  min-height: var(--envora-control-height);
  padding: 0 !important;
  margin: 0;
  align-items: center;
  gap: 12px;
}
.envora-toolbar.team-toolbar {
  align-items: center;
  flex-wrap: wrap;
  /* Optional extra actions expand beneath filters; primary actions float. */
  gap: 0 12px;
}

/* Own toolbar geometry here, including legacy page-specific button styles. */
.envora-shell .envora-toolbar :deep(.el-button),
.envora-shell .envora-toolbar :deep(.el-input),
.envora-shell .envora-toolbar :deep(.el-select),
.envora-shell .envora-toolbar :deep(.el-input__wrapper),
.envora-shell .envora-toolbar :deep(.el-select__wrapper) {
  box-sizing: border-box;
  height: var(--envora-control-height) !important;
  min-height: var(--envora-control-height) !important;
  border-radius: var(--envora-control-radius) !important;
  font-size: 14px;
}
.envora-shell .envora-toolbar :deep(.el-input__wrapper),
.envora-shell .envora-toolbar :deep(.el-select__wrapper),
.envora-shell .envora-toolbar :deep(.el-button) {
  padding: 0 12px !important;
}
.envora-shell .envora-toolbar :deep(.el-input__inner) {
  height: calc(var(--envora-control-height) - 2px);
  line-height: calc(var(--envora-control-height) - 2px);
}
.envora-shell .envora-toolbar :deep(.el-button + .el-button) {
  margin-left: 0;
}
.envora-shell .envora-toolbar :deep(.el-button.is-circle),
.envora-shell .envora-toolbar :deep(.environment-refresh),
.envora-shell .envora-toolbar :deep(.team-refresh) {
  width: var(--envora-control-height) !important;
  min-width: var(--envora-control-height);
  padding: 0 !important;
}
.envora-shell .envora-toolbar :deep(.reset-btn) {
  width: auto;
}
.envora-toolbar :deep(.filter-main-group),
.envora-toolbar :deep(.filter-action-group),
.envora-toolbar :deep(.environment-batch-actions),
.envora-toolbar :deep(.team-toolbar-actions) {
  align-items: center;
  min-height: var(--envora-control-height);
}
.envora-toolbar :deep(.el-dropdown) {
  vertical-align: middle;
}
/* Matching search and select surfaces across all filter cards. */
.envora-shell .envora-toolbar :deep(.el-input__wrapper),
.envora-shell .envora-toolbar :deep(.el-select__wrapper) {
  background: #fff !important;
  border: 0 !important;
  box-shadow: 0 0 0 1px #b8c7df inset !important;
  transition: box-shadow 0.15s;
}
.envora-shell .envora-toolbar :deep(.el-input__wrapper:hover),
.envora-shell .envora-toolbar :deep(.el-select__wrapper:hover) {
  box-shadow: 0 0 0 1px #8ba6d2 inset !important;
}
.envora-shell .envora-toolbar :deep(.el-input__wrapper.is-focus),
.envora-shell .envora-toolbar :deep(.el-select__wrapper.is-focused) {
  box-shadow: 0 0 0 1.5px var(--envora-blue) inset !important;
}

/* Pages can retain secondary batch tools beneath the filter fields. */
.envora-batch-row { flex:0 0 100%;width:100%;min-width:0;box-sizing:border-box;margin:12px 0 0;padding:10px 0 0;border:0;border-top:1px solid var(--envora-border);display:flex;align-items:center;gap:8px;flex-wrap:wrap; }
.envora-batch-row:disabled { opacity:.6; }
.envora-shell .envora-toolbar .envora-batch-row :deep(.el-button) { height:30px !important;min-height:30px !important;padding:0 10px !important;font-size:12px; }
.envora-toolbar.team-toolbar { display: flex; flex-wrap: wrap; }

.envora-toolbar :deep(.filter-main-group) { align-items: flex-end; flex-wrap: wrap; flex: 1; }
.envora-shell .envora-toolbar :deep(.environment-filter-bar),
.envora-toolbar.team-toolbar { align-items: flex-end; }
.envora-toolbar :deep(.filter-action-group) { align-self: flex-end; }
.envora-toolbar { position: relative; }
.toolbar-search-content { width: 100%; padding-right: 68px; box-sizing: border-box; }
.envora-toolbar.team-toolbar .toolbar-search-content { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 12px; }
/* Anchor query actions to the filter row, independent of the batch row height. */
.toolbar-query-actions { position: absolute; right: 16px; top: 14px; display: flex; align-items: center; gap: 12px; padding-left: 14px; border-left: 1px solid var(--envora-border); }
.envora-shell .envora-toolbar .toolbar-query-actions .el-button { margin: 0; }
.envora-shell .envora-toolbar .toolbar-query-actions .el-button { width: 36px; min-width: 36px; padding: 0 !important; }
.envora-shell .envora-toolbar .toolbar-query-actions .el-button:last-child { border-radius: 50% !important; }
.envora-toolbar :deep(.filter-action-group) { gap: 12px; }
.envora-toolbar :deep(.envora-filter-field.is-wide) { max-width: 360px; }
</style>
