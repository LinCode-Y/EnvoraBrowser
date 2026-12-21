<script setup>
import { ChevronLeft, Settings } from "@lucide/vue";
defineProps({ title: String, collapsed: Boolean, compact: Boolean });
defineEmits(["toggle", "search", "settings"]);
</script>
<template>
  <header class="envora-page-header" :class="{ compact }" :aria-label="title">
    <button
      type="button"
      class="rail-toggle"
      :aria-label="collapsed ? $t('展开侧栏') : $t('收起侧栏')"
      :title="collapsed ? $t('展开侧栏') : $t('收起侧栏')"
      :aria-expanded="!collapsed"
      @click="$emit('toggle')"
    >
      <ChevronLeft :size="16" :stroke-width="1.75" aria-hidden="true" />
    </button>
    <div class="page-header-actions">
      <button
        class="command-trigger"
        :aria-label="$t('快速跳转')"
        :title="$t('快速跳转 Ctrl + K')"
        @click="$emit('search')"
      >
        <svg viewBox="0 0 24 24">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 4 4" /></svg
        ><span>{{ $t('快速搜索') }}</span><kbd>Ctrl + K</kbd></button
      ><slot />
      <button
        type="button"
        class="settings-trigger"
        aria-haspopup="dialog"
        :aria-label="$t('软件设置')"
        :title="$t('软件设置')"
        @click="$emit('settings')"
      >
        <Settings :size="20" :stroke-width="1.8" aria-hidden="true" />
      </button>
    </div>
  </header>
</template>
<style scoped>
.envora-page-header {
  position: relative;
  height: var(--page-header-height);
  min-height: var(--page-header-height);
  flex: 0 0 auto;
  box-sizing: border-box;
  margin: 0;
  padding: 6px 28px 6px 44px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 22px;
  background: var(--envora-white);
  border: 0;
  border-bottom: 1px solid var(--envora-panel-border);
  border-radius: 0;
  box-shadow: none;
  backdrop-filter: none;
}
.rail-toggle {
  position: absolute;
  left: 6px;
  top: 12px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--envora-muted);
  border-radius: 7px;
  cursor: pointer;
}
.rail-toggle:hover {
  background: var(--envora-blue-soft);
  color: var(--envora-blue);
}
.rail-toggle[aria-expanded="false"] svg { transform: rotate(180deg); }
.page-header-actions {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
}
.settings-trigger {
  display: grid;
  place-items: center;
  flex: none;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 1px solid #dce7fc;
  border-radius: 50%;
  color: #3169ec;
  background: #f4f8ff;
  cursor: pointer;
}
.settings-trigger:is(:hover, :focus-visible) {
  color: var(--envora-edit-ink);
  background: var(--envora-edit-hover);
  border-color: var(--envora-edit-edge);
}
@media (prefers-reduced-motion: no-preference) {
  .settings-trigger svg { transition: transform .25s ease; }
  .settings-trigger:hover svg { transform: rotate(30deg); }
}
.command-trigger {
  margin-right: auto;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 38px;
  min-width: 190px;
  font-size: 14px;
  padding: 0 12px;
  color: var(--envora-muted);
  background: transparent;
  border: 1px solid var(--envora-border);
  border-radius: 6px;
  cursor: pointer;
}
.command-trigger:hover {
  background: white;
}
.command-trigger svg {
  height: 16px;
  width: 16px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.6;
}
.command-trigger kbd {
  margin-left: auto;
  font-size: 12px;
  font-family: inherit;
  color: var(--envora-muted);
}
@media (max-width: 1200px) {
  .command-trigger kbd {
    display: none;
  }
  .envora-page-header {
    padding-inline: 44px 20px;
  }
}
.envora-page-header.compact {
  height: 36px;
  min-height: 0;
  padding: 0;
  border: 0;
  gap: 8px;
}
.compact .rail-toggle { position: static; flex: none; }
.compact .page-header-actions { width: auto; gap: 8px; }
.compact .command-trigger { min-width: 0; height: 34px; gap: 8px; font-size: 13px; }
.compact .command-trigger kbd { display: none; }
</style>
