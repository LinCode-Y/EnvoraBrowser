<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { generateTotp } from '../totp.mjs';
import { ElMessage } from '../envora-message';

const secret = defineModel({ type: String, default: '' });
const code = ref('');
const remaining = ref(0);
const error = ref('');
const fileInput = ref(null);
const readingQr = ref(false);
let disposed = false;
let timer;
let revision = 0;

async function refresh() {
  const currentRevision = ++revision;
  const value = secret.value;
  if (!value?.trim()) { code.value = ''; error.value = ''; remaining.value = 0; return; }
  try {
    const result = await generateTotp(value);
    if (currentRevision !== revision) return;
    code.value = result.code;
    remaining.value = result.remaining;
    error.value = '';
  } catch (cause) {
    if (currentRevision !== revision) return;
    code.value = '';
    error.value = cause.message || '验证码生成失败';
  }
}
watch(secret, () => { code.value = ''; refresh(); }, { immediate: true });
onMounted(() => { timer = setInterval(refresh, 1000); });
onUnmounted(() => { clearInterval(timer); revision++; disposed = true; });

async function importQr(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || readingQr.value) return;
  const previous = secret.value;
  readingQr.value = true;
  try {
    const { readTotpQrFile } = await import('../totp-qr.mjs');
    const value = await readTotpQrFile(file);
    if (disposed || secret.value !== previous) return;
    secret.value = value;
    ElMessage.success('二维码已识别，保存账号后生效');
  } catch (cause) {
    if (!disposed) ElMessage.error(cause.message || '二维码识别失败');
  } finally { readingQr.value = false; }
}

async function copyCode() {
  const value = secret.value;
  try {
    // Recompute on click so a code from the preceding time step is never copied.
    const result = await generateTotp(value);
    if (value !== secret.value) return;
    await navigator.clipboard.writeText(result.code);
    ElMessage.success('验证码已复制');
    refresh();
  } catch {
    ElMessage.error('验证码复制失败，请重试');
  }
}
</script>

<template>
  <el-form-item :label="$t('2FA 密钥')" :error="error">
    <div class="account-totp-input">
      <el-input v-model="secret" type="password" show-password clearable autocomplete="new-password" :placeholder="$t('验证密钥或 otpauth:// 链接（选填）')" />
      <el-button class="account-totp-action" :loading="readingQr" @click="fileInput?.click()">{{ $t('上传二维码') }}</el-button>
      <input ref="fileInput" type="file" accept="image/png,image/jpeg,image/webp,image/bmp,image/gif" hidden :aria-label="$t('上传 2FA 二维码')" @change="importQr" />
    </div>
  </el-form-item>
  <el-form-item v-if="secret" class="account-totp-field" :label="$t('验证码')">
    <div class="account-totp-row">
      <div class="account-totp-value">
        <strong class="account-totp-code">{{ code || '—' }}</strong>
        <span v-if="code" class="account-totp-countdown">{{ remaining }} {{ $t('秒后更新') }}</span>
      </div>
      <el-button class="account-totp-action" :disabled="!code" @click="copyCode">{{ $t('复制验证码') }}</el-button>
    </div>
  </el-form-item>
</template>

<style scoped>
.account-totp-field { align-items: center; }
.account-totp-field :deep(.el-form-item__label) { height: 42px; line-height: 42px; align-items: center; }
.account-totp-row, .account-totp-input { display: grid; grid-template-columns: minmax(0, 1fr) minmax(104px, max-content); align-items: center; gap: 10px; width: 100%; min-width: 0; }
:is(.account-totp-row, .account-totp-input):lang(en) { grid-template-columns: minmax(0, 1fr) minmax(132px, max-content); }
.account-totp-input > .el-input { min-width: 0; height: 42px; }
.account-totp-action.el-button { height: 42px; margin: 0; padding: 0 14px; box-sizing: border-box; }
.account-totp-value { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; min-width: 0; }
.account-totp-code { color: var(--envora-blue); font-size: 22px; line-height: 1; font-variant-numeric: tabular-nums; letter-spacing: 3px; min-width: 104px; }
.account-totp-countdown { color: var(--envora-muted); font-size: 12px; line-height: 1; min-width: 86px; }
</style>
