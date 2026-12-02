<script setup>
import { SlidersHorizontal, Database as Library, Play, LoaderCircle, ChevronDown } from '@lucide/vue';
defineProps({ checking: Boolean, collapsibleAuth: Boolean });
const emit = defineEmits(['check', 'paste']);
const method = defineModel('method');
const type = defineModel('type');
const host = defineModel('host');
const port = defineModel('port');
const username = defineModel('username');
const password = defineModel('password');
const authExpanded = defineModel('authExpanded', { default: false });
</script>

<template>
  <div class="envora-proxy-config" :class="{ 'is-direct': type === 'none' }">
    <div class="proxy-source-choices" role="group" aria-label="代理方式">
      <button v-for="option in ['自定义', '引用代理']" :key="option" type="button" :class="{ selected: method === option }" :aria-pressed="method === option" @click="method = option">
        <component :is="option === '自定义' ? SlidersHorizontal : Library" :size="20" />
        <span><b>{{ option === '自定义' ? '添加代理' : option }}</b><small>{{ option === '自定义' ? '填写代理连接信息' : '使用代理库中的配置' }}</small></span>
        <i aria-hidden="true" />
      </button>
    </div>
    <div class="proxy-config-main"><div v-if="method === '引用代理'" class="proxy-reference-field"><slot name="reference" /></div>
    <div class="proxy-connection-box">
      <div class="proxy-step-heading"><i>1</i><div><b>连接信息</b></div></div>
      <el-form-item label="代理协议">
        <el-select v-model="type" :disabled="method === '引用代理'" aria-label="代理协议">
          <el-option label="不使用代理（直连）" value="none" />
          <el-option label="HTTP" value="http" /><el-option label="HTTPS" value="https" /><el-option label="SOCKS5" value="socks5" />
        </el-select>
      </el-form-item>
      <div v-if="type !== 'none'" class="proxy-address-grid">
        <el-form-item label="主机地址"><el-input v-model="host" :disabled="method === '引用代理'" placeholder="IP / 域名 / 完整代理地址" @paste="emit('paste', $event)" /></el-form-item>
        <el-form-item label="端口"><el-input-number v-model="port" :disabled="method === '引用代理'" :controls="false" :min="0" :max="65535" /></el-form-item>
      </div>
      <p v-else class="proxy-direct-note">使用本机网络直接连接。</p>
    <div v-if="type !== 'none'" class="proxy-auth-inline">
      <button v-if="collapsibleAuth" type="button" class="proxy-auth-caption proxy-auth-toggle" :class="{ 'is-expanded': authExpanded }" :aria-expanded="authExpanded" @click="authExpanded = !authExpanded">
        <b>身份认证</b><small>可选</small><span>{{ authExpanded ? '收起' : '展开' }}</span><ChevronDown :size="16" aria-hidden="true" />
      </button>
      <div v-else class="proxy-auth-caption"><b>身份认证</b><small>可选</small></div>
      <div v-show="!collapsibleAuth || authExpanded" class="proxy-auth-grid">
        <el-form-item label="代理账号"><el-input v-model="username" :disabled="method === '引用代理'" placeholder="无需认证可留空" autocomplete="off" /></el-form-item>
        <el-form-item label="代理密码"><el-input v-model="password" :disabled="method === '引用代理'" placeholder="输入代理密码" type="password" show-password autocomplete="new-password" /></el-form-item>
      </div>
      
    </div>
    </div>
    <div v-if="type !== 'none'" class="proxy-test-box">
      <div class="proxy-test-heading"><div class="proxy-step-heading"><i>2</i><div><b>连接测试</b></div></div><el-button class="proxy-check-button" :disabled="checking" @click="emit('check')"><LoaderCircle v-if="checking" class="proxy-check-spinner" :size="16" /><Play v-else :size="16" fill="currentColor" />检测代理</el-button></div>
      <slot name="result" />
    </div>
    </div>
  </div>
</template>

<style>
.envora-proxy-config { width:100%;min-width:0;grid-column:1 / -1;display:flex;flex-direction:column;gap:16px; }
.envora-proxy-config .proxy-source-choices { display:grid;grid-template-columns:1fr 1fr;gap:12px; }
.envora-proxy-config .proxy-source-choices button { display:flex;align-items:center;gap:12px;padding:14px;border:1px solid #dce3ec;border-radius:10px;background:#fff;text-align:left;color:var(--envora-text);cursor:pointer; }
.envora-proxy-config .proxy-source-choices button.selected { border-color:#356df3;background:#f1f6ff;color:#356df3; }
.envora-proxy-config .proxy-source-choices span { display:grid;gap:5px;flex:1; }
.envora-proxy-config .proxy-source-choices b { font-size:14px;color:var(--envora-ink); }
.envora-proxy-config .proxy-source-choices small { font-size:12px;color:var(--envora-muted); }
.envora-proxy-config .proxy-source-choices i { width:14px;height:14px;border:1px solid #ccd6e5;border-radius:50%; }
.envora-proxy-config .proxy-source-choices .selected i { border:4px solid #356df3;box-sizing:border-box;background:white; }
.envora-proxy-config .proxy-connection-box,.envora-proxy-config .proxy-auth-box { padding:16px;background:#f8faff;border:1px solid #e3eaf4;border-radius:10px; }
.envora-proxy-config .proxy-box-title { display:flex;align-items:center;gap:8px;margin-bottom:16px;color:#356df3; }
.envora-proxy-config .proxy-box-title b { font-size:13px;color:var(--envora-ink); }
.envora-proxy-config .proxy-box-title > span { font-size:11px;color:var(--envora-muted);background:#edf1f7;border-radius:4px;padding:2px 6px; }
.envora-proxy-config .proxy-address-grid { display:grid;grid-template-columns:minmax(0,1fr) 120px;gap:14px;margin-top:14px; }
.envora-proxy-config .proxy-auth-grid { display:grid;grid-template-columns:1fr;gap:12px; }
.envora-proxy-config .proxy-auth-toggle { width:100%;padding:0;border:0;background:transparent;text-align:left;font:inherit;cursor:pointer;margin-bottom:0; }
.envora-proxy-config .proxy-auth-toggle:hover b,.envora-proxy-config .proxy-auth-toggle:hover span { color:#356df3; }
.envora-proxy-config .proxy-auth-toggle svg { color:var(--envora-placeholder);transition:transform .18s ease; }
.envora-proxy-config .proxy-auth-toggle.is-expanded { margin-bottom:12px; }
.envora-proxy-config .proxy-auth-toggle.is-expanded svg { transform:rotate(180deg); }
body .envora-proxy-config .el-form-item { display:flex;flex-direction:column;align-items:stretch;margin:0;min-width:0; }
body .envora-proxy-config .el-form-item__label { width:auto!important;height:auto!important;line-height:20px!important;padding:0 0 7px!important;justify-content:flex-start; }
body .envora-proxy-config .el-form-item__content { margin-left:0!important;min-width:0; }
body .envora-proxy-config .el-select,body .envora-proxy-config .el-input,body .envora-proxy-config .el-input-number { width:100%;max-width:none; }
body .envora-proxy-config .el-input__wrapper { box-shadow:0 0 0 1px #e5e9f0 inset!important; }
body .envora-proxy-config .el-input__wrapper:hover { box-shadow:0 0 0 1px #b9c9e1 inset!important; }
body .envora-proxy-config .el-input__wrapper.is-focus { box-shadow:0 0 0 1px #356df3 inset!important; }
body .envora-proxy-config .el-input.is-disabled .el-input__wrapper { box-shadow:0 0 0 1px #e5e9f0 inset!important; }
.envora-proxy-config .proxy-check-action { display:flex;align-items:center;justify-content:space-between;gap:12px;border-top:1px solid #e3eaf4;margin-top:16px;padding-top:14px; }
.envora-proxy-config .proxy-check-action > span,.envora-proxy-config .proxy-direct-note { font-size:12px;color:var(--envora-muted); }
.envora-proxy-config .proxy-check-action .el-button svg { margin-right:6px; }
@media(max-width:650px) { .envora-proxy-config .proxy-auth-grid { grid-template-columns:1fr; } }
</style>
