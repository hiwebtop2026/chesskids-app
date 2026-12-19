import { defineConfig } from 'vitest/config';

/**
 * Vitest 只跑单元/引擎测试。
 * Playwright 的浏览器几何回归（m1-layout.spec.ts）由 `npx playwright test` 独立运行，
 * 两者都用 *.spec.ts 命名，必须在 vitest 侧排除，否则全量 `npx vitest run` 会误收集
 * 并报 "You have two different versions of @playwright/test"。
 * macOS 资源叉（AppleDouble）会生成 `._*.spec.ts` 同名二进制文件，esbuild 解析时报
 * "Unexpected \x00"；.gitignore 已忽略 `._*`，但本地 glob 仍会收集，故一并排除。
 */
export default defineConfig({
  test: {
    include: ['tests/guandan/*.spec.ts'],
    exclude: ['tests/guandan/m1-layout.spec.ts', '**/._*', '**/node_modules/**', '**/dist/**'],
  },
});
