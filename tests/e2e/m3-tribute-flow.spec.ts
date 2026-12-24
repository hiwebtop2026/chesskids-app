/**
 * QA · 人机对局进贡端到端回归（结算 → 开始下一局 → 进贡栏）
 *
 * 背景：线上反馈「人机对局双赢后对手没有进贡」。根因在 room.ts：
 *   1) 非双下结算不生成 tributePlan，导致每局末游都不进贡；
 *   2) 抗贡误判红桃级牌为条件且逐人判定，双下高频误抗贡；
 *   3) 王进贡文案输出「0大王/0小王」；
 *   4) 未抗贡时先手仍让头游先出，与标准掼蛋「进贡者先出 / 双贡大牌者先出」不符。
 *
 * 本文件走真实 DOM 链路（DEV 门控注入结算局面 → 点击「开始下一局」→ 校验进贡栏与状态），
 * 期望值由确定性 LCG 种子独立推演：
 *   - 双下 plan [{from:1→2},{from:3→0}]、level 8、seed 66 → 两路进贡+还贡、无抗贡、先手 1（同点→向头游进贡者）
 *   - 单贡 plan [{from:3→0}]、level 8、seed 56 → 对手B 进贡 A♥、你还贡 2♠、先手 3（进贡者末游）
 *
 * 运行：npx playwright test tests/e2e/m3-tribute-flow.spec.ts --reporter=line
 */
import { test, expect, type Page } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:3000' });
test.describe.configure({ mode: 'serial' });

const NAMES = ['你', '对手A', '队友', '对手B'];

/** 冻结 AI 思考定时器（520~899ms）：验证开局瞬间先手/进贡栏不被 AI 自动出牌抢先推进 */
const FREEZE_AI = () => {
  const pending = new Map<number, { fn: (...a: any[]) => void; args: any[] }>();
  let seq = 900000;
  const origSet = window.setTimeout.bind(window);
  const origClear = window.clearTimeout.bind(window);
  window.setTimeout = ((fn: any, ms?: number, ...args: any[]) => {
    if (typeof fn === 'function' && typeof ms === 'number' && ms >= 520 && ms <= 899) {
      const id = seq++;
      pending.set(id, { fn, args });
      return id;
    }
    return origSet(fn, ms as any, ...args);
  }) as any;
  window.clearTimeout = ((id: any) => {
    if (id != null && pending.has(Number(id))) pending.delete(Number(id));
    else origClear(id);
  }) as any;
  (window as any).__gdPending = pending;
};

async function openAiWithSeed(page: Page, seed: number) {
  await page.addInitScript(FREEZE_AI);
  await page.goto(`/?popup=gd-ai&test=1&seed=${seed}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => !!(window as any).__GD_TEST_HOOKS__?.local?.inject);
}

async function injectOver(page: Page, patch: Record<string, unknown>) {
  await page.evaluate(({ patch: p, names }) => {
    (window as any).__GD_TEST_HOOKS__.local.inject({ patch: p, selected: [], names, rng: 0.3 });
  }, { patch, names: NAMES });
  await expect(page.locator('.gd-overlay')).toBeVisible();
}

const getState = (page: Page) => page.evaluate(() => (window as any).__GD_TEST_HOOKS__.local.getDebug().state);

test('双赢（双下）结算：预览下一局两路进贡，点击开始下一局后真实生成进贡与还贡', async ({ page }) => {
  await openAiWithSeed(page, 66);
  await injectOver(page, {
    level: 8,
    phase: 'over',
    finished: [0, 2],
    winnerTeam: 0,
    resultText: '双下！升 3 级',
    tributePlan: [{ from: 1, to: 2 }, { from: 3, to: 0 }],
  });

  const preview = page.locator('.gd-result-tribute');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('下一局进贡');
  await expect(preview).toContainText('对手A → 队友');
  await expect(preview).toContainText('对手B → 你');
  await expect(preview).toContainText('合计持两张大王可抗贡');

  await page.getByRole('button', { name: '开始下一局' }).click();
  // 立刻读取开局瞬间的状态快照（随后 AI 可能自动出牌推进 current，避免断言竞态）
  const st0 = await getState(page);
  expect(st0.phase).toBe('playing');
  expect(st0.tributePlan).toBeNull();
  expect(st0.current).toBe(1); // 两路同点(8 级牌)，由向头游进贡者（座位 1）先出
  expect(st0.hands.map((h: unknown[]) => h.length)).toEqual([27, 27, 27, 27]);
  // 下一手是 AI（座位 1），其思考定时器已被冻结 → 先手不会被后续 AI 出牌掩盖
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBeGreaterThan(0);

  const bar = page.locator('.gd-gong-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('🔄');
  await expect(bar).toContainText('对手A 进贡 8♦，队友 还贡 2♠');
  await expect(bar).toContainText('对手B 进贡 8♣，你 还贡 2♦');
  await expect(bar).not.toContainText('抗贡');
  await expect(bar).not.toContainText('0大王');
  await expect(bar).not.toContainText('0小王');
});

test('非双下（单贡）结算：末游向头游进贡最大非变牌，进贡者先出', async ({ page }) => {
  await openAiWithSeed(page, 56);
  await injectOver(page, {
    level: 8,
    phase: 'over',
    finished: [0, 1, 2, 3],
    winnerTeam: 0,
    resultText: '升 2 级',
    tributePlan: [{ from: 3, to: 0 }],
  });

  const preview = page.locator('.gd-result-tribute');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('对手B 向 你 进贡一张最大牌（红桃级牌除外）');

  await page.getByRole('button', { name: '开始下一局' }).click();
  const st0 = await getState(page);
  expect(st0.phase).toBe('playing');
  expect(st0.current).toBe(3); // 单贡未抗贡：末游（进贡者座位 3）先出
  expect(st0.hands.map((h: unknown[]) => h.length)).toEqual([27, 27, 27, 27]);

  const bar = page.locator('.gd-gong-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('对手B 进贡 A♥，你 还贡 2♠');
  await expect(bar).not.toContainText('抗贡');
});
