import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import electron from 'electron';
import { createServer } from 'vite';
import kernelTools from '../bundled-kernel.js';
import { createRequire } from 'node:module';

const metadata = createRequire(import.meta.url)('../bundled-kernel.json');
const developmentChrome = kernelTools.developmentKernelExecutable({
  packaged: false,
  development: true,
  executable: process.env.ENVORA_DEV_CHROME || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../data/browser-kernels', metadata.id, 'chrome.exe'),
});

const server = await createServer({
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
});
try {
  await server.listen();
  server.printUrls();
  console.log(`Development Chromium: ${developmentChrome}`);
  const client = spawn(electron, ['.', '--dev'], {
    stdio: 'inherit', env: { ...process.env, ENVORA_DEV_CHROME: developmentChrome },
  });
  const [code] = await once(client, 'exit');
  process.exitCode = code ?? 1;
} finally {
  await server.close();
}
