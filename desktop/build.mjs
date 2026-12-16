/**
 * 桌面生产构建：类型检查 + 以桌面目标构建到 dist-desktop/
 * 用法：npm run desktop:build
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.CHESSKIDS_TARGET = 'desktop';

const isWin = process.platform === 'win32';
const tsc = path.join(root, 'node_modules', '.bin', isWin ? 'tsc.cmd' : 'tsc');

const check = spawnSync(tsc, ['--noEmit'], { cwd: root, stdio: 'inherit', shell: isWin });
if (check.status !== 0) process.exit(check.status || 1);

const { build } = await import('vite');
try {
  await build({ root, configFile: path.join(root, 'vite.config.ts') });
} catch (err) {
  console.error('[desktop:build] 构建失败:', err);
  process.exit(1);
}
