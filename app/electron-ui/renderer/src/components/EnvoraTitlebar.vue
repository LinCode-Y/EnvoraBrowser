<script setup>
import brandIcon from "../../../assets/envora-icon.svg";
defineProps({ version: String, title: { type: String, default: "工作空间" } });
</script>
<template>
  <div class="envora-titlebar">
    <img :src="brandIcon" alt="" class="titlebar-icon" /><b>Envora</b
    ><span class="titlebar-divider">/</span><span>{{ title }}</span
    ><span v-if="version" class="titlebar-version">v{{ version }}</span><small>YOUR BROWSER WORKSPACE</small>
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
</style>
