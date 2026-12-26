/**
 * QA · 任一方双人出完立即结算（对手不得继续出牌）端到端回归
 *
 * 用户反馈：「我双方已完成头游和二游或头游和三游，对手在继续出牌」。
 * 根因：room.ts 旧结算条件只看「前两名同队（duo）」或「四人出完」，
 *       因此头游+三游（名次 0,1,2,_）时前两名不同队，对手仍被调度继续出牌。
 * 修复：任一方两人出完即结算；剩余一人直接为末游，不再进入出牌回合。
 *
 * 运行：npx playwright test tests/e2e/m3-early-settlement.spec.ts --reporter=line
 */
import { test, expect, type Page } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:3000' });
test.describe.configure({ mode: 'serial' });

const NAMES = ['你', '对手A', '队友', '对手B'];

/** 冻结 AI 思考定时器（520~899ms），由测试手动放行一手以精确观察终局瞬间 */
const FREEZE_AI = () => {
  const pending = new Map<number, { fn: (...a: any[]) => void; args: any[] }>();
  let seq = 910000;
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

async function open(page: Page) {
  await page.addInitScript(FREEZE_AI);
  await page.goto('/?popup=gd-ai', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible({ timeout: 20_000 });
  await page.waitForFunction(() => !!(window as any).__GD_TEST_HOOKS__?.local?.inject);
}

async function flushOneAi(page: Page) {
  await page.evaluate(() => {
    const m = (window as any).__gdPending as Map<number, { fn: (...a: unknown[]) => void; args: unknown[] }>;
    const it = m.entries().next();
    if (!it.done) {
      const [id, g] = it.value;
      m.delete(id);
      g.fn(...g.args);
    }
  });
}

const getState = (page: Page) => page.evaluate(() => (window as any).__GD_TEST_HOOKS__.local.getDebug().state);

test('我方头游+三游（0,1,2）：队友出完最后一张立即结算，对手B不得继续出牌', async ({ page }) => {
  await open(page);
  await page.evaluate((names) => {
    (window as any).__GD_TEST_HOOKS__.local.inject({
      patch: {
        level: 10,
        phase: 'playing',
        finished: [0, 1],       // 我方头游、对手A二游
        current: 2,             // 队友仅剩 1 张，即将成为三游
        hands: [
          [],
          [],
          [{ id: 1, s: 'S', r: 3 }],
          [{ id: 2, s: 'H', r: 4 }, { id: 3, s: 'D', r: 5 }],
        ],
        lastPlay: null,
        lastPlayBy: -1,
        roundPlays: [],
        roundPass: [],
        roundId: 0,
        resultText: '',
        tributePlan: null,
        winnerTeam: null,
      },
      selected: [],
      names,
      rng: 0.3,
    });
  }, NAMES);

  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(1);
  await flushOneAi(page);
  await page.waitForTimeout(200);

  const end = await getState(page);
  expect(end.phase).toBe('over');
  expect(end.finished).toEqual([0, 1, 2]); // 对手B(3)未出牌，直接末游
  expect(end.level).toBe(12);              // 头游+三游升 2 级
  expect(end.resultText).toBe('升 2 级');
  expect(end.tributePlan).toEqual([{ from: 3, to: 0 }]);
  expect(end.current).toBe(0);
  expect(end.lastPlay).toBeNull();
  expect(end.lastPlayBy).toBe(-1);
  // 终局后无 AI 定时器残留（对手不得继续出牌）
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(0);

  const panel = page.locator('.gd-overlay-card');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('升 2 级');
  await expect(panel).toContainText('对手B'); // finalOrder 补齐末游
  await expect(page.locator('.gd-result-tribute')).toContainText('对手B 向 你 进贡');

  // 尝试再放行任何残留定时器，结算态与手牌不再变化
  await flushOneAi(page);
  await page.waitForTimeout(150);
  expect(await getState(page)).toEqual(end);
});

test('我方头游+二游（0,2）：队友出完立即双下结算，对手A/对手B不得继续出牌', async ({ page }) => {
  await open(page);
  await page.evaluate((names) => {
    (window as any).__GD_TEST_HOOKS__.local.inject({
      patch: {
        level: 10,
        phase: 'playing',
        finished: [0],          // 我方头游
        current: 2,             // 队友仅剩 1 张，即将成为二游
        hands: [
          [],
          [{ id: 2, s: 'H', r: 4 }, { id: 3, s: 'D', r: 5 }],
          [{ id: 1, s: 'S', r: 3 }],
          [{ id: 4, s: 'C', r: 6 }, { id: 5, s: 'S', r: 7 }],
        ],
        lastPlay: null,
        lastPlayBy: -1,
        roundPlays: [],
        roundPass: [],
        roundId: 0,
        resultText: '',
        tributePlan: null,
        winnerTeam: null,
      },
      selected: [],
      names,
      rng: 0.3,
    });
  }, NAMES);

  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(1);
  await flushOneAi(page);
  await page.waitForTimeout(200);

  const end = await getState(page);
  expect(end.phase).toBe('over');
  expect(end.finished).toEqual([0, 2]); // 对手两家未出牌，按剩余手牌数推定三/末游
  expect(end.level).toBe(13);           // 双下升 3 级
  expect(end.resultText).toBe('双下！升 3 级');
  expect(end.tributePlan).toHaveLength(2);
  expect(end.current).toBe(0);
  expect(await page.evaluate(() => (window as any).__gdPending.size)).toBe(0);
  await expect(page.locator('.gd-overlay-card')).toContainText('双下！升 3 级');
});
