"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");

// Compile just the checks and restart logic, not an installer. The harness
// contains no application files, registry operations or launch instructions.
test("NSIS bridges both updater command lines and blocks workspace targets", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "envora-nsis-test-"));
  t.after(() => {
    assert.equal(path.dirname(cwd), path.resolve(os.tmpdir()));
    assert.ok(path.basename(cwd).startsWith("envora-nsis-test-"));
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  const nsis =
    process.env.MAKENSIS ||
    path.join(process.env.LOCALAPPDATA, "tauri/NSIS-3.13/makensis.exe");
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--manifest-path",
        "src-tauri/Cargo.toml",
        "--format-version",
        "1",
        "--no-deps",
        "--locked",
      ],
      { windowsHide: true },
    ),
  );
  const generated = fs.readFileSync(
    path.join(metadata.target_directory, "release/nsis/x64/installer.nsi"),
    "utf8",
  );
  const hooks = fs.readFileSync(
    path.resolve(__dirname, "../src-tauri/installer/hooks.nsh"),
    "utf8",
  );
  function part(text, from, to) {
    const start = text.indexOf(from),
      end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start);
    return text.slice(start, end);
  }
  const pre = part(hooks, "Function WaitForEnvoraExit", "!macroend")
    .replaceAll("$APPDATA", "$EXEDIR\\sandbox")
    .replace("!macro NSIS_HOOK_PREINSTALL", "Section")
    .replace(/ReadRegStr \$0 SHCTX .*/, 'StrCpy $0 ""\nIfFileExists "$EXEDIR\\registered" 0 +2\nStrCpy $0 "$INSTDIR"');
  const electron = part(hooks, "  ; electron-updater sends", "!macroend");
  const tauri = part(
    generated,
    "Function .onInstSuccess",
    "Function un.onInit",
  );
  function intercept(text, kind) {
    assert.match(
      text,
      /nsis_tauri_utils::RunAsUser "\$INSTDIR\\\$\{MAINBINARYNAME}.exe"/,
    );
    return text.replace(
      /nsis_tauri_utils::RunAsUser[^\n]+/,
      'FileOpen $8 "$EXEDIR\\trace.txt" a\nFileSeek $8 0 END\nFileWrite $8 "' +
        kind +
        '"\nFileClose $8',
    );
  }
  const script = [
    "Unicode true",
    "RequestExecutionLevel user",
    "SilentInstall silent",
    'OutFile "probe.exe"',
    "!include LogicLib.nsh",
    "!include FileFunc.nsh",
    "Var InstallerArgs",
    "Var PassiveMode",
    "Var LaunchArgs",
    "Function .onInit",
    'StrCpy $INSTDIR "$EXEDIR\\app"',
    "${GetParameters} $InstallerArgs",
    "FunctionEnd",
    pre,
    intercept(electron, "electron"),
    "SectionEnd",
    intercept(tauri, "tauri"),
  ].join("\n");
  assert.doesNotMatch(
    script,
    /RunAsUser|\bExec\b|WriteReg|DeleteReg|CreateShortcut|\$APPDATA|\$SMPROGRAMS|\$DESKTOP/,
  );
  fs.writeFileSync(path.join(cwd, "probe.nsi"), "\ufeff" + script);
  execFileSync(nsis, ["/V2", "probe.nsi"], { cwd, windowsHide: true });
  const trace = path.join(cwd, "trace.txt");
  const run = (args, expected, blocked = false) => {
    fs.writeFileSync(trace, "");
    const p = spawnSync(path.join(cwd, "probe.exe"), args, {
      cwd,
      windowsHide: true,
      timeout: 10000,
    });
    if (p.error) throw p.error;
    assert.equal(p.status === 0, !blocked, args.join(" "));
    assert.equal(fs.readFileSync(trace, "utf8"), expected);
  };
  const old = ["--updated", "/S", "--force-run"];
  const app = path.join(cwd, "app");
  fs.mkdirSync(app);
  run(old, "electron");
  run(["/S", "/R"], "tauri");
  run(["/S"], "");
  run([...old, "/R"], "tauri");
  fs.writeFileSync(path.join(app, "Envora.exe"), "test");
  run(old, "", true);
  fs.writeFileSync(path.join(cwd, "registered"), "");
  run(old, "electron");
  fs.writeFileSync(path.join(app, "envora-tauri.exe"), "test");
  run(old, "", true);
  fs.unlinkSync(path.join(app, "envora-tauri.exe"));
  const dir = path.join(cwd, "app", "local-environments");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "workspace.sqlite"), "do not touch");
  run(old, "", true);
  assert.equal(
    fs.readFileSync(path.join(dir, "workspace.sqlite"), "utf8"),
    "do not touch",
  );
});
