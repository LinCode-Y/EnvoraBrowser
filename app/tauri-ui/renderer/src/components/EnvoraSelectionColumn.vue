<script setup>
import { computed } from 'vue';
import { setPageSelected } from '../filtered-selection.mjs';
import { useClearAllOnBackground } from '../use-clear-all-on-background';

const selection = defineModel({ type: Array, required: true });
const props = defineProps({
  rows: { type: Array, required: true },
  selectable: Function,
  disabled: Boolean,
});
const eligible = computed(() => props.selectable ? props.rows.filter(props.selectable) : props.rows);
const selectedIds = computed(() => new Set(selection.value.map(row => row.id)));
const pageCount = computed(() => eligible.value.reduce(
  (count, row) => count + Number(selectedIds.value.has(row.id)), 0,
));
const pageSelected = computed(() => pageCount.value > 0 && pageCount.value === eligible.value.length);
useClearAllOnBackground(
  () => selection.value.length > 0 && !props.disabled,
  '.envora-shell',
  () => { selection.value = []; },
);
function update(rows, checked) {
  if (!props.disabled) selection.value = setPageSelected(selection.value, rows, checked);
}
</script>

<template>
  <el-table-column width="48" class-name="el-table-column--selection" :show-overflow-tooltip="false">
    <template #header>
      <el-checkbox
        :model-value="pageSelected"
        :indeterminate="pageCount > 0 && pageCount < eligible.length"
        :disabled="disabled || !eligible.length"
        :aria-label="$t('全选当前页')"
        @click.stop
        @change="update(eligible, $event)"
      />
    </template>
    <template #default="{ row }">
      <el-checkbox
        :model-value="selectedIds.has(row.id)"
        :disabled="disabled || (selectable && !selectable(row))"
        :aria-label="$t('选择此行')"
        @click.stop
        @change="update([row], $event)"
      />
    </template>
  </el-table-column>
</template>
