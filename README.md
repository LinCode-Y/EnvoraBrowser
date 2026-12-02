# Envora Browser

Windows 本地浏览器环境管理工具，使用 Electron + Vue 3 构建管理界面，配合单独分发的 Chromium 内核运行。

**管理器源码采用 GPL-3.0-only；定制内核仅提供编译好的二进制，不公开内核源码或补丁。** 内核及第三方组件沿用各自的许可条款，详见 [许可证说明](licenses/KERNEL-NOTICE.md)。

## 功能

- 创建、分组、收藏、回收和恢复浏览器环境。
- 独立环境配置、Cookie、网站账号和本地存储管理。
- HTTP / SOCKS5 代理管理与出口检测。
- 批量导入、导出，扩展管理和本地自动化 API。
- 输入即时筛选、刷新清空条件、连续环境序号和托盘菜单。
- 内置环境工作台展示官方仓库入口，可直接获取免费版本、更新和项目说明。

## 下载安装

在 [Releases](https://github.com/LinCode-Y/EnvoraBrowser/releases) 下载 Windows x64 安装包。安装包已附带内核，无需另装 Google Chrome。

公开分发的内核不包含 Widevine CDM，需要该组件的 DRM 视频不可用。浏览器识别可能显示 Chromium-Based Browser；本项目不承诺通过所有第三方指纹检测。

## 从源码运行

需要 Windows x64、Node.js 22.12 或更高版本，以及 npm。

```powershell
git clone https://github.com/LinCode-Y/EnvoraBrowser.git
cd EnvoraBrowser
node scripts/setup-kernel.cjs
cd app/electron-ui
npm ci
npm run dev
```

内核脚本会从本仓库的 Release 下载指定版本，校验 SHA-256 后解压至 `data/browser-kernels/`。也可通过 `ENVORA_DEV_CHROME` 指定兼容内核的绝对路径。

## 构建安装包

先按上面的步骤下载内核并安装依赖，然后运行：

```powershell
cd app/electron-ui
npm run package:bundled
```

安装包生成在 `app/electron-ui/release/`。仅编译管理器界面可运行 `npm run build`。

## 数据与配置

环境数据保存在本机，程序支持在软件设置中调整数据目录。源码仓库不包含运行环境、代理凭据、账户资料、Cookie 或个人备份。更新和迁移前请自行备份环境数据；不要把运行产生的 `data/` 或应用数据目录提交到 Git。

IP 查询等外部服务可能需要用户自行配置服务凭据。本项目不附带 API 密钥。

## 目录

```text
app/electron-ui/     管理器源码及前端
app/*.ps1           本地启动脚本
scripts/            下载和校验预编译内核
kernel/README.md    内核获取说明
licenses/           第三方许可证
```

问题反馈请使用 [Issues](https://github.com/LinCode-Y/EnvoraBrowser/issues)。请勿在公开 Issue 中粘贴密码、Cookie、令牌或完整的环境配置。

## 许可证

管理器源码：Copyright (C) 2026 LinCode-Y，按 [GNU GPL v3](LICENSE) 分发，版本为 GPL-3.0-only，不提供担保。分发管理器或其修改版本时须遵守该许可证，包括提供相应源码的要求。

单独运行的内核、依赖库和字体不因本项目管理器的许可证而被重新授权。参见 [第三方声明](THIRD_PARTY_NOTICES.md)。
