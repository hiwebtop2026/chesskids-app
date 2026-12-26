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

  const bar = page.locator('.gd-gong-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText('🔄');
  await expect(bar).toContainText('对手A 进贡 8♦，队友 还贡 2♠');
  await expect(bar).toContainText('对手B 进贡 8♣，你 还贡 2♦');
  await expect(bar).not.toContainText('抗贡');
  await expect(bar).not.toContainText('0大王');
  await expect(bar).not.toContainText('0小王');

  // 进贡/还贡确认门控：弹层展示两路交换牌明细；确认前 AI 不得自动出牌
  const gate = page.locator('.gd-tribute-card');
  await expect(gate).toBeVisible();
  await expect(gate).toContainText('进贡 / 还贡环节');
  await expect(gate.locator('.gd-tribute-row')).toHaveCount(2);
  await expect(gate).toContainText('对手A');
  await expect(gate).toContainText('8♦');
  await expect(gate).toContainText('2♠');
  await expect(gate).toContainText('8♣');
  await expect(gate).toContainText('2♦');
  await expect(gate).toContainText('对手A');
  await expect(gate).toContainText('先出牌');
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(0);

  await gate.getByRole('button', { name: '确认，开始出牌' }).click();
  await expect(gate).toHaveCount(0);
  // 确认后 AI（座位 1）才被调度（思考定时器被冻结 → 先手不会被 AI 出牌掩盖）
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBeGreaterThan(0);
  await page.evaluate(() => {
    const m = (window as any).__gdPending as Map<number, { fn: (...a: unknown[]) => void; args: unknown[] }>;
    const it = m.entries().next();
    if (!it.done) {
      const [id, g] = it.value;
      m.delete(id);
      g.fn(...g.args);
    }
  });
  await page.waitForTimeout(200);
  const st1 = await getState(page);
  expect(st1.current).not.toBe(1); // AI 已出牌推进
  await expect(bar).toContainText('8♦'); // 提示条仍在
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

  // 确认门控：单贡一路明细，确认前 AI（座位 3）不得出牌
  const gate = page.locator('.gd-tribute-card');
  await expect(gate).toBeVisible();
  await expect(gate.locator('.gd-tribute-row')).toHaveCount(1);
  await expect(gate).toContainText('对手B');
  await expect(gate).toContainText('A♥');
  await expect(gate).toContainText('你');
  await expect(gate).toContainText('2♠');
  await expect(gate).toContainText('对手B 先出牌');
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(0);

  await gate.getByRole('button', { name: '确认，开始出牌' }).click();
  await expect(gate).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBeGreaterThan(0);
});

test('截图名次（你头游/对手A二游/对手B三游/队友末游，打3升1级）：真实空手结算→下一局必先执行进贡/抗贡并显示提示条', async ({ page }) => {
  // 非 test 模式：走真实随机发牌与正常 startNew 路径（不固定 seed/先手）
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(FREEZE_AI);
  await page.goto('/?popup=gd-ai', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => !!(window as any).__GD_TEST_HOOKS__?.local?.inject);

  // 真实结算态：四家手牌已出空（与截图一致），末游队友(2)向头游你(0)进贡
  await page.evaluate((names) => {
    (window as any).__GD_TEST_HOOKS__.local.inject({
      patch: {
        level: 4,
        phase: 'over',
        finished: [0, 1, 3, 2],
        winnerTeam: null,
        resultText: '升 1 级',
        aStrikes: 0,
        tributePlan: [{ from: 2, to: 0 }],
        hands: [[], [], [], []],
        current: 2,
        lastPlay: null,
        lastPlayBy: -1,
        roundPlays: [],
        roundPass: [],
      },
      selected: [],
      names,
      rng: 0.3,
    });
  }, NAMES);
  await expect(page.locator('.gd-result-tribute')).toContainText('队友 向 你 进贡一张最大牌（红桃级牌除外）');

  await page.getByRole('button', { name: '开始下一局' }).click();
  const st0 = await getState(page);
  expect(st0.level).toBe(4);
  expect(st0.phase).toBe('playing');
  expect(st0.hands.map((h: unknown[]) => h.length)).toEqual([27, 27, 27, 27]);
  // 必须先完成发牌期的进贡/还贡或抗贡（gongMessage 非空，且提示条已上屏），不能静默直接开打
  expect(st0.gongMessage).toContain('🔄');
  const bar = page.locator('.gd-gong-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toContainText(st0.gongMessage);
  const anti = st0.gongMessage.includes('抗贡');
  if (anti) {
    expect(st0.current).toBe(0); // 抗贡：头游先出
  } else {
    expect(st0.gongMessage).toContain('队友 进贡');
    expect(st0.gongMessage).toContain('你 还贡');
    expect(st0.current).toBe(2); // 单贡未抗贡：进贡者队友先出
  }

  // 截图根因修复：开局必先弹出进贡/还贡（或抗贡）确认环节，确认前不允许任何人出牌
  const gate = page.locator('.gd-tribute-card');
  await expect(gate).toBeVisible();
  if (anti) {
    await expect(gate).toContainText('抗贡环节');
    await expect(gate).toContainText('两张大王');
    await expect(gate).toContainText('你 先出牌');
  } else {
    await expect(gate).toContainText('进贡 / 还贡环节');
    await expect(gate).toContainText('队友');
    await expect(gate).toContainText('你');
    await expect(gate).toContainText('队友 先出牌');
  }
  await expect(page.locator('.gd-table')).toHaveClass(/gd-watching/);
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(0); // AI 被门控阻塞

  await gate.getByRole('button', { name: '确认，开始出牌' }).click();
  await expect(gate).toHaveCount(0);
  if (anti) {
    // 抗贡后你（头游）先出：确认后立即轮到本人，不再是 watching
    await expect(page.locator('.gd-table')).not.toHaveClass(/gd-watching/);
    await expect(page.locator('.gd-turn-hint')).toContainText('轮到你出牌');
  } else {
    // 单贡后队友（AI，座位 2）先出：确认后才调度 AI 定时器
    expect(await page.evaluate(() => (window as any).__gdPending.size)).toBeGreaterThan(0);
    // 放行一手 AI 出牌（模拟截图「开始下一局后对手直接出牌」），进贡提示条必须仍在屏上
    await page.evaluate(() => {
      const m = (window as any).__gdPending as Map<number, { fn: (...a: unknown[]) => void; args: unknown[] }>;
      const it = m.entries().next();
      if (!it.done) {
        const [id, g] = it.value;
        m.delete(id);
        g.fn(...g.args);
      }
    });
    await page.waitForTimeout(250);
    const st1 = await getState(page);
    expect(st1.current).not.toBe(2);
  }
  expect((await getState(page)).gongMessage).toContain('🔄');
  await expect(bar).toBeVisible();
  const box = await bar.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThan(0);
  expect(box!.height).toBeGreaterThan(16);
});

test('还贡自由选择（单贡 seed 56）：候选仅 ≤10 非变牌，默认 2♠ 改选 10♦ 后弹层/提示条/手牌同步且门控仍有效', async ({ page }) => {
  await openAiWithSeed(page, 56);
  await injectOver(page, {
    level: 8,
    phase: 'over',
    finished: [0, 1, 2, 3],
    winnerTeam: 0,
    resultText: '升 2 级',
    tributePlan: [{ from: 3, to: 0 }],
  });

  await page.getByRole('button', { name: '开始下一局' }).click();
  const st0 = await getState(page);
  expect(st0.gongMessage).toBe('🔄 对手B 进贡 A♥，你 还贡 2♠；');
  expect(st0.tributeInfo.exchanges[0].back).toMatchObject({ s: 'S', r: 15, id: 66 });

  const gate = page.locator('.gd-tribute-card');
  await expect(gate).toBeVisible();
  await expect(gate.locator('.gd-tribute-row')).toHaveCount(1);
  await expect(gate).toContainText('请确认进贡 / 还贡明细，受贡方可改选 ≤10 的非变牌');

  // 候选列表仅为 ≤10 非变牌：不含大小王、J/Q/K/A、级牌 8、红桃级牌变牌
  // 另并入当前已还出的默认 2♠（高亮可回选），故 12 张手牌候选 + 1 张当前还贡 = 13
  const choices = gate.locator('.gd-tribute-choice');
  await expect(choices).toHaveCount(13);
  const labels = await choices.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') || ''));
  expect(labels.every((l) => l.startsWith('改选还贡 '))).toBe(true);
  expect(labels.some((l) => l === '改选还贡 10♦')).toBe(true);
  expect(labels.some((l) => /改选还贡 (大王|小王|[JQKA8])/.test(l))).toBe(false);
  await expect(gate.locator('.gd-tribute-choice-active')).toHaveCount(1);
  await expect(gate.locator('.gd-tribute-choice-active')).toHaveAttribute('aria-label', '改选还贡 2♠');

  await gate.getByRole('button', { name: '改选还贡 10♦' }).first().click();

  // 弹层与 gong-bar 同步
  await expect(gate.locator('.gd-tribute-row')).toContainText('10♦');
  await expect(gate.locator('.gd-tribute-row')).not.toContainText('还贡 2♠');
  await expect(gate.locator('.gd-tribute-choice-active')).toHaveCount(1);
  await expect(gate.locator('.gd-tribute-choice-active')).toHaveAttribute('aria-label', '改选还贡 10♦');
  const bar = page.locator('.gd-gong-bar');
  await expect(bar).toContainText('🔄 对手B 进贡 A♥，你 还贡 10♦；');
  await expect(bar).not.toContainText('还贡 2♠');

  // 状态精确交换 + 108 唯一牌守恒 + 先手不变 + 门控未解除
  const st1 = await getState(page);
  const newBack = st1.tributeInfo.exchanges[0].back;
  expect(newBack).toMatchObject({ s: 'D', r: 10 });
  expect(st1.hands[0].some((x: any) => x.id === newBack.id)).toBe(false);
  expect(st1.hands[0].some((x: any) => x.id === 66)).toBe(true); // 旧还贡 2♠ 退回你手
  expect(st1.hands[3].some((x: any) => x.id === newBack.id)).toBe(true);
  expect(st1.hands.map((h: unknown[]) => h.length)).toEqual([27, 27, 27, 27]);
  expect(new Set(st1.hands.flat().map((x: any) => x.id)).size).toBe(108);
  expect(st1.current).toBe(3);
  expect(st1.turnStart).toBe(3);
  expect(st1.tributeInfo.leadSeat).toBe(3);
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(0);
  await expect(page.locator('.gd-table')).toHaveClass(/gd-watching/);

  // 窄屏 390×844 下候选牌行不溢出
  await page.setViewportSize({ width: 390, height: 844 });
  const cardBox = await gate.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(cardBox!.x).toBeGreaterThanOrEqual(0);
  expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(390);
  expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(844);

  await gate.getByRole('button', { name: '确认，开始出牌' }).click();
  await expect(gate).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBeGreaterThan(0);
});
