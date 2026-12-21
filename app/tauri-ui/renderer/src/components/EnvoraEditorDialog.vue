<script setup>
import { Check } from "@lucide/vue";
import EnvoraDialog from "./EnvoraDialog.vue";

const visible = defineModel({ type: Boolean, required: true });
defineProps({
  title: { type: String, required: true },
  icon: { type: [Object, Function], required: true },
  detail: String,
  saveText: { type: String, default: "保存" },
  saveIcon: { type: [Object, Function], default: () => Check },
  saving: Boolean,
  saveDisabled: Boolean,
  width: { type: String, default: "480px" },
});
defineEmits(["save"]);
</script>

<template>
  <EnvoraDialog
    v-model="visible"
    class="small-editor-dialog"
    :width="width"
    align-center
    destroy-on-close
    :close-on-click-modal="false"
    :close-on-press-escape="false"
  >
    <template #header="{ titleId }">
      <div class="editor-heading">
        <span class="editor-icon">
          <component :is="icon" :size="21" :stroke-width="1.9" aria-hidden="true" />
        </span>
        <div class="editor-heading-text">
          <h2 :id="titleId">{{ title }}</h2>
          <p v-if="detail" :title="detail">{{ detail }}</p>
        </div>
      </div>
    </template>
    <slot />
    <template #footer>
      <span v-if="$slots.hint" class="editor-hint"><slot name="hint" /></span>
      <el-button @click="visible = false">{{ $t('取消') }}</el-button>
      <el-button type="primary" :loading="saving" :disabled="saveDisabled" @click="$emit('save')">
        <component :is="saveIcon" v-if="!saving" :size="16" :stroke-width="2.3" aria-hidden="true" />
        {{ $t(saveText) }}
      </el-button>
    </template>
  </EnvoraDialog>
</template>

<style scoped>
.editor-heading {
  display: flex;
  align-items: center;
  gap: 13px;
}
.editor-icon {
  flex: 0 0 42px;
  height: 42px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  color: var(--envora-blue);
  background: var(--envora-canvas);
  box-shadow: inset 0 0 0 1px var(--envora-panel-border);
}
.editor-heading-text {
  min-width: 0;
}
.editor-heading h2 {
  margin: 0;
  color: var(--envora-ink);
  font-size: 18px;
  font-weight: 650;
  line-height: 25px;
}
.editor-heading p, .editor-hint {
  margin: 3px 0 0;
  font-size: 13px;
  line-height: 18px;
  color: var(--envora-muted);
}
.editor-heading p {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.editor-hint {
  margin: 0 auto 0 0;
  text-align: left;
}
.editor-hint :slotted(kbd) {
  display: inline-block;
  padding: 1px 6px;
  margin-right: 3px;
  font: inherit;
  font-size: 12px;
  border: 1px solid var(--envora-panel-border);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: var(--envora-canvas);
}
</style>
