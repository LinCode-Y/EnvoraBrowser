<script setup>
import { computed, inject, ref } from "vue";
import EnvoraEmptyState from "./EnvoraEmptyState.vue";
defineOptions({ inheritAttrs: false });
const props = defineProps({
  data: { type: Array, default: () => [] },
  loading: Boolean,
  emptyText: String,
  emptyDescription: String,
  selectedCount: { type: Number, default: null },
  label: { type: String, default: "数据列表" },
});
const emit = defineEmits(["selection-change"]);
const table = ref(null);
const searching = inject("envoraTableSearchBusy", ref(false));
const busy = computed(() => props.loading || searching.value);
const density = inject("envoraTableDensity", ref("comfortable"));

function selectionChanged(rows) {

  emit("selection-change", rows);
}
defineExpose({
  clearSelection: () => table.value?.clearSelection(),
  toggleRowSelection: (...args) => table.value?.toggleRowSelection(...args),
  getSelectionRows: () => table.value?.getSelectionRows(),
  doLayout: () => table.value?.doLayout(),
});
</script>
<template>
  <div
    class="envora-data-table"
    :class="{ 'is-compact': density === 'compact' }"
    :aria-label="label"
    :aria-busy="busy"
  >
    <div class="data-table-body">
      <el-table
        ref="table"
        v-bind="$attrs"
        :data="data"
        :inert="busy || undefined"
        height="100%"
        :size="density === 'compact' ? 'small' : 'default'"
        :show-overflow-tooltip="true"
        @selection-change="selectionChanged"
        ><slot /><template #empty><span></span></template
      ></el-table>
      <div v-if="busy" class="table-skeleton" role="status" :aria-label="$t('正在加载数据')"><div v-for="row in 10" :key="row" class="skeleton-row" aria-hidden="true"><span v-for="col in 6" :key="col" /></div></div>
      <div v-if="!data.length && !busy" class="table-empty-layer">
        <slot name="empty"
          ><EnvoraEmptyState :title="emptyText" :description="emptyDescription"
        /></slot>
      </div>
    </div>
    <div v-if="$slots.footer" class="data-table-footer"><slot name="footer" /></div>
  </div>
</template>
<style scoped>
.envora-data-table {
  --table-row-height: 60px;
  --table-cell-inset: 15px;
  --envora-chinese-letter-spacing: 1px;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--envora-panel-border);
  border-radius: 11px;
  overflow: hidden;
  background: #fff;
  box-sizing: border-box;
}
.envora-data-table.is-compact { --table-row-height: 41px; }
.data-table-body {
  flex: 1;
  min-height: 0;
  position: relative;
}
.table-empty-layer {
  position: absolute;
  inset: 44px 0 0;
  display: grid;
  place-items: center;
  pointer-events: none;
}
.envora-data-table :deep(.el-table) {
  --el-table-border-color: var(--envora-panel-border);
  --el-table-fixed-right-column: inset -8px 0 9px -10px rgba(45, 83, 137, .26);
  --el-table-header-bg-color: var(--envora-table-heading);
  --el-table-row-hover-bg-color: var(--envora-surface-hover);
  --el-table-text-color: var(--envora-text);
  --el-table-header-text-color: var(--envora-muted);
  background: white !important;
  border: 0 !important;
  border-radius: 0 !important;
  box-shadow: none !important;
  font-size: 14px;
  backdrop-filter: none;
}
.envora-data-table :deep(th.el-table__cell) {
  height: 44px;
  background: var(--el-table-header-bg-color) !important;
  color: var(--envora-text);
  font-size: 13px;
  font-weight: 600;
  padding: 7px 0 !important;
  border-bottom: 1px solid var(--envora-panel-border) !important;
}
.envora-data-table :deep(td.el-table__cell) {
  height: var(--table-row-height);
  padding: 9px 0 !important;
  border-bottom: 1px solid color-mix(in srgb, var(--envora-panel-border) 65%, white) !important;
  font-variant-numeric: tabular-nums;
  transition: background 0.15s;
}
.envora-data-table :deep(.el-table-fixed-column--right.is-first-column) {
  box-shadow: inset 1px 0 var(--envora-panel-border);
}
.envora-data-table :deep(th.el-table__cell > .cell) {
  position: relative;
}
.envora-data-table :deep(th.el-table__cell:not(:last-child):not(.el-table-column--selection) > .cell::after) {
  content: "";
  position: absolute;
  top: 50%;
  right: 0;
  width: 1px;
  height: 16px;
  background: var(--envora-panel-border);
  transform: translateY(-50%);
  pointer-events: none;
}
.envora-data-table.is-compact :deep(td.el-table__cell) {
  padding: 3px 0 !important;
}
.envora-data-table :deep(.el-table__body tr:hover > td) {
  background: var(--el-table-row-hover-bg-color) !important;
}
.envora-data-table :deep(.cell) {
  padding: 0 var(--table-cell-inset) !important;
  line-height: 1.55;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.envora-data-table :deep(.cell > *) {
  min-width: 0;
  max-width: 100%;
}
.envora-data-table :deep(.el-table-column--selection .cell) {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 !important;
}
.envora-data-table :deep(.el-table-column--selection .el-checkbox) {
  margin: 0;
  vertical-align: middle;
}
.envora-data-table :deep(.el-table__empty-block) {
  width: 100% !important;
  min-height: 230px;
}
.envora-data-table :deep(.el-table__inner-wrapper::before) {
  display: none;
}
.data-table-footer {
  flex-shrink: 0;
  background: #fff;
  border-top: 1px solid var(--envora-panel-border);
  padding: 0 14px;
}
.data-table-footer :deep(.envora-pagination) { min-height: 54px; }
.table-skeleton { position: absolute; z-index: 4; inset: 44px 0 0; background: white; overflow: hidden; }
.skeleton-row { display: grid; grid-template-columns: 24px repeat(5, 1fr); gap: 28px; align-items: center; height: var(--table-row-height); padding: 0 18px; border-bottom: 1px solid #eef1f6; box-sizing: border-box; }
.skeleton-row span { height: 14px; border-radius: 4px; background: linear-gradient(90deg,#eee 25%,var(--envora-canvas) 50%,#eee 75%); background-size: 200% 100%; animation: skeleton-shimmer 1.4s infinite; }
@keyframes skeleton-shimmer { to { background-position: -200% 0; } }
@media (prefers-reduced-motion: reduce) { .skeleton-row span { animation: none; } }
</style>
