<script setup>
import { computed, ref, watch } from "vue";
import { ChromeFilled, Connection, Search } from "@element-plus/icons-vue";
import { t, uiLanguage } from "../i18n.mjs";
import { ElMessage, cleanIpcError } from "../envora-message";
import EnvoraDialog from "./EnvoraDialog.vue";
import { useClearAllOnBackground } from "../use-clear-all-on-background";

const props = defineProps({ groupName: Function, reloadProxies: Function });
const emit = defineEmits(["extensions-changed"]);
const visible = ref(false);
const loading = ref(false);
const saving = ref(false);
const target = ref({});
const isExtension = computed(() => target.value.kind === "extension");
const scope = ref("selected");
const query = ref("");
const profiles = ref([]);
const selected = ref([]);
const selectionEdited = ref(false);
watch([query, scope], () => { selectionEdited.value = false; });
const filtered = computed(() => {
  const keyword = query.value.trim().toLowerCase();
  if (!keyword) return profiles.value;
  return profiles.value.filter(row =>
    [row.name, row.id, props.groupName(row.groupId)].join(" ").toLowerCase().includes(keyword),
  );
});
const selectedIds = computed(() => new Set(selected.value));
const allMatched = computed(() => filtered.value.length > 0 &&
  filtered.value.every(row => selectedIds.value.has(row.id)));
function toggleMatches() {
  const ids = new Set(selected.value);
  const remove = allMatched.value;
  for (const row of filtered.value) {
    if (remove) ids.delete(row.id);
    else ids.add(row.id);
  }
  selected.value = [...ids];
  selectionEdited.value = !remove;
}

// A background click only cancels new checks in the current search results.
function clearNewChecks() {
  const ids = new Set(filtered.value.filter(row => !row.bound).map(row => row.id));
  selected.value = selected.value.filter(id => !ids.has(id));
  selectionEdited.value = false;
}
useClearAllOnBackground(
  () => visible.value && !loading.value && !saving.value &&
    scope.value === "selected" && selectionEdited.value && selected.value.length > 0,
  ".profile-binding-overlay",
  clearNewChecks,
);

async function open(kind, row, name = row.name) {
  if (saving.value) return;
  target.value = { kind, id: row.id, name, enabled: row.enabled !== false };
  const current = target.value;
  query.value = "";
  profiles.value = [];
  selected.value = [];
  selectionEdited.value = false;
  scope.value = "selected";
  visible.value = true;
  loading.value = true;
  try {
    if (isExtension.value && !window.kernel.getExtensionBindings) {
      throw new Error(t("请重启软件后使用插件分配功能。"));
    }
    const result = isExtension.value
      ? await window.kernel.getExtensionBindings(row.id)
      : { rows: await window.kernel.getProxyBindings(row.id), all: false };
    if (current !== target.value) return;
    scope.value = result.all ? "all" : "selected";
    // Keep the two sections stable while the user edits their selection.
    const rows = result.all ? result.rows.map(item => ({ ...item, bound: false })) : result.rows;
    const bound = rows.filter(item => item.bound);
    profiles.value = [...bound, ...rows.filter(item => !item.bound)];
    selected.value = bound.map(item => item.id);
  } catch (error) {
    if (current !== target.value || !visible.value) return;
    visible.value = false;
    ElMessage.error(cleanIpcError(error, "关联环境加载失败"));
  } finally {
    if (current === target.value) loading.value = false;
  }
}

async function save() {
  if (saving.value || loading.value) return;
  saving.value = true;
  try {
    const id = target.value.id;
    if (isExtension.value) {
      const environmentIds = scope.value === "all" ? null : [...selected.value];
      const extensions = await window.kernel.updateExtension({ id, environmentIds });
      emit("extensions-changed", extensions);
      visible.value = false;
      ElMessage.success("插件分配已保存");
    } else {
      const result = await window.kernel.updateProxyBindings({ proxyId: id, environmentIds: [...selected.value] });
      visible.value = false;
      await props.reloadProxies();
      ElMessage.success(result.updated ? t("已更新 {0} 个环境的代理绑定", result.updated) : "环境绑定没有变化");
    }
  } catch (error) {
    ElMessage.error(cleanIpcError(error, "环境绑定保存失败"));
  } finally {
    saving.value = false;
  }
}
defineExpose({ open });
</script>

<template>
  <EnvoraDialog v-model="visible" width="560px" class="proxy-binding-dialog" modal-class="profile-binding-overlay"
    :close-on-click-modal="false" :close-on-press-escape="!saving" :show-close="!saving">
    <template #header>
      <div class="library-proxy-title">
        <span class="library-proxy-title-icon"><el-icon><Connection /></el-icon></span>
        <div><b>{{ $t(isExtension ? '分配环境' : '管理关联环境') }}</b><small :title="target.name">{{ target.name }}</small></div>
      </div>
    </template>
    <div class="proxy-binding-content" v-loading="loading" :inert="saving || loading || undefined">
      <el-segmented v-if="isExtension" v-model="scope" block
        :options="[{ label: $t('全部环境'), value: 'all' }, { label: $t('指定环境'), value: 'selected' }]" />
      <div v-if="scope === 'all'" class="binding-note">{{ $t('所有现有环境和新建环境都会自动关联此插件。') }}</div>
      <template v-else>
        <el-input v-model="query" :prefix-icon="Search" clearable :placeholder="$t('搜索环境名称、环境标识或分组')" />
        <div class="proxy-binding-summary">
          <span>{{ $t(isExtension ? '已选' : '已绑定') }} <b>{{ selected.length }}</b> {{ selected.length === 1 && uiLanguage === 'en-US' ? 'profile' : $t('个环境') }}</span>
          <el-button v-if="isExtension" link type="primary" :disabled="!filtered.length" @click="toggleMatches">
            {{ $t(allMatched ? '取消全选' : '全选') }}
          </el-button>
          <small v-else>{{ $t('取消勾选即可解绑') }}</small>
        </div>
        <el-checkbox-group v-if="filtered.length" v-model="selected" class="proxy-binding-list" @change="selectionEdited = true">
          <el-checkbox v-for="row in filtered" :key="row.id" :value="row.id" :class="{ 'proxy-bound': row.bound }">
            <span class="proxy-binding-option">
              <span class="proxy-binding-environment-icon"><ChromeFilled /></span>
              <span><b>{{ row.name }}</b><small>{{ row.shortId }} · {{ groupName(row.groupId) }}</small></span>
              <em :class="{ running: row.status === 'running' }">{{ row.status === 'running' ? $t('运行中') : $t('已关闭') }}</em>
            </span>
          </el-checkbox>
        </el-checkbox-group>
        <div v-else-if="!loading" class="environment-member-empty">{{ $t('没有匹配的环境') }}</div>
      </template>
      <small v-if="isExtension && !loading" class="binding-hint">
        {{ $t(!target.enabled ? '插件已停用，启用后才会自动装入。' : scope === 'selected' && !selected.length ? '未选择环境，保存后不会自动装入此插件。' : '环境下次启动时生效') }}
      </small>
    </div>
    <template #footer>
      <el-button :disabled="saving" @click="visible = false">{{ $t('取消') }}</el-button>
      <el-button type="primary" :loading="saving" :disabled="loading" @click="save">{{ $t(isExtension ? '保存分配' : '保存绑定') }}</el-button>
    </template>
  </EnvoraDialog>
</template>

<style scoped>
.library-proxy-title > div { min-width: 0; }
.library-proxy-title-icon { flex: none; }
.library-proxy-title small, .proxy-binding-option small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.binding-note { background: var(--envora-canvas); color: var(--envora-ink); border-radius: 9px; padding: 14px; line-height: 1.6; }
.binding-hint { color: var(--envora-muted); font-size: 12px; }
:global(html.dark .proxy-binding-content .el-segmented) {
  --el-segmented-item-selected-bg-color: #365bcc;
  --el-segmented-item-selected-color: #fff;
}
.proxy-binding-list { max-height: min(330px, 100vh - 400px); min-height: 72px; }
</style>
