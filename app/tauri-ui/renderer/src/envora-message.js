import { ElMessage as ElementMessage } from 'element-plus';
import { t } from './i18n.mjs';
import { cleanIpcError } from './ui-error.mjs';

export { cleanIpcError };

function show(type, value) {
  const message = type === 'error' || type === 'warning'
    ? cleanIpcError(value)
    : value?.message || value || '';
  return ElementMessage[type]({
    message: t(String(message)),
    showClose: true,
    grouping: true,
    duration: type === 'error' ? 3000 : type === 'warning' ? 2400 : type === 'info' ? 2000 : 1800,
    offset: 58,
  });
}

export const ElMessage = {
  success: value => show('success', value),
  warning: value => show('warning', value),
  error: value => show('error', value),
  info: value => show('info', value),
};
