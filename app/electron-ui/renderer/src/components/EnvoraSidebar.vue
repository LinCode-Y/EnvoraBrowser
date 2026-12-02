<script setup>
import brandLogo from "../../../assets/envora-logo.svg";
import brandIcon from "../../../assets/envora-icon.svg";
import { PanelsTopLeft, Folder, Globe, CircleDot, Puzzle, Copy, CodeXml, UsersRound, ClipboardList, Trash2, Star, Settings2 } from "@lucide/vue";
const navigationIcons = { list: PanelsTopLeft, favorites: Star, groups: Folder, proxies: Globe, kernels: CircleDot, extensions: Puzzle, sync: Copy, api: CodeXml, team: UsersRound, audit: ClipboardList, recycle: Trash2, settings: Settings2 };
const navigationLabels = { list: '环境管理', groups: '分组管理', proxies: '代理管理', extensions: '应用中心', api: 'API 接入', recycle: '回收站' };
const itemLabel = item => navigationLabels[item.id] || item.title;
import {
  ArrowLeft,
  ArrowRight,
  Plus,
  Loading,
  CopyDocument,
  Search,
  Lock,
} from "@element-plus/icons-vue";
defineProps({
  page: String,
  groups: Array,
  collapsed: Boolean,
  version: String,
  canCreate: Boolean,
  creating: Boolean,
  syncActive: Boolean,
});
defineEmits(["navigate", "toggle", "create", "batch-create", "search"]);
</script>
<template>
  <aside class="envora-sidebar" :class="{ collapsed }">
    <div class="sidebar-wordmark">
      <img
        :src="collapsed ? brandIcon : brandLogo"
        alt="Envora"
        class="sidebar-logo"
      /><button
        class="rail-toggle"
        :aria-label="collapsed ? '展开侧栏' : '收起侧栏'"
        :title="collapsed ? '展开侧栏' : '收起侧栏'"
        @click="$emit('toggle')"
      >
        <el-icon><ArrowRight v-if="collapsed" /><ArrowLeft v-else /></el-icon>
      </button>
    </div>
    <div v-if="canCreate" class="rail-create">
      <button
        class="rail-create-main"
        :title="creating ? '正在创建环境' : '创建环境'"
        :aria-label="creating ? '正在创建环境' : '创建环境'"
        :disabled="creating"
        :aria-busy="creating"
        @click="$emit('create')"
      >
        <el-icon :class="{ 'create-spinner': creating }"><Loading v-if="creating" /><Plus v-else /></el-icon
        ><span v-if="!collapsed">{{ creating ? "创建中…" : "创建环境" }}</span>
        <span v-if="creating" class="create-progress" aria-hidden="true"><span class="create-progress-bar"></span></span>
      </button
      ><button
        v-if="!collapsed"
        title="批量创建"
        aria-label="批量创建环境"
        @click="$emit('batch-create')"
      >
        <el-icon><CopyDocument /></el-icon>
      </button>
    </div>
    <nav aria-label="主导航">
      <div v-for="(group, groupIndex) in groups" :key="group.label" class="rail-group">
        <p v-if="!collapsed && groupIndex > 0">{{ group.label }}</p>
        <div v-else-if="collapsed && groupIndex > 0" class="rail-separator"></div>
        <button
          v-for="item in group.items"
          :key="item.id"
          :data-page="item.id"
          :class="{
            active:
              page === item.id || (item.id === 'api' && page === 'api-docs'),
          }"
          :aria-current="page === item.id || (item.id === 'api' && page === 'api-docs') ? 'page' : undefined"
          :title="collapsed ? itemLabel(item) + (item.locked ? ' · 需开通专业版' : '') : undefined"
          :aria-label="itemLabel(item) + (item.locked ? '（需开通专业版）' : '')"
          @click="$emit('navigate', item.id)"
        >
          <el-icon class="rail-menu-icon"><component :is="navigationIcons[item.id] || item.icon" :size="18" :stroke-width="1.7" /></el-icon
          ><span v-if="!collapsed">{{ itemLabel(item) }}</span
          ><el-icon v-if="item.locked" class="paid-lock" aria-hidden="true"><Lock /></el-icon><i v-if="item.id === 'sync' && syncActive" class="activity-dot"></i
          ><small v-else-if="!collapsed && item.badge !== undefined">{{
            item.badge
          }}</small>
        </button>
      </div>
    </nav>
    <div class="rail-footer"><slot name="account" /></div>
  </aside>
</template>
<style scoped>
.paid-lock{margin-left:auto;font-size:13px!important;color:var(--envora-muted)}
.envora-sidebar {
  position: relative;
  z-index: 5;
  box-sizing: border-box;
  height: 100%;
  width: auto;
  min-width: 0;
  padding: 14px 16px 10px;
  background: linear-gradient(180deg, #ffffff 0%, #f9fbff 100%);
  border: 0;
  box-shadow: none;
  display: flex;
  flex-direction: column;
  overflow: visible;
  color: var(--envora-text);
  border-right: 1px solid #e0e7f1;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
}
.sidebar-wordmark {
  height: 52px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px;
  margin-bottom: 18px;
}
.sidebar-logo {
  display: block;
  width: 144px;
  height: 55px;
  object-fit: contain;
}
button {
  font: inherit;
  cursor: pointer;
  border: 0;
  transition:
    background 0.16s,
    color 0.16s,
    transform 0.16s;
}
.rail-toggle {
  position: absolute;
  left: calc(100% + 4px);
  top: 14px;
  display: grid;
  place-items: center;
  width: 26px;
  height: 28px;
  background: transparent;
  color: var(--envora-muted);
  border-radius: 6px;
}
.rail-toggle:hover {
  background: var(--envora-blue-soft);
  color: var(--envora-blue);
}
.rail-create {
  display: flex;
  gap: 0;
  margin-bottom: 15px;
  border-radius: 8px;
  overflow: hidden;
  flex-shrink: 0;
  border: 1px solid var(--envora-blue);
}
.rail-create button {
  height: 40px;
  background: var(--envora-white);
  color: var(--envora-blue);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 0 12px;
  font-weight: 600;
}
.rail-create .rail-create-main {
  position: relative;
  overflow: hidden;
  flex: 1;
  font-size: 14px;
  background: var(--envora-blue);
  color: var(--envora-white);
}
.rail-create-main:disabled {
  cursor: wait;
}
.create-spinner {
  animation: create-spin 1s linear infinite;
}
.create-progress {
  position: absolute;
  inset: auto 0 0;
  height: 3px;
  background: rgba(255, 255, 255, 0.22);
  overflow: hidden;
  pointer-events: none;
}
.create-progress-bar {
  display: block;
  width: 45%;
  height: 100%;
  border-radius: 3px;
  background: var(--envora-white);
  animation: create-progress-slide 1.25s ease-in-out infinite;
}
@keyframes create-spin {
  to { transform: rotate(360deg); }
}
@keyframes create-progress-slide {
  from { transform: translateX(-100%); }
  to { transform: translateX(225%); }
}
.rail-create button:hover {
  background: var(--envora-blue-soft);
}
.rail-search {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 35px;
  flex-shrink: 0;
  color: var(--envora-muted);
  padding: 0 12px;
  background: var(--envora-white);
  border: 1px solid var(--envora-border);
  border-radius: 7px;
  font-size: 13px;
}
.rail-search:hover {
  background: var(--envora-canvas);
  color: var(--envora-blue);
}
.rail-search kbd {
  font-family: inherit;
  margin-left: auto;
  font-size: 12px;
  color: var(--envora-muted);
}
nav {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 28px;
  flex: 1;
  overflow: auto;
  padding: 10px 12px 18px;
  margin: 0 -12px;
  min-height: 0;
  scrollbar-width: thin;
  scrollbar-color: #dce5f1 transparent;
}
.rail-group {
  flex: 0 0 auto;
  margin: 0;
}
.rail-group p {
  margin: 0 5px 12px;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .5px;
  line-height: 18px;
  color: #97a8be;
}
.rail-group button {
  position: relative;
  width: 100%;
  height: 46px;
  padding: 0 14px;
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
  background: transparent;
  color: #6f819d;
  border: 1px solid transparent;
  border-radius: 10px;
  margin: 0 0 6px;
  font-size: 14px;
  font-weight: 500;
  transition: background .16s ease, color .16s ease, border-color .16s ease, box-shadow .16s ease;
}
.rail-group button:last-child { margin-bottom: 0; }
.rail-group button > span { white-space: nowrap; }
.rail-group button :deep(.envora-chinese-text) { letter-spacing: .3px; }
.rail-group button:hover {
  background: #fff;
  color: #263449;
  border-color: #e8eef6;
  box-shadow: 0 2px 5px rgba(37, 66, 107, .025);
}
.rail-group button.active {
  color: #0085ff;
  background: linear-gradient(90deg, #e0f2ff 0%, #eff8ff 100%);
  border-color: transparent;
  font-weight: 600;
  box-shadow: 0 7px 18px rgba(30, 133, 245, .10);
}
.rail-group button.active::before {
  content: '';
  position: absolute;
  left: 1px;
  top: 50%;
  width: 3px;
  height: 26px;
  border-radius: 3px;
  transform: translateY(-50%);
  background: #0085ff;
  box-shadow: 0 0 7px rgba(0, 133, 255, .22);
}
.rail-group button:focus-visible {
  outline: 2px solid #0085ff;
  outline-offset: 2px;
}
.rail-group .el-icon {
  font-size: 18px;
  flex-shrink: 0;
}
.rail-group button .rail-menu-icon { color: inherit; }
.rail-group small {
  margin-left: auto;
  font-size: 12px;
  color: var(--envora-blue);
  background: var(--envora-blue-soft);
  padding: 2px 5px;
  border-radius: 4px;
}
.rail-footer {
  border-top: 1px solid var(--envora-border);
  padding: 18px 10px 0;
  display: flex;
  gap: 9px;
  font-size: 13px;
  align-items: flex-start;
  flex-shrink: 0;
}
.rail-footer small {
  display: block;
  margin-top: 7px;
  font-size: 12px;
  color: var(--envora-muted);
  letter-spacing: 0.6px;
}
.connection-dot,
.activity-dot {
  display: block;
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--el-color-success);
  margin-top: 4px;
  flex-shrink: 0;
}
.activity-dot {
  margin-left: auto;
  animation: activity 2s infinite;
}
.collapsed {
  padding-inline: 12px;
}
.collapsed .sidebar-wordmark {
  padding: 0;
  justify-content: center;
  margin-bottom: 20px;
}
.collapsed .sidebar-logo {
  width: 36px;
  height: 42px;
}
.collapsed .rail-search {
  justify-content: center;
  padding: 0;
}
.collapsed .rail-group button {
  padding: 0;
  justify-content: center;
}
.collapsed nav { gap: 16px; }
.collapsed .rail-group button.active::before { height: 22px; }
.collapsed .rail-separator {
  width: 20px;
  height: 1px;
  background: var(--envora-border);
  margin: 15px auto 10px;
}
.collapsed .rail-footer {
  justify-content: center;
  padding-inline: 0;
}
.collapsed .activity-dot {
  position: absolute;
  margin-left: 27px;
}
.collapsed .rail-create-main {
  padding: 0;
}
@keyframes activity {
  50% {
    opacity: 0.35;
  }
}
@media (prefers-reduced-motion: reduce) {
  * {
    animation: none !important;
    transition: none !important;
  }
}
.rail-create .rail-create-main:hover {
  background: var(--envora-blue-hover);
}

.rail-create .rail-create-main { justify-content: flex-start; padding-left: 18px; gap: 12px; }
.rail-create-main > .el-icon { font-size: 21px; flex-shrink: 0; }
.collapsed .rail-create-main { justify-content: center; padding: 0; }
.collapsed .rail-group button .paid-lock {
  position: absolute;
  top: 3px;
  right: 2px;
  margin: 0;
  width: 12px;
  height: 12px;
  font-size: 10px !important;
  color: var(--envora-muted);
  background: var(--envora-white);
  border-radius: 3px;
  box-shadow: 0 0 0 2px var(--envora-white);
  pointer-events: none;
}
.collapsed .rail-group button.active .paid-lock {
  background: var(--envora-blue-soft);
  box-shadow: 0 0 0 2px var(--envora-blue-soft);
}
</style>
