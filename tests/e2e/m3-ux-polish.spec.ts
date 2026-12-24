/**
 * M3 UX 15 项优化（U1–U8 + M1–M7）· 新增独立回归套件
 *
 * 运行：npx playwright test tests/e2e/m3-ux-polish.spec.ts --reporter=line --workers=1
 * 前置：dev server 常驻 127.0.0.1:3000；本文件不放 tests/guandan/（会被 Vitest 误收集）。
 *
 * 依据：docs/restructure/qa/m3-ux-polish-plan.md §2 / §2B / §5.2。
 * 纪律：
 *  - 只追加本文件，不改任何既有 spec / 源码 / 配置 / 门控文档；
 *  - 无 retries / test.skip / test.fixme，不放宽既有断言；
 *  - 全部状态读取/注入走 DEV 门控的 __GD_TEST_HOOKS__.local/online.getDebug()/inject()，
 *    不使用 React Fiber 硬编码 hook 序号；DOM 交互均为真实点击与可见性断言；
 *  - UA / viewport / hasTouch 均为 Playwright 模拟，不等于 iOS/Android 真机；
 *    M1 几何校验为 Playwright 注入近似，非真机 PASS。
 */

import { test, expect, type Page, type Browser } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:3000' });

// ----------------------------------------------------------------------
// D-QA-10：全局 pageerror 护栏（仅对本 spec 生效，避免影响既有 spec 的
// 非致命预期异常）。每个 fixture page 自动收集未捕获异常并在 teardown 断言为空；
// 自建 browser.newContext() 的页面用 attachErrorGuard() 显式挂同样的护栏。
// ----------------------------------------------------------------------
const pageErrors = new WeakMap<Page, string[]>();
function attachErrorGuard(page: Page): void {
  const errs: string[] = [];
  pageErrors.set(page, errs);
  page.on('pageerror', (e) => errs.push(e.message));
}
test.beforeEach(async ({ page }) => {
  attachErrorGuard(page);
});
test.afterEach(async ({ page }) => {
  expect(pageErrors.get(page) ?? [], '页面不应产生未捕获异常（pageerror）').toEqual([]);
});

const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const NAMES = ['你', '对手A', '队友', '对手B'];
const RNG = 0.3;

/** 固定随机源 + AI 思考定时器门控（仅控制时钟/随机源，不改产品逻辑）
 *  page.addInitScript 只序列化 1 个 arg：必须把 tickMs/freezeTick 打包成单一对象，
 *  否则第二个之后的参数会被静默丢弃（freezeTick 恒 false，CI 倒计时竞态复发）。
 *  freezeTick=true 时冻结 1000ms 周期定时器（如联机 15s 倒计时），由 __gd.startTicks() 显式放行。 */
type InitArg = number | { tickMs: number; freezeTick?: boolean };
const INIT = (arg: InitArg) => {
  const tickMs = typeof arg === 'number' ? arg : arg.tickMs;
  const freezeTick = typeof arg === 'number' ? false : !!arg.freezeTick;
  const pending = new Map<number, { fn: (...a: any[]) => void; args: any[] }>();
  let seq = 900000;
  let tickSeq = 800000;
  const tickQueue: Array<{ id: number; fn: any; ms: number; args: any[] }> = [];
  const tickRealIds = new Map<number, number>();
  const origSet = window.setTimeout.bind(window);
  const origClear = window.clearTimeout.bind(window);
  const origInterval = window.setInterval.bind(window);
  const origClearInterval = window.clearInterval.bind(window);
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
  window.setInterval = ((fn: any, ms?: number, ...args: any[]) => {
    if (ms === 1000) {
      if (freezeTick) {
        const id = tickSeq++;
        tickQueue.push({ id, fn, ms: tickMs, args });
        return id;
      }
      return origInterval(fn, tickMs, ...args);
    }
    return origInterval(fn, ms as any, ...args);
  }) as any;
  window.clearInterval = ((id: any) => {
    if (id != null && tickRealIds.has(Number(id))) {
      origClearInterval(tickRealIds.get(Number(id)));
      tickRealIds.delete(Number(id));
    }
    // 放行前被 effect 清理的倒计时：从冻结队列剔除，避免 startTicks 复活陈旧 interval
    const qi = tickQueue.findIndex((t) => t.id === Number(id));
    if (qi >= 0) tickQueue.splice(qi, 1);
    origClearInterval(id);
  }) as any;
  (window as any).__gd = {
    pending: () => pending.size,
    pendingTicks: () => tickQueue.length,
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
    startTicks: () => {
      while (tickQueue.length) {
        const t = tickQueue.shift()!;
        const real = origInterval(t.fn, t.ms, ...t.args);
        tickRealIds.set(t.id, real);
      }
      return true;
    },
  };
  Math.random = () => 0.3;
};

async function quiet(page: Page) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function openAi(page: Page) {
  await page.addInitScript(INIT, 777777);
  await page.goto('/?popup=gd-ai', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(27, { timeout: 20_000 });
  await page.waitForTimeout(1300);
  await expect(page.locator('.gd-hand.gd-dealing')).toHaveCount(0);
}

async function openOnline(page: Page) {
  await page.addInitScript(INIT, 777777);
  await page.goto('/?popup=gd-online', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd-online-card')).toBeVisible({ timeout: 20_000 });
}

async function injectAi(page: Page, patch: Record<string, any> = {}, selected: number[] = []) {
  await page.evaluate(({ patch, selected, names, rng }) => {
    const api = (window as any).__GD_TEST_HOOKS__?.local;
    if (!api?.inject) throw new Error('DEV 测试钩子 local.inject 未安装');
    api.inject({ patch, selected, names, rng });
  }, { patch, selected, names: NAMES, rng: RNG });
  await page.waitForTimeout(120);
}

async function injectOnline(page: Page, patch: Record<string, any> = {}, selected: number[] = []) {
  await page.evaluate(({ patch, selected, names, rng }) => {
    const api = (window as any).__GD_TEST_HOOKS__?.online;
    if (!api?.inject) throw new Error('DEV 测试钩子 online.inject 未安装');
    api.inject({ patch, selected, names, rng });
  }, { patch, selected, names: ['房主', '', '', ''], rng: RNG });
  // 联机手牌变多会触发 1s 发牌动画，期间 toggleCard 被 dealing 守卫拦截；等其结束
  await expect(page.locator('.gd-hand.gd-dealing')).toHaveCount(0, { timeout: 5000 });
  await page.waitForTimeout(150);
}

/** 用产品引擎纯函数计算「有可压牌的对子」与「全场无可压牌的王炸」两组 lastPlay 局面 */
async function computeFixtures(page: Page) {
  return page.evaluate(async ({ names, rng }) => {
    const room = await import('/src/engine/guandan/room.ts');
    const core = await import('/src/engine/guandan/core.ts');
    const sel = await import('/src/engine/guandan/selection.ts');
    const st = room.gdNewGame(2, names, 1, 0, null, () => rng);
    const byRank: Record<number, any[]> = {};
    for (const c of st.hands[3]) if (c.k === undefined) (byRank[c.r] ??= []).push(c);
    // U1 用对子：任意单张与其牌型不同，必为非法牌，便于稳定断言「选中非法牌」分支
    const pairs: { cards: any[]; beats: number[][] }[] = [];
    for (const group of Object.values(byRank)) {
      if (group.length < 2) continue;
      const cards = group.slice(0, 2);
      const info = core.analyzePlay(cards, st.level);
      if (info) pairs.push({ cards, beats: sel.hintBeatIds(st.hands[0], info, st.level) });
    }
    const beatable = pairs.find((c) => c.beats.length > 0);
    // U6 用四张王组成的王炸（analyzePlay=ROCKET，allBeats 恒空）
    const jokers = st.hands.flat().filter((c: any) => c.k !== undefined).slice(0, 4);
    const rocketInfo = core.analyzePlay(jokers, st.level);
    const unbeatable = rocketInfo?.type === 'ROCKET'
      && sel.hintBeatIds(st.hands[0], rocketInfo, st.level).length === 0 ? jokers : null;
    return {
      beatable: beatable ? { cards: beatable.cards, ids: beatable.cards.map((c: any) => c.id) } : null,
      unbeatable: unbeatable ? { cards: unbeatable, ids: unbeatable.map((c: any) => c.id) } : null,
    };
  }, { names: NAMES, rng: RNG });
}

async function enterModuleViaSiteNav(page: Page, typeBtn: string, cardSelector: string) {
  await page.goto('/');
  await expect(page.locator('.app-home')).toBeVisible();
  await page.locator('.game-type-btn', { hasText: typeBtn }).click();
  await page.locator(cardSelector).click();
}

async function enterGuandanViaSiteNav(page: Page, tabLabel: string) {
  await enterModuleViaSiteNav(page, '牌类游戏', '.game-card-guandan');
  await page.locator('.nav-tab', { hasText: tabLabel }).click();
  await expect(page.locator('.gd-table')).toBeVisible();
}

// ----------------------------------------------------------------------
// U1 · 空选跟牌不误报「没有牌大过上家」（双端）
// ----------------------------------------------------------------------

test('U1① 单机：轮到自己 + 有上家 + 有可压牌 + 空选时不误报；选中非法牌仍提示「没有牌大过上家」', async ({ page }) => {
  await quiet(page);
  await openAi(page);
  const fx = await computeFixtures(page);
  expect(fx.beatable).not.toBeNull();
  const lastPlay = { player: 3, cards: fx.beatable!.cards };

  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: fx.beatable!.cards, roundId: 0 }], roundId: 0,
  }, []);

  const hint = page.locator('.gd-turn-hint');
  await expect(hint).toContainText('轮到你出牌');
  await expect(hint).not.toContainText('没有牌大过上家');
  await expect(page.locator('.gd-hand .gd-card.gd-selected')).toHaveCount(0);

  // 选中单张（与上家对子牌型不同 → 非法）：保留原「没有牌大过上家」子串 + U7 短原因
  await page.locator('.gd-hand .gd-card').first().click();
  await expect(hint).toContainText('没有牌大过上家');
  await expect(hint).toContainText('需同牌型同张数且点数更大');
  await expect(page.locator('.gd-btn-play')).toBeDisabled();
});

test('U1② 联机：轮到自己 + 有上家 + 有可压牌 + 空选时不误报；选中非法牌仍提示「没有牌大过上家」', async ({ page }) => {
  await quiet(page);
  await openOnline(page);
  const fx = await computeFixtures(page);
  expect(fx.beatable).not.toBeNull();
  const lastPlay = { player: 3, cards: fx.beatable!.cards };

  await injectOnline(page, {
    current: 0, turnStart: 0,
    lastPlay, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: fx.beatable!.cards, roundId: 0 }], roundId: 0,
  }, []);

  const hint = page.locator('.gd-turn-hint');
  await expect(hint).toContainText('轮到你（房主）出牌');
  await expect(hint).not.toContainText('没有牌大过上家');
  await expect(page.locator('.gd-hand .gd-card.gd-selected')).toHaveCount(0);

  await page.locator('.gd-hand .gd-card').first().click();
  await expect(hint).toContainText('没有牌大过上家');
  await expect(hint).toContainText('需同牌型同张数且点数更大');
  await expect(page.locator('.gd-btn-play')).toBeDisabled();
});

// ----------------------------------------------------------------------
// U6 · 「提示」无可压牌时补反馈（双端）
// ----------------------------------------------------------------------

test('U6① 单机：无可压牌时点「提示」出现短提示且选中牌数不变', async ({ page }) => {
  await quiet(page);
  await openAi(page);
  const fx = await computeFixtures(page);
  expect(fx.unbeatable).not.toBeNull();
  const lastPlay = { player: 3, cards: fx.unbeatable!.cards };

  await injectAi(page, {
    current: 0, turnStart: 0,
    lastPlay, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: fx.unbeatable!.cards, roundId: 0 }], roundId: 0,
  }, []);

  await expect(page.locator('.gd-btn-hint')).toBeEnabled();
  await page.locator('.gd-btn-hint').click();
  await expect(page.locator('.gd-hint-msg')).toBeVisible();
  await expect(page.locator('.gd-hint-msg')).toHaveText('没有可压的牌，可点"不出"');
  await expect(page.locator('.gd-hand .gd-card.gd-selected')).toHaveCount(0);
  await expect(page.locator('.gd-turn-hint')).toContainText('没有牌大过上家');
});

test('U6② 联机：无可压牌时点「提示」出现 notice 且选中牌数不变', async ({ page }) => {
  await quiet(page);
  await openOnline(page);
  const fx = await computeFixtures(page);
  expect(fx.unbeatable).not.toBeNull();
  const lastPlay = { player: 3, cards: fx.unbeatable!.cards };

  await injectOnline(page, {
    current: 0, turnStart: 0,
    lastPlay, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: fx.unbeatable!.cards, roundId: 0 }], roundId: 0,
  }, []);

  await expect(page.locator('.gd-btn-hint')).toBeEnabled();
  await page.locator('.gd-btn-hint').click();
  await expect(page.locator('.gd-online-notice')).toBeVisible({ timeout: 3000 });
  await expect(page.locator('.gd-online-notice')).toContainText('没有可压的牌，可点"不出"');
  await expect(page.locator('.gd-hand .gd-card.gd-selected')).toHaveCount(0);
});

// ----------------------------------------------------------------------
// U7 · 局内规则速查弹层（✕ / 遮罩关闭，牌局不中断）
// ----------------------------------------------------------------------

test('U7 菜单「📖 规则速查」打开 .gd-rules-overlay，✕ 与遮罩均可关闭且牌局保持', async ({ page }) => {
  await quiet(page);
  await openAi(page);
  const handCount = await page.locator('.gd-hand .gd-card').count();

  await page.locator('.gd-top-handle').click();
  await expect(page.locator('.gd-menu-panel.open')).toBeVisible();
  await page.locator('.gd-menu-btn', { hasText: '规则速查' }).click();
  await expect(page.locator('.gd-rules-overlay')).toBeVisible();
  await expect(page.locator('.gd-rules-card h2')).toContainText('掼蛋规则速查');
  await expect(page.locator('.gd-rules-sec')).toHaveCount(4);

  await page.locator('.gd-rules-close').click();
  await expect(page.locator('.gd-rules-overlay')).toHaveCount(0);

  // 再次打开并点遮罩边缘关闭
  await page.locator('.gd-top-handle').click();
  await page.locator('.gd-menu-btn', { hasText: '规则速查' }).click();
  await expect(page.locator('.gd-rules-overlay')).toBeVisible();
  await page.locator('.gd-rules-overlay').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('.gd-rules-overlay')).toHaveCount(0);

  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible();
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(handCount);
});

// ----------------------------------------------------------------------
// M2 · 窄屏首页「棋类 / 牌类」入口不溢出
// ----------------------------------------------------------------------

test('M2 375×667 首页两个 .game-type-btn 均在视口内、无横向滚动且可进入掼蛋入口', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    viewport: { width: 375, height: 667 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await page.goto('/');
  await expect(page.locator('.app-home')).toBeVisible();

  const btns = page.locator('.game-type-btn');
  await expect(btns).toHaveCount(2);
  const boxes = [await btns.nth(0).boundingBox(), await btns.nth(1).boundingBox()];
  for (const box of boxes) {
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(375);
    // 跨平台稳健口径：Linux 字体度量下按钮实测 92.6px、macOS 100+px；
    // 以「占视口 ≥22%（82.5px）+ 两按钮等宽」保留两栏入口尺寸语义，不依赖具体字体宽度
    expect(box!.width).toBeGreaterThan(375 * 0.22);
  }
  expect(Math.abs(boxes[0]!.width - boxes[1]!.width)).toBeLessThanOrEqual(4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await btns.filter({ hasText: '牌类游戏' }).click();
  await expect(page.locator('.game-card-guandan')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('.game-card-guandan').click();
  await expect(page.locator('.nav-tab')).not.toHaveCount(0);
  await page.locator('.nav-tab', { hasText: '人机对战' }).click();
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible();
  await context.close();
});

// ----------------------------------------------------------------------
// M3 · iOS Safari UA 网页态下引导条不遮挡 ☰ / 🏠（真实 z-index 81）
// ----------------------------------------------------------------------

test('M3 引导条可见期间 .gd-top-handle 与 .gd-home-back 不被遮挡（真实层级 z-index 81）', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await enterGuandanViaSiteNav(page, '人机对战');

  const guide = page.locator('.gd-standalone-guide');
  await expect(guide).toBeVisible();
  expect(await guide.evaluate((el) => getComputedStyle(el).zIndex)).toBe('81');

  const gr = (await guide.boundingBox())!;
  for (const sel of ['.gd-top-handle', '.gd-home-back']) {
    const el = page.locator(sel);
    await expect(el).toBeVisible();
    const r = (await el.boundingBox())!;
    // 引导条下移至顶部 HUD 之下：与 ☰ / 🏠 的矩形无重叠
    expect(r.y + r.height).toBeLessThanOrEqual(gr.y + 1);
    const hit = await page.evaluate(({ x, y, sel }) => {
      const target = document.querySelector(sel)!;
      const top = document.elementFromPoint(x, y);
      return top === target || target.contains(top);
    }, { x: r.x + r.width / 2, y: r.y + r.height / 2, sel });
    expect(hit).toBe(true);
  }

  await page.locator('.gd-top-handle').click();
  await expect(page.locator('.gd-menu-panel.open')).toBeVisible();
  await page.locator('.gd-home-back').click();
  await expect(page.locator('.app-home')).toBeVisible();
  await context.close();
});

// ----------------------------------------------------------------------
// M4 · header ⛶ 沉浸降级（不支持 / 被拒均保留 header 与 nav）
// ----------------------------------------------------------------------

test('M4① iOS Safari UA 且 requestFullscreen 不可用时点 header ⛶，.app-header/.app-nav 仍可见', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined, configurable: true });
    Object.defineProperty(Element.prototype, 'webkitRequestFullscreen', { value: undefined, configurable: true });
  });
  const page = await context.newPage();
  await quiet(page);
  await enterModuleViaSiteNav(page, '棋类游戏', '.game-card-chess');
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.locator('.app-nav')).toBeVisible();
  await expect(page.locator('.fullscreen-btn')).toHaveAttribute('title', '当前浏览器不支持全屏');
  await page.locator('.fullscreen-btn').click();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.locator('.app-nav')).toBeVisible();
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(false);
  await context.close();
});

test('M4② iOS Safari UA 且 requestFullscreen 被拒时点 header ⛶，.app-header/.app-nav 仍可见', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await context.addInitScript(() => {
    Object.defineProperty(Element.prototype, 'requestFullscreen', {
      value: () => Promise.reject(new Error('denied')), configurable: true,
    });
  });
  const page = await context.newPage();
  await quiet(page);
  await enterModuleViaSiteNav(page, '棋类游戏', '.game-card-chess');
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.locator('.app-nav')).toBeVisible();
  await page.locator('.fullscreen-btn').click();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.locator('.app-nav')).toBeVisible();
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(false);
  await context.close();
});

// ----------------------------------------------------------------------
// M6 · .gd-exit-notice 关闭按钮热区 ≥44×44 且点击消失
// ----------------------------------------------------------------------

test('M6 standalone 退出落首页后 .gd-exit-notice 关闭按钮热区 ≥44×44，点击后提示条消失', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await page.goto('/');
  await page.evaluate(() => sessionStorage.setItem('gd-exit-notice', '1'));
  await page.reload();
  const notice = page.locator('.gd-exit-notice');
  await expect(notice).toBeVisible();
  const close = notice.locator('button[aria-label="关闭提示"]');
  const box = (await close.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(notice).toHaveCount(0);
  await context.close();
});

// ----------------------------------------------------------------------
// M7 · 皮肤弹窗 Esc 关闭、触摸热区 ≥44px、.nav-tab aria-current
// ----------------------------------------------------------------------

test('M7① 皮肤弹窗支持 Escape 关闭且具备 dialog 语义', async ({ page }) => {
  await quiet(page);
  await page.goto('/');
  await page.locator('.skin-toggle').click();
  await expect(page.locator('.skin-modal-mask')).toBeVisible();
  await expect(page.locator('.skin-modal[role="dialog"][aria-modal="true"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.skin-modal-mask')).toHaveCount(0);
});

test('M7② 触摸设备模拟下 header .skin-toggle / .home-back-btn 热区 ≥44px 且 .nav-tab 带 aria-current', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await enterModuleViaSiteNav(page, '棋类游戏', '.game-card-chess');
  await expect(page.locator('.app-header')).toBeVisible();
  for (const sel of ['.app-header .skin-toggle', '.app-header .home-back-btn']) {
    const box = (await page.locator(sel).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
  }
  const active = page.locator('.nav-tab.active');
  await expect(active).toHaveAttribute('aria-current', 'page');
  const inactive = page.locator('.nav-tab:not(.active)');
  expect(await inactive.count()).toBeGreaterThan(0);
  for (let i = 0; i < await inactive.count(); i++) {
    await expect(inactive.nth(i)).not.toHaveAttribute('aria-current');
  }
  await context.close();
});

// ----------------------------------------------------------------------
// M1 · 几何近似校验（Playwright 注入近似，非真机 PASS）
// ----------------------------------------------------------------------

test('M1 [Playwright 注入近似，非真机 PASS] .gd-home-back 与 .gd-top-handle 顶边对齐且 z-index 低于 .gd-menu-panel', async ({ page }) => {
  await quiet(page);
  await openAi(page);
  const home = page.locator('.gd3-stage.gd-table > .gd-home-back');
  const handle = page.locator('.gd3-stage .gd-top-handle');
  const menu = page.locator('.gd3-stage .gd-menu-panel');
  await expect(home).toBeVisible();
  await expect(handle).toBeVisible();

  const zHome = Number(await home.evaluate((el) => getComputedStyle(el).zIndex));
  const zHandle = Number(await handle.evaluate((el) => getComputedStyle(el).zIndex));
  const zMenu = Number(await menu.evaluate((el) => getComputedStyle(el).zIndex));
  expect(zHome).toBe(44);
  expect(zHandle).toBe(45);
  expect(zMenu).toBe(46);
  expect(zHome).toBeLessThan(zMenu);

  // Playwright 无法原生提供 env(safe-area-inset-top)=47px，注入等价 top 值做几何近似
  await page.addStyleTag({
    content: `
      .gd3-stage.gd-table > .gd-home-back { top: calc(10px + 47px) !important; }
      .gd3-stage .gd-top-handle { top: calc(10px + 47px) !important; }
    `,
  });
  // .gd-home-back 的 top 有过渡动画，等注入值收敛后再测几何
  await expect.poll(async () => home.evaluate((el) => parseFloat(getComputedStyle(el).top)), { timeout: 3000 })
    .toBeCloseTo(57, 0);
  const hr = (await home.boundingBox())!;
  const tr = (await handle.boundingBox())!;
  expect(Math.abs(hr.y - tr.y)).toBeLessThanOrEqual(1);
});

// ======================================================================
// 第一批优化追加用例（D-QA-04 / D-QA-10）：
// U7 弹层几何、U2/U3 音效震动、U4 超时说明、U5 notice 自动清除、
// U8 房间号回车、M7 标题键盘激活、E1 引导 9s 收起与主动唤起。
// 既有 13 条断言完全保留；无 test.skip / test.fixme / retries。
// ======================================================================

/** 音频与震动计数桩：记录合成器起振频率与 navigator.vibrate 参数 */
const AUDIO_STUB = () => {
  const rec = { tones: [] as { type: string; freq: number }[], vibrates: [] as unknown[] };
  (window as any).__gdAudio = rec;
  const gain = () => ({
    gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
    connect() {},
  });
  class FakeAudioContext {
    state = 'running';
    currentTime = 0;
    sampleRate = 44100;
    destination = {};
    createGain() { return gain(); }
    createOscillator() {
      const osc: any = {
        type: 'sine',
        frequency: {
          setValueAtTime(f: number) { rec.tones.push({ type: osc.type, freq: f }); },
          exponentialRampToValueAtTime() {},
        },
        connect() {},
        start() {},
        stop() {},
      };
      return osc;
    }
    createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return { buffer: null, connect() {}, start() {}, stop() {} }; }
    createBiquadFilter() { return { type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {} }; }
    resume() { return Promise.resolve(); }
  }
  (window as any).AudioContext = FakeAudioContext;
  (window as any).webkitAudioContext = FakeAudioContext;
  Object.defineProperty(navigator, 'vibrate', {
    configurable: true,
    value: (p: unknown) => { rec.vibrates.push(p); return true; },
  });
};

/** 从确定性牌堆取四张王组成 ROCKET（analyzePlay=ROCKET，触发 U2 音画/震动分支） */
async function computeRocket(page: Page) {
  return page.evaluate(async ({ names, rng }) => {
    const room = await import('/src/engine/guandan/room.ts');
    const core = await import('/src/engine/guandan/core.ts');
    const st = room.gdNewGame(2, names, 1, 0, null, () => rng);
    const jokers = st.hands.flat().filter((c: any) => c.k !== undefined).slice(0, 4);
    const info = core.analyzePlay(jokers, st.level);
    if (info?.type !== 'ROCKET') throw new Error('无法构造 ROCKET 夹具');
    return { cards: jokers, ids: jokers.map((c: any) => c.id) };
  }, { names: NAMES, rng: RNG });
}

const audioState = (page: Page) => page.evaluate(() => (window as any).__gdAudio);

/** 打开规则速查弹层并验证卡片完整位于视口内、顶层命中卡片；关闭后操作区/手牌可点 */
async function assertRulesOverlayViewport(page: Page, width: number, height: number, handCount: number) {
  await expect(page.locator('.gd-rules-overlay')).toBeVisible();
  // 舞台横向溢出已由 src/styles/guandan-stage.css:24 的 overflow:clip !important 根治，
  // 不归一化 scrollLeft，直接校验弹层真实几何。
  const card = page.locator('.gd-rules-card');
  const b = (await card.boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
  expect(b.y + b.height).toBeLessThanOrEqual(height + 1);
  expect(b.width).toBeGreaterThan(200);
  expect(b.height).toBeGreaterThan(100);
  const hit = await page.evaluate(() => {
    const c = document.querySelector('.gd-rules-card')!;
    const r = c.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(30, r.height / 2));
    return !!top && (top === c || c.contains(top));
  });
  expect(hit).toBe(true);

  await page.locator('.gd-rules-close').click();
  await expect(page.locator('.gd-rules-overlay')).toHaveCount(0);
  const playBtn = page.locator('.gd-actions .gd-btn-play');
  await expect(playBtn).toBeVisible();
  expect(await page.evaluate(() => {
    const el = document.querySelector('.gd-actions .gd-btn-play')!;
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === el || el.contains(top));
  })).toBe(true);
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(handCount);
}

test('U7② 单机：320×568 与 390×844 下规则卡片完整在视口内、关闭后操作区无残留遮挡', async ({ browser }: { browser: Browser }) => {
  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', viewport: vp });
    const page = await context.newPage();
    attachErrorGuard(page);
    await quiet(page);
    await openAi(page);
    const handCount = await page.locator('.gd-hand .gd-card').count();
    await page.locator('.gd-top-handle').click();
    await page.locator('.gd-menu-btn', { hasText: '规则速查' }).click();
    await assertRulesOverlayViewport(page, vp.width, vp.height, handCount);
    expect(pageErrors.get(page) ?? []).toEqual([]);
    await context.close();
  }
});

test('U7③ 联机：320×568 与 390×844 下规则卡片完整在视口内、关闭后操作区无残留遮挡', async ({ browser }: { browser: Browser }) => {
  for (const vp of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', viewport: vp });
    const page = await context.newPage();
    attachErrorGuard(page);
    await quiet(page);
    await openOnline(page);
    await injectOnline(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
    const handCount = await page.locator('.gd-hand .gd-card').count();
    await page.locator('.gd-top-handle').click();
    await page.locator('.gd-menu-btn', { hasText: '规则速查' }).click();
    await assertRulesOverlayViewport(page, vp.width, vp.height, handCount);
    expect(pageErrors.get(page) ?? []).toEqual([]);
    await context.close();
  }
});

test('U2① 音效/震动开启：王炸触发 bomb 音效（sawtooth 150Hz）与长震动', async ({ page }) => {
  await quiet(page);
  await page.addInitScript(AUDIO_STUB);
  await openAi(page);
  await page.evaluate(() => { (window as any).__gdAudio.tones.length = 0; (window as any).__gdAudio.vibrates.length = 0; });
  const rocket = await computeRocket(page);
  await injectAi(page, {
    current: 0, turnStart: 0, phase: 'playing',
    lastPlay: { player: 3, cards: rocket.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: rocket.cards, roundId: 0 }], roundId: 0,
  });
  const s = await audioState(page);
  expect(s.tones.some((t: any) => t.type === 'sawtooth' && t.freq === 150)).toBe(true);
  expect(s.vibrates).toContainEqual([40, 30, 60, 30, 80]);
});

test('U2② 音效/震动关闭：王炸分支不产生起振与震动', async ({ page }) => {
  await quiet(page);
  await page.addInitScript(() => {
    localStorage.setItem('gd_sfx', '0');
    localStorage.setItem('gd_vibrate', '0');
  });
  await page.addInitScript(AUDIO_STUB);
  await openAi(page);
  await page.evaluate(() => { (window as any).__gdAudio.tones.length = 0; (window as any).__gdAudio.vibrates.length = 0; });
  const rocket = await computeRocket(page);
  await injectAi(page, {
    current: 0, turnStart: 0, phase: 'playing',
    lastPlay: { player: 3, cards: rocket.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: rocket.cards, roundId: 0 }], roundId: 0,
  });
  const s = await audioState(page);
  expect(s.tones).toEqual([]);
  expect(s.vibrates).toEqual([]);
});

test('U3 轮到我边沿触发 turn 音效（660Hz sine），音效关闭时静默', async ({ browser }: { browser: Browser }) => {
  for (const sfx of ['1', '0']) {
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3000' });
    const page = await context.newPage();
    attachErrorGuard(page);
    await quiet(page);
    await page.addInitScript((v: string) => localStorage.setItem('gd_sfx', v), sfx);
    await page.addInitScript(AUDIO_STUB);
    await openAi(page);
    await page.evaluate(() => { (window as any).__gdAudio.tones.length = 0; });
    await injectAi(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
    const s = await audioState(page);
    const hasTurn = s.tones.some((t: any) => t.type === 'sine' && t.freq === 660);
    expect(hasTurn).toBe(sfx === '1');
    expect(pageErrors.get(page) ?? []).toEqual([]);
    await context.close();
  }
});

test('U4 联机 15s 超时自动出最小牌并给出「⏱ 超时，已自动出最小牌」说明', async ({ page }) => {
  await quiet(page);
  // 冻结 1000ms 周期定时器，先稳定完成注入与 27 张手牌前置断言，再显式放行
  // 100ms 加速倒计时（15 步约 1.5s），消除 CI 上发牌动画耗时导致超时提前触发的竞态
  await page.addInitScript(INIT, { tickMs: 100, freezeTick: true });
  await page.goto('/?popup=gd-online', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.gd-online-card')).toBeVisible({ timeout: 20_000 });
  await injectOnline(page, { current: 0, turnStart: 0, lastPlay: null, lastPlayBy: -1, roundPlays: [], roundId: 0 });
  // 显式证明冻结开关生效（防止 addInitScript 多参数被静默丢弃导致 freezeTick 恒 false）
  expect(await page.evaluate(() => (window as any).__gd.pendingTicks())).toBeGreaterThan(0);
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(27);
  await page.evaluate(() => (window as any).__gd.startTicks());
  await expect(page.locator('.gd-online-notice')).toBeVisible({ timeout: 4000 });
  await expect(page.locator('.gd-online-notice')).toContainText('⏱ 超时，已自动出最小牌');
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(26);
});

test('U5 联机普通 notice 3.5s 后自动清除', async ({ page }) => {
  await quiet(page);
  await openOnline(page);
  const fx = await computeFixtures(page);
  expect(fx.unbeatable).not.toBeNull();
  await injectOnline(page, {
    current: 0, turnStart: 0,
    lastPlay: { player: 3, cards: fx.unbeatable!.cards }, lastPlayBy: 3,
    roundPlays: [{ player: 3, cards: fx.unbeatable!.cards, roundId: 0 }], roundId: 0,
  }, []);
  await page.locator('.gd-btn-hint').click();
  await expect(page.locator('.gd-online-notice')).toContainText('没有可压的牌，可点"不出"', { timeout: 3000 });
  await expect(page.locator('.gd-online-notice')).toHaveCount(0, { timeout: 6000 });
});

test('U8 联机房间号：不足 4 位按 Enter 不提交，满 6 位按 Enter 进入 connecting', async ({ page }) => {
  await quiet(page);
  // 挂起 WebSocket，使 joinRoom 稳定停在 connecting 态，避免服务器响应快慢造成用例抖动
  await page.addInitScript(() => {
    (window as any).WebSocket = class {
      readyState = 0;
      onopen: any = null;
      onerror: any = null;
      onmessage: any = null;
      onclose: any = null;
      send() {}
      close() {}
    };
  });
  await openOnline(page);
  const input = page.locator('input[aria-label="房间号"]');
  const joinBtn = page.locator('.gd-online-join button');
  await expect(input).toHaveAttribute('placeholder', '6 位房间号（兼容旧 7 位）');
  await input.fill('ABC');
  await expect(joinBtn).toBeDisabled();
  await input.press('Enter');
  await expect(input).toHaveValue('ABC');
  await expect(joinBtn).toBeDisabled();
  await expect(page.locator('.gd-online-btns button')).toHaveText('创建房间');
  await input.fill('ABCDEF');
  await expect(joinBtn).toBeEnabled();
  await input.press('Enter');
  await expect(page.locator('.gd-online-btns button')).toHaveText('创建中…');
  await expect(joinBtn).toBeDisabled();
  await expect.poll(() => page.evaluate(() => (window as any).__GD_TEST_HOOKS__?.online?.getDebug?.().status)).toBe('connecting');
});

test('M7③ 标题 h1 支持键盘 Enter 激活返回首页', async ({ page }) => {
  await quiet(page);
  await enterModuleViaSiteNav(page, '棋类游戏', '.game-card-chess');
  const title = page.locator('.app-title');
  await expect(title).toHaveAttribute('role', 'button');
  await expect(title).toHaveAttribute('tabindex', '0');
  await title.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.app-home')).toBeVisible();
});

test('E1 补充：引导条 9s 自动收起；菜单「📱 全屏游玩」可主动唤起且展开步骤', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  attachErrorGuard(page);
  await quiet(page);
  await enterGuandanViaSiteNav(page, '人机对战');
  const guide = page.locator('.gd-standalone-guide');
  await expect(guide).toBeVisible();
  await expect(guide).toHaveCount(0, { timeout: 11_000 });
  expect(await page.evaluate(() => localStorage.getItem('gd-standalone-guide-dismissed'))).toBeNull();

  await page.locator('.gd-top-handle').click();
  await page.locator('.gd-menu-btn', { hasText: '全屏游玩' }).click();
  await expect(page.locator('.gd-standalone-guide')).toBeVisible();
  await expect(page.locator('.gd-standalone-steps')).toBeVisible();
  expect(pageErrors.get(page) ?? []).toEqual([]);
  await context.close();
});

test('U7④ 390×844 不归一化回归：overflow:clip 后点击菜单打开规则速查不再左移裁切', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3000', viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  attachErrorGuard(page);
  await quiet(page);
  await openAi(page);
  const handCount = await page.locator('.gd-hand .gd-card').count();
  await page.locator('.gd-top-handle').click();
  await page.locator('.gd-menu-btn', { hasText: '规则速查' }).click();
  await expect(page.locator('.gd-rules-overlay')).toBeVisible();

  // 不归一化 scrollLeft：舞台 overflow:clip 后菜单焦点滚动不得令绝对定位弹层左移
  const stage = await page.evaluate(() => {
    const st = document.querySelector('.gd3-stage.gd-table') as HTMLElement;
    return { scrollLeft: st.scrollLeft, overflowX: getComputedStyle(st).overflowX };
  });
  expect(stage.scrollLeft).toBe(0);
  expect(stage.overflowX).toBe('clip');

  const b = (await page.locator('.gd-rules-card').boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(391);
  expect(b.y + b.height).toBeLessThanOrEqual(845);
  expect(await page.evaluate(() => {
    const c = document.querySelector('.gd-rules-card')!;
    const r = c.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + Math.min(30, r.height / 2));
    return !!top && (top === c || c.contains(top));
  })).toBe(true);

  await page.locator('.gd-rules-close').click();
  await expect(page.locator('.gd-rules-overlay')).toHaveCount(0);
  const playBtn = page.locator('.gd-actions .gd-btn-play');
  await expect(playBtn).toBeVisible();
  expect(await page.evaluate(() => {
    const el = document.querySelector('.gd-actions .gd-btn-play')!;
    const r = el.getBoundingClientRect();
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!top && (top === el || el.contains(top));
  })).toBe(true);
  await expect(page.locator('.gd-hand .gd-card')).toHaveCount(handCount);
  expect(pageErrors.get(page) ?? []).toEqual([]);
  await context.close();
});
