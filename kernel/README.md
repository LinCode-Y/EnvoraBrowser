# Chromium runtime

The Windows x64 runtime is distributed as a precompiled GitHub Release asset. In `app/tauri-ui`, run `node scripts/kernel.mjs` to prepare the archive. The build checks the size and SHA-256 against `bundled-kernel.json` before packaging. The archive is excluded from Git history.

For the separate runtime terms, see [the kernel notice](../licenses/KERNEL-NOTICE.md).
