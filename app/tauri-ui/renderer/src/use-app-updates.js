
import { t } from "./i18n.mjs";
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';

const initialState = {
  status: 'idle', currentVersion: '', version: '', releaseDate: '', releaseNotes: '',
  progress: null, error: '', errorAction: '', lastCheckedAt: '', supported: true,
};

export function useAppUpdates({ onError, onCurrent }) {
  const state = ref({ ...initialState });
  const dialogVisible = ref(false);
  const busy = ref('');
  let unsubscribe = null;
  let active = true;
  let eventRevision = 0;
  let actionRevision = 0;

  function accept(snapshot) {
    if (active && snapshot && typeof snapshot.status === 'string') {
      state.value = { ...initialState, ...snapshot };
    }
  }

  const titleLabel = computed(() => {
    const current = state.value;
    if (current.status === 'downloading') {
      const percent = Math.max(0, Math.min(100, Number(current.progress?.percent) || 0));
      return t("正在下载更新 {0}%", Math.floor(percent));
    }
    if (current.status === 'downloaded') return '更新已就绪';
    if (current.status === 'installing') return '正在准备安装';
    if (current.status === 'error' && ['download', 'install'].includes(current.errorAction)) return '更新未完成';
    return '';
  });

  const methods = {
    check: 'checkForUpdates', download: 'downloadUpdate', cancel: 'cancelUpdate', install: 'installUpdate',
  };
  async function run(action) {
    if (!methods[action] || (busy.value && action !== 'cancel')) return;
    const method = window.kernel?.[methods[action]];
    if (typeof method !== 'function') return;
    const revision = ++actionRevision;
    const before = eventRevision;
    busy.value = action;
    try {
      const result = await method();
      if (!active || revision !== actionRevision) return;
      // Events can arrive while an IPC request is resolving. Do not replace
      // a newer progress/completion event with an older response snapshot.
      if (eventRevision === before) accept(result);
      if (state.value.status === 'error' && state.value.error) onError(state.value.error);
      return state.value.status;
    } catch (error) {
      if (active && revision === actionRevision) onError(error);
    } finally {
      if (active && revision === actionRevision) busy.value = '';
    }
  }

  async function checkFromHeader() {
    const current = state.value;
    // Reopen an existing transfer without replacing its progress or retry action.
    if (!current.supported || ['downloading', 'downloaded', 'installing'].includes(current.status)
        || (current.status === 'error' && current.errorAction !== 'check')) {
      dialogVisible.value = true;
      return;
    }
    const status = await run('check');
    if (!active || !status) return;
    if (status === 'not-available') onCurrent();
    else if (status !== 'error') dialogVisible.value = true;
  }

  onMounted(async () => {
    if (!window.kernel?.getUpdateState) {
      accept({ ...initialState, status: 'unsupported', supported: false, error: '请使用安装版检查更新。' });
      return;
    }
    unsubscribe = window.kernel.onUpdateState?.(snapshot => {
      eventRevision += 1;
      accept(snapshot);
    });
    const before = eventRevision;
    try {
      const snapshot = await window.kernel.getUpdateState();
      if (eventRevision === before) accept(snapshot);
    } catch (error) {
      if (eventRevision === before) accept({ ...initialState, status: 'error', errorAction: 'check', error: '暂时无法读取更新状态，请重新检查。' });
    }
  });

  onUnmounted(() => {
    active = false;
    actionRevision += 1;
    if (typeof unsubscribe === 'function') unsubscribe();
  });

  return reactive({ state, dialogVisible, busy, titleLabel, run, checkFromHeader });
}
