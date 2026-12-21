// Navigation for the standalone local application.
const definitions = [
  {
    "id": "list",
    "title": "浏览器环境",
    "description": "查看环境清单，按需启动、整理和分配。",
    "category": "浏览器资源",
    "icon": "environment"
  },
  {
    "id": "favorites",
    "title": "常用环境",
    "description": "仅当前账号收藏的常用环境。",
    "category": "浏览器资源",
    "icon": "star"
  },
  {
    "id": "groups",
    "title": "分组空间",
    "description": "按项目归类，为环境建立清楚的目录。",
    "category": "浏览器资源",
    "icon": "folder"
  },
  {
    "id": "proxies",
    "title": "代理网络",
    "description": "保存代理连接，检查出口地址与响应速度。",
    "category": "浏览器资源",
    "icon": "connection"
  },
  {
    "id": "extensions",
    "title": "扩展应用",
    "description": "维护扩展库，为新环境准备常用工具。",
    "category": "浏览器资源",
    "icon": "box"
  },
  {
    "id": "recycle",
    "title": "环境回收站",
    "description": "处理已移除的环境，选择恢复或永久清理。",
    "category": "环境管理",
    "icon": "delete"
  },
  {
    "id": "api",
    "title": "自动化 API",
    "description": "连接本机接口，让脚本参与日常操作。",
    "category": "效率工具",
    "icon": "api"
  },
  {
    "id": "settings",
    "title": "软件设置",
    "description": "管理客户端行为与本机缓存占用。",
    "category": "效率工具",
    "icon": "settings"
  }
];
export const featureRegistry = {
  pages: Object.fromEntries(definitions.map(item => [item.id, item])),
  navigation() {
    const groups = new Map();
    for (const item of definitions) {
      if (!groups.has(item.category)) groups.set(item.category, { label: item.category, items: [] });
      groups.get(item.category).items.push(item);
    }
    return [...groups.values()];
  }
};
