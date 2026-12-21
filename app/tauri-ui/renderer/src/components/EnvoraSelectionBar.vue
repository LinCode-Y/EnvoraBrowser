<script setup>
import { computed } from 'vue';
import { Check } from '@lucide/vue';
const props = defineProps({ count: Number, bounds: Object, selecting: Boolean, busy: Boolean });
defineEmits(['select-all', 'clear']);
const position = computed(() => ({
  left: `${props.bounds?.left || 0}px`,
  width: `${props.bounds?.width || window.innerWidth}px`,
  bottom: `${props.bounds?.bottom ?? 96}px`,
}));
</script>
<template>
  <Teleport to="body">
    <div class="envora-selection-layer" :style="position">
      <div class="envora-selection-bar" role="toolbar" :aria-label="$t('已选数据批量操作')" :aria-busy="selecting || busy">
        <span class="selection-summary" role="status" aria-live="polite"><Check :size="16" /><span>{{ $t('已选') }} <b>{{ count }}</b> {{ $t('项') }}</span></span>
        <span class="selection-divider" aria-hidden="true"></span>
        <button class="selection-text-action" :title="$t('全选当前筛选结果（包含所有分页）')" :disabled="selecting || busy" @click="$emit('select-all')">{{ selecting ? $t('正在选择…') : $t('全选') }}</button>
        <button class="selection-text-action" :disabled="busy" @click="$emit('clear')">{{ $t('取消') }}</button>
        <fieldset class="selection-actions" :disabled="selecting || busy"><slot /></fieldset>
      </div>
    </div>
  </Teleport>
</template>
<style scoped>
.envora-selection-layer { position:fixed;z-index:1000;display:flex;justify-content:center;box-sizing:border-box;padding:0 16px;pointer-events:none; }
.envora-selection-bar { display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;max-width:100%;box-sizing:border-box;padding:10px 16px;border:1px solid #c9dcff;border-radius:14px;background:rgba(255,255,255,.98);box-shadow:0 6px 24px #3678ce1c,0 2px 6px #3678ce0a;pointer-events:auto;color:var(--envora-text);font-size:12px; }
.selection-summary { display:inline-flex;align-items:center;gap:9px;white-space:nowrap; }
.selection-summary svg,.selection-summary b { color:var(--envora-blue); }
.selection-summary b { margin:0 4px;font-variant-numeric:tabular-nums;font-weight:600; }
.selection-divider { width:1px;height:20px;background:#edf1f7; }
.selection-text-action { appearance:none;border:0;background:transparent;padding:6px 2px;color:var(--envora-muted);font:inherit;font-weight:600;white-space:nowrap;cursor:pointer; }
.selection-text-action:hover { color:var(--envora-blue); }
.selection-text-action:lang(en) { padding-inline: 7px; }
.selection-text-action:lang(en):hover { background: var(--envora-blue-soft); border-radius: 6px; }
.selection-text-action:disabled { opacity:.5;cursor:default; }
.selection-text-action:focus-visible { outline:2px solid var(--envora-blue);outline-offset:3px;border-radius:3px; }
.selection-actions { display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;border:0;margin:0;padding:0;min-width:0; }
.selection-actions:disabled :deep(.el-button:not(.is-loading)),
.selection-actions:disabled :deep(.el-dropdown) { opacity:.55; }
.selection-actions :deep(.el-button.is-loading) { opacity:1; }
.selection-actions :deep(.el-button.is-loading::before) { background:transparent; }
.selection-actions :deep(.el-button) { height:34px;min-height:34px;padding:0 12px;margin:0;border-radius:8px;font-size:12px;box-shadow:none; }
.selection-actions :deep(.el-button > .el-icon) { width:14px;height:14px;margin:0;flex-shrink:0; }
.selection-actions :deep(.el-button > .el-icon + span) { margin-left:6px; }
.selection-actions :deep(.launch-browser-icon) { width:16px;height:16px;margin-right:5px;fill:none;stroke:currentColor;stroke-width:1.5; }
.selection-actions :deep(.batch-start-button) { color:#fff;background:linear-gradient(110deg,#08b9eb,#1677ff) !important;border-color:#1689ff;box-shadow:0 3px 9px #1689ff22 !important; }
.selection-actions :deep(.batch-close-button) { color:var(--envora-text);background:#f5f8fc;border-color:#dce5f1; }
.selection-actions :deep(.batch-delete-button) { color:#e34e68;background:#fff3f5;border-color:#ffc5cf; }
.selection-actions :deep(.batch-delete-button:hover) { color:#cd3651;background:#ffe9ed;border-color:#f7a9b7; }
.envora-selection-bar :deep(.envora-chinese-text) { letter-spacing:.3px; }
@media(max-width:700px) { .envora-selection-layer { padding:0 8px; }.envora-selection-bar { gap:8px;padding:10px; }.selection-actions { flex-basis:100%; } }
</style>
