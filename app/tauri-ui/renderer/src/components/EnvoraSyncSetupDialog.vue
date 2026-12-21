<script setup>
import { computed } from 'vue';
import { Info, Play } from '@lucide/vue';
import EnvoraEditorDialog from './EnvoraEditorDialog.vue';
import EnvoraWindowSyncIcon from './EnvoraWindowSyncIcon.vue';
import EnvoraSyncProfile from './EnvoraSyncProfile.vue';

const visible = defineModel({ type: Boolean, required: true });
const primary = defineModel('primary', { type: String, required: true });
const props = defineProps({
  profiles: { type: Array, required: true },
  starting: Boolean,
});
defineEmits(['start']);
const selected = computed(() => props.profiles.find(row => row.id === primary.value));
const followers = computed(() => props.profiles.filter(row => row.id !== primary.value));
const needsLaunch = computed(() => props.profiles.some(row => row.status !== 'running'));
</script>

<template>
  <EnvoraEditorDialog
    v-model="visible"
    class="sync-setup-dialog"
    width="560px"
    :title="$t('窗口同步')"
    :detail="$t('其他窗口会跟随主控窗口的点击、输入和标签页切换。')"
    :icon="EnvoraWindowSyncIcon"
    :show-close="!starting"
    :close-on-press-escape="!starting"
    :save-icon="Play"
    :save-text="starting ? $t('正在准备环境') : $t('启动同步')"
    :save-disabled="!selected || !followers.length"
    :saving="starting"
    @save="$emit('start')"
  >
    <section class="sync-setup-field">
      <label for="sync-primary">{{ $t('主控环境') }}</label>
      <el-select
        id="sync-primary"
        v-model="primary"
        filterable
        :disabled="starting"
        :aria-label="$t('主控环境')"
        popper-class="sync-primary-options"
      >
        <template #label><EnvoraSyncProfile v-if="selected" :profile="selected" /></template>
        <el-option
          v-for="row in profiles"
          :key="row.id"
          :value="row.id"
          :label="[row.name, String(row.id).slice(0, 8)].filter(Boolean).join(' · ')"
        >
          <EnvoraSyncProfile :profile="row" />
        </el-option>
      </el-select>
    </section>
    <section class="sync-setup-field">
      <h3 id="sync-followers">{{ $t('跟随环境') }}<span>{{ followers.length }}</span></h3>
      <ul class="sync-followers" aria-labelledby="sync-followers">
        <li v-for="row in followers" :key="row.id"><EnvoraSyncProfile :profile="row" /></li>
      </ul>
    </section>
    <p v-if="needsLaunch" class="sync-launch-note">
      <Info :size="16" aria-hidden="true" />{{ $t('未运行的环境将在同步前自动启动。') }}
    </p>
    <template #hint>{{ $t('已选 {0} 个环境', profiles.length) }}</template>
  </EnvoraEditorDialog>
</template>

<style scoped>
.sync-setup-field { min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
.sync-setup-field label, .sync-setup-field h3 {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--envora-ink);
  font-size: 14px;
  font-weight: 600;
  line-height: 22px;
}
.sync-setup-field h3 > span {
  padding: 0 7px;
  font-size: 12px;
  line-height: 19px;
  color: var(--envora-blue);
  background: var(--envora-blue-soft);
  border-radius: 10px;
}
.sync-setup-field :deep(.el-select__wrapper) { min-height: 46px; padding-inline: 14px; }
.sync-setup-field :deep(.el-select__placeholder) { width: 100%; }
.sync-followers {
  margin: 0;
  padding: 0;
  overflow-y: auto;
  max-height: min(184px, 28vh);
  list-style: none;
  border-radius: 10px;
  border: 1px solid var(--envora-panel-border);
  background: var(--envora-canvas);
}
.sync-followers li { padding: 12px 13px; }
.sync-followers li + li { border-top: 1px solid var(--envora-panel-border); }
.sync-launch-note { margin: 0; display: flex; align-items: center; gap: 8px; color: var(--envora-muted); font-size: 13px; }
.sync-launch-note svg { flex: none; color: var(--envora-blue); }
:global(.sync-setup-dialog .editor-icon svg) { width: 23px; height: 23px; }
:global(body .sync-primary-options.el-popper .el-select-dropdown__item) { display: flex; align-items: center; padding-right: 36px !important; }
</style>
