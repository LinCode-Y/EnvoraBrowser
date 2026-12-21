// Build one installer. Old clients select the same payload by different names.
import {
  copyFileSync,
  constants,
  readFileSync,
  writeFileSync,
  statSync,
  createReadStream,
  renameSync,
  mkdtempSync,
  existsSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { blake2b } from "@noble/hashes/blake2.js";

// Legacy clients read block sizes from the v2 map. Use fixed 32 KiB blocks
// so packaging needs no desktop runtime or external packaging tool.
async function writeBlockMap(input, output) {
  const sizes = [];
  const checksums = [];
  const hash = createHash("sha512");
  let size = 0;
  for await (const bytes of createReadStream(input, { highWaterMark: 32768 })) {
    size += bytes.length;
    hash.update(bytes);
    sizes.push(bytes.length);
    checksums.push(Buffer.from(blake2b(bytes, { dkLen: 18 })).toString("base64"));
  }
  const map = { version: "2", files: [{ name: "file", offset: 0, sizes, checksums }] };
  writeFileSync(output, gzipSync(JSON.stringify(map)));
  return { size, sha512: hash.digest("base64") };
}

const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
const version = config.version;
if (
  config.productName !== "Envora 1.2" ||
  !/^\d+\.\d+\.\d+$/.test(version) ||
  JSON.parse(readFileSync("package.json", "utf8")).version !== version ||
  !readFileSync("src-tauri/Cargo.toml", "utf8").includes(
    'version = "' + version + '"',
  )
)
  throw Error("版本号或产品名不一致");
const metadata = JSON.parse(
  execFileSync(
    "cargo",
    [
      "metadata",
      "--manifest-path",
      "src-tauri/Cargo.toml",
      "--no-deps",
      "--locked",
      "--format-version",
      "1",
    ],
    { encoding: "utf8" },
  ),
);
const folder = join(metadata.target_directory, "release", "bundle", "nsis");
const input = join(folder, config.productName + "_" + version + "_x64-setup.exe");
const canonical = "Envora-" + version + "-x64-setup.exe";
const legacy = "Envora-Tauri-" + version + "-x64-setup.exe";
// Leave prior builds untouched even when the same version is rebuilt locally.
let output = join(folder, "github-v" + version);
if (existsSync(output)) output += "-" + Date.now();
const stage = mkdtempSync(join(folder, ".release-"));
const main = join(stage, canonical);
copyFileSync(input, main, constants.COPYFILE_FICLONE);
copyFileSync(main, join(stage, legacy), constants.COPYFILE_FICLONE);
const blockmap = canonical + ".blockmap";
const { size, sha512 } = await writeBlockMap(main, join(stage, blockmap));
async function digest(path, algorithm = "sha256", encoding = "hex") {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest(encoding);
}
if (
  size !== statSync(input).size ||
  sha512 !== (await digest(input, "sha512", "base64"))
)
  throw Error("安装包与更新清单不一致");
const notes = readFileSync("release-notes.txt", "utf8")
  .trim()
  .replaceAll("\r", "")
  .split("\n")
  .map((line) => "  " + line)
  .join("\n");
const yml = [
  "version: " + version,
  "files:",
  "  - url: " + canonical,
  "    sha512: " + sha512,
  "    size: " + size,
  "path: " + canonical,
  "sha512: " + sha512,
  "releaseNotes: |",
  notes,
  "releaseDate: '" + new Date().toISOString() + "'",
  "",
].join("\n");
writeFileSync(join(stage, "latest.yml"), yml);
const sums = [];
for (const name of [canonical, legacy, blockmap, "latest.yml"]) {
  const hash = await digest(join(stage, name));
  if (name === legacy && hash !== sums[0].slice(0, 64))
    throw Error("兼容附件与新版安装包内容不一致");
  sums.push(hash + "  " + name);
}
writeFileSync(join(stage, "SHA256SUMS.txt"), sums.join("\n") + "\n");
renameSync(stage, output);
console.log(
  "GitHub Release v" + version + " 需要此目录中的全部附件\n" + output,
);
