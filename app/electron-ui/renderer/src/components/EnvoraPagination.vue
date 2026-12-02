<script setup>
defineOptions({ inheritAttrs: false });
defineProps({
  total: { type: Number, default: 0 },
  currentPage: { type: Number, default: 1 },
  pageSize: { type: Number, default: 20 },
});
defineEmits([
  "update:currentPage",
  "update:pageSize",
  "current-change",
  "size-change",
]);
</script>
<template>
  <div class="envora-pagination">
    <span
      ><slot
        >共 <b>{{ total }}</b> 条记录</slot
      ></span
    ><div class="pagination-actions">
      <el-select
        :model-value="pageSize"
        aria-label="每页条数"
        size="small"
        @update:model-value="$emit('update:pageSize', $event)"
        @change="$emit('size-change', $event)"
      ><el-option v-for="size in [10, 20, 50, 100]" :key="size" :value="size" :label="`${size}条/页`" /></el-select>
      <el-pagination
      v-bind="$attrs"
      :total="total"
      :current-page="currentPage"
      :page-size="pageSize"
      :pager-count="5"
      layout="prev, pager, next"
      background
      @update:current-page="$emit('update:currentPage', $event)"
      @update:page-size="$emit('update:pageSize', $event)"
      @current-change="$emit('current-change', $event)"
      @size-change="$emit('size-change', $event)"
    /></div>
  </div>
</template>
<style scoped>
.pagination-actions { display: flex; align-items: center; gap: 14px; }
.envora-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 49px;
  padding: 4px 2px;
  flex-shrink: 0;
  box-sizing: border-box;
  font-size: 13px;
  color: var(--envora-muted);
}
.envora-pagination :deep(.el-pagination) {
  font-weight: 400;
  --el-pagination-button-bg-color: transparent;
  --el-pagination-hover-color: var(--envora-blue);
}
.envora-pagination :deep(.el-pager li),
.envora-pagination :deep(.btn-prev),
.envora-pagination :deep(.btn-next) {
  min-width: 28px !important;
  height: 28px !important;
  border-radius: 6px !important;
  font-size: 13px !important;
}
.envora-pagination :deep(.el-pager li.is-active) {
  background: var(--envora-blue) !important;
  color: #fff !important;
  box-shadow: none !important;
}
.envora-pagination :deep(.el-select) {
  width: 102px;
}
.envora-pagination :deep(.el-select__wrapper) {
  min-height: 28px !important;
  font-size: 12px;
  background: transparent !important;
  box-shadow: 0 0 0 1px rgba(var(--envora-shadow-rgb), 0.08) inset !important;
}
.envora-pagination b {
  color: var(--envora-text);
  font-weight: 600;
}
</style>
