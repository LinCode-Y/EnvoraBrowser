import { ElMessageBox } from "element-plus";
import { t } from "./i18n.mjs";

export function promptAction(message, title, options = {}) {
  return ElMessageBox.prompt(t(message), t(title), {
    ...options,
    inputErrorMessage: t(options.inputErrorMessage),
    confirmButtonText: t(options.confirmButtonText || "确认"),
    cancelButtonText: t(options.cancelButtonText || "取消"),
    customClass: "envora-confirm-dialog",
    closeOnClickModal: false,
  });
}

// One confirmation template for destructive actions and other explicit approvals.
export function confirmAction(message, title, options = {}) {
  const destructive = /删除|移除|清空/.test(title);
  return ElMessageBox.confirm(t(message), t(title), {
    ...options,
    customClass: `envora-confirm-dialog${destructive ? " is-destructive" : ""}`,
    confirmButtonClass: destructive ? "envora-danger-button" : "",
    confirmButtonText: t(destructive
      ? /彻底|永久/.test(title) ? "永久删除" : /清空/.test(title) ? "确认清空" : /移除/.test(title) ? "确认移除" : "确认删除"
      : options.confirmButtonText || "确认"),
    cancelButtonText: t("取消"),
    closeOnClickModal: false,
    distinguishCancelAndClose: true,
    autofocus: false,
  });
}
