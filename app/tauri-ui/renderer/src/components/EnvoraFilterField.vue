<script setup>
defineProps({ label: String, wide: Boolean });
</script>
<template><div class="envora-filter-field" :class="{ 'is-wide': wide }" role="group" :aria-label="label"><slot /></div></template>
<style scoped>
.envora-filter-field { display: flex; flex-direction: column; gap: 7px; min-width: 145px; flex: 0 1 190px; }
.envora-filter-field.is-wide { flex: 1 1 300px; max-width: 420px; }
.envora-filter-field :deep(.el-select), .envora-filter-field :deep(.el-input), .envora-filter-field :deep(.el-date-editor) { flex: none !important; width: 100% !important; max-width: none !important; min-width: 0 !important; }
</style>
