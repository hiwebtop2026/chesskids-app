/**
 * QA-GD-M3-EXIT-UX · M3「主屏图标启动后关闭/退出体验」自动化回归
 *
 * 运行：npx playwright test tests/e2e/m3-standalone-exit.spec.ts --reporter=line
 * 前置：dev server 常驻 127.0.0.1:3000（vite.config.ts）；本文件不放 tests/guandan/（会被 Vitest 误收集）。
 *
 * 【证据级别声明 —— 不得混为一谈】
 *  - 本文件所有断言均为 **Playwright 实测（桌面 Chromium / 模拟 UA + 模拟视口）**。
 *  - UA / viewport / navigator.standalone 注入只是**模拟**，不等于 iOS/Android 真机；
 *    Playwright 1.44 的 emulateMedia 不能伪造 `(display-mode: standalone)`，
 *    所以「主屏图标启动」这一事实本身**无法自动化**，必须真机确认（见报告）。
 *  - 本文件不覆盖、也不宣称覆盖：iOS Safari 的 window.close 真实行为、PWA standalone
 *    返回桌面、iOS 真全屏/webkit 全屏、系统返回键、StandaloneGuide 在真机的自动收起。
 *  - 无 retries / test.skip / 放宽断言；发现失败即如实留下红灯。
 *
 * 【并行写入声明】eng-m3-b2 正在改 src/modules/GuandanGame.tsx、
 * GuandanOnlineGame.tsx、server/*；Vite HMR 可能导致偶发重载。
 * 若失败，先按「并行写入干扰」登记，待其落盘后隔离复跑；不得用重试凑绿。
 */

import { test, expect, type Page, type Browser } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:3000' });

const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME_UA =
  'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

async function quiet(page: Page) {
  // 只关动画/过渡，避免截图与可见性等待抖动；不改变任何产品逻辑或断言强度。
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function enterStandaloneGameViaSiteNav(page: Page, tabLabel: string) {
  await page.goto('/');
  await expect(page.locator('.app-home')).toBeVisible();
  await page.locator('.game-type-btn', { hasText: '牌类游戏' }).click();
  await page.locator('.game-card-guandan').click();
  await page.locator('.nav-tab', { hasText: tabLabel }).click();
}

async function menuExit(page: Page) {
  const handle = page.locator('.gd-top-handle');
  await expect(handle).toBeVisible();
  await handle.click();
  await expect(page.locator('.gd-menu-panel.open')).toBeVisible();
  await page.locator('.gd-menu-btn.danger').click();
}

// ----------------------------------------------------------------------
// A. popup 入口（?popup=gd-ai / gd-online）—— 桌面 Chromium 实测
// ----------------------------------------------------------------------

test('A1 popup=gd-ai 菜单「退出游戏」：window.close 被拒后 150ms 跳首页并去掉 popup 参数', async ({ page }) => {
  await quiet(page);
  await page.goto('/?popup=gd-ai');
  await expect(page.locator('.gd-popup-root')).toBeVisible();
  await expect(page.locator('.app-home')).toHaveCount(0);
  // 关键断言：该页面不是脚本打开的窗口，关闭按钮必须产生「原地跳首页」的可观察副作用。
  await menuExit(page);
  await expect(page).not.toHaveURL(/[?&]popup=/);
  await expect(page.locator('.app-home')).toBeVisible();
});

test('A2 popup=gd-online 大厅 ✕：与菜单退出共用同一 exitPopup，回首页并去掉 popup 参数', async ({ page }) => {
  await quiet(page);
  await page.goto('/?popup=gd-online');
  // 注意：.gd-online 是 position:fixed，父级 .gd-popup-root 计算高度为 0，
  // 因此断言真实用户可见的 .gd-online 而不是零高度容器（不是放宽断言）。
  await expect(page.locator('.gd-online')).toBeVisible();
  const close = page.locator('.gd3-lobby-close');
  await expect(close).toBeVisible();
  await close.click();
  await expect(page).not.toHaveURL(/[?&]popup=/);
  await expect(page.locator('.app-home')).toBeVisible();
});

// ----------------------------------------------------------------------
// B. 站内导航入口（无 popup 参数）—— 桌面 Chromium 实测
// ----------------------------------------------------------------------

test('B1 站内 gd-ai 菜单「退出游戏」：走 onExit=goHome 回首页，URL 不清参数（与 popup 分支不同）', async ({ page }) => {
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-table')).toBeVisible();
  await menuExit(page);
  await expect(page.locator('.app-home')).toBeVisible();
  // 站内路径不应出现 popup 参数，也不应发生整页 replace。
  await expect(page).toHaveURL('http://127.0.0.1:3000/');
});

test('B2 站内 gd-online 大厅 ✕：onExit=goHome 时 ✕ 是渲染的（纠正「非 popup 不渲染」的静态推断）', async ({ page }) => {
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '联机对战');
  const close = page.locator('.gd3-lobby-close');
  await expect(close).toBeVisible();
  await close.click();
  await expect(page.locator('.app-home')).toBeVisible();
});

// 【已知缺陷 D-01，故意留红】掼蛋默认 floating=true → body.gd-float-active
// 使 .app-header{display:none!important}，🏠 首页按钮在牌桌内根本不可见。
test('B3 首页返回按钮 🏠：掼蛋浮动态应可见并可点击（当前 FAIL，缺陷 D-01）', async ({ page }) => {
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-table')).toBeVisible();
  await expect(page.locator('.home-back-btn')).toBeVisible();
  await page.locator('.home-back-btn').click();
  await expect(page.locator('.app-home')).toBeVisible();
});

// ----------------------------------------------------------------------
// C. 弹层关闭（皮肤 / 历史）—— 桌面 Chromium 实测
// ----------------------------------------------------------------------

test('C1 皮肤弹窗「关闭」按钮：遮罩消失且皮肤未被误改', async ({ page }) => {
  await quiet(page);
  await page.goto('/');
  await page.locator('.skin-toggle').click();
  await expect(page.locator('.skin-modal-mask')).toBeVisible();
  const before = await page.locator('.skin-label').textContent();
  await page.locator('.skin-modal-close').click();
  await expect(page.locator('.skin-modal-mask')).toHaveCount(0);
  expect(await page.locator('.skin-label').textContent()).toBe(before);
});

test('C2 历史面板「关闭」按钮：遮罩消失', async ({ page }) => {
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-top-handle')).toBeVisible();
  await page.locator('.gd-top-handle').click();
  await page.locator('.gd-menu-btn', { hasText: '牌局记录' }).click();
  await expect(page.locator('.gd-history-card')).toBeVisible();
  await page.locator('.gd-history-card .gd-btn', { hasText: '关闭' }).click();
  await expect(page.locator('.gd-history-card')).toHaveCount(0);
});

// ----------------------------------------------------------------------
// D. 全屏 / 沉浸退出 —— UA 模拟（非 iOS 真全屏语义）
// ----------------------------------------------------------------------

// 【已知缺陷 D-02，故意留红】onExit=goHome 分支不调 exitFullscreen()，
// 组件卸载只清理 gd-float-active，ios-immersive 残留 → 回首页后 header 仍 display:none。
test('D1 站内 gd-ai 沉浸态菜单退出后应清除 ios-immersive 并恢复首页导航（当前 FAIL，缺陷 D-02）', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-table')).toBeVisible();
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(true);
  await menuExit(page);
  await expect(page.locator('.app-home')).toBeVisible();
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(false);
  await expect(page.locator('.app-header')).toBeVisible();
  await context.close();
});

// 对照项：popup 分支走 location.replace 整页重载，body class 被浏览器重置，
// 因此同类残留不会在 popup 路径出现（实测 PASS）。
test('D2 popup=gd-ai 沉浸态菜单退出后应清除 ios-immersive（整页重载兜底，PASS）', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await page.goto('/?popup=gd-ai');
  // 移动端视口下 .gd-popup-root 计算高度可能为 0（.gd-table 为 fixed 定位），
  // 断言真实可见的牌桌而不是零高度容器。
  await expect(page.locator('.gd-table')).toBeVisible();
  // 显式用户手势触发 requestFullscreenOnGesture → enterFullscreen()（iOS UA 必进沉浸），
  // 避免把「挂载时是否已沉浸」这一不稳定状态当作前置条件。
  await page.locator('.gd-table').click({ position: { x: 10, y: 10 } });
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(true);
  await menuExit(page);
  await expect(page.locator('.app-home')).toBeVisible();
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(false);
  await context.close();
});

test('D3 沉浸工具成对管理：exitFullscreen() 清除 ios-immersive（工具层，非 UI）', async ({ page }) => {
  await quiet(page);
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const mod = await import('/src/utils/fullscreen.ts');
    mod.enterImmersive();
    const before = document.body.classList.contains('ios-immersive');
    mod.exitFullscreen();
    return { before, after: document.body.classList.contains('ios-immersive') };
  });
  expect(result.before).toBe(true);
  expect(result.after).toBe(false);
});

// ----------------------------------------------------------------------
// E. StandaloneGuide —— UA 模拟（非真机）
// ----------------------------------------------------------------------

test('E1 iOS Safari UA 网页态：牌桌内引导出现；「不再提示」写 localStorage 且重进后不再出现', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  // 引导只在模块视图与 popup 内挂载；首页 <App> 分支不渲染它。
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  const guide = page.locator('.gd-standalone-guide');
  await expect(guide).toBeVisible();
  await guide.locator('[aria-label="不再提示"]').click();
  await expect(guide).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('gd-standalone-guide-dismissed'))).toBe('1');
  await page.reload();
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-standalone-guide')).toHaveCount(0);
  await context.close();
});

test('E2 iOS Safari UA 点引导 ⛶：进入沉浸模式（UA 模拟，非真机全屏）', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await page.locator('.gd-standalone-guide [aria-label="尝试全屏"]').click();
  expect(await page.evaluate(() => document.body.classList.contains('ios-immersive'))).toBe(true);
  await context.close();
});

test('E3 模拟 navigator.standalone=true：牌桌内引导不出现，popup 退出仍是原地跳首页（无「回桌面」分支）', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: IPHONE_SAFARI_UA,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  // 注入模拟：Playwright 无法真实伪造 PWA 主屏启动 / display-mode: standalone。
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });
  });
  const page = await context.newPage();
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-standalone-guide')).toHaveCount(0);
  await page.goto('/?popup=gd-ai');
  await expect(page.locator('.gd-table')).toBeVisible();
  await menuExit(page);
  await expect(page).not.toHaveURL(/[?&]popup=/);
  await expect(page.locator('.app-home')).toBeVisible();
  await context.close();
});

test('E4 Android Chrome UA 网页态：牌桌内不出现 iOS 专用引导，popup 退出路径一致', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({
    baseURL: 'http://127.0.0.1:3000',
    userAgent: ANDROID_CHROME_UA,
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await quiet(page);
  await enterStandaloneGameViaSiteNav(page, '人机对战');
  await expect(page.locator('.gd-standalone-guide')).toHaveCount(0);
  await page.goto('/?popup=gd-ai');
  await expect(page.locator('.gd-table')).toBeVisible();
  await menuExit(page);
  await expect(page).not.toHaveURL(/[?&]popup=/);
  await expect(page.locator('.app-home')).toBeVisible();
  await context.close();
});
