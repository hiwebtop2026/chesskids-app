import { defineConfig } from 'vitest/config';

/**
 * Vitest 只跑单元/引擎测试。
 * Playwright 的浏览器几何回归（m1-layout.spec.ts）由 `npx playwright test` 独立运行，
 * 两者都用 *.spec.ts 命名，必须在 vitest 侧排除，否则全量 `npx vitest run` 会误收集
 * 并报 "You have two different versions of @playwright/test"。
 * macOS 资源叉（AppleDouble）会生成 `._*.spec.ts` 同名二进制文件，esbuild 解析时报
 * "Unexpected \x00"；.gitignore 已忽略 `._*`，但本地 glob 仍会收集，故一并排除。
 *
 * Coverage 口径（《QA 方案》§3.2 引擎层 80% 目标 / m2c checklist G10）：
 * 由 `@vitest/coverage-v8@2.1.9` 采集，include 锁定本轮 M2 的掼蛋引擎层 5 个文件
 * （core/room/selection/guandanAI/guandanLearning，即 tests/guandan/ 全部导入的纯函数层）；
 * `src/engine/` 下其余 chess/go/gomoku/xiangqi 引擎属其它棋种，不在 M2 掼蛋验收范围，
 * 故不纳入分母。`all` 保持默认（未测文件计 0%，不粉饰），四个维度阈值统一 80%。
 */
export default defineConfig({
  test: {
    include: ['tests/guandan/*.spec.ts'],
    exclude: ['tests/guandan/m1-layout.spec.ts', '**/._*', '**/node_modules/**', '**/dist/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: [
        'src/engine/guandan/core.ts',
        'src/engine/guandan/room.ts',
        'src/engine/guandan/selection.ts',
        'src/engine/guandanAI.ts',
        'src/engine/guandanLearning.ts',
      ],
      thresholds: {
        lines: 80,
        statements: 80,
        functions: 80,
        branches: 80,
      },
    },
  },
});
