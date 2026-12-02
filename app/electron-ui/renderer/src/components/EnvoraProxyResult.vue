<script setup>
import { CircleCheck, Signal, MapPin, Building2 } from '@lucide/vue';

defineProps({
  ip: { type: String, default: '' },
  country: { type: String, default: '' },
  city: { type: String, default: '' },
  region: { type: String, default: '' },
  latency: { type: [Number, String], default: 0 },
  flagUrl: { type: String, default: '' },
});

</script>

<template>
  <div class="proxy-result-card">
    <div class="proxy-result-primary">
      <div class="proxy-result-status"><CircleCheck :size="29" fill="currentColor" /><b>代理连接正常</b></div>
      <i class="proxy-result-divider" />
      <strong>{{ ip || '—' }}</strong>
      <img v-if="flagUrl" :src="flagUrl" :alt="country" />
      <div class="proxy-result-latency"><Signal :size="17" /><span>延迟</span><b>{{ latency || 0 }} ms</b></div>
    </div>
    <div class="proxy-result-secondary">
      <div><MapPin :size="19" /><span>国家 / 地区</span><b>{{ String(country || '—').toUpperCase() }}</b></div>
      <div><Building2 :size="19" /><span>城市</span><b>{{ [city, region].filter(Boolean).join('，') || '—' }}</b></div>
    </div>
  </div>
</template>

<style>
.proxy-result-card { margin-top:8px;border:0;border-radius:0;background:transparent;overflow:hidden;color:var(--envora-ink); }
.proxy-result-primary { min-height:42px;padding:0 8px;display:flex;align-items:center;gap:9px; }
.proxy-result-status { display:flex;align-items:center;gap:8px;color:#14ad70;white-space:nowrap; }
.proxy-result-status svg { color:#20b97c;stroke:#fff; }
.proxy-result-status svg { width:23px;height:23px; }
.proxy-result-status b { font-size:14px; }
.proxy-result-divider { width:1px;height:20px;background:#d5e9e1; }
.proxy-result-primary > strong { font-size:16px;letter-spacing:.2px; }
.proxy-result-primary > img { width:28px;height:18px;object-fit:contain;border-radius:4px;flex-shrink:0; }
.proxy-result-latency { margin-left:auto;padding:5px 9px;display:flex;align-items:center;gap:6px;border-radius:8px;background:#e4f8ef;color:var(--envora-text);white-space:nowrap; }
.proxy-result-latency svg,.proxy-result-latency b { color:#17aa70; }
.proxy-result-secondary { min-height:40px;margin:0 8px;padding:0;border-top:1px solid #d7eae3;display:grid;grid-template-columns:.85fr 1.35fr;align-items:center;gap:14px; }
.proxy-result-secondary > div { min-width:0;display:flex;align-items:center;gap:8px;color:var(--envora-muted); }
.proxy-result-secondary > div + div { padding-left:14px;border-left:1px solid #d7e5e0; }
.proxy-result-secondary svg { width:17px;height:17px;flex-shrink:0; }
.proxy-result-secondary span { white-space:nowrap; }
.proxy-result-secondary b { overflow:hidden;color:var(--envora-ink);font-size:13px;text-overflow:ellipsis;white-space:nowrap; }
@media(max-width:700px) { .proxy-result-primary { flex-wrap:wrap;padding:12px; }.proxy-result-latency { margin-left:0 }.proxy-result-secondary { grid-template-columns:1fr;padding:10px 0; }.proxy-result-secondary > div + div { padding-left:0;border-left:0 } }
</style>
