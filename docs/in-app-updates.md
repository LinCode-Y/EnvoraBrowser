# Envora 软件内更新

从 1.1.94 开始，Windows 安装版支持检查 GitHub 正式发行版、在软件内下载以及确认后重启安装。更新源为 `LinCode-Y/EnvoraBrowser`。开发预览不请求或安装更新。

## 用户操作

- 安装版每次启动约 5 秒后检查一次，运行期间每小时检查一次。上次启动时的检查结果不会推迟本次检查。启动后 5 秒内手动检查可替代本次启动检查。
- 点击快速搜索栏右侧的向上箭头可立即检查更新。检测到新版时，按钮显示“发现新版”和版本号。用户点击下载后显示进度，可取消、失败后重试或继续在后台下载。
- 下载完成后，用户点击“重启并安装”，再在原生确认框确认。普通退出、关闭窗口或选择稍后均不会安装。
- 安装前要求全部环境退出，检查启动/关闭任务及 Windows 进程；无法确认退出时阻止安装。安装启动失败后要求重新打开软件，避免重复启动安装器。

## 数据保持

保留现有 appId、应用名和用户数据路径。安装包不包含用户环境。更新安装保持原安装位置，`deleteAppDataOnUninstall` 明确为 false。

实际数据、待迁移数据、缓存、环境、回收站及旧迁移来源路径都会检查；如果位于将被替换的安装目录内，则拒绝安装，要求先通过设置迁移数据并重启。目录 junction 也按实际路径检查。安装前完成待写任务并刷新软件存储。更新功能仅新增独立 `app-update-settings.json`，不会重写环境、Cookie、账号或代理数据。

安装包由 electron-updater 校验 SHA-512，校验失败不允许安装。发布说明作为纯文本显示。仅使用正式版，禁用降级、自动下载和退出时自动安装。

## 发布流程

1. 更新 `app/electron-ui/package.json` 与 lockfile 的版本号。
   同时更新 `app/electron-ui/build/release-notes.txt`，只写给软件用户看的纯文本段落和列表。构建配置将它写入 `latest.yml.releaseNotes`，避免客户端回退到 GitHub Atom 的 HTML 说明；GitHub Release 网页仍可使用完整 Markdown 发布说明。
2. 在公开源码目录安装依赖，运行 `npm run test:update` 和 `npm run package:bundled`。打包命令不会自动发布到 GitHub。
3. 运行 `node scripts/verify-update-package.cjs release`（自定义输出目录时传入实际路径）。校验安装包、内核、包内代码和更新清单后生成 `SHA256SUMS.txt`。
4. 创建匹配版本号的 GitHub Release 草稿，如 `v1.1.94`。上传同一次构建生成的以下文件：
   - `Envora-Setup-1.1.94.exe`
   - `Envora-Setup-1.1.94.exe.blockmap`
   - `latest.yml`
   - `SHA256SUMS.txt`
5. 填写更新说明，确认附件完整后公开发布，并设为 Latest；不要标记为预发行。新版本需要递增版本号，不能覆盖既有版本的安装包。

公开仓库仍使用自己的许可证和公开内核打包配置。内核未变更时无需重新编译。源码运行所用独立内核仍按 `scripts/setup-kernel.cjs` 指定的发行版获取。

首次启用：1.1.93 及更旧的程序没有此功能，需要手动安装一次 1.1.94。此后会在下一次成功检查时提示更新。旧 Release 缺少 `latest.yml` 时显示更新信息暂不可用，不会误报已是最新版。

## 验证范围

`npm run test:update` 覆盖状态、并发、取消重试、正式版本比较、校验失败、用户确认和目录保护；HTTP 测试使用真实 electron-updater 与本地测试服务器，拦截最后的系统安装调用。安装包校验检查清单和实际打包内容，不等于已经在用户数据上执行覆盖安装。
