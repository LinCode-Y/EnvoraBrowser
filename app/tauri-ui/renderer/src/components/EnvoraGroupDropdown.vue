<script setup>
import { computed, nextTick, ref } from "vue";
import { FolderOpened, Search } from "@element-plus/icons-vue";
import { t } from "../i18n.mjs";

const props = defineProps({
  groups: { type: Array, default: () => [] },
  disabled: Boolean,
  ungroupedCommand: { type: String, default: "" },
  popperClass: { type: String, default: "" },
});
const emit = defineEmits(["command"]);
const query = ref("");
const dropdown = ref(null);
const search = ref(null);
const list = ref(null);
const options = computed(() => [
  { id: props.ungroupedCommand, name: t("未分组") },
  ...props.groups,
].filter(group => String(group.name).toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())));

async function onVisibleChange(visible) {
  query.value = "";
  if (visible) {
    await nextTick();
    search.value?.focus();
    list.value?.setScrollTop(0);
  }
}
function onSearchKeydown(event) {
  event.stopPropagation();
  if (event.key === "Escape") dropdown.value?.handleClose();
  if (event.key === "ArrowDown") {
    event.preventDefault();
    list.value?.$el.querySelector('[role="menuitem"]')?.focus();
  }
}
function onQueryChange() {
  list.value?.setScrollTop(0);
}
</script>

<template>
  <el-dropdown
    ref="dropdown"
    trigger="click"
    :disabled="disabled"
    :popper-class="[popperClass, 'envora-group-dropdown'].filter(Boolean).join(' ')"
    @visible-change="onVisibleChange"
    @command="emit('command', $event)"
  >
    <slot />
    <template #dropdown>
      <div class="envora-group-picker">
        <div class="envora-group-picker-search" @click.stop>
          <el-input
            ref="search"
            v-model="query"
            :prefix-icon="Search"
            :placeholder="$t('搜索分组')"
            :aria-label="$t('搜索分组')"
            clearable
            @input="onQueryChange"
            @keydown="onSearchKeydown"
          />
        </div>
        <el-scrollbar ref="list" max-height="min(280px, 45vh)" always class="envora-group-picker-list">
          <el-dropdown-menu v-if="options.length">
            <el-dropdown-item v-for="group in options" :key="group.id" :command="group.id">
              <el-icon><FolderOpened /></el-icon>
              <span class="envora-group-picker-label" :title="group.name">{{ group.name }}</span>
            </el-dropdown-item>
          </el-dropdown-menu>
          <div v-else class="envora-group-picker-empty" role="status">{{ $t('没有找到匹配的分组') }}</div>
        </el-scrollbar>
      </div>
    </template>
  </el-dropdown>
</template>
