import { defineConfig } from '@playwright/test';

/**
 * Playwright 独立配置（D-QA-02 / D-QA-10）
 *
 * 与 vitest.config.ts:19-20 分工：Vitest 只收 tests/guandan/*.spec.ts（并排除
 * m1-layout.spec.ts），Playwright 只收 tests/e2e/*.spec.ts + m1-layout.spec.ts。
 * 禁止把 Vitest spec 纳入 Playwright，否则两者混跑会报
 * `Cannot redefine property: Symbol($$jest-matchers-object)`。
 *
 * 纪律：retries=0、workers=1，不以重试或并发掩盖 flaky；webServer 仅在
 * 127.0.0.1:3000 无监听时自拉（CI 下不复用已有服务），本配置不部署、不启停其它服务。
 */
export default defineConfig({
  testDir: './tests',
  testMatch: ['**/e2e/*.spec.ts', '**/guandan/m1-layout.spec.ts'],
  retries: 0,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: 'line',
  use: {
    baseURL: 'http://127.0.0.1:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
