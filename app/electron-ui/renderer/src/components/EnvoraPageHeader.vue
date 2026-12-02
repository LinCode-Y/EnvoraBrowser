<script setup>
defineProps({ title: String });
defineEmits(["search"]);
</script>
<template>
  <header class="envora-page-header" :aria-label="title">
    <div class="page-header-actions">
      <button
        class="command-trigger"
        aria-label="快速跳转"
        title="快速跳转 Ctrl + K"
        @click="$emit('search')"
      >
        <svg viewBox="0 0 24 24">
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 4 4" /></svg
        ><span>快速搜索</span><kbd>Ctrl + K</kbd></button
      ><slot />
    </div>
  </header>
</template>
<style scoped>
.envora-page-header {
  height: 56px;
  min-height: 56px;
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
  border-bottom: 1px solid var(--envora-border);
  border-radius: 0;
  box-shadow: none;
  backdrop-filter: none;
}
.page-header-actions {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 18px;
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
  .page-header-actions {
    gap: 10px;
  }
}
</style>
