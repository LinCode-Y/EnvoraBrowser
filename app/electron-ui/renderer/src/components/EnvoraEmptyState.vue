<script setup>
import { emptyCopy } from "../envora-copy";
defineProps({
  title: { type: String, default: emptyCopy.title },
  description: {
    type: String,
    default: emptyCopy.description,
  },
});
</script>
<template>
  <div class="envora-empty" role="status">
    <div class="empty-symbol">
      <svg viewBox="0 0 40 40">
        <rect x="8" y="10" width="24" height="23" rx="4" />
        <path d="M14 7h12M15 18h10M15 24h6" />
      </svg>
    </div>
    <b>{{ title }}</b>
    <p v-if="description">{{ description }}</p>
    <slot />
  </div>
</template>
<style scoped>
.envora-empty {
  padding: 35px 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1.6;
  text-align: center;
  white-space: normal;
}
.empty-symbol {
  width: 58px;
  height: 58px;
  margin-bottom: 14px;
  border: 1px solid var(--envora-border);
  border-radius: 18px;
  background: var(--envora-canvas);
  display: grid;
  place-items: center;
  transform: rotate(-5deg);
}
svg {
  height: 36px;
  width: 36px;
  stroke: var(--envora-muted);
  fill: none;
  stroke-width: 1.4;
}
.envora-empty b {
  font-size: 14px;
  font-weight: 550;
  color: var(--envora-text);
}
.envora-empty p {
  font-size: 13px;
  color: var(--envora-muted);
  margin: 6px 0 0;
}
</style>
