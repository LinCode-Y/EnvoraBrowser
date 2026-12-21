import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import "./caption.css";

const win = getCurrentWindow();
const subscriptions = new Map();
export const ipcRenderer = {
  async invoke(channel, ...args) {
    try {
      return await invoke("dispatch", { channel, args });
    } catch (err) {
      throw new Error(String(err));
    }
  },
  on(name, fn) {
    subscriptions.set(
      fn,
      listen(name, ({ payload }) => fn(null, payload)),
    );
  },
  removeListener(_, fn) {
    subscriptions.get(fn)?.then((unlisten) => unlisten());
    subscriptions.delete(fn);
  },
};

const drops = new WeakMap();
export const webUtils = { getPathForFile: (file) => drops.get(file) || "" };
let zone;
getCurrentWebview().onDragDropEvent(({ payload }) => {
  const pos = payload.position;
  const target =
    pos &&
    document
      .elementFromPoint(pos.x / devicePixelRatio, pos.y / devicePixelRatio)
      ?.closest(".batch-environment-dropzone,.extension-upload-panel");
  if (zone && zone !== target) zone.dispatchEvent(new Event("dragleave"));
  zone = target;
  if (!target) return;
  const ev = new Event(payload.type === "drop" ? "drop" : "dragover", {
    cancelable: true,
  });
  if (payload.type === "drop") {
    const files = payload.paths.map((path) => {
      const file = { name: path.split(/[\\/]/).pop() };
      drops.set(file, path);
      return file;
    });
    Object.defineProperty(ev, "dataTransfer", { value: { files } });
    zone = null;
  }
  target.dispatchEvent(ev);
});
document.addEventListener("mousedown", (e) => {
  if (
    e.button ||
    e.target.closest("button,input") ||
    !e.target.closest(".envora-titlebar,.sync-console-title")
  )
    return;
  if (e.detail === 2 && win.label === "main")
    win.isMaximizable().then((ok) => ok && win.toggleMaximize());
  else win.startDragging();
});
if (win.label === "main") {
  const controls = document.createElement("div");
  controls.className = "window-controls";
  // The shared Vue theme forces a text font on every descendant of body.
  // Draw caption icons as strokes, independently of installed icon fonts.
  const shapes = {
    minimize: "M1 6.5h10",
    maximize: "M1.5 1.5h9v9h-9z",
    restore: "M1.5 3.5h7v7h-7z M3.5 3.5v-2h7v7h-2",
    close: "M1 1l10 10M11 1 1 11",
  };
  const titles = {
    minimize: ["最小化", "Minimize"],
    maximize: ["最大化", "Maximize"],
    restore: ["还原", "Restore"],
    close: ["关闭", "Close"],
  };
  const render = (button, name) => {
    const en = document.documentElement.lang.startsWith("en");
    const label = titles[name][en ? 1 : 0];
    button.title = label;
    button.setAttribute("aria-label", label);
    button.dataset.action = name;
    button.querySelector("path").setAttribute("d", shapes[name]);
  };
  const button = (name, action) => {
    const b = document.createElement("button");
    b.type = "button";
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    icon.setAttribute("viewBox", "0 0 12 12");
    icon.setAttribute("aria-hidden", "true");
    icon.append(document.createElementNS(ns, "path"));
    b.append(icon);
    render(b, name);
    b.onclick = action;
    controls.append(b);
    return b;
  };
  button("minimize", () => win.minimize());
  const maximize = button("maximize", () => win.toggleMaximize());
  button("close", () => win.close());
  const refresh = async () => {
    render(maximize, (await win.isMaximized()) ? "restore" : "maximize");
    maximize.disabled = !(await win.isMaximizable());
  };
  new MutationObserver(() => {
    for (const item of controls.children) render(item, item.dataset.action);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["lang"],
  });
  win.onResized(refresh);
  listen("caption", refresh);
  document.body.append(controls);
  refresh();
}
document.addEventListener("contextmenu", (e) => {
  if (!e.target.closest("input,textarea,[contenteditable]")) e.preventDefault();
});
