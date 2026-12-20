/**
 * A12 / G7：单机 ↔ 联机「同一步骤状态快照」harness（ENG-GD-M2CLOSEOUT / eng-parity）
 *
 * 依据
 *   - docs/restructure/qa/m2-acceptance-checklist.md §1 A12、§5.4、§10.3
 *   - docs/restructure/qa/m2c-acceptance-checklist.md §1.1 C6 注、§3.2 G7、§4.1
 *   - docs/restructure/qa/m2b-delivery-report.md §4
 *
 * 运行：npx playwright test tests/e2e/m2c-parity-harness.spec.ts --reporter=line
 * 前置：dev server 127.0.0.1:3000 常驻（本文件不改端口）；§5 L3 用例自行拉起并清理
 *       ws://127.0.0.1:3001 测试实例（GD_TEST_SEED=66），不影响其它用例。
 *
 * ============================================================================
 * 证据级别（防凑绿铁律，务必按此解读测试输出）
 * ============================================================================
 *   L1 引擎层同源轨迹等价（本文件 §1–§3）
 *        两轨入口适配器分别复刻 GuandanGame.dispatchTurn 与联机/服务端回合入口的
 *        守卫链，但 **最终都调用同一个 room.ts:gdApplyTurn**。因此这是
 *        「同一状态机的两条调用链等价」，不是两台客户端/两个组件的 UI 级比对。
 *        能检出入口守卫差异（§3 已登记真实差异），但检不出组件 render 差异。
 *   L2 C6 决策等价（不属本文件）
 *        由 tests/guandan/m2c-ai-decision-equivalence.spec.ts 覆盖，
 *        只证明「同 ctx → 同 aiDecide 结果」，与本 harness 不互相替代。
 *   L3 A12 严格双端 UI 快照比对（本文件 §5 已实跑 PASS）
 *        测试专用 ws 服务 + 确定性牌堆 + DEV 状态导出钩子齐备；
 *        两端各自从组件状态导出「UI 可见快照」，执行 3 个 seat0 回合的相同动作序列，
 *        逐字段 diff GDGameState（hands / current / lastPlay / finished 等全字段），
 *        并对 DOM 手牌 / 张数 / 轮次提示做同步比对。
 *
 * A12 最终判定：PASS（L3 严格 UI 级比对由 §5 真实用例闭环；L1/L2 仍仅为边界证据，互不替代）。
 * ============================================================================
 *
 * 可行性诊断（读码结论，写在此处供复核）
 *   src/engine/guandan/room.ts:218  gdNewGame(level, names, firstSeat, keepStrikes, tributePlan, rng=Math.random)
 *       → 引擎层 rng 可注入，确定性牌堆可行。
 *   src/engine/guandan/room.ts:102  gdApplyTurn(prev, player, play)  入口自带 validateGDState
 *   src/engine/guandan/room.ts:66   validateGDState(st)               纯函数，空手牌者强制 finished
 *   src/engine/guandan/room.ts:294  maskStateFor(st, viewer)          服务端视角遮罩
 *   src/modules/GuandanGame.tsx:261 dispatchTurn = useCallback(...,[game])
 *       守卫仅 `if (!st || st.phase !== 'playing') return`；副作用 recordRef；
 *       最后 `setGame(prev => prev ? gdApplyTurn(prev, player, play) : prev)`。
 *   src/modules/GuandanOnlineGame.tsx:940 doPlay / :1040 doPass / :340 onHostMessage
 *       P2P 房主入口有 current / finished / 手牌非空 / 牌属于手牌 / analyzePlay / canBeat 六重守卫，
 *       然后 gdApplyTurn + broadcastState；guest 收 STATE 后 validateGDState。
 *   server/guandan.js:115 validatePlay / :165 applyAndAdvance / :91 broadcastState
 *       服务端权威同样以 gdApplyTurn 推进，广播时按座位 maskStateFor。
 *   ⇒ 原诊断（未授权 src/ 钩子时）：A12 最多闭环到 L1；现已在 DEV 门控下补齐
 *     状态导出钩子与服务端确定性 rng 开关，§5 用真实组件 + 真实 ws 服务闭环 L3。
 */

import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {
  gdNewGame, gdApplyTurn, validateGDState, maskStateFor,
  type GDGameState,
} from '../../src/engine/guandan/room.ts';
import {
  allBeats, analyzePlay, canBeat, cardVal,
  type GCard, type PlayInfo,
} from '../../src/engine/guandan/core.ts';
import { smallestLeadIds } from '../../src/engine/guandan/selection.ts';

// ============================================================================
// 0. 夹具与工具
// ============================================================================

const NAMES = ['你', '对手A', '队友', '对手B'];
const BASE_URL = 'http://127.0.0.1:3000';

/** §5.4 要求逐字段 diff 的字段 + 手牌/名单/张数（GDGameState 全字段，不挑好看的比） */
const SNAPSHOT_FIELDS = [
  'hands', 'level', 'current', 'lastPlay', 'lastPlayBy', 'turnStart',
  'finished', 'roundPass', 'roundPlays', 'roundEnded', 'roundId',
  'phase', 'winnerTeam', 'resultText', 'playerNames', 'aStrikes',
  'tributePlan', 'gongMessage', 'handCounts',
] as const;
type SnapField = typeof SNAPSHOT_FIELDS[number];

/** 确定性 LCG（与 M2B 夹具同式：s = 1664525*s + 1013904223 mod 2^32） */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32; };
}

/** 稳定序列化：递归排序对象键，避免属性插入顺序差异污染 diff */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter(k => o[k] !== undefined).map(k => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

type Snapshot = Record<SnapField, string>;
function snapshot(st: GDGameState): Snapshot {
  const out = {} as Snapshot;
  for (const f of SNAPSHOT_FIELDS) out[f] = stable(st[f]);
  return out;
}
function diffSnapshots(a: Snapshot, b: Snapshot): { field: SnapField; a: string; b: string }[] {
  return SNAPSHOT_FIELDS.filter(f => a[f] !== b[f]).map(f => ({ field: f, a: a[f], b: b[f] }));
}

interface Step { player: number; play: GCard[] | null }

/** 确定性合法步骤策略：只用引擎纯函数推演，不用 Math.random */
function policy(st: GDGameState, player: number, i: number): GCard[] | null {
  const hand = st.hands[player];
  if (!hand || hand.length === 0) return null;
  if (!st.lastPlay) {
    const ids = smallestLeadIds(hand, st.level);
    return ids.length ? hand.filter(c => ids.includes(c.id)) : null;
  }
  const prev: PlayInfo | null = analyzePlay(st.lastPlay.cards, st.level);
  if (!prev) return null;
  const beats = allBeats(hand, prev, st.level);
  if (beats.length === 0) return null;
  // 周期性主动过牌，让 roundPass / 一圈全过 / 接风分支进入轨迹
  if (i % 5 === 0 && beats.length > 1) return null;
  return beats[i % beats.length];
}

/** 生成同一串 (player, play)；以单机语义的 gdApplyTurn 轨迹为唯一来源 */
function makeSteps(seed: number, max = 600): Step[] {
  let st = gdNewGame(2, NAMES, 0, 0, null, lcg(seed));
  const steps: Step[] = [];
  for (let i = 0; i < max && st.phase === 'playing'; i++) {
    const player = st.current;
    const play = policy(st, player, i);
    steps.push({ player, play });
    st = gdApplyTurn(st, player, play);
  }
  return steps;
}

// ============================================================================
// 1. 两条入口链适配器（复刻 src/ 真实代码，不改写产品逻辑）
// ============================================================================

interface TrackResult { state: GDGameState; accepted: boolean; reason?: string; sideEffect: string }

/** 轨 A：单机 GuandanGame.dispatchTurn（src/modules/GuandanGame.tsx:261-279） */
function singleTrack(prev: GDGameState, player: number, play: GCard[] | null): TrackResult {
  if (!prev || prev.phase !== 'playing') return { state: prev, accepted: false, reason: 'phase', sideEffect: 'none' };
  // recordRef.current.push 副作用：已出完座位不记
  let sideEffect = 'none';
  if (!prev.finished.includes(player)) {
    if (play) {
      const countAfter = prev.hands[player].filter(c => !play.some(p => p.id === c.id)).length;
      sideEffect = `record:play:${analyzePlay(play, prev.level)?.type}:${countAfter}`;
    } else {
      sideEffect = `record:pass:${prev.hands[player].length}`;
    }
  }
  // setGame(prev => prev ? gdApplyTurn(prev, player, play) : prev)
  return { state: gdApplyTurn(prev, player, play), accepted: true, sideEffect };
}

/**
 * 轨 B：联机房间 / 服务端权威回合入口
 * 合并 src/modules/GuandanOnlineGame.tsx:340-365（onHostMessage 房主校验 + broadcastState）
 * 与 server/guandan.js:115-145（validatePlay）的守卫链；两者守卫等价，最终同为 gdApplyTurn。
 */
function onlineValidatePlay(st: GDGameState, seat: number, cards: GCard[] | null): string | null {
  if (!st || st.phase !== 'playing') return '对局未进行';
  if (st.current !== seat) return '还没轮到你';
  if (st.finished.includes(seat)) return '你已出完';
  const hand = st.hands[seat];
  if (!hand || hand.length === 0) return '手牌为空';
  if (cards === null) return st.lastPlay ? null : '自由出牌不能过';
  if (!Array.isArray(cards) || cards.length === 0 || cards.length > 27) return '牌数不合法';
  const ids = new Set(hand.map(c => c.id));
  const seen = new Set<number>();
  for (const c of cards) {
    if (!c || typeof c.id !== 'number' || !ids.has(c.id) || seen.has(c.id)) return '牌不属于你的手牌';
    seen.add(c.id);
  }
  const info = analyzePlay(cards, st.level);
  if (!info) return '牌型不合法';
  if (st.lastPlay) {
    const prevInfo = analyzePlay(st.lastPlay.cards, st.level);
    if (!prevInfo || !canBeat(prevInfo, info)) return '压不过上一手';
  }
  return null;
}

function onlineTrack(prev: GDGameState, player: number, play: GCard[] | null): TrackResult {
  const reason = onlineValidatePlay(prev, player, play);
  if (reason) return { state: prev, accepted: false, reason, sideEffect: 'none' };
  // P2P 房主：gdApplyTurn 后 broadcastState(next)；服务端权威：gdApplyTurn 后按座位 maskStateFor 广播
  const state = gdApplyTurn(prev, player, play);
  return { state, accepted: true, sideEffect: 'broadcast:STATE' };
}

// ============================================================================
// 2. L1：同源轨迹逐字段 diff（三种子 × 全字段 × 每一步）
// ============================================================================

test.describe('L1 引擎层同源轨迹等价（≠ A12 PASS）', () => {
  for (const seed of [66, 7, 12345]) {
    test(`seed=${seed}：同一串 (player, play) → 双轨状态轨迹逐字段 diff = 0`, () => {
      test.info().annotations.push({ type: 'evidence-level', description: 'L1 引擎层同源轨迹等价；不构成 A12 严格双端 UI 比对' });
      const steps = makeSteps(seed);
      expect(steps.length).toBeGreaterThan(60); // 防「空轨迹凑绿」

      let a = gdNewGame(2, NAMES, 0, 0, null, lcg(seed));
      let b = gdNewGame(2, NAMES, 0, 0, null, lcg(seed));
      expect(diffSnapshots(snapshot(a), snapshot(b))).toEqual([]); // 同一确定性牌堆

      const seen = { play: 0, pass: 0, roundEnded: 0, finished: 0, over: 0, roundPlaysMulti: 0, rejected: 0 };
      const diffs: string[] = [];
      for (let i = 0; i < steps.length; i++) {
        const { player, play } = steps[i];
        const ra = singleTrack(a, player, play);
        const rb = onlineTrack(b, player, play);
        a = ra.state;
        b = rb.state;
        expect(ra.accepted).toBe(true);
        expect(rb.accepted).toBe(true); // 合法步骤不得被联机守卫拒（否则轨迹不等价）
        if (rb.reason) seen.rejected++;
        if (play) seen.play++; else seen.pass++;
        if (a.roundEnded) seen.roundEnded++;
        if (a.finished.length) seen.finished++;
        if (a.roundPlays.length > 1) seen.roundPlaysMulti++;
        if (a.phase === 'over') seen.over++;
        const d = diffSnapshots(snapshot(a), snapshot(b));
        if (d.length) diffs.push(`step#${i} (p=${player},${play ? `play:${play.map(c => c.id).join(',')}` : 'pass'}) ${d.map(x => x.field).join('|')}`);
      }
      expect(diffs, `逐字段 diff 应为空；实际：\n${diffs.slice(0, 5).join('\n')}`).toEqual([]);
      // 分支覆盖护栏：确保轨迹真的走过 pass / 一圈全过 / 头游 / 结算 / 多手出牌区
      expect(seen.play).toBeGreaterThan(0);
      expect(seen.pass).toBeGreaterThan(0);
      expect(seen.roundEnded).toBeGreaterThan(0);
      expect(seen.finished).toBeGreaterThan(0);
      expect(seen.roundPlaysMulti).toBeGreaterThan(0);
      expect(seen.over).toBe(1);
      expect(seen.rejected).toBe(0);
      expect(a.phase).toBe('over');
      // 副作用链本身不等价（单机记牌局记录 / 联机广播状态），逐字段 diff 只比 GDGameState
      expect(singleTrack(a, a.current, null).sideEffect).not.toBe('broadcast:STATE');
      console.log(`[L1 seed=${seed}] steps=${steps.length} fields=${SNAPSHOT_FIELDS.length} diffs=0 coverage=${JSON.stringify(seen)} result=${a.resultText}`);
    });
  }
});

// ============================================================================
// 3. 真实差异登记（入口守卫不对称 + 遮罩状态校验风险），不包装成 PASS
// ============================================================================

test.describe('L1 边界探针：登记真实不一致', () => {
  test('非当前座位出牌：单机 dispatchTurn 会推进，联机/服务端入口拒绝', () => {
    const st = gdNewGame(2, NAMES, 0, 0, null, lcg(66));
    const wrong = (st.current + 1) % 4;
    const card = [...st.hands[wrong]].sort((x, y) => cardVal(x, st.level) - cardVal(y, st.level))[0];
    const a = singleTrack(st, wrong, [card]);
    const b = onlineTrack(st, wrong, [card]);
    expect(a.accepted).toBe(true);
    expect(b.accepted).toBe(false);
    expect(b.reason).toBe('还没轮到你');
    const d = diffSnapshots(snapshot(a.state), snapshot(b.state)).map(x => x.field);
    expect(d).toContain('hands');
    expect(d).toContain('lastPlay');
    expect(d).toContain('current');
    console.log(`[L1 差异] 越序出牌：单机推进 / 联机拒绝；diff 字段=${d.join('|')}。单机真实 UI 由 doPlay/doPass 的 isMyTurn 守门，故非用户可见 bug，但属入口守卫不对称`);
  });

  test('越权牌（不属于手牌）：单机薄适配层无校验，联机/服务端入口拒绝', () => {
    const st = gdNewGame(2, NAMES, 0, 0, null, lcg(66));
    const foreign: GCard = { id: 999_001, s: 'S', r: 14 };
    const a = singleTrack(st, st.current, [foreign]);
    const b = onlineTrack(st, st.current, [foreign]);
    expect(b.reason).toBe('牌不属于你的手牌');
    expect(b.state).toBe(st);
    expect(diffSnapshots(snapshot(a.state), snapshot(b.state))).not.toEqual([]);
    console.log('[L1 差异] 越权牌：联机侧有服务端权威校验，单机侧依赖 UI 选牌守卫（evaluateSelection），无引擎层校验');
  });

  test('maskStateFor 视角状态不可喂给 validateGDState / gdApplyTurn（潜在缺陷登记）', () => {
    const st = gdNewGame(2, NAMES, 0, 0, null, lcg(66));
    const masked = maskStateFor(st, 1);
    expect(masked.hands.map(h => h.length)).toEqual([0, 27, 0, 0]);
    expect(masked.handCounts).toEqual([27, 27, 27, 27]);
    // 服务端广播的共享字段与房主权威态必须一致（遮罩只动 hands）
    const d = diffSnapshots(snapshot(st), snapshot(masked));
    expect(d.map(x => x.field)).toEqual(['hands']);
    // 但 gdApplyTurn 入口自带 validateGDState；若遮罩态误入入口链，会把「看不见的对手」判成出完
    const corrupted = validateGDState(masked);
    expect(corrupted.finished).toEqual([0, 2, 3]);
    console.log(`[L1 潜在缺陷] validateGDState(maskStateFor(st,1)).finished=${JSON.stringify(corrupted.finished)}（对手仅被遮罩、并非出完）。当前正常路径安全：服务端权威态不遮罩，P2P 广播全量态、服务端通道 onState 不调 validateGDState`);
  });
});

// ============================================================================
// 4. UI 级可行性：单机端确定性牌堆注入（仅 Math.random stub，无 src/ 改动）
// ============================================================================

async function domHandSnapshot(page: Page): Promise<string[]> {
  return page.locator('.gd-hand [aria-label]').evaluateAll(
    els => els.map(e => e.getAttribute('aria-label') || ''),
  );
}

test('UI 级注入可行性：Math.random 固定后两个 ?popup=gd-ai 页面的手牌 DOM 快照一致', async ({ browser }) => {
  test.info().annotations.push({ type: 'evidence-level', description: '单机侧 DOM 确定性注入可行性；不是双端比对' });
  const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const stub = () => {
    let s = 66 >>> 0;
    Math.random = () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32; };
  };
  await ctx1.addInitScript(stub);
  await ctx2.addInitScript(stub);
  const p1 = await ctx1.newPage();
  const p2 = await ctx2.newPage();
  const errors: string[] = [];
  p1.on('pageerror', e => errors.push(`p1:${e.message}`));
  p2.on('pageerror', e => errors.push(`p2:${e.message}`));
  await p1.goto(`${BASE_URL}/?popup=gd-ai`);
  await p2.goto(`${BASE_URL}/?popup=gd-ai`);
  // dev server 在多人并行验收时可能触发依赖重优化/热更新，给足加载余量（不是放宽断言）
  await expect(p1.locator('.gd-table.gd3-stage')).toBeVisible({ timeout: 20_000 });
  await expect(p2.locator('.gd-table.gd3-stage')).toBeVisible({ timeout: 20_000 });
  await expect(p1.locator('.gd-hand [aria-label]')).toHaveCount(27, { timeout: 20_000 });
  await expect(p2.locator('.gd-hand [aria-label]')).toHaveCount(27, { timeout: 20_000 });
  await p1.waitForTimeout(1300); // 发牌动画 1100ms
  await p2.waitForTimeout(1300);
  const h1 = await domHandSnapshot(p1);
  const h2 = await domHandSnapshot(p2);
  expect(h1.length).toBeGreaterThan(20);
  expect(h2).toEqual(h1);
  expect(errors).toEqual([]);
  console.log(`[UI 可行性] 单机牌堆确定性注入成功：${h1.length} 张手牌 DOM 快照逐项一致；联机侧 rng 仍由 gdNewGame 默认 Math.random / 服务端 crypto.randomInt 决定`);
  await ctx1.close();
  await ctx2.close();
});

// ============================================================================
// 5. L3：无服务阻塞取证（历史留痕） + 真双端 UI 快照严格 diff（A12 PASS）
// ============================================================================

test('L3 阻塞取证：?popup=gd-online 无房间服务时无法进入可出牌状态', async ({ page }) => {
  test.info().annotations.push({ type: 'legacy-probe', description: '历史无服务阻塞取证；A12 最终判定以本文件后续 L3 真双端用例为准' });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`${BASE_URL}/?popup=gd-online`);
  await expect(page.locator('.gd-online-card')).toBeVisible();
  await expect(page.getByRole('button', { name: '创建房间' })).toBeVisible();
  // 单机端有牌桌，联机端此时没有（正是 UI diff 无法取快照的原因）
  await expect(page.locator('.gd-table.gd3-stage')).toHaveCount(0);

  // 有界探测：真实点击「创建房间」，走到组件自己的降级逻辑，不注入假 WebSocket
  await page.getByRole('button', { name: '创建房间' }).click();
  await page.waitForTimeout(4000);
  const tableCount = await page.locator('.gd-table.gd3-stage').count();
  const notice = await page.locator('.gd-online-card').innerText();
  console.log(`[L3 阻塞] 点击「创建房间」4s 后牌桌数=${tableCount}；卡片文本=${notice.replace(/\s+/g, ' ').slice(0, 220)}`);
  expect(tableCount).toBe(0);
  expect(errors).toEqual([]);
  // 结论：要取联机端状态快照，必须起 server/index.js（ws 3001）或打通 PeerJS 信令，
  //       且需 src/ 暴露 rng 注入与状态导出钩子；二者均超出本轮授权。
});

test.describe('L3 A12 严格双端 UI 状态快照逐字段 diff（真实可跑）', () => {
  const WS_PORT = 3001;
  const HEALTH_URL = `http://127.0.0.1:${WS_PORT}/healthz`;
  const SEED = 66;
  let wsServer: ChildProcess | null = null;

  test.beforeAll(async () => {
    // 端口被占用即失败；不复用、不误杀常驻服务。
    try {
      const res = await fetch(HEALTH_URL);
      if (res.ok) throw new Error(`端口 ${WS_PORT} 已有服务占用，L3 测试实例拒绝复用`);
    } catch (err) {
      if (err instanceof Error && err.message.includes('拒绝复用')) throw err;
    }
    wsServer = spawn(process.execPath, ['server/index.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(WS_PORT),
        HOST: '127.0.0.1',
        GD_TEST_SEED: String(SEED),
        GD_TEST_FIRST_SEAT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    wsServer.stdout?.on('data', () => {});
    wsServer.stderr?.on('data', (d) => console.log(`[L3 ws stderr] ${String(d).trim()}`));

    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (wsServer.exitCode !== null) throw new Error(`L3 ws 服务提前退出: exit=${wsServer.exitCode}`);
      try {
        const res = await fetch(HEALTH_URL);
        if (res.ok) return;
      } catch { /* 尚未监听 */ }
      await delay(100);
    }
    throw new Error('L3 ws 服务 15s 内未通过 /healthz');
  });

  test.afterAll(async () => {
    if (!wsServer || wsServer.exitCode !== null) return;
    wsServer.kill('SIGTERM');
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && wsServer.exitCode === null) await delay(100);
    if (wsServer.exitCode === null) wsServer.kill('SIGKILL');
  });

  interface HookSnapshot {
    state: GDGameState | null;
    uiState: GDGameState | null;
    seat: number;
    transport: string;
    roomCode: string;
    status?: string;
    role?: string;
  }

  async function readSnapshot(page: Page): Promise<HookSnapshot> {
    return page.evaluate(() => {
      const hooks = (window as any).__GD_TEST_HOOKS__;
      const api = hooks?.local || hooks?.online;
      if (!api) throw new Error('DEV 测试钩子未安装');
      return api.getSnapshot();
    });
  }

  async function readDom(page: Page) {
    return page.evaluate(() => ({
      handLabels: Array.from(document.querySelectorAll('.gd-hand [aria-label]'))
        .map((e) => e.getAttribute('aria-label') || ''),
      counts: Array.from(document.querySelectorAll('.gd-seat-count'))
        .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()),
      turnHint: (document.querySelector('.gd-center-play .gd-freetext')?.textContent || '').trim(),
      table: !!document.querySelector('.gd-table.gd3-stage'),
    }));
  }

  async function waitFor(
    page: Page,
    pred: (s: HookSnapshot) => boolean,
    label: string,
    timeout = 20_000,
  ): Promise<HookSnapshot> {
    const deadline = Date.now() + timeout;
    let last: HookSnapshot | null = null;
    while (Date.now() < deadline) {
      last = await readSnapshot(page);
      if (pred(last)) return last;
      await page.waitForTimeout(100);
    }
    throw new Error(`等待超时: ${label}; 最后快照=${JSON.stringify(last?.uiState?.current)}/${last?.status || ''}`);
  }

  function chooseAction(st: GDGameState): number[] | null {
    const hand = st.hands[st.current];
    if (!hand || hand.length === 0) return null;
    if (!st.lastPlay) {
      const ids = smallestLeadIds(hand, st.level);
      return ids.length ? ids : [hand[0].id];
    }
    const prev = analyzePlay(st.lastPlay.cards, st.level);
    if (!prev) return null;
    const beats = allBeats(hand, prev, st.level);
    return beats.length ? beats[0].map((c) => c.id) : null;
  }

  async function act(page: Page, action: number[] | null): Promise<void> {
    const ok = await page.evaluate((a) => {
      const hooks = (window as any).__GD_TEST_HOOKS__;
      const api = hooks?.local || hooks?.online;
      if (!api) return false;
      return api.act(a === null ? { type: 'pass' } : { type: 'play', ids: a });
    }, action);
    expect(ok, `动作未被组件接受: ${action === null ? 'pass' : action.join(',')}`).toBe(true);
  }

  function assertParity(a: HookSnapshot, b: HookSnapshot, label: string): void {
    expect(a.uiState, `${label}: 单机 uiState 缺失`).not.toBeNull();
    expect(b.uiState, `${label}: 联机 uiState 缺失`).not.toBeNull();
    const la = a.uiState!;
    const lb = b.uiState!;
    const diffs = diffSnapshots(snapshot(la), snapshot(lb));
    expect(diffs, `${label}: 逐字段 diff 非空 → ${diffs.map((d) => `${d.field}: ${d.a} ≠ ${d.b}`).slice(0, 4).join('\n')}`).toEqual([]);
    // 显式断言核心字段，避免“只比部分字段”的误读
    expect(la.hands, `${label}: hands`).toEqual(lb.hands);
    expect(la.current, `${label}: current`).toBe(lb.current);
    expect(la.lastPlay, `${label}: lastPlay`).toEqual(lb.lastPlay);
    expect(la.finished, `${label}: finished`).toEqual(lb.finished);
  }

  test('A12/L3：?popup=gd-ai 与 ?popup=gd-online 经 3 回合相同动作后 GDGameState 逐字段一致', async ({ browser }) => {
    // 3 回合 × 双端 AI 托管 + 启动 ws 实例，给足真实等待时间；不重试、不跳过、不放宽断言。
    test.setTimeout(120_000);
    test.info().annotations.push({
      type: 'evidence-level',
      description: 'L3 A12 严格双端 UI 快照 diff：真实组件 + 真实 ws 服务 + 3 回合相同动作序列；非 L1/L2 替代',
    });
    const ctxLocal = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const ctxOnline = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const local = await ctxLocal.newPage();
    const online = await ctxOnline.newPage();
    const errors: string[] = [];
    local.on('pageerror', (e) => errors.push(`local:${e.message}`));
    online.on('pageerror', (e) => errors.push(`online:${e.message}`));

    try {
      await local.goto(`${BASE_URL}/?popup=gd-ai&test=1&seed=${SEED}&ai=master`);
      await online.goto(`${BASE_URL}/?popup=gd-online&test=1`);

      await expect(local.locator('.gd-table.gd3-stage')).toBeVisible({ timeout: 20_000 });
      await expect(online.locator('.gd-online-card')).toBeVisible({ timeout: 20_000 });
      // 单人 + 3AI，服务端权威通道；大师难度 mistakeChance=0，双端 AI 决策确定。
      await online.getByRole('button', { name: '3 个' }).click();
      await online.getByRole('button', { name: '大师' }).click();
      await online.getByRole('button', { name: '创建房间' }).click();
      await expect(online.locator('.gd-room-code b')).toHaveText(/^[A-Z2-9]{6}$/, { timeout: 15_000 });
      await online.getByRole('button', { name: /开始对局/ }).click();
      await expect(online.locator('.gd-table.gd3-stage')).toBeVisible({ timeout: 20_000 });

      const s0Local = await waitFor(local, (s) => s.uiState?.current === 0 && s.uiState.phase === 'playing', '单机首手');
      const s0Online = await waitFor(online, (s) => s.uiState?.current === 0 && s.transport === 'server' && s.uiState.phase === 'playing', '联机首手');
      expect(s0Online.transport).toBe('server');
      expect(s0Online.roomCode).toMatch(/^[A-Z2-9]{6}$/);
      expect(s0Local.seat).toBe(0);
      expect(s0Online.seat).toBe(0);
      // 发牌动画结束，DOM 快照才稳定（不是放宽断言）
      await local.waitForTimeout(1300);
      await online.waitForTimeout(1300);

      const actions: (number[] | null)[] = [];
      for (let turn = 1; turn <= 3; turn++) {
        const beforeLocal = await waitFor(local, (s) => s.uiState?.current === 0 && s.uiState.phase === 'playing', `第${turn}回合单机轮到玩家`);
        const beforeOnline = await waitFor(online, (s) => s.uiState?.current === 0 && s.uiState.phase === 'playing', `第${turn}回合联机轮到玩家`);
        assertParity(beforeLocal, beforeOnline, `第${turn}回合-动作前`);

        const beforeFp = stable(beforeLocal.uiState!);
        const action = chooseAction(beforeLocal.uiState!);
        actions.push(action);
        await act(local, action);
        await act(online, action);

        const afterLocal = await waitFor(
          local,
          (s) => s.uiState?.current === 0 && stable(s.uiState) !== beforeFp,
          `第${turn}回合单机回到玩家`,
        );
        const afterOnline = await waitFor(
          online,
          (s) => s.uiState?.current === 0 && stable(s.uiState) !== beforeFp,
          `第${turn}回合联机回到玩家`,
        );
        assertParity(afterLocal, afterOnline, `第${turn}回合-动作后`);

        const domLocal = await readDom(local);
        const domOnline = await readDom(online);
        expect(domLocal.table, `第${turn}回合单机牌桌`).toBe(true);
        expect(domOnline.table, `第${turn}回合联机牌桌`).toBe(true);
        expect(domOnline.handLabels, `第${turn}回合 DOM 手牌`).toEqual(domLocal.handLabels);
        expect(domOnline.counts, `第${turn}回合 DOM 剩余张数`).toEqual(domLocal.counts);
        expect(domOnline.turnHint, `第${turn}回合 DOM 轮次提示`).toBe(domLocal.turnHint);
        console.log(`[L3 turn#${turn}] action=${action === null ? 'pass' : action.join(',')} fields=${SNAPSHOT_FIELDS.length} diffs=0 dom=${domLocal.handLabels.length}张`);
      }

      expect(actions.filter((a) => a !== null).length).toBeGreaterThanOrEqual(2);
      expect(errors).toEqual([]);
      console.log(`[L3 PASS] seed=${SEED} transport=server room=${s0Online.roomCode} turns=3 fields=${SNAPSHOT_FIELDS.length} skipped=0`);
    } finally {
      await ctxLocal.close();
      await ctxOnline.close();
    }
  });
});
