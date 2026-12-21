<script setup>
import { computed, nextTick, ref, watch } from "vue";
import EnvoraEmptyState from "./EnvoraEmptyState.vue";
import { t } from "../i18n.mjs";
const open = defineModel({ default: false });
const props = defineProps({ items: { type: Array, default: () => [] } });
const emit = defineEmits(["navigate"]);
const query = ref(""),
  active = ref(0),
  input = ref(null);
const filtered = computed(() =>
  props.items.filter((item) =>
    `${t(item.title)} ${t(item.description || "")}`
      .toLowerCase()
      .includes(query.value.toLowerCase().trim()),
  ),
);
watch(query, () => (active.value = 0));
watch(open, async (value) => {
  if (value) {
    query.value = "";
    active.value = 0;
    await nextTick();
    input.value?.focus();
  }
});
function choose(item) {
  if (!item) return;
  emit("navigate", item.id);
  open.value = false;
}
function move(delta) {
  if (filtered.value.length)
    active.value =
      (active.value + delta + filtered.value.length) % filtered.value.length;
}
</script>
<template>
  <el-dialog
    v-model="open"
    class="envora-command-dialog"
    width="520px"
    :show-close="false"
    top="16vh"
    @opened="input?.focus()"
    ><div class="command-input">
      <svg viewBox="0 0 24 24">
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 5 5" /></svg
      ><input
        ref="input"
        v-model="query"
        :placeholder="$t('输入功能名称，快速前往…')"
        :aria-label="$t('搜索页面')"
        role="combobox"
        :aria-expanded="open"
        aria-controls="envora-command-list"
        :aria-activedescendant="
          filtered[active] ? `command-${filtered[active].id}` : undefined
        "
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="choose(filtered[active])"
      /><button @click="open = false">Esc</button>
    </div>
    <div
      id="envora-command-list"
      class="command-list"
      role="listbox"
      :aria-label="$t('页面')"
    >
      <button
        v-for="(item, index) in filtered"
        :id="`command-${item.id}`"
        :key="item.id"
        :class="{ active: active === index }"
        role="option"
        :aria-selected="active === index"
        @mouseenter="active = index"
        @click="choose(item)"
      >
        <el-icon><component :is="item.icon" /></el-icon>
        <div>
          <b>{{ $t(item.title) }}</b
          ><small>{{ $t(item.description) }}</small>
        </div>
        <span>↵</span></button
      ><EnvoraEmptyState
        v-if="!filtered.length"
        :title="$t('没有找到对应页面')"
        :description="$t('换个功能名称试试，例如「代理」或「成员」。')"
      />
    </div>
    <div class="command-footer">
      <span>{{ $t('↑ ↓ 选择') }}</span><span>{{ $t('Enter 跳转') }}</span><span>Envora</span>
    </div></el-dialog
  >
</template>
<style scoped>
.command-input {
  display: flex;
  align-items: center;
  gap: 12px;
  border-bottom: 1px solid var(--envora-border);
  padding: 0 0 15px;
}
.command-input svg {
  width: 19px;
  height: 19px;
  stroke: var(--envora-muted);
  fill: none;
  stroke-width: 1.6;
}
.command-input input {
  flex: 1;
  min-width: 0;
  border: 0;
  outline: 0;
  color: var(--envora-ink);
  font-size: 14px;
  font-family: inherit;
  background: none;
}
.command-input > button {
  font-size: 12px;
  color: var(--envora-muted);
  background: var(--envora-canvas);
  border: 1px solid var(--envora-border);
  border-radius: 4px;
  cursor: pointer;
}
.command-list {
  max-height: 360px;
  overflow: auto;
  padding: 8px 0;
}
.command-list > button {
  display: flex;
  width: 100%;
  gap: 13px;
  align-items: center;
  padding: 11px;
  border: 0;
  background: none;
  border-radius: 7px;
  text-align: left;
  color: var(--envora-muted);
  cursor: pointer;
}
.command-list > button.active {
  background: var(--envora-canvas);
  color: var(--envora-blue);
}
.command-list .el-icon {
  font-size: 20px;
}
.command-list b {
  display: block;
  font-size: 14px;
  font-weight: 550;
}
.command-list small {
  display: block;
  color: var(--envora-muted);
  font-size: 12px;
  margin-top: 5px;
}
.command-list button > span:last-child {
  margin-left: auto;
  opacity: 0.5;
}
.command-footer {
  border-top: 1px solid var(--envora-border);
  padding-top: 12px;
  display: flex;
  gap: 15px;
  color: var(--envora-muted);
  font-size: 12px;
}
.command-footer > span:last-child {
  margin-left: auto;
  letter-spacing: 1px;
}
</style>
