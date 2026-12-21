# 发布验证

1. 在本目录运行 `build.cmd test` 和 `build.cmd`。将环境变量 `ENVORA_RELEASE_DIR` 设为打包日志末尾打印的附件目录。
2. 使用下列命令检查附件、隔离存储、旧版更新器和 NSIS 启动参数。安装器测试编译临时探针，截获启动动作，不会安装应用。兼容测试使用独立的 `electron-updater` 测试依赖和本地 HTTP 服务，覆盖旧版号的检查、下载及安装参数，不需要旧项目或历史安装包。NSIS 测试支持用 `MAKENSIS` 指定编译器路径。
3. 最后一条命令在独立临时目录运行界面和内核测试。检查控制台 TEST 目录下的 main.json 和 sync.json。正式包不要启用 smoke 功能。

```cmd
npm run test:release
cargo test --locked --manifest-path src-tauri/Cargo.toml --release --features custom-protocol -- --include-ignored --test-threads=1
cargo run --locked --manifest-path src-tauri/Cargo.toml --release --features custom-protocol,smoke
```

## GitHub Release v1.2.0

提交标题、标签和发布标题均为 `v1.2.0`。发布正文使用 `release-notes.txt`，明确告知用户旧版保留、新版首次使用空工作区。上传同一次构建的以下五个文件，核对文件大小及 SHA-256，再将正式版本设为 Latest。

| 附件 | 用途 |
| --- | --- |
| Envora-1.2.0-x64-setup.exe | 手动安装、Electron 和新版更新器 |
| Envora-Tauri-1.2.0-x64-setup.exe | 早期预览版按名称查找的同一安装包 |
| Envora-1.2.0-x64-setup.exe.blockmap | Electron 差分下载元数据 |
| latest.yml | Electron 版本信息、更新说明和 SHA-512 |
| SHA256SUMS.txt | 附件校验值 |

发布后检查公开的最新版本、两个安装附件的摘要和 latest.yml。旧版仍保留原版本号，再次检查时可能会继续提示安装。
