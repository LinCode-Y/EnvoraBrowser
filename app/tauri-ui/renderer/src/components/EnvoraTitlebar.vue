<script setup>
import brandIcon from "../../../assets/envora-icon.svg";
defineProps({ version: String, title: { type: String, default: "工作空间" }, updateLabel: { type: String, default: "" } });
defineEmits(['show-update']);
</script>
<template>
  <div class="envora-titlebar">
    <img :src="brandIcon" alt="" class="titlebar-icon" /><b>Envora</b
    ><span class="titlebar-divider">/</span><span>{{ title }}</span
    ><span v-if="version" class="titlebar-version">v{{ version }}</span>
    <button v-if="updateLabel" type="button" class="titlebar-update" :aria-label="$t('{0}，查看软件更新', updateLabel)" @click="$emit('show-update')"><i aria-hidden="true" />{{ $t(updateLabel) }}</button>
    <small>YOUR BROWSER WORKSPACE</small>
  </div>
</template>
<style scoped>
.envora-titlebar {
  height: 41px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 15px;
  padding: 0 150px 0 24px;
  background: var(--envora-titlebar);
  border: 0;
  color: var(--envora-muted);
  font-size: 13px;
  -webkit-app-region: drag;
  user-select: none;
}
.titlebar-icon {
  width: 22px;
  height: 22px;
  margin-right: -8px;
}
b {
  font-size: 14px;
  letter-spacing: -0.5px;
  color: var(--envora-ink);
}
.titlebar-divider {
  color: #c4cbd1;
}
small {
  margin-left: auto;
  font-size: 12px;
  letter-spacing: 2px;
  color: #9aa3ac;
}
.titlebar-version { font-size: 12px; color: var(--envora-muted); }
.titlebar-update { display: inline-flex; align-items: center; gap: 6px; flex-shrink: 0; padding: 4px 9px; border: 1px solid #dce7fb; border-radius: 6px; background: #edf3ff; color: #4267a5; font: inherit; font-size: 12px; cursor: pointer; -webkit-app-region: no-drag; }
.titlebar-update:hover { background: #e3edff; border-color: #c6d8fa; }
.titlebar-update:focus-visible { outline: 2px solid #739bdc; outline-offset: 2px; }
.titlebar-update i { width: 5px; height: 5px; border-radius: 50%; background: #5682c3; }
@media (max-width: 1040px) { .envora-titlebar:has(.titlebar-update) small { display: none; } }
</style>
