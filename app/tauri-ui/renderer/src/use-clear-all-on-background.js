import { watch } from 'vue';

const controls = [
  'button', 'a', 'input', 'textarea', 'select', 'label', '[contenteditable]', '[tabindex="0"]',
  '[role="button"]', '[role="checkbox"]', '[role="switch"]', '[role="combobox"]',
  '.el-input', '.el-select', '.el-checkbox', '.el-segmented', '.el-dropdown',
  '.el-table-column--selection', '.el-scrollbar__bar', '.el-table__column-resize-proxy',
  '.envora-pagination', '.envora-selection-bar', '.toolbar-selection-extra', '.el-popper',
].join(',');

// Listen only while a selection is active. Handle clicks after controls
// have handled their own events, never on pointer-down or a scroll gesture.
export function useClearAllOnBackground(active, scope, clear) {
  watch(active, (enabled, _, onCleanup) => {
    if (!enabled) return;
    function onClick(event) {
      const target = event.target;
      if (event.defaultPrevented || event.button !== 0 || !(target instanceof Element)) return;
      const root = target.closest(scope);
      if (!root || target.closest(controls)) return;
      if (target.closest('.el-overlay') !== root.closest('.el-overlay')) return;
      if (window.getSelection()?.type === 'Range') return;
      clear();
    }
    document.addEventListener('click', onClick);
    onCleanup(() => document.removeEventListener('click', onClick));
  }, { immediate: true });
}
