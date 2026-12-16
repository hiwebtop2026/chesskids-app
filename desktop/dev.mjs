/**
 * 桌面开发模式：启动 Vite dev server（three 走本地依赖）后拉起 Electron。
 * 用法：npm run desktop:dev
 */

import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 必须早于 Vite 读取配置，确保走桌面离线构建分支（three 本地打包、无 CDN importmap）
process.env.CHESSKIDS_TARGET = 'desktop';

let server;
let child;

async function shutdown(code = 0) {
  if (child && !child.killed) child.kill();
  if (server) await server.close();
  process.exit(code);
}

try {
  server = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    server: { host: '127.0.0.1', port: 3000, strictPort: false },
  });
  await server.listen();
  server.printUrls();

  const url = server.resolvedUrls?.local?.[0] || 'http://127.0.0.1:3000/';
  const { default: electronPath } = await import('electron');
  // 容器/CI 等受限环境可通过 CHESSKIDS_ELECTRON_ARGS="--no-sandbox" 追加 Electron 参数
  const extraArgs = (process.env.CHESSKIDS_ELECTRON_ARGS || '').split(/\s+/).filter(Boolean);

  child = spawn(electronPath, [path.join(root, 'desktop', 'main.cjs'), ...extraArgs], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CHESSKIDS_DEV_URL: url },
  });

  child.on('exit', (code) => shutdown(code ?? 0));
  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));
} catch (err) {
  console.error('[desktop:dev] 启动失败:', err);
  await shutdown(1);
}
