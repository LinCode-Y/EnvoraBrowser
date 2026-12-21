<p align="center">
  <img src="docs/images/hero.svg" alt="Envora 指纹浏览器 — 独立环境，自在管理" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/LinCode-Y/EnvoraBrowser/releases/latest"><img src="https://img.shields.io/github/v/release/LinCode-Y/EnvoraBrowser?style=flat-square&color=7367d8&label=Release" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-497cdb?style=flat-square" alt="Windows x64" />
  <img src="https://img.shields.io/badge/Kernel-Chromium%20158-7989cf?style=flat-square" alt="Chromium 158" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/App_Source-GPL--3.0--only-4d9b85?style=flat-square" alt="应用源码许可：GPL-3.0-only" /></a>
</p>

<p align="center">
  <b>Envora 指纹浏览器，为每个任务建立独立的浏览器环境。</b><br />
  独立配置与站点数据 · 代理管理 · 分组与标签整理 · 本地自动化 API
</p>

<p align="center">
  <a href="https://github.com/LinCode-Y/EnvoraBrowser/releases/latest"><b>↓ 免费下载</b></a>
  &nbsp; · &nbsp; <a href="#界面预览">界面预览</a>
  &nbsp; · &nbsp; <a href="#检测记录">检测记录</a>
  &nbsp; · &nbsp; <a href="#从源码运行">源码运行</a>
  &nbsp; · &nbsp; <a href="https://github.com/LinCode-Y/EnvoraBrowser/issues">问题反馈</a>
</p>

---

## 为什么使用 Envora

| 🗂️ 独立工作空间 | 🌐 代理与网络管理 | ⚡ 日常操作更顺手 |
| :--- | :--- | :--- |
| 为环境分别管理配置、Cookie、网站账号与本地存储。 | 配置 HTTP / SOCKS5 代理，查看出口地址与连接状态。 | 即时筛选、常用环境、批量操作与托盘菜单。 |
| 通过分组、标签和备注整理不同任务。 | 将代理关联到环境，集中维护网络配置。 | 支持导入导出、扩展管理与本地自动化 API。 |

Envora 是一款面向 **Windows** 的指纹浏览器，从 1.2.0 起使用 **Tauri 2 + Rust + Vue 3**，配合独立分发的定制 Chromium 内核。环境工作台内置官方项目入口，可直接获取免费版本、更新和项目说明。

## 界面预览

以下图片由 **1.1.93 版真实程序界面**渲染。环境、分组、账号、代理和连接状态均为演示数据；示例代理不可用于实际连接。点击图片可查看原图。

### 环境管理

环境名称、分组、网络出口、账号、标签与备注集中展示，查找和启动都在同一页完成。

[![Envora 环境管理界面，使用虚构的环境与账号数据](docs/images/environments.png)](docs/images/environments.png)

<table>
  <tr>
    <td width="50%"><b>代理管理</b><br />集中查看代理地址、出口地区、连接状态与关联环境。</td>
    <td width="50%"><b>分组管理</b><br />按工作任务整理环境，用说明与环境数量快速定位。</td>
  </tr>
  <tr>
    <td><a href="docs/images/proxies.png"><img src="docs/images/proxies.png" alt="Envora 代理管理演示界面" width="100%" /></a></td>
    <td><a href="docs/images/groups.png"><img src="docs/images/groups.png" alt="Envora 分组管理演示界面" width="100%" /></a></td>
  </tr>
</table>

## 检测记录

以下为项目维护者提供的 **2026-12-02 第三方检测截图**，保留原始检测内容。结果对应截图当时的环境配置与网络，不能代表所有配置或平台；不同环境中浏览器分类也可能显示 `Chromium-Based Browser`。

**01 · 浏览器指纹一致性**

截图显示该次检测的指纹一致性、浏览器识别以及代理、指纹和自动化检查结果。

[![第三方检测记录：浏览器指纹一致性](docs/images/detection-consistency.png)](docs/images/detection-consistency.png)

<details>
<summary><b>02 · 环境信息与一致性信号</b> — 点击展开</summary>

浏览器、操作系统、IP 地区、时区、语言、DNS 与 WebRTC 信息。

[![第三方检测记录：环境信息与一致性信号](docs/images/detection-environment.png)](docs/images/detection-environment.png)

</details>

<details>
<summary><b>03 · 网络与指纹检测概览</b> — 点击展开</summary>

截图展示该平台当次的网络信息与“浏览器指纹真实度”评分，评分口径由对应平台定义。

[![第三方检测记录：网络与指纹检测概览](docs/images/detection-overview.png)](docs/images/detection-overview.png)

</details>

## 下载与开始使用

**1.2.0 是独立应用。** 从旧版检查更新或手动安装，首次打开「Envora 1.2」都会进入空工作区。旧程序和原数据保留，使用原快捷方式即可访问。新旧版本不导入或同步彼此的数据。Cookie 缓存、自动填充和多窗口同步存在差异，详见[新版说明](app/tauri-ui/README.md)。

**[前往 Releases，下载最新 Windows x64 安装包 →](https://github.com/LinCode-Y/EnvoraBrowser/releases/latest)**

| 文件 | 用途 |
| :--- | :--- |
| `Envora-1.2.0-x64-setup.exe` | 完整安装包，已附带内核，普通用户下载这个即可。 |
| `Envora-Tauri-1.2.0-x64-setup.exe` | 仅供早期预览版识别，内容与上面的安装包相同，无须重复下载。 |
| `SHA256SUMS.txt` | 安装包和更新附件的 SHA-256 校验和。 |

1. 安装并打开 Envora，无需另外安装 Google Chrome。
2. 创建浏览器环境，按需设置分组、代理、账号和备注。
3. 启动环境，开始使用各自独立的浏览器工作空间。

公开版内核不附带 Widevine CDM，依赖该组件的 DRM 内容不可用。更新或迁移前请备份本地环境资料。

## 从源码运行

**1.2.0** 请阅读 [Windows 构建与运行说明](app/tauri-ui/README.md)和[发布验证步骤](app/tauri-ui/RELEASE.md)。安装版运行时无需 Node.js 或 PowerShell。

### 保留的 Electron 版

需要 **Windows x64**、**Node.js 22.12 或更高版本**和 **npm**。

```powershell
git clone https://github.com/LinCode-Y/EnvoraBrowser.git
cd EnvoraBrowser

# 下载并校验预编译内核
node scripts/setup-kernel.cjs

# 安装依赖并启动指纹浏览器
cd app/electron-ui
npm ci
npm run dev
```

内核脚本从本仓库 Release 下载指定版本，校验 SHA-256 后解压至 `data/browser-kernels/`。也可通过 `ENVORA_DEV_CHROME` 指定兼容内核的绝对路径。

<details>
<summary><b>构建安装包</b></summary>

完成上述内核下载和依赖安装后，在 `app/electron-ui/` 目录运行：

```powershell
npm run package:bundled
```

产物位于 `app/electron-ui/release/`。只编译指纹浏览器界面可运行 `npm run build`。

</details>

从 **1.1.94** 起，原版 Windows 安装版支持在软件内检查和下载更新。确认安装 1.2.0 会另外安装新应用，旧版仍可能继续提示更新。更早版本请手动下载安装包。

<details>
<summary><b>项目目录</b></summary>

```text
app/tauri-ui/        1.2.0 应用源码与前端
app/electron-ui/     原版应用源码与前端
app/*.ps1           本地启动脚本
scripts/            预编译内核下载与校验
kernel/README.md    内核获取说明
docs/images/        项目展示与截图
licenses/           第三方许可证
```

</details>

## 数据与配置

环境数据保存在本机，可在软件设置中调整数据目录。源码仓库不包含实际运行环境、代理凭据、账号资料、Cookie 或个人备份；README 中的指纹浏览器截图只使用虚构演示数据。

不要将运行产生的 `data/` 或应用数据目录提交到 Git。IP 查询等外部服务可能需要自行配置服务凭据，本项目不附带 API 密钥。

## 开源范围与许可

| 组成 | 分发方式 |
| :--- | :--- |
| **指纹浏览器应用源码** | 源码按 [GPL-3.0-only](LICENSE) 分发。 |
| **定制 Chromium 内核** | 提供编译好的二进制。 |
| **第三方组件** | 保留各自许可证，参见 [第三方声明](THIRD_PARTY_NOTICES.md) 与 [内核许可说明](licenses/KERNEL-NOTICE.md)。 |

指纹浏览器应用源码 Copyright (C) 2026 LinCode-Y，按 GNU GPL v3（GPL-3.0-only）分发，不提供担保。分发应用源码对应的软件或其修改版本时须遵守该许可证，包括提供相应源码的要求。独立内核、依赖库与字体不因应用源码许可证而被重新授权。

---

<p align="center">
  <b>Envora · 让每个工作空间各就其位</b><br /><br />
  <a href="https://github.com/LinCode-Y/EnvoraBrowser/releases/latest">获取最新版</a>
  &nbsp; · &nbsp; <a href="https://github.com/LinCode-Y/EnvoraBrowser/issues">提交问题</a>
  &nbsp; · &nbsp; <a href="https://github.com/LinCode-Y/EnvoraBrowser">官方仓库</a>
</p>

提交 Issue 时，请勿附上密码、Cookie、令牌或完整环境配置。
