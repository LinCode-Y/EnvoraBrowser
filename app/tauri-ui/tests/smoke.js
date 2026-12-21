(async () => {
  const report = { errors: [] };
  addEventListener("error", (e) => report.errors.push(e.message));
  addEventListener("unhandledrejection", (e) =>
    report.errors.push(String(e.reason)),
  );
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const panel = location.search.includes("window=sync");
  try {
    for (
      let i = 0;
      i < 120 &&
      !document.querySelector(panel ? ".sync-console" : ".envora-shell");
      i++
    )
      await wait(50);
    const api = window.kernel;
    report.mounted = !!document.querySelector(
      panel ? ".sync-console" : ".envora-shell",
    );
    report.width = innerWidth;
    report.height = innerHeight;
    report.api = Object.keys(api).length;
    if (panel) {
      report.displays = (await api.getWindowSyncPanel()).displays.length;
      report.title = document.title;
    } else {
      await api.openWindowSyncPanel();
      report.version = await api.getAppVersion();
      report.titlebar =
        document.querySelector(".envora-titlebar")?.offsetHeight;
      report.buttons = document.querySelectorAll(
        ".window-controls button",
      ).length;
      report.icons = Array.from(
        document.querySelectorAll(".window-controls button"),
        (button) => {
          const path = button.querySelector("svg path");
          const rect = path?.getBoundingClientRect();
          if (
            !path ||
            !rect.width ||
            !path.getTotalLength() ||
            getComputedStyle(path).stroke === "none" ||
            button.textContent
          ) {
            throw new Error("标题栏 SVG 图标未显示");
          }
          return button.dataset.action;
        },
      );
      if (report.icons.join() !== "minimize,maximize,close")
        throw new Error("标题栏按钮不完整");
      report.kernel = (await api.listKernels())[0].version;
      report.initial = (await api.list({ pageSize: 5 })).total;
      const g = await api.saveGroup({ name: "临时分组" });
      report.group = (await api.listGroups())[0].name;
      await api.deleteGroup(g.id);
      const port = await api.useFreeApiPort();
      const response = await fetch(
        "http://127.0.0.1:" + port.port + "/api/v1/status",
      );
      report.apiStatus = (await response.json()).data.running;
      await api.saveApiSettings({ ...port, enabled: false });
      const item = await api.create({
        name: "临时环境",
        proxyType: "none",
        proxy: "none",
        vendor: "real",
        model: "auto",
        startUrl: "",
      });
      report.created = (await api.getEnvironment(item.id)).row.name;
      const edited = await api.updateEnvironmentConfig({
        id: item.id,
        name: "临时编辑",
        changedFields: ["name"],
      });
      report.edited = edited.name;
      const cloned = await api.duplicateEnvironment(item.id);
      report.duplicate = cloned.name;
      await api.remove(cloned.id);
      await api.purgeEnvironment(cloned.id);
      await api.setEnvironmentFavorite({ id: item.id, favorite: true });
      report.favorite = (await api.list({ favoritesOnly: true })).total;
      await api.remove(item.id);
      report.recycle = (await api.listRecycleBin()).length;
      await api.restoreEnvironment(item.id);
      report.restored = (await api.list({})).total;
      const live = await api.openInBackground(item.id);
      report.started = live.status;
      report.focus = !!live.automationPort;
      report.stopped = (await api.close(item.id)).status;
      const stored = await api.getSoftwareStorageSummary();
      report.idle = stored.runningEnvironments === 0;
      await api.saveSoftwarePreferences({
        uiPreferences: { "envora.theme": "dark", "envora.language": "en-US" },
      });
      report.en = (await api.getSoftwarePreferences()).uiPreferences[
        "envora.language"
      ];
    }
  } catch (err) {
    report.errors.push(String(err));
  }
  await window.__TAURI_INTERNALS__.invoke("dispatch", {
    channel: "smoke",
    args: [report],
  });
})();
