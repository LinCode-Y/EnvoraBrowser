<script setup>
import { ref, computed, onMounted, onUnmounted, watchEffect } from 'vue';
import { t } from './i18n.mjs';
import { cleanIpcError as clean } from './ui-error.mjs';
watchEffect(() => { document.title = 'Envora · ' + t('窗口同步'); });
function displayLabel(display) {
  return display.label.replace(/^(主显示器|显示器)(?=（| \d+（)/, label => t(label));
}
import { Monitor, Document, Files, CopyDocument, FullScreen, Refresh, Close, Minus, Switch } from '@element-plus/icons-vue';
const api=window.kernel;
const shortcuts=ref({stop:false,arrange:false});
const status=ref({active:false,followerIds:[]}),displays=ref([]),displayId=ref(''),tab=ref('windows');
const autoSize=ref(true),mode=ref('tile'),width=ref(900),height=ref(650),busy=ref(false),message=ref(''),failed=ref(false),text=ref(''),url=ref('');
let timer;
const count=computed(()=>status.value.active?1+status.value.followerIds.length:0);
async function refresh(){try{const data=await api.getWindowSyncPanel();status.value=data.status;shortcuts.value=data.shortcuts||{};displays.value=data.displays;if(!displays.value.some(d=>d.id===displayId.value))displayId.value=displays.value.find(d=>d.primary)?.id||displays.value[0]?.id||'';}catch(e){message.value=clean(e);failed.value=true;}}
async function run(action,input={}){busy.value=true;message.value='';try{const result=await api.windowSyncAction({action,...input});failed.value=Boolean(result?.failed?.length);message.value=result?.message||'操作完成';await refresh();}catch(e){message.value=clean(e);failed.value=true;}finally{busy.value=false;}}
function arrange(){return run('arrange',{displayId:displayId.value,mode:mode.value,autoSize:autoSize.value,width:width.value,height:height.value});}
function shortcut(){if(!busy.value&&status.value.active)void arrange();}
let unsubscribe;
onMounted(()=>{refresh();timer=setInterval(refresh,1500);unsubscribe=api.onWindowSyncArrange(shortcut);});
onUnmounted(()=>{clearInterval(timer);unsubscribe?.();});
</script>
<template>
 <div class="sync-console">
  <header class="sync-console-title"><span><el-icon><Switch/></el-icon>{{ $t('窗口同步') }}</span><div><button :aria-label="$t('最小化')" @click="api.windowSyncPanelWindow('minimize')"><el-icon><Minus/></el-icon></button><button :aria-label="$t('关闭操作窗')" @click="api.windowSyncPanelWindow('close')"><el-icon><Close/></el-icon></button></div></header>
  <div class="sync-console-status"><div><i :class="{active:status.active}"/><b>{{status.active?$t('正在同步操作（{0}）', count):$t('同步已停止')}}</b></div><el-button v-if="status.active" size="small" :loading="busy" @click="run('stop')">{{ $t('停止同步') }}</el-button></div>
  <p class="sync-console-master">{{ $t('主控：') }}{{status.masterName||$t('未选择')}}<span v-if="status.active&&shortcuts.stop">{{ $t('Ctrl + Alt + D 停止') }}</span></p>
  <nav class="sync-console-tabs"><button v-for="item in [['windows','窗口管理',Monitor],['text','文本管理',Document],['tabs','标签页管理',Files]]" :key="item[0]" :class="{active:tab===item[0]}" @click="tab=item[0]"><el-icon><component :is="item[2]"/></el-icon>{{$t(item[1])}}</button></nav>
  <main class="sync-console-body">
   <template v-if="tab==='windows'">
    <div class="sync-console-buttons"><el-button :icon="CopyDocument" :disabled="!status.active||busy" @click="run('uniform')">{{ $t('统一大小') }}</el-button><el-button :icon="Monitor" :disabled="!status.active||busy" @click="run('show')">{{ $t('显示窗口') }}</el-button></div>
    <h3>{{ $t('窗口排列') }}</h3><div class="sync-console-card">
     <label>{{ $t('显示器') }}</label><el-select v-model="displayId" :aria-label="$t('显示器')"><el-option v-for="display in displays" :key="display.id" :value="display.id" :label="displayLabel(display)"/></el-select>
     <div class="sync-console-auto"><el-switch v-model="autoSize" :aria-label="$t('自动调整窗口大小')"/><span>{{ $t('根据显示器分辨率自动调整窗口大小') }}</span></div>
     <div v-if="!autoSize" class="sync-console-dimensions"><label>{{ $t('宽度') }}<el-input-number v-model="width" :min="160" :max="7680" :step="10" controls-position="right"/></label><label>{{ $t('高度') }}<el-input-number v-model="height" :min="120" :max="4320" :step="10" controls-position="right"/></label></div>
     <label>{{ $t('排列方式') }}</label><el-radio-group v-model="mode"><el-radio value="tile">{{ $t('宫格平铺') }}</el-radio><el-radio value="cascade">{{ $t('重叠排列') }}</el-radio></el-radio-group>
    </div><el-button class="sync-console-arrange" type="primary" :icon="FullScreen" :loading="busy" :disabled="!status.active" @click="arrange">{{ $t('一键排列') }} <span v-if="shortcuts.arrange">Ctrl + Alt + Z</span></el-button>
    <p class="sync-console-note">{{ $t('统一大小会采用主控窗口的尺寸。排列仅作用于本次同步的环境。') }}</p>
   </template>
   <template v-else-if="tab==='text'"><h3>{{ $t('同步输入文本') }}</h3><p class="sync-console-note">{{ $t('先点击主控网页中的输入框，再发送文本，跟随窗口会同步接收。') }}</p><el-input v-model="text" type="textarea" :rows="7" maxlength="10000" show-word-limit :placeholder="$t('输入需要同步的文本')"/><el-button class="sync-console-arrange" type="primary" :disabled="!status.active||!text.trim()" :loading="busy" @click="run('text',{text})">{{ $t('发送文本') }}</el-button></template>
   <template v-else><h3>{{ $t('同步标签页') }}</h3><p class="sync-console-note">{{ $t('新建和切换主控标签页时，跟随窗口会自动同步。') }}</p><el-input v-model="url" placeholder="https://example.com" :aria-label="$t('网址')" @keyup.enter="!busy&&status.active&&run('open-tab',{url})"/><el-button class="sync-console-arrange" type="primary" :disabled="!status.active||!url.trim()" :loading="busy" @click="run('open-tab',{url})">{{ $t('打开新标签页') }}</el-button><el-button class="sync-console-arrange" :icon="Refresh" :disabled="!status.active||busy" @click="run('reload')">{{ $t('刷新当前标签页') }}</el-button></template>
   <div v-if="message" class="sync-console-feedback" :class="{failed}" role="status">{{$t(message)}}</div>
  </main><footer>{{ $t('关闭操作窗后，可在浏览器环境中点击“同步操作窗”重新打开。') }}</footer>
 </div>
</template>
<style>
html:has(.sync-console),body:has(.sync-console),#app:has(.sync-console){margin:0;width:100%;height:100%;overflow:hidden}.sync-console{height:100%;display:flex;flex-direction:column;background:#fff;color:#23364f;font:13px 'Segoe UI','Microsoft YaHei',sans-serif}.sync-console *{box-sizing:border-box}.sync-console-title{height:42px;flex:none;padding:0 12px 0 18px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #edf1f8;-webkit-app-region:drag}.sync-console-title span{display:flex;align-items:center;gap:8px;font-weight:600}.sync-console-title .el-icon{color:#3977ff}.sync-console-title>div{display:flex;-webkit-app-region:no-drag}.sync-console-title button{border:0;background:transparent;width:32px;height:30px;cursor:pointer}.sync-console-title button:hover{background:#edf3ff}.sync-console-status{display:flex;align-items:center;justify-content:space-between;padding:20px 20px 0}.sync-console-status>div{display:flex;align-items:center;gap:9px}.sync-console-status i{width:8px;height:8px;border-radius:50%;background:#a6b0be}.sync-console-status i.active{background:#19ac84;box-shadow:0 0 0 4px #e5f8f1}.sync-console-master{margin:12px 20px 20px;font-size:11px;color:#8a96a9;display:flex;justify-content:space-between;gap:8px}.sync-console-tabs{margin:0 16px;display:flex;background:var(--envora-canvas);border-radius:8px;padding:4px;flex:none}.sync-console-tabs button{flex:1;border:0;border-radius:6px;display:flex;align-items:center;justify-content:center;gap:6px;height:34px;background:transparent;color:#64738d;cursor:pointer}.sync-console-tabs button.active{color:#356df3;background:#fff;box-shadow:0 2px 6px #244b8510}.sync-console-body{padding:24px 20px;overflow:auto;flex:1;min-height:0}.sync-console-buttons{display:flex;gap:12px}.sync-console-buttons .el-button{flex:1;margin:0;height:38px;color:#356df3;border-color:#b8cafa}.sync-console h3{font-size:13px;font-weight:600;margin:28px 0 14px}.sync-console-card{background:var(--envora-canvas);border:1px solid #edf1f8;border-radius:10px;padding:16px;display:grid;grid-template-columns:max-content minmax(0,1fr);gap:14px 10px;align-items:center}.sync-console-card>label{color:#61728d}.sync-console .el-select{width:100%}.sync-console-auto{grid-column:1/-1;display:flex;gap:10px;align-items:center;font-size:12px}.sync-console-card .el-radio{margin-right:20px}.sync-console-card .el-radio:last-child{margin:0}.sync-console-card .el-radio__label{font-size:12px}.sync-console-arrange.el-button{width:100%;margin:18px 0 0;height:40px;border-radius:7px}.sync-console-arrange span span{font-size:11px;opacity:.8;margin-left:10px}.sync-console-note{font-size:12px;line-height:1.8;color:#8a96a9;margin:14px 0}.sync-console-dimensions{grid-column:1/-1;display:flex;gap:12px}.sync-console-dimensions label{display:flex;align-items:center;gap:6px;min-width:0}.sync-console-dimensions .el-input-number{width:125px}.sync-console-feedback{padding:12px;border-radius:7px;background:#ecfaf4;color:#168969;font-size:12px;margin-top:16px;line-height:1.6;overflow-wrap:anywhere}.sync-console-feedback.failed{background:#fff3ed;color:#be683b}.sync-console footer{padding:14px 20px;font-size:11px;text-align:center;color:#93a0b4;border-top:1px solid #edf1f8;line-height:1.8;flex:none}
</style>
