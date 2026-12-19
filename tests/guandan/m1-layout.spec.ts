/**
 * QA-GD-M1：掼蛋 M1「体验救急」几何回归（Playwright）
 * 依据：docs/restructure/qa/guandan-qa-plan.md、PR-REVIEW.md §1.2/§1.3
 *
 * 覆盖 9 视口 × P0 南出牌区遮挡 / P1-1 席位名宽度 / P1-2 张数换行；
 * 320×568 额外覆盖 P2-3 操作区按钮换行与右侧席位贴边。
 *
 * 运行前置：npm i -D @playwright/test && npx playwright install chromium
 *           npm run dev   （本机固定 127.0.0.1:3000，见 vite.config.ts:48-51）
 * 运行命令：npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line
 * 说明：本文件只做测量与断言，不修改 src/ 产品源码；假牌仅注入 DOM（PR §1.3 同法）。
 */

import { test, expect, type Page } from '@playwright/test';

/** 与 PR-REVIEW §1.3 完全一致的 9 档视口 */
const VIEWPORTS = [
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: '812x375', width: 812, height: 375 },
  { name: '768x1024', width: 768, height: 1024 },
  { name: '414x896', width: 414, height: 896 },
  { name: '390x844', width: 390, height: 844 },
  { name: '375x667', width: 375, height: 667 },
  { name: '320x568', width: 320, height: 568 },
] as const;

const SINGLE_LINE_MAX = 24;   // P1-2：PR 实测折行 38px，单行约 22px
const BTN_HEIGHT_SPREAD_MAX = 6; // P2-3：PR 实测换行 56px vs 35-37px（差 ~20px）
const BTN_MAX_HEIGHT = 44;       // P2-3：主按钮不换行时应 ≤44px（≥44px 为触控基线）
const OVERLAP_TOLERANCE_PX = 1;   // P0：亚像素舍入容差；期望精确 0px

type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number };

interface GeometrySnapshot {
  south: Rect;
  hand: Rect;
  overlapHeight: number;
  center: { x: number; y: number };
  hitInsideSouth: boolean;
  /**
   * gd-turn-hint 是设计上浮在操作区上方的合法提示浮层（提示「轮到谁出牌」），
   * 与出牌区为兄弟节点。中心点命中它说明出牌区仍可见，不算手牌坞遮挡回归。
   */
  hitInsideTurnHint: boolean;
  hitInsideHand: boolean;
  hitTag: string;
  hitClass: string;
  /** ENG-GD-M1：table 上由 JS 实测写入的预留变量（非 CSS 兜底） */
  actionsHVar: string;
  handHVar: string;
  handMeasuredHeight: number;
  actionsMeasuredHeight: number;
}

test.describe.configure({ mode: 'parallel' });

test.use({ baseURL: 'http://127.0.0.1:3000' });

/**
 * 进入单机掼蛋独立窗口并注入一手假牌。
 * App.tsx:325-338 的 readPopupKind() 解析 ?popup=gd-ai → <GuandanGame/>。
 */
async function enterGuandanAndInjectCards(page: Page): Promise<void> {
  await page.goto('/?popup=gd-ai', { waitUntil: 'domcontentloaded' });
  // 发牌完成前 GuandanGame.tsx:1420 显示「发牌中…」，须等待真实牌桌出现
  await expect(page.locator('.gd3-stage.gd-table')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.gd-play-south')).toHaveCount(1, { timeout: 20_000 });
  await expect(page.locator('.gd-hand')).toHaveCount(1, { timeout: 20_000 });

  // PR §1.3 同法：仅改 DOM 注入假牌，稳定测量出牌区；不动 React 状态。
  await page.evaluate(() => {
    document.querySelectorAll('.gd-play-south').forEach((south) => {
      if (south.querySelector('.gd-play-cards-row')) return; // 幂等，避免重复注入
      const row = document.createElement('div');
      row.className = 'gd-play-cards-row';
      for (let i = 0; i < 3; i++) {
        const card = document.createElement('div');
        card.className = 'gd-card gd-red gd-test-fake-card';
        card.style.cssText = 'width:36px;height:50px;display:inline-block;vertical-align:top;';
        row.appendChild(card);
      }
      south.appendChild(row);
    });
  });

  // 让 --gd-hand-h 回写、ResizeObserver / 入场动画落定后再采样（QA 方案 §5）
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
}

/** 读取南出牌区与手牌坞的几何关系、中心点命中情况 */
async function readSouthGeometry(page: Page): Promise<GeometrySnapshot> {
  return page.evaluate(() => {
    const south = document.querySelector('.gd-play-south') as HTMLElement | null;
    const hand = document.querySelector('.gd-hand') as HTMLElement | null;
    if (!south || !hand) throw new Error('.gd-play-south 或 .gd-hand 不存在，无法测量 P0');

    const sr = south.getBoundingClientRect();
    const hr = hand.getBoundingClientRect();
    const table = document.querySelector('.gd-table.gd3-stage') as HTMLElement | null;
    const actionsEl = document.querySelector('.gd-actions') as HTMLElement | null;
    const turnHint = document.querySelector('.gd-turn-hint') as HTMLElement | null;
    const rect = (r: DOMRect): Rect => ({
      top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height,
    });
    const overlapHeight = Math.max(0, Math.min(sr.bottom, hr.bottom) - Math.max(sr.top, hr.top));
    const center = { x: sr.left + sr.width / 2, y: sr.top + sr.height / 2 };
    const hit = document.elementFromPoint(center.x, center.y) as HTMLElement | null;

    return {
      south: rect(sr),
      hand: rect(hr),
      overlapHeight,
      center,
      hitInsideSouth: !!hit && (hit === south || south.contains(hit)),
      // gd-turn-hint（GuandanGame.tsx 的 span）与出牌区是兄弟节点，
      // 由 CSS position:absolute 浮在 .gd-actions 上方，属于合法提示浮层而非遮挡物。
      hitInsideTurnHint: !!hit && !!turnHint && (hit === turnHint || turnHint.contains(hit)),
      hitInsideHand: !!hit && (hit === hand || hand.contains(hit)),
      hitTag: hit?.tagName ?? '(none)',
      hitClass: typeof hit?.className === 'string' ? hit.className : '',
      // ENG-GD-M1 新增：GuandanGame.tsx:1334 / Online:859 用 ResizeObserver 写入 table.inline.style
      actionsHVar: table?.style.getPropertyValue('--gd-actions-h') ?? '',
      handHVar: table?.style.getPropertyValue('--gd-hand-h') ?? '',
      handMeasuredHeight: hr.height,
      actionsMeasuredHeight: actionsEl?.getBoundingClientRect().height ?? 0,
    };
  });
}

for (const vp of VIEWPORTS) {
  test.describe(`视口 ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ page }) => {
      await enterGuandanAndInjectCards(page);
    });

    test('P0：南出牌区不被手牌坞遮挡（重叠=0 且中心命中出牌区或轮次提示浮层）', async ({ page }) => {
      const geo = await readSouthGeometry(page);
      const label = `[${vp.name}] south=${JSON.stringify(geo.south)} hand=${JSON.stringify(geo.hand)} center命中=${geo.hitTag}.${geo.hitClass}`;
      // gd-turn-hint 是浮在 .gd-actions 上方的合法提示浮层（「轮到谁出牌」），
      // 中心命中它不算遮挡回归；真正的 P0 防线是下方 overlapHeight=0 与 hitInsideHand=false。
      const centerReachable = geo.hitInsideSouth || geo.hitInsideTurnHint;

      expect(geo.south.height, `南出牌区应有可测高度；${label}`).toBeGreaterThan(0);
      expect(geo.overlapHeight, `南出牌区与手牌坞重叠应为 0px；${label}`)
        .toBeLessThanOrEqual(OVERLAP_TOLERANCE_PX);
      expect(centerReachable, `中心点应命中南出牌区自身/子元素或合法 gd-turn-hint 浮层；${label}`).toBe(true);
      expect(geo.hitInsideHand, `中心点不得命中手牌坞；${label}`).toBe(false);
    });

    test('P0-预留带变量：table 上 --gd-actions-h / --gd-hand-h 由 JS 实测写入（非兜底）', async ({ page }) => {
      const geo = await readSouthGeometry(page);
      const actionsH = parseFloat(geo.actionsHVar);
      const handH = parseFloat(geo.handHVar);
      const label = `[${vp.name}] --gd-actions-h="${geo.actionsHVar}" --gd-hand-h="${geo.handHVar}"`;

      // ENG-GD-M1: GuandanGame.tsx:1334 / Online:859 用 ResizeObserver 写 table.inline.style
      expect(geo.actionsHVar, `table 应写入 --gd-actions-h，不能只靠 CSS 兜底 56px；${label}`).not.toBe('');
      expect(Number.isFinite(actionsH) && actionsH > 0, `--gd-actions-h 应为正像素值；${label}`).toBe(true);
      expect(Math.abs(actionsH - geo.actionsMeasuredHeight), `--gd-actions-h 与实测操作区高度差应 ≤2px；${label}`)
        .toBeLessThanOrEqual(2);
      expect(geo.handHVar, `table 应写入 --gd-hand-h；${label}`).not.toBe('');
      expect(Number.isFinite(handH) && handH > 0, `--gd-hand-h 应为正像素值；${label}`).toBe(true);
      expect(Math.abs(handH - geo.handMeasuredHeight), `--gd-hand-h 与实测手牌坞高度差应 ≤2px；${label}`)
        .toBeLessThanOrEqual(2);
    });

    if (vp.width <= 640) {
      test('P1-1：≤640px 左右席位名宽度 > 0 且文本可见', async ({ page }) => {
        const names = await page.evaluate(() =>
          Array.from(document.querySelectorAll('.gd-seat-name')).map((el) => {
            const h = el as HTMLElement;
            return {
              width: h.getBoundingClientRect().width,
              text: (h.innerText || h.textContent || '').trim(),
            };
          }),
        );
        expect(names.length, `[${vp.name}] 应存在左/右/上席位名`).toBeGreaterThan(0);
        for (const n of names) {
          expect(n.width, `[${vp.name}] 席位名「${n.text}」宽度应 > 0（PR 实测 0px）`).toBeGreaterThan(0);
          expect(n.text.length, `[${vp.name}] 席位名文本不应为空`).toBeGreaterThan(0);
        }
      });
    }

    test('P1-2：张数环单行不换行（高度 < 24px）', async ({ page }) => {
      const counts = await page.evaluate(() =>
        Array.from(document.querySelectorAll('.gd-seat-count')).map((el) => {
          const h = el as HTMLElement;
          const r = h.getBoundingClientRect();
          return { height: r.height, lines: h.getClientRects().length, text: (h.innerText || '').trim() };
        }),
      );
      expect(counts.length, `[${vp.name}] 应存在席位张数环`).toBeGreaterThan(0);
      for (const c of counts) {
        expect(c.height, `[${vp.name}] 张数环「${c.text}」高度应 < ${SINGLE_LINE_MAX}px（PR 折行 38px）`)
          .toBeLessThan(SINGLE_LINE_MAX);
        expect(c.lines, `[${vp.name}] 张数环应保持单行`).toBe(1);
      }
    });

    test('P2-5：轮次提示具备 aria-live（读屏可感知）', async ({ page }) => {
      const hint = await page.evaluate(() => {
        const el = document.querySelector('.gd-turn-hint');
        return el ? { live: el.getAttribute('aria-live'), text: (el.textContent || '').trim() } : null;
      });
      expect(hint, `[${vp.name}] 应存在 .gd-turn-hint`).not.toBeNull();
      expect(hint!.live, `[${vp.name}] 轮次提示 aria-live 应为 polite（ENG-GD-M1 已修）`).toBe('polite');
      expect(hint!.text.length, `[${vp.name}] 轮次提示文本不应为空`).toBeGreaterThan(0);
    });

    if (vp.name === '320x568') {
      test('P2-3：320px 操作区按钮不换行且右侧席位列不溢出屏幕', async ({ page }) => {
        const layout = await page.evaluate(() => {
          const btns = Array.from(document.querySelectorAll('.gd-actions .gd-btn')).map((el) => {
            const h = el as HTMLElement;
            return {
              text: (h.innerText || '').trim(),
              height: h.getBoundingClientRect().height,
              lines: h.getClientRects().length,
            };
          });
          const right = document.querySelector('.gd-seat-right') as HTMLElement | null;
          return {
            btns,
            seatRightEdge: right ? right.getBoundingClientRect().right : null,
            viewportWidth: window.innerWidth,
          };
        });

        expect(layout.btns.length, '[320x568] 操作区应存在按钮').toBeGreaterThan(0);
        const heights = layout.btns.map((b) => b.height);
        const spread = Math.max(...heights) - Math.min(...heights);
        expect(spread, `[320x568] 按钮高度应一致（实测差 ${spread}px，各高度 ${heights.join(',')}）`)
          .toBeLessThanOrEqual(BTN_HEIGHT_SPREAD_MAX);
        for (const b of layout.btns) {
          expect(b.height, `[320x568] 按钮「${b.text}」不换行（高度 ${b.height}px，PR 换行 56px）`)
            .toBeLessThanOrEqual(BTN_MAX_HEIGHT);
          expect(b.lines, `[320x568] 按钮「${b.text}」文本单行`).toBe(1);
        }
        expect(layout.seatRightEdge, '[320x568] 应存在右侧席位列').not.toBeNull();
        expect(layout.seatRightEdge!, `[320x568] 右侧席位右边界 ${layout.seatRightEdge}px 不应超出视口 ${layout.viewportWidth}px`)
          .toBeLessThanOrEqual(layout.viewportWidth + OVERLAP_TOLERANCE_PX);
      });
    }
  });
}
