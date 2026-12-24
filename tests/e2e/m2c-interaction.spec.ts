/**
 * QA-GD-M2C · 组件层交互矩阵（C9–C11 / C16）
 *
 * 依据 docs/restructure/qa/m2c-acceptance-checklist.md §1.2（C9/C10/C11）与 §1.3 C16：
 *  - C16 ① 未轮到自己+合法选牌：单机 .gd-btn-play 仍启用，点击 doPlay 首行守卫静默返回；
 *    联机 .gd-btn-play 为 disabled；② 轮到自己+合法选牌 → 可出、牌进出牌区、selected 清空；
 *    ③ 轮到自己+不成牌型/压不过 → disabled 或 setInvalidAt+playGdSfx('pass')+保留选中+不推进；
 *    ④ 「提示」按钮 disabled={!isMyTurn} 两端不变；⑤ .gd-sel-chip 的 gd-sel-bad 随 selBeats 变化。
 *  - C9/C10/C11：useGdHint 的组件层 refs 绑定与真实「提示」点击序列（循环、key 失效、最小单张分支）。
 *
 * 运行：npx playwright test tests/e2e/m2c-interaction.spec.ts --reporter=line
 * 前置：dev server 常驻 127.0.0.1:3000（vite.config.ts）；不放 tests/guandan/（会被 Vitest 误收集）。
 *
 * 测试手法（B-NEW-1 修复后；不改产品玩法逻辑）：
 *  1) addInitScript 固定 Math.random=0.3 → gdNewGame 洗牌与先手确定（first=Math.floor(0.3*4)=1），
 *     并把 AI 思考定时器（520~899ms，GuandanGame.tsx AI effect）门控到 window.__gd 队列，
 *     由测试显式 flush；同时联机侧门控 15s 倒计时 setInterval。仅控制时钟/随机源，不改产品逻辑。
 *  2) 通过 DEV 门控的 window.__GD_TEST_HOOKS__.local/online.getDebug() 按名称读取
 *     game / selected / recordRef，用真实状态断言「current 不推进 / 无新回合记录 / 选中清空或保留」；
 *     useGdHint 的 cycleRef 用形状匹配唯一 { key, idx, beats } ref 链读取。**不再使用 hook 硬编码序号**，
 *     因而对 M3 及后续新增 hook 导致的链位移免疫。
 *  3) 通过同一 DEV 钩子的 inject() 注入可达但难自然复现的局面（等价原 queue.dispatch 注入），
 *     局面由 gdNewGame 以同一 rng 重建，保证与产品状态同构；按钮/选中/提示一律走真实 DOM 点击。
 *     DEV 钩子仅存在于 import.meta.env.DEV 分支，生产构建摇树后不进入 dist。
 *  4) 期望值（beats 序列、key、最小单张）由浏览器动态 import selection.ts 的纯函数给出，
 *     C9–C11 的纯函数层已由 m2c-hint-cycle.spec.ts 锁定，本文件验证的是组件层绑定。
 *
 * 【INCOMPLETE（如实登记，未以「文案/元素存在」凑绿）】
 *  - C16③ 的第二种口径「点击后 setInvalidAt(Date.now()) + playGdSfx('pass')」在当前组件下不可达：
 *    .gd-btn-play disabled={!canPlay}，而 doPlay 的非法分支与 canPlay 用同一 selInfo/selBeats，
 *    不存在「按钮可点但 doPlay 判非法」的状态。本文件按清单允许的 `disabled` 分支实测
 *    （disabled / 保留选中 / current 与回合记录不推进 / 无 gd-shake），音效与 setInvalidAt 无组件层证据。
 *  - C11②「手牌为空返回 [] 且 selected 不变」在组件层不可达：isMyTurn 要求 hands[0].length>0，
 *    空手牌时 .gd-btn-hint 为 disabled 且 hook enabled=false，纯函数分支由 m2c-hint-cycle.spec.ts 覆盖。
 *  - C9「不重算 hintBeatsRef」未用 spy 计数，改用 hook 的 cycle.key 不变 + cycle.beats 逐次等于
 *    golden + idx 连续递增证明走缓存分支（nextHintSelection 仅在 key 变化时调 hintBeatIds）。
 */

import { test, expect, type Page } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:3000' });
test.describe.configure({ mode: 'serial' });

const NAMES = ['你', '对手A', '队友', '对手B'];
/** 与 addInitScript 的 Math.random stub 一致：先手 seat=1，牌堆确定 */
const RNG = 0.3;

// ----------------------------------------------------------------------
// 环境夹具
// ----------------------------------------------------------------------

/** 固定随机源 + AI 定时器门控（仅 AI effect 的 520~899ms 与联机 1000ms 倒计时） */
const INIT = () => {
  const pending = new Map<number, { fn: (...a: any[]) => void; args: any[] }>();
  let seq = 900000;
  const origSet = window.setTimeout.bind(window);
  const origClear = window.clearTimeout.bind(window);
  const origInterval = window.setInterval.bind(window);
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
  window.setInterval = ((fn: any, ms?: number, ...args: any[]) =>
    ms === 1000 ? 777777 : origInterval(fn, ms as any, ...args)) as any;
  (window as any).__gd = {
    pending: () => pending.size,
    flush: (n = 1) => {
      let k = 0;
      for (; k < n; k++) {
        const it = pending.entries().next();
        if (it.done) break;
        const [id, g] = it.value;
        pending.delete(id);
        g.fn(...g.args);
      }
      return k;
    },
  };
  Math.random = () => 0.3;
};

async function openAi(page: Page) {
  await page.addInitScript(INIT);
  await page.goto('/?popup=gd-ai', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(27, { timeout: 20_000 });
  // 发牌动画 1100ms 内 toggleCard 直接 return，须等其结束再点牌
  await page.waitForTimeout(1300);
  await expect(page.locator('.gd-hand.gd-dealing')).toHaveCount(0);
}

async function openOnline(page: Page) {
  await page.addInitScript(INIT);
  await page.goto('/?popup=gd-online', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd-online-card')).toBeVisible({ timeout: 20_000 });
}

// ----------------------------------------------------------------------
// B-NEW-1 修复：状态读取与局面注入改用 DEV 测试钩子的稳定命名接口
// ----------------------------------------------------------------------
// 原夹具按 Fiber hook 硬编码序号（hooks[0]/[1]/[13]/[35] 等）取内部状态，
// M3 退出 UX 新增 useLayoutEffect / useEffect / handleExit 后 hook 链位移导致 C16① 报错。
// 现改为：game / selected / record / status / mySeat 由 __GD_TEST_HOOKS__ 的
// getDebug() 按名称读取；局面注入由 DEV 门控的 inject() 完成（同一 rng 重建 gdNewGame）；
// 唯一无法从组件直接暴露的 useGdHint cycleRef 采用「形状匹配」找唯一
// { key, idx, beats } ref 链，不使用任何序号，因而对未来 hook 链增删免疫。
// 断言语义、用例数量与 DOM 真实点击路径完全不变。

/** 形状匹配唯一 cycleRef（useGdHint 的 {key, idx, beats}），不依赖 hook 序号 */
const FIND_CYCLE = `
  const root = document.getElementById('root');
  if (!root) return null;
  const rk = Object.keys(root).find(k => k.startsWith('__reactContainer$'));
  if (!rk) return null;
  let cur = root[rk].stateNode.current, comp = null;
  const walk = (n, d) => {
    if (!n || d > 60 || comp) return;
    if (n.tag === 0 && n.type && n.type.name === name) { comp = n; return; }
    walk(n.child, d + 1); walk(n.sibling, d + 1);
  };
  walk(cur, 0);
  if (!comp) return null;
  let h = comp.memoizedState, i = 0;
  while (h && i++ < 300) {
    const m = h.memoizedState;
    const c = m && typeof m === 'object' && 'current' in m ? m.current : null;
    if (c && typeof c === 'object' && !Array.isArray(c)
        && 'key' in c && 'idx' in c && 'beats' in c) {
      return { key: c.key, idx: c.idx, beats: c.beats };
    }
    h = h.next;
  }
  return null;
`;

/** 读取单机组件状态 + DOM（状态取 DEV 稳定接口，DOM 仍为真实可见断言） */
async function readAi(page: Page): Promise<any> {
  return page.evaluate(async (src) => {
    // eslint-disable-next-line no-new-func
    const findCycle: any = new Function('name', src);
    const api = (window as any).__GD_TEST_HOOKS__?.local;
    if (!api?.getDebug) throw new Error('DEV 测试钩子 local.getDebug 未安装');
    const d = api.getDebug();
    const g = d.state;
    if (!g) throw new Error('单机 game 状态为空');
    const cyc = findCycle('GuandanGame');
    if (!cyc) throw new Error('单机 useGdHint cycleRef 未找到');
    const core = await import('/src/engine/guandan/core.ts');
    const sorted = [...g.hands[0]].sort((a: any, b: any) => {
      const va = core.cardVal(a, g.level), vb = core.cardVal(b, g.level);
      if (va !== vb) return vb - va;
      if (a.k !== undefined && b.k !== undefined) return b.k - a.k;
      return a.s < b.s ? -1 : 1;
    }).map((c: any) => c.id);
    const q = (s: string) => document.querySelector(s);
    const menuHint = [...document.querySelectorAll('.gd-menu-btn')].find(b => (b.textContent || '').includes('提示'));
    return {
      game: {
        current: g.current, level: g.level, phase: g.phase, roundId: g.roundId,
        finished: [...g.finished], lastPlayBy: g.lastPlayBy,
        lastPlay: g.lastPlay ? { player: g.lastPlay.player, cards: g.lastPlay.cards.map((c: any) => c.id) } : null,
        roundPlays: g.roundPlays.map((p: any) => ({ player: p.player, cards: p.cards.map((c: any) => c.id), roundId: p.roundId })),
        hands: g.hands.map((h: any[]) => h.map((c: any) => c.id)),
      },
      selected: [...d.selected],
      record: d.record,
      cycle: { key: cyc.key, idx: cyc.idx, beats: cyc.beats },
      sortedHandIds: sorted,
      dom: {
        selectedCount: document.querySelectorAll('.gd-hand .gd-card.gd-selected').length,
        handCount: document.querySelectorAll('.gd-hand .gd-card').length,
        playDisabled: (q('.gd-btn-play') as HTMLButtonElement | null)?.disabled ?? null,
        hintDisabled: (q('.gd-btn-hint') as HTMLButtonElement | null)?.disabled ?? null,
        passDisabled: (q('.gd-btn-pass') as HTMLButtonElement | null)?.disabled ?? null,
        menuHintDisabled: menuHint ? (menuHint as HTMLButtonElement).disabled : null,
        chipText: q('.gd-sel-chip')?.textContent ?? null,
        chipBad: q('.gd-sel-chip')?.classList.contains('gd-sel-bad') ?? null,
        turnHint: q('.gd-turn-hint')?.textContent ?? null,
        southCards: document.querySelectorAll('.gd-play-south .gd-mini-card').length,
        southHands: document.querySelectorAll('.gd-play-south .gd-play-hand').length,
        shake: !!q('.gd-actions.gd-shake'),
        watching: q('.gd-table')?.classList.contains('gd-watching') ?? null,
      },
    };
  }, FIND_CYCLE);
}

/** 读取联机组件状态 + DOM（同上，稳定命名接口） */
async function readOnline(page: Page): Promise<any> {
  return page.evaluate((src) => {
    // eslint-disable-next-line no-new-func
    const findCycle: any = new Function('name', src);
    const api = (window as any).__GD_TEST_HOOKS__?.online;
    if (!api?.getDebug) throw new Error('DEV 测试钩子 online.getDebug 未安装');
    const d = api.getDebug();
    const g = d.state;
    const q = (s: string) => document.querySelector(s);
    return {
      status: d.status, mySeat: d.mySeat,
      game: g ? { current: g.current, level: g.level, phase: g.phase, roundId: g.roundId,
        lastPlay: g.lastPlay ? { player: g.lastPlay.player, cards: g.lastPlay.cards.map((c: any) => c.id) } : null,
        lastPlayBy: g.lastPlayBy, roundPlays: g.roundPlays.length,
        hands: g.hands.map((h: any[]) => h.map((c: any) => c.id)) } : null,
      selected: [...d.selected],
      cycle: findCycle('GuandanOnlineGame'),
      dom: {
        selectedCount: document.querySelectorAll('.gd-hand .gd-card.gd-selected').length,
        playDisabled: (q('.gd-btn-play') as HTMLButtonElement | null)?.disabled ?? null,
        hintDisabled: (q('.gd-btn-hint') as HTMLButtonElement | null)?.disabled ?? null,
        passDisabled: (q('.gd-btn-pass') as HTMLButtonElement | null)?.disabled ?? null,
        chipText: q('.gd-sel-chip')?.textContent ?? null,
        chipBad: q('.gd-sel-chip')?.classList.contains('gd-sel-bad') ?? null,
        turnHint: q('.gd-turn-hint')?.textContent ?? null,
      },
    };
  }, FIND_CYCLE);
}

/** 注入单机 game / selected：DEV 钩子按同一 rng 重建 gdNewGame 再叠加 patch（不碰产品源码） */
async function injectAi(page: Page, patch: Record<string, any> = {}, selected: number[] = []) {
  await page.evaluate(({ patch, selected, names, rng }) => {
    const api = (window as any).__GD_TEST_HOOKS__?.local;
    if (!api?.inject) throw new Error('DEV 测试钩子 local.inject 未安装');
    api.inject({ patch, selected, names, rng });
  }, { patch, selected, names: NAMES, rng: RNG });
  await page.waitForTimeout(120);
}

/** 注入联机 status/game/selected（跳过真实建房/信令；render 与 disabled 绑定仍是产品逻辑） */
async function injectOnline(page: Page, patch: Record<string, any> = {}, selected: number[] = []) {
  await page.evaluate(({ patch, selected, names, rng }) => {
    const api = (window as any).__GD_TEST_HOOKS__?.online;
    if (!api?.inject) throw new Error('DEV 测试钩子 online.inject 未安装');
    api.inject({ patch, selected, names, rng });
  }, { patch, selected, names: ['房主', '', '', ''], rng: RNG });
  // 注入后手牌变多会触发 1s 发牌态（GuandanOnlineGame.tsx:920-930）：
  // 期间 toggleCard 被 dealing 守卫拦截，且发牌 effect 会 setSelected([]) 清空注入选中牌。
  await expect(page.locator('.gd-hand.gd-dealing')).toHaveCount(0, { timeout: 5000 });
  const cur = await page.evaluate(() => (window as any).__GD_TEST_HOOKS__?.online?.getDebug?.().selected ?? []);
  if (selected.length > 0 && JSON.stringify(cur) !== JSON.stringify(selected)) {
    // 发牌态结束后以同 patch / rng 补注入一次，仅恢复被清空的 selected，不改局面与断言
    await page.evaluate(({ patch, selected, names, rng }) => {
      const api = (window as any).__GD_TEST_HOOKS__?.online;
      api.inject({ patch, selected, names, rng });
    }, { patch, selected, names: ['房主', '', '', ''], rng: RNG });
    await expect.poll(() => page.evaluate(() => (window as any).__GD_TEST_HOOKS__?.online?.getDebug?.().selected ?? []))
      .toEqual(selected);
  }
}

/** 确定性 golden 数据：手牌顺序、最小单张、两组可压候选（同一 lastPlayBy 换牌面 → key 失效） */
async function fixture(page: Page) {
  return page.evaluate(async ({ names, rng }) => {
    const room = await import('/src/engine/guandan/room.ts');
    const core = await import('/src/engine/guandan/core.ts');
    const sel = await import('/src/engine/guandan/selection.ts');
    const st = room.gdNewGame(2, names, 1, 0, null, () => rng);
    const byRank: Record<number, any[]> = {};
    for (const c of st.hands[3]) if (c.k === undefined) (byRank[c.r] ??= []).push(c);
    const pairs = Object.entries(byRank)
      .filter(([, group]) => group.length >= 2)
      .map(([, group]) => group.slice(0, 2))
      .map((cards) => {
        const info = core.analyzePlay(cards, st.level);
        return {
          cards,
          ids: cards.map((c: any) => c.id),
          key: sel.hintCycleKey(3, cards),
          beats: info ? sel.hintBeatIds(st.hands[0], info, st.level) : [],
        };
      });
    return {
      hand: st.hands[0].map((c: any) => c.id),
      smallestLead: sel.smallestLeadIds(st.hands[0], st.level),
      pairs,
    };
  }, { names: NAMES, rng: RNG });
}

/** 按下 sortedHand 的第 n 张（.gd-hand .gd-card 的 DOM 顺序 === sortedHand） */
async function clickCard(page: Page, index: number) {
  await page.locator('.gd-hand .gd-card').nth(index).click();
  await page.waitForTimeout(90);
}

/** 程序化点击 disabled 按钮：浏览器保证不派发 click，用于验证「点不动」 */
async function forceDisabledClick(page: Page, selector: string) {
  await page.evaluate((s) => (document.querySelector(s) as HTMLButtonElement)?.click(), selector);
  await page.waitForTimeout(90);
}

// ----------------------------------------------------------------------
// C16 交互矩阵
// ----------------------------------------------------------------------

test('C16① 单机：未轮到自己+合法选牌，出牌按钮仍启用，点击 doPlay 守卫静默返回', async ({ page }) => {
  await openAi(page);
  const before = await readAi(page);
  expect(before.game.current).toBe(1);                     // 固定 rng → 先手为 seat 1
  expect(before.dom.watching).toBe(true);
  expect(before.dom.hintDisabled).toBe(true);            // ④ 单机提示按钮门禁

  await clickCard(page, 0);                             // 合法单张
  const armed = await readAi(page);
  expect(armed.selected).toEqual([before.sortedHandIds[0]]);
  expect(armed.dom.chipText).toBe('单张 1 张');
  expect(armed.dom.chipBad).toBe(false);                 // ⑤ selBeats=true
  expect(armed.dom.playDisabled).toBe(false);            // 既有语义：不含 isMyTurn
  expect(armed.dom.hintDisabled).toBe(true);

  await page.locator('.gd-btn-play').click();
  await page.waitForTimeout(120);
  const after = await readAi(page);
  // doPlay 首行 if (!isMyTurn) return：四项全不推进
  expect(after.game.current).toBe(before.game.current);
  expect(after.game.roundPlays).toEqual(before.game.roundPlays);
  expect(after.game.roundId).toBe(before.game.roundId);
  expect(after.record).toEqual(before.record);
  expect(after.game.lastPlay).toEqual(before.game.lastPlay);
  expect(after.selected).toEqual(armed.selected);        // 选中保留
  expect(after.dom.selectedCount).toBe(1);
  expect(after.dom.southHands).toBe(0);
  expect(after.dom.shake).toBe(false);
});

test('C16① 联机：同局面出牌按钮 disabled（两端 canPlay 口径差异）', async ({ page }) => {
  await openOnline(page);
  await injectOnline(page, { current: 1 });
  let s = await readOnline(page);
  expect(s.status).toBe('playing');
  expect(s.game.current).toBe(1);
  expect(s.dom.hintDisabled).toBe(true);                 // ④ 联机提示按钮门禁
  expect(s.dom.passDisabled).toBe(true);

  await clickCard(page, 0);
  s = await readOnline(page);
  expect(s.selected.length).toBe(1);
  expect(s.dom.chipBad).toBe(false);                     // 合法选牌 selBeats=true
  expect(s.dom.chipText).toBe('单张 1 张');
  expect(s.dom.playDisabled).toBe(true);                // canPlay = canPlayRules && isMyTurn

  const frozen = { selected: s.selected, current: s.game.current, roundPlays: s.game.roundPlays };
  await forceDisabledClick(page, '.gd-btn-play');
  s = await readOnline(page);
  expect(s.selected).toEqual(frozen.selected);
  expect(s.game.current).toBe(frozen.current);
  expect(s.game.roundPlays).toBe(frozen.roundPlays);
});

test('C16② 单机：轮到自己+合法选牌 → 可出、牌进出牌区、selected 清空', async ({ page }) => {
  await openAi(page);
  await injectAi(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
  let s = await readAi(page);
  expect(s.game.current).toBe(0);
  expect(s.dom.hintDisabled).toBe(false);
  expect(s.dom.playDisabled).toBe(true);                 // 未选牌时禁用

  await clickCard(page, 0);
  s = await readAi(page);
  const playedId = s.sortedHandIds[0];
  expect(s.selected).toEqual([playedId]);
  expect(s.dom.playDisabled).toBe(false);
  expect(s.dom.chipBad).toBe(false);

  await page.locator('.gd-btn-play').click();
  await expect.poll(async () => (await readAi(page)).game.current).toBe(1);
  const after = await readAi(page);
  expect(after.game.roundPlays).toEqual([{ player: 0, cards: [playedId], roundId: 0 }]);
  expect(after.game.lastPlay).toEqual({ player: 0, cards: [playedId] });
  expect(after.game.lastPlayBy).toBe(0);
  expect(after.record).toEqual([{ round: 0, player: 0, action: 'play', type: 'SINGLE' }]);
  expect(after.selected).toEqual([]);
  expect(after.dom.selectedCount).toBe(0);
  expect(after.dom.handCount).toBe(26);
  expect(after.dom.southHands).toBe(1);
  expect(after.dom.southCards).toBe(1);
  expect(after.dom.chipText).toBeNull();                 // 选中清空 → chip 消失
});

test('C16③ 单机：轮到自己但不成牌型/压不过 → disabled、保留选中、不推进', async ({ page }) => {
  await openAi(page);
  const fx = await fixture(page);
  const pair = fx.pairs.find((p: any) => p.ids.join(',') === '44,72')!;
  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  });

  // (a) 不成牌型：两张不同点数
  await clickCard(page, 0);
  await clickCard(page, 1);
  let s = await readAi(page);
  expect(s.selected).toEqual(s.sortedHandIds.slice(0, 2));
  expect(s.dom.chipText).toBe('2 张 · 不成牌型');
  expect(s.dom.chipBad).toBe(true);
  expect(s.dom.playDisabled).toBe(true);

  const frozen = await readAi(page);
  await forceDisabledClick(page, '.gd-btn-play');
  s = await readAi(page);
  expect(s.game.current).toBe(frozen.game.current);
  expect(s.game.roundPlays).toEqual(frozen.game.roundPlays);
  expect(s.record).toEqual(frozen.record);
  expect(s.selected).toEqual(frozen.selected);         // 保留选中供调整
  expect(s.dom.southHands).toBe(0);
  expect(s.dom.shake).toBe(false);                      // disabled 路径未进入 setInvalidAt 分支

  // (b) 合法牌型但压不过上家（单张 vs 对子）
  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  }, [s.sortedHandIds[0]]);
  s = await readAi(page);
  expect(s.dom.chipText).toBe('单张 1 张 · 压不过上家');
  expect(s.dom.chipBad).toBe(true);
  expect(s.dom.playDisabled).toBe(true);
  expect(s.dom.turnHint).toContain('没有牌大过上家');
});

test('C16④ 「提示」按钮 disabled={!isMyTurn} 两端不变（含菜单提示、hook enabled 门禁）', async ({ page }) => {
  await openAi(page);
  let s = await readAi(page);
  expect(s.dom.hintDisabled).toBe(true);
  expect(s.dom.menuHintDisabled).toBe(true);
  // enabled=false：即便强行派发 click 也不改 selected
  await forceDisabledClick(page, '.gd-btn-hint');
  expect((await readAi(page)).selected).toEqual([]);
  expect((await readAi(page)).cycle).toEqual({ key: '', idx: -1, beats: [] });

  await injectAi(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
  s = await readAi(page);
  expect(s.dom.hintDisabled).toBe(false);
  expect(s.dom.menuHintDisabled).toBe(false);
  await page.locator('.gd-btn-hint').click();
  await expect.poll(async () => (await readAi(page)).selected.length).toBe(1);
  expect((await readAi(page)).selected).toEqual((await fixture(page)).smallestLead);

  // 联机端同一门禁
  await openOnline(page);
  await injectOnline(page, { current: 1 });
  expect((await readOnline(page)).dom.hintDisabled).toBe(true);
  await injectOnline(page, { current: 0 }, []);
  let o = await readOnline(page);
  expect(o.dom.hintDisabled).toBe(false);
  await page.locator('.gd-btn-hint').click();
  await expect.poll(async () => (await readOnline(page)).selected.length).toBe(1);
  o = await readOnline(page);
  expect(o.selected).toEqual((await fixture(page)).smallestLead);
});

test('C16⑤ .gd-sel-chip 的 gd-sel-bad 随 selBeats 变化（单机四态 + 联机复核）', async ({ page }) => {
  await openAi(page);
  const fx = await fixture(page);
  const pair = fx.pairs.find((p: any) => p.ids.join(',') === '44,72')!;
  const beatPair = pair.beats[0];                        // [61,20] 可压
  const fx_sorted: number[] = (await readAi(page)).sortedHandIds;
  const idxOf = (id: number) => fx_sorted.indexOf(id);

  // 自由出牌 + 合法单张 → 无 bad
  await injectAi(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
  await clickCard(page, 0);
  let s = await readAi(page);
  expect(s.dom.chipText).toBe('单张 1 张');
  expect(s.dom.chipBad).toBe(false);
  expect(s.dom.playDisabled).toBe(false);

  // 两张不同点数 → 不成牌型 → bad
  await clickCard(page, 1);
  s = await readAi(page);
  expect(s.dom.chipText).toBe('2 张 · 不成牌型');
  expect(s.dom.chipBad).toBe(true);

  // 有上家对子 8 + 单张 → 压不过 → bad
  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  }, [fx_sorted[0]]);
  s = await readAi(page);
  expect(s.dom.chipText).toBe('单张 1 张 · 压不过上家');
  expect(s.dom.chipBad).toBe(true);

  // 换成可压的对子 → bad 消失
  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  }, beatPair);
  s = await readAi(page);
  expect(s.dom.chipText).toBe('对子 2 张');
  expect(s.dom.chipBad).toBe(false);
  expect(s.dom.playDisabled).toBe(false);
  expect(idxOf(beatPair[0])).toBeGreaterThanOrEqual(0);

  // 联机同口径：压不过 → bad；可压 → 无 bad
  await openOnline(page);
  await injectOnline(page, {
    current: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  }, [fx_sorted[0]]);
  let o = await readOnline(page);
  expect(o.dom.chipText).toBe('单张 1 张 · 压不过上家');
  expect(o.dom.chipBad).toBe(true);
  expect(o.dom.playDisabled).toBe(true);
  await injectOnline(page, {
    current: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  }, beatPair);
  o = await readOnline(page);
  expect(o.dom.chipText).toBe('对子 2 张');
  expect(o.dom.chipBad).toBe(false);
  expect(o.dom.playDisabled).toBe(false);
});

// ----------------------------------------------------------------------
// C9–C11：useGdHint 组件层真实点击序列
// ----------------------------------------------------------------------

test('C9 连续点击「提示」按序循环 beats[0..N-1] 并回到 beats[0]，缓存不重算', async ({ page }) => {
  await openAi(page);
  const fx = await fixture(page);
  const pair = fx.pairs.find((p: any) => p.ids.join(',') === '44,72')!;
  const beats: number[][] = pair.beats;
  expect(beats.length).toBeGreaterThanOrEqual(3);
  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: pair.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: pair.cards, roundId: 0 }], roundId: 0,
  });

  const observed: number[][] = [];
  for (let k = 0; k < beats.length + 2; k++) {
    await page.locator('.gd-btn-hint').click();
    await expect.poll(async () => (await readAi(page)).cycle.idx).toBe(k % beats.length);
    const s = await readAi(page);
    expect(s.selected.slice().sort((a: number, b: number) => a - b))
      .toEqual(beats[k % beats.length].slice().sort((a: number, b: number) => a - b));
    expect(s.cycle.key).toBe(pair.key);                // key 不变 → 复用缓存
    expect(s.cycle.beats).toEqual(beats);              // beats 未被重算/替换
    expect(s.cycle.idx).toBe(k % beats.length);
    // DOM 侧证据：选中数一致、selBeats 为真、出牌按钮启用
    expect(s.dom.selectedCount).toBe(beats[k % beats.length].length);
    expect(s.dom.chipBad).toBe(false);
    expect(s.dom.playDisabled).toBe(false);
    observed.push(s.selected);
  }
  expect(observed[0]).toEqual(observed[beats.length]);   // (idx+1) % beats.length 回环
  expect(observed[1]).toEqual(observed[beats.length + 1]);
});

test('C10 key 失效重置：同 lastPlayBy 换牌面 → idx 归零并重算 beats；自由出牌往返后重建', async ({ page }) => {
  await openAi(page);
  const fx = await fixture(page);
  const pA = fx.pairs.find((p: any) => p.ids.join(',') === '44,72')!;      // 5 个候选
  const pB = fx.pairs.find((p: any) => p.ids.join(',') === '66,79')!;      // 2 个候选，lastPlayBy 同为 3
  expect(pA.key).not.toBe(pB.key);

  const withLastPlay = (p: any) => ({
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: p.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: p.cards, roundId: 0 }], roundId: 0,
  });

  await injectAi(page, withLastPlay(pA));
  await page.locator('.gd-btn-hint').click();
  await page.locator('.gd-btn-hint').click();
  let s = await readAi(page);
  expect(s.cycle).toEqual({ key: pA.key, idx: 1, beats: pA.beats });
  expect(s.selected).toEqual(pA.beats[1]);

  // ③ 同一 lastPlayBy、cards id 序列变化 → key 失效
  await injectAi(page, withLastPlay(pB));
  await page.locator('.gd-btn-hint').click();
  s = await readAi(page);
  expect(s.cycle.key).toBe(pB.key);
  expect(s.cycle.idx).toBe(0);                          // hintIdxRef 重置后 (idx+1)%len
  expect(s.cycle.beats).toEqual(pB.beats);             // 按新上家牌重算
  expect(s.selected).toEqual(pB.beats[0]);
  // ② key 不变 → 复用缓存、idx 继续递增
  await page.locator('.gd-btn-hint').click();
  s = await readAi(page);
  expect(s.cycle.key).toBe(pB.key);
  expect(s.cycle.idx).toBe(1);
  expect(s.cycle.beats).toEqual(pB.beats);
  expect(s.selected).toEqual(pB.beats[1]);

  // ④ 有上家 → 自由出牌 → 再回有上家，key 正确重建
  await injectAi(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
  await page.locator('.gd-btn-hint').click();
  s = await readAi(page);
  expect(s.selected).toEqual(fx.smallestLead);
  expect(s.cycle).toEqual({ key: pB.key, idx: 1, beats: pB.beats });  // 自由出牌不占循环
  await injectAi(page, withLastPlay(pA));
  await page.locator('.gd-btn-hint').click();
  s = await readAi(page);
  expect(s.cycle).toEqual({ key: pA.key, idx: 0, beats: pA.beats });
  expect(s.selected).toEqual(pA.beats[0]);
});

test('C11 自由出牌最小单张分支：恰好 1 张、cardVal 最小、不占循环 idx', async ({ page }) => {
  await openAi(page);
  const fx = await fixture(page);
  await injectAi(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
  expect(fx.smallestLead.length).toBe(1);
  expect(fx.hand).toContain(fx.smallestLead[0]);

  for (let k = 0; k < 3; k++) {
    await page.locator('.gd-btn-hint').click();
    const s = await readAi(page);
    expect(s.selected).toEqual(fx.smallestLead);      // 每次都给同一张最小单张
    expect(s.dom.selectedCount).toBe(1);
    expect(s.cycle).toEqual({ key: '', idx: -1, beats: [] });  // 不触发 allBeats、不占 idx
    expect(s.dom.chipText).toBe('单张 1 张');
    expect(s.dom.chipBad).toBe(false);
    expect(s.dom.playDisabled).toBe(false);
  }

  // 有上家时才走 C9/C10 循环（同一按钮，cycle 开始生效）
  const p = fx.pairs.find((x: any) => x.ids.join(',') === '44,72')!;
  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: p.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: p.cards, roundId: 0 }], roundId: 0,
  });
  await page.locator('.gd-btn-hint').click();
  const s = await readAi(page);
  expect(s.selected).toEqual(p.beats[0]);
  expect(s.cycle.key).toBe(p.key);
  expect(s.cycle.idx).toBe(0);
  expect(s.cycle.beats).toEqual(p.beats);
});
