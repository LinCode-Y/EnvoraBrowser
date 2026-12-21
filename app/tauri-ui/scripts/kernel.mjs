import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync, copyFileSync, renameSync, rmSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { join } from "node:path";

const meta = JSON.parse(readFileSync("bundled-kernel.json", "utf8"));
const target = join(".kernel", meta.fileName);
const cached = join("../../kernel/packages", meta.fileName);
async function verify(file) {
  if (!existsSync(file) || statSync(file).size !== meta.sizeBytes) return false;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex") === meta.checksum;
}

if (!(await verify(target))) {
  mkdirSync(".kernel", { recursive: true });
  const temp = target + "." + randomUUID();
  try {
    if (await verify(cached)) {
      copyFileSync(cached, temp);
    } else {
      const url = "https://github.com/LinCode-Y/EnvoraBrowser/releases/download/v1.1.93/" + meta.fileName;
      const response = await fetch(url, { signal: AbortSignal.timeout(600000) });
      if (!response.ok || !response.body) throw Error("内核下载失败 " + response.status);
      await pipeline(response.body, createWriteStream(temp, { flags: "wx" }));
    }
    if (!(await verify(temp))) throw Error("内核校验失败");
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}
