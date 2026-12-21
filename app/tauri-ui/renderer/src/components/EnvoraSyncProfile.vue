<script setup>
import { ChromeFilled } from '@element-plus/icons-vue';

defineProps({ profile: { type: Object, required: true } });
</script>

<template>
  <span class="sync-profile">
    <ChromeFilled width="17" height="17" aria-hidden="true" />
    <span v-if="profile.name?.trim()" class="profile-name" :title="profile.name">{{ profile.name }}</span>
    <span class="profile-id">{{ String(profile.id).slice(0, 8) }}</span>
    <span class="profile-state" :class="profile.status">
      {{ $t(profile.status === 'running' ? '运行中' : profile.status === 'launching' ? '正在启动' : '已关闭') }}
    </span>
  </span>
</template>

<style scoped>
.sync-profile {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  font-size: 14px;
  line-height: 22px;
  color: var(--envora-ink);
}
.sync-profile > svg { flex: none; color: var(--envora-blue); }
.profile-name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 500; }
.profile-id, .profile-state { flex: none; font-size: 12px; font-weight: 400; color: var(--envora-muted); }
.profile-id { font-variant-numeric: tabular-nums; }
.profile-state { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; }
.profile-state::before { content: ''; width: 6px; height: 6px; border-radius: 50%; background: var(--envora-placeholder); }
.profile-state.running::before { background: var(--envora-success, #16b884); }
.profile-state.launching::before { background: var(--envora-blue); }
</style>
