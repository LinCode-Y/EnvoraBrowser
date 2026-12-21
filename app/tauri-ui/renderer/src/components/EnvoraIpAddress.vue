<script setup>
import { computed } from "vue";
import { countryFlagUrl } from "../country-flags.mjs";

const props = defineProps({
  address: String,
  country: String,
  location: String,
  fallback: { type: String, default: "未检测" },
});
const isIPv6 = computed(() => props.address?.includes(":"));
const flagUrl = computed(() => props.address && countryFlagUrl(props.country));
</script>

<template>
  <span class="ip-with-flag">
    <svg class="ip-icon" width="14" height="14" viewBox="0 0 24 24"
      fill="none" stroke="currentColor" stroke-width="2"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <g v-for="angle in [0, 180]" :key="angle" :transform="`rotate(${angle} 12 12)`">
        <path d="M3 7h18m-4-4 4 4-4 4" />
        <path v-if="address" class="ip-flow" d="M3 7h18l-4-4M3 7h18l-4 4" />
      </g>
    </svg>
    <span class="ip-address-line">
      <img v-if="flagUrl" :src="flagUrl" :alt="country" width="18" height="12" />
      <span class="ip-address-text" :class="{ 'is-ipv6': isIPv6 }" :title="isIPv6 ? address : undefined">{{ address || $t(fallback) }}</span>
    </span>
    <small v-if="location">{{ location }}</small>
  </span>
</template>

<style scoped>
.ip-with-flag {
  display: grid;
  grid-template-columns: 14px minmax(0, 1fr);
  align-items: center;
  width: 100%;
  min-width: 0;
  gap: 2px 6px;
}
.is-compact .ip-with-flag { row-gap: 0; }
.ip-icon {
  --flow-color: var(--envora-blue);
  color: var(--envora-placeholder);
}
.proxy-cell:is(:hover, :focus-visible) .ip-icon {
  --flow-color: #7950e8;
  color: #ab9cdb;
}
.ip-flow {
  stroke: var(--flow-color);
  stroke-width: 2.6;
  stroke-dasharray: 10 32;
  opacity: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .ip-flow { animation: ip-transfer 2.4s linear infinite; }
  .ip-icon g:last-child .ip-flow { animation-delay: 1.2s; }
}
@keyframes ip-transfer {
  0% { stroke-dashoffset: 10; opacity: 0; }
  9%, 32% { opacity: 1; }
  44%, 100% { stroke-dashoffset: -25; opacity: 0; }
}
.ip-address-line {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  min-height: 18px;
}
.ip-with-flag small {
  grid-column: 2;
  font-size: 12px;
  line-height: 15px;
  color: var(--envora-muted);
  white-space: nowrap;
}
.ip-address-text {
  font-size: 13px;
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.ip-address-text.is-ipv6,
.ip-with-flag small {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ip-with-flag img {
  flex: none;
  border-radius: 2px;
  outline: 1px solid rgba(var(--envora-shadow-rgb), .1);
  outline-offset: -1px;
}
</style>
