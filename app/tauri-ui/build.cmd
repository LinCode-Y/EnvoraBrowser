@echo off
setlocal
cd /d "%~dp0"
if errorlevel 1 exit /b 1

where cargo.exe >nul 2>nul
if errorlevel 1 (
  echo Install Rust with the x86_64-pc-windows-msvc toolchain.
  exit /b 1
)
if not exist "..\electron-ui\node_modules\app-builder-lib\package.json" (
  call npm.cmd ci --ignore-scripts --prefix ..\electron-ui
  if errorlevel 1 exit /b 1
)
if not exist "node_modules\.bin\tauri.cmd" (
  call npm.cmd ci
  if errorlevel 1 exit /b 1
)
if /i "%~1"=="test" (
  call npm.cmd run prepare:app
  if errorlevel 1 exit /b 1
  cargo test --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol --release -- --test-threads=1
  if errorlevel 1 exit /b 1
  exit /b 0
)
call npm.cmd run package
exit /b %errorlevel%
