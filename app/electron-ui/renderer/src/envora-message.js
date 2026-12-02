import { ElMessage as ElementMessage } from 'element-plus';

function show(type, value) {
  const message = value?.message || value || '';
  return ElementMessage[type]({
    message: String(message),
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
