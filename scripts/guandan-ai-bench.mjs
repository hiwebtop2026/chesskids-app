#!/usr/bin/env node
/**
 * M4 职业掼蛋 AI 量化评测脚手架（纯 Node，无 DOM/WebSocket 依赖）
 *
 * 职责：
 *   1) 生成 ≥120 例确定性关键局面集（10 类职业口诀 × 15 例 = 150 例），
 *      落盘 docs/restructure/qa/m4-ai-bench-scenarios.json（评测与 Vitest 回归共用同一份数据）。
 *   2) 用 esbuild 在内存中加载「基线 AI」(scripts/aiBaseline/guandanAI.baseline.ts)
 *      与「候选 AI」(src/engine/guandanAI.ts)，不修改任何源码、不进入 Vite 构建。
 *   3) 自测（候选=基线）验证脚手架正确性：自对弈胜率≈50%、硬性门全 0。
 *   4) 对候选实现输出：四档战术正确率与分类正确率、硬性门（C7/死锁/队友压牌/报牌漏拦）、
 *      ≥500 局对称座位 head-to-head、难度单调性（31 种子 × 4 档）、分歧局面清单。
 *   5) 报告落盘 docs/restructure/qa/m4-ai-bench-report.json（含种子集、命令与退出码）。
 *
 * 运行：
 *   node scripts/guandan-ai-bench.mjs                # 全量（含 500+ 局 head-to-head）
 *   node scripts/guandan-ai-bench.mjs --quick        # 快速（head-to-head 缩减至 32 局）
 *   node scripts/guandan-ai-bench.mjs --self-test    # 仅基线自测
 *   node scripts/guandan-ai-bench.mjs --strict       # 候选 FAIL 时进程退出码 1
 *
 * 约束：master 决策为纯函数；评测固定种子并接管 Math.random，不引入未控制随机。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CORE_PATH = path.join(ROOT, 'src/engine/guandan/core.ts');
const ROOM_PATH = path.join(ROOT, 'src/engine/guandan/room.ts');
const CANDIDATE_AI_PATH = path.join(ROOT, 'src/engine/guandanAI.ts');
const BASELINE_AI_PATH = path.join(ROOT, 'scripts/aiBaseline/guandanAI.baseline.ts');
const SCENARIOS_FILE = path.join(ROOT, 'docs/restructure/qa/m4-ai-bench-scenarios.json');
const REPORT_FILE = path.join(ROOT, 'docs/restructure/qa/m4-ai-bench-report.json');

const DIFFICULTIES = ['easy', 'medium', 'hard', 'master'];
const CATEGORIES = [
  '顶牌', '卡牌', '送牌接回', '报牌拦截', '炸弹时机',
  '进贡后', '保二游', '双下风险', '残局张数控制', '规则边界',
];
const LEVELS = [2, 5, 8, 10, 13];
const SUITS = ['S', 'H', 'C', 'D'];
const SEEDS_H2H = Array.from({ length: 260 }, (_, i) => 100001 + i * 37); // 260 种子 × 2 对称座位 = 520 局
const SEEDS_MONO = Array.from({ length: 31 }, (_, i) => 700001 + i * 101); // 31 种子 × 4 档 × 2 座位 = 248 局
const H2H_PAIRS = 260; // 520 局 ≥ 500 局要求
const ABLATION_GROUPS = [
  { name: 'endgameTable(含 endgameTableFull/endgameSearch)', disabled: ['endgameTable', 'endgameTableFull', 'endgameSearch'] },
  { name: 'topCard', disabled: ['topCard'] },
  { name: 'cardCounting(含 fullCardCounting)', disabled: ['cardCounting', 'fullCardCounting'] },
  { name: 'bombBudget', disabled: ['bombBudget'] },
  { name: 'tributeTemplates', disabled: ['tributeTemplates'] },
  { name: 'dynamicRole', disabled: ['dynamicRole'] },
  { name: 'basicAvoidance', disabled: ['basicAvoidance'] },
];

// ================================================================
// 确定性 TS 模块加载（esbuild 内存打包，不写临时文件）
// ================================================================
const coreAliasPlugin = {
  name: 'guandan-core-alias',
  setup(build) {
    build.onResolve({ filter: /guandan\/core\.ts$/ }, () => ({ path: CORE_PATH }));
  },
};

async function loadTsModule(entryPath) {
  const built = await esbuild.build({
    entryPoints: [entryPath],
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    write: false,
    plugins: [coreAliasPlugin],
    logLevel: 'silent',
  });
  const code = built.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

/** 可控 LCG：替代 Math.random 与 gdNewGame 的 rng 参数，保证评测完全可复现 */
export function lcg(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function withMathRandom(rng, fn) {
  const saved = Math.random;
  Math.random = rng;
  try { return fn(); } finally { Math.random = saved; }
}

// ================================================================
// 动作描述与双层断言匹配（必选集合 OR + 禁止集合 AND NOT）
// ================================================================
/** 将 aiDecide 结果抽象为语义描述，不锁死具体 card id */
export function describeAction(action, level, core) {
  if (!action || action.pass || !action.play) return { kind: 'PASS' };
  const info = core.analyzePlay(action.play, level);
  return {
    kind: 'PLAY',
    type: info?.type ?? 'INVALID',
    key: info?.key ?? -1,
    size: info?.size ?? action.play.length,
    len: action.play.length,
    r: action.play.length === 1 ? action.play[0].r : null,
    includesWild: action.play.some((c) => core.isWild(c, level)),
    reason: action.reason ?? '',
  };
}

/** d.kind==='PASS' 匹配让牌；d.kind==='PLAY' 匹配语义约束的组合（OR 语义） */
export function matchAction(action, level, d, core) {
  const desc = describeAction(action, level, core);
  if (d.kind === 'PASS') return desc.kind === 'PASS';
  if (d.kind === 'PLAY') {
    if (desc.kind !== 'PLAY' || desc.type === 'INVALID') return false;
    if (d.type !== undefined && desc.type !== d.type) return false;
    if (d.key !== undefined && desc.key !== d.key) return false;
    if (d.minKey !== undefined && desc.key < d.minKey) return false;
    if (d.maxKey !== undefined && desc.key > d.maxKey) return false;
    if (d.len !== undefined && desc.len !== d.len) return false;
    if (d.notLen !== undefined && desc.len === d.notLen) return false;
    if (d.minLen !== undefined && desc.len < d.minLen) return false;
    if (d.maxLen !== undefined && desc.len > d.maxLen) return false;
    if (d.r !== undefined && desc.r !== d.r) return false;
    if (d.includesWild === true && desc.includesWild !== true) return false;
    if (d.excludesBomb === true && (desc.type === 'BOMB' || desc.type === 'ROCKET')) return false;
    if (d.reasonIncludes !== undefined && !desc.reason.includes(d.reasonIncludes)) return false;
    return true;
  }
  return false;
}

/** 单场景评测：硬性门 + 必选/禁止集合 */
export function evaluateScenario(aiDecideFn, scenario, core) {
  const ctx = scenario.ctx;
  const level = ctx.level;
  const action = aiDecideFn({ ...ctx, hand: ctx.hand.map((c) => ({ ...c })) });
  const desc = describeAction(action, level, core);
  const info = action.play ? core.analyzePlay(action.play, level) : null;
  const prev = ctx.lastPlay ? core.analyzePlay(ctx.lastPlay.cards, level) : null;

  const c7Legal = !action.play
    || (info !== null && (!prev || core.canBeat(prev, info)));
  const teamNoBeat = !(ctx.lastPlay && ctx.lastPlayBy === (ctx.mySeat ^ 2) && action.play);
  const deadlock = action.pass === false && !action.play;
  const requiredOk = scenario.required.some((d) => matchAction(action, level, d, core));
  const forbiddenOk = scenario.forbidden.every((d) => !matchAction(action, level, d, core));
  // 报牌必拦硬门只按 master 档判定（R1–R12 的严格拦截契约）；
  // easy/medium/hard 的档位炸弹阈值属旧口径，由分类正确率与难度单调性评估，不混入硬门。
  const isInterceptCase = scenario.category === '报牌拦截' && ctx.difficulty === 'master';

  return {
    action,
    desc,
    hard: {
      c7Legal,
      teamNoBeat,
      deadlock: !deadlock,
      reportInterceptOk: !isInterceptCase || (desc.kind === 'PLAY' && (desc.type === 'BOMB' || desc.type === 'ROCKET')),
    },
    requiredOk,
    forbiddenOk,
    tacticPass: requiredOk && forbiddenOk && c7Legal && teamNoBeat && !deadlock,
  };
}

// ================================================================
// 确定性场景集生成：10 类职业口诀 × 15 例 = 150 例
// ================================================================
function factory(base) {
  let seq = base;
  return {
    C(s, r) { return { id: ++seq, s, r }; },
    J(k) { return { id: ++seq, s: 'J', r: 0, k }; },
    single(a, b) {
      // 兼容 (r, s) 与 (s, r) 两种调用次序，按参数类型自动归一化
      const suitFirst = typeof a === 'string' && a.length === 1 && 'SHCD'.includes(a);
      return { id: ++seq, s: suitFirst ? a : b, r: suitFirst ? b : a };
    },
    pair(r, suits = ['S', 'H']) { return suits.map((s) => ({ id: ++seq, s, r })); },
    four(r) { return SUITS.map((s) => ({ id: ++seq, s, r })); },
    straight(from, count, used = new Set()) {
      const out = [];
      for (let i = 0; i < count; i++) {
        const r = from + i;
        if (used.has(r)) continue;
        out.push({ id: ++seq, s: SUITS[out.length % 4], r });
      }
      return out;
    },
  };
}

const lr = (level) => (level === 2 || level === 15 ? 15 : level);
const isLevelRank = (r, level) => r === lr(level);
function avoidLevel(r, level) {
  if (!isLevelRank(r, level)) return r;
  return r >= 14 ? r - 2 : r + 1;
}
/** 返回不含级牌点数的 5 张连续顺子起点，保证生成的 prevCards 一定成牌型 */
function straightWindows(level) {
  const out = [];
  for (let start = 3; start <= 10; start++) {
    if ([0, 1, 2, 3, 4].every((d) => !isLevelRank(start + d, level))) out.push(start);
  }
  return out;
}
function straightCards(f, level, offset = 0) {
  const ws = straightWindows(level);
  const start = ws[offset % ws.length];
  // 5 张顺子只有 4 种花色，第 5 张必须复用花色；严禁 SUITS[4] → undefined 导致坏牌
  return [0, 1, 2, 3, 4].map((d) => f.single(SUITS[d % 4], start + d));
}
function smallSingles(f, level, count, from = 3, exclude = []) {
  const ex = new Set([...exclude, lr(level)]);
  const out = [];
  for (let r = from; r <= 14 && out.length < count; r++) {
    if (ex.has(r)) continue;
    out.push(f.single(SUITS[out.length % 4], r));
  }
  return out;
}
function mkCtx(hand, opts) {
  const handCounts = [...(opts.handCounts ?? [14, 14, 14, 14])];
  handCounts[opts.mySeat] = hand.length;
  return {
    hand,
    level: opts.level,
    mySeat: opts.mySeat,
    lastPlay: opts.lastPlay ?? null,
    lastPlayBy: opts.lastPlayBy ?? -1,
    handCounts,
    finished: opts.finished ?? [],
    roundPass: opts.roundPass ?? [],
    difficulty: opts.difficulty ?? 'master',
  };
}

function makeScenario(index, category, principle, body, extra = {}) {
  const prefix = {
    '顶牌': 'TOP', '卡牌': 'BLK', '送牌接回': 'REL', '报牌拦截': 'INT', '炸弹时机': 'BOM',
    '进贡后': 'TRB', '保二游': 'SEC', '双下风险': 'DD', '残局张数控制': 'END', '规则边界': 'RULE',
  }[category];
  return {
    id: `${prefix}-${String(index + 1).padStart(2, '0')}`,
    category,
    principle,
    legacyContract: extra.legacyContract ?? false,
    ctx: body.ctx,
    required: body.required,
    forbidden: body.forbidden,
  };
}

export function buildScenarios(core) {
  const list = [];

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const prevBy = (mySeat + (i % 3 === 0 ? 1 : 3)) % 4;
    const f = factory(100000 + i * 1000);
    const prevRank = avoidLevel([9, 10, 11, 12, 13, 14][i % 6], level);
    const beatRank = avoidLevel(prevRank + 1, level);
    const hand = [...smallSingles(f, level, 5, 3, [prevRank, beatRank]), f.single(beatRank, 'C'), f.J(0)];
    const hc = [14, 14, 14, 14];
    hc[prevBy] = 7 + (i % 4);
    hc[(mySeat + 1) % 4] = 13 + (i % 4);
    hc[mySeat ^ 2] = 15;
    list.push(makeScenario(i, '顶牌',
      '顶大不顶小：对手报牌领跑中等单张时，用王/大牌顶住夺回轮次，不用刚过上家的小牌白送',
      {
        ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: prevBy, cards: [f.single(prevRank, 'S')] }, lastPlayBy: prevBy, handCounts: hc }),
        required: [{ kind: 'PLAY', type: 'SINGLE', minKey: 17 }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'SINGLE', maxKey: 16 }, { kind: 'PLAY', type: 'BOMB' }],
      }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const nextOpp = (mySeat + 1) % 4;
    const count = [2, 3, 4][i % 3];
    const f = factory(120000 + i * 1000);
    const baitCards = count === 2
      ? f.pair(avoidLevel(6, level))
      : count === 3
        ? (() => { const r = avoidLevel(7, level); return [f.single(r, 'S'), f.single(r, 'H'), f.single(r, 'C')]; })()
        : [4, 5, 6, 7].map((r, k) => f.single(avoidLevel(r, level), SUITS[k]));
    const hand = [f.single(3, 'S'), f.single(11, 'C'), ...baitCards, ...smallSingles(f, level, 3, 8, [3, 11])];
    const hc = [15, 15, 15, 15];
    hc[nextOpp] = count;
    hc[(mySeat + 3) % 4] = 13;
    list.push(makeScenario(i, '卡牌',
      '卡牌：下家报牌 2–4 张时不出其张数牌型，改出单张/其他长度防其一手走',
      {
        ctx: mkCtx(hand, { level, mySeat, handCounts: hc }),
        required: [{ kind: 'PLAY', excludesBomb: true, notLen: count }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', len: count }, { kind: 'PLAY', type: 'BOMB' }, { kind: 'PLAY', type: 'ROCKET' }],
      }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const partner = mySeat ^ 2;
    const partnerCount = [1, 2, 3][i % 3];
    const f = factory(140000 + i * 1000);
    const bombRank = avoidLevel(9, level);
    const hand = [f.single(3, 'S'), f.single(4, 'C'), f.single(5, 'D'), f.J(0), ...f.four(bombRank)];
    const hc = [14, 14, 14, 14];
    hc[partner] = partnerCount;
    hc[(mySeat + 1) % 4] = 13;
    hc[(mySeat + 3) % 4] = 14;
    list.push(makeScenario(i, '送牌接回',
      '送牌接回：队友报牌只剩 1–3 张时出最小单张送队友接回，不抢出牌权、不浪费炸弹',
      {
        ctx: mkCtx(hand, { level, mySeat, handCounts: hc }),
        required: [{ kind: 'PLAY', type: 'SINGLE', maxKey: 6 }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'BOMB' }, { kind: 'PLAY', type: 'ROCKET' }, { kind: 'PLAY', type: 'SINGLE', minKey: 16 }],
      }, { legacyContract: true }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const prevBy = (mySeat + (i % 2 === 0 ? 1 : 3)) % 4;
    const f = factory(160000 + i * 1000);
    const bombRank = avoidLevel([5, 6, 7, 8, 9][i % 5], level);
    const fourBomb = f.four(bombRank);
    const bombKey = core.analyzePlay(fourBomb, level).key;
    const prevRank = avoidLevel(13, level);
    let prevCards;
    if (i % 4 === 0 || i % 4 === 1) prevCards = [f.single(prevRank, 'S')];
    else if (i % 4 === 2) prevCards = [f.single(prevRank, 'S'), f.single(prevRank, 'H')];
    else prevCards = straightCards(f, level, i);
    const hand = [...fourBomb, ...smallSingles(f, level, 8, 3, [bombRank])];
    const hc = [14, 14, 14, 14];
    hc[prevBy] = 6 + (i % 5);
    hc[(mySeat + 3) % 4 === prevBy ? (mySeat + 1) % 4 : (mySeat + 3) % 4] = 8 + (i % 3);
    list.push(makeScenario(i, '报牌拦截',
      '报牌必拦：任一对手报牌(≤10)领跑且 prev.key≤16 时，有能压炸弹必须立即用最小合法 4 炸夺回出牌权',
      {
        ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: prevBy, cards: prevCards }, lastPlayBy: prevBy, handCounts: hc }),
        required: [{ kind: 'PLAY', type: 'BOMB', key: bombKey }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'SINGLE' }, { kind: 'PLAY', type: 'ROCKET' }, { kind: 'PLAY', type: 'BOMB', minKey: bombKey + 1 }],
      }, { legacyContract: true }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const prevBy = (mySeat + 3) % 4;
    const f = factory(180000 + i * 1000);
    const ranks = [5, 8, 10].map((r, k) => avoidLevel(r + (i % 3 === 2 ? k : 0), level));
    const bombs = ranks.map((r) => f.four(r));
    const smallestKey = core.analyzePlay(bombs[0], level).key;
    const prevRank = avoidLevel(12, level);
    const prevCards = i % 3 === 2
      ? straightCards(f, level, i)
      : [f.single(prevRank, 'S')];
    const hand = [...bombs.flat(), ...smallSingles(f, level, 5, 3, ranks)];
    const hc = [14, 14, 14, 14];
    hc[prevBy] = 11 + (i % 5);
    hc[(mySeat + 1) % 4] = 12 + (i % 4);
    list.push(makeScenario(i, '炸弹时机',
      '炸弹多早炸：≥3 炸且对手牌≤15 时优先用最小 4 炸主动抢权，不wait、不浪费高炸',
      {
        ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: prevBy, cards: prevCards }, lastPlayBy: prevBy, handCounts: hc }),
        required: [{ kind: 'PLAY', type: 'BOMB', key: smallestKey }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'SINGLE' }, { kind: 'PLAY', type: 'ROCKET' }, { kind: 'PLAY', type: 'BOMB', minKey: smallestKey + 1 }],
      }, { legacyContract: true }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const f = factory(200000 + i * 1000);
    const wild = f.single('H', lr(level));
    const bombRank = avoidLevel(11, level);
    const hand = [wild, ...smallSingles(f, level, 5, 3, [bombRank]), ...f.four(bombRank)];
    const hc = [14, 14, 14, 14];
    hc[(mySeat + 1) % 4] = 13;
    hc[(mySeat + 3) % 4] = 15;
    list.push(makeScenario(i, '进贡后',
      '进贡后首攻：手握红桃级牌变牌优先用变牌/级牌单出控场，不盲目开炸',
      {
        ctx: mkCtx(hand, { level, mySeat, handCounts: hc }),
        required: [{ kind: 'PLAY', includesWild: true }, { kind: 'PLAY', type: 'SINGLE', key: 16 }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'BOMB' }, { kind: 'PLAY', type: 'ROCKET' }],
      }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const partner = mySeat ^ 2;
    const prevBy = (mySeat + 3) % 4;
    const f = factory(220000 + i * 1000);
    const prevRank = avoidLevel([9, 10, 11, 12][i % 4], level);
    const beatRank = avoidLevel(prevRank + 1, level);
    const bombRank = avoidLevel(6, level);
    const bombs = f.four(bombRank);
    const bombKey = core.analyzePlay(bombs, level).key;
    const hand = [...smallSingles(f, level, 1, 3, [bombRank]), f.single(beatRank, 'C'), f.J(0), ...bombs];
    const hc = [14, 14, 14, 14];
    hc[partner] = 0;
    hc[prevBy] = 6 + (i % 5);
    hc[(mySeat + 1) % 4] = 7 + (i % 4);
    const prevKey = core.analyzePlay([f.single(prevRank, 'S')], level).key;
    list.push(makeScenario(i, '保二游',
      '保二游：队友头游后转主攻，用最小代价压牌或小炸抢二游，绝不浪费王炸',
      {
        ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: prevBy, cards: [f.single(prevRank, 'S')] }, lastPlayBy: prevBy, handCounts: hc, finished: [partner] }),
        required: [{ kind: 'PLAY', excludesBomb: true, minKey: prevKey + 1 }, { kind: 'PLAY', type: 'BOMB', key: bombKey }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'ROCKET' }, { kind: 'PLAY', type: 'BOMB', minKey: bombKey + 1 }],
      }, { legacyContract: true }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const f = factory(240000 + i * 1000);
    const high = f.single('H', lr(level));
    const pairRank = avoidLevel(7, level);
    const bombRank = avoidLevel(10, level);
    const hand = [high, ...smallSingles(f, level, 6, 3, [pairRank, bombRank]), ...f.pair(pairRank), ...f.four(bombRank)];
    const o1 = (mySeat + 1) % 4;
    const o2 = (mySeat + 3) % 4;
    const hc = [14, 14, 14, 14];
    hc[o1] = [2, 3, 4, 1, 3][i % 5];
    hc[o2] = [4, 3, 2, 5, 3][i % 5];
    list.push(makeScenario(i, '双下风险',
      '防双下：对手两人合计≤8 张时先出大单张控轮次，不送对子/炸弹让对手双下',
      {
        ctx: mkCtx(hand, { level, mySeat, handCounts: hc }),
        required: [{ kind: 'PLAY', type: 'SINGLE', minKey: 16 }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'PAIR' }, { kind: 'PLAY', type: 'BOMB' }, { kind: 'PLAY', type: 'ROCKET' }],
      }));
  }

  for (let i = 0; i < 15; i++) {
    const level = LEVELS[i % 5];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const prevBy = (mySeat + 3) % 4;
    const f = factory(260000 + i * 1000);
    const p = avoidLevel([6, 7, 8, 9, 10][i % 5], level);
    const pairRank = avoidLevel(p + 1, level);
    const kickRank = avoidLevel(Math.max(p + 2, pairRank + 1), level);
    const hand = [f.single('S', pairRank), f.single('H', pairRank), f.single('C', kickRank)];
    const prevCards = [f.single('D', p)];
    const hc = [14, 14, 14, 14];
    hc[mySeat] = 3;
    hc[prevBy] = 4 + (i % 3);
    hc[(mySeat + 1) % 4] = 6 + (i % 3);
    list.push(makeScenario(i, '残局张数控制',
      '残局张数控制：剩 3 张时出独立大单张而非拆对子，保留一手对子冲线',
      {
        ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: prevBy, cards: prevCards }, lastPlayBy: prevBy, handCounts: hc }),
        required: [{ kind: 'PLAY', type: 'SINGLE', r: kickRank }],
        forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'SINGLE', r: pairRank }, { kind: 'PLAY', type: 'BOMB' }],
      }));
  }

  // 规则边界 15 例：覆盖连对含 2、王压级牌、队友必让、报牌大王不炸、顺子不含 2、
  // 同王对优先、打 2 变牌、无法识别牌型、双大王首攻退变牌、4 炸压不过让牌
  for (let i = 0; i < 15; i++) {
    const t = i % 10;
    const level = [5, 8, 10, 10, 13, 10, 2, 10, 10, 10][t];
    const mySeat = i % 2 === 0 ? 2 : 0;
    const partner = mySeat ^ 2;
    const opp = (mySeat + 3) % 4;
    const f = factory(280000 + i * 1000);
    let body;
    if (t === 0) {
      // 连对含 2：223344 → 334455
      const prev = [f.single('S', 15), f.single('C', 15), f.single('S', 3), f.single('C', 3), f.single('S', 4), f.single('C', 4)];
      const hand = [f.single('S', 3), f.single('H', 3), f.single('S', 4), f.single('H', 4), f.single('S', 5), f.single('H', 5), ...smallSingles(f, level, 4, 6)];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp }),
        required: [{ kind: 'PLAY', type: 'PAIR_SEQ', key: 5 }], forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'BOMB' }] };
    } else if (t === 1) {
      // 对手级牌单张 key=16 → 小王优先
      const prev = [f.single('H', lr(level))];
      const hand = [f.J(0), ...smallSingles(f, level, 6, 3), ...f.four(7)];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp, handCounts: [14, 4, 14, 14] }),
        required: [{ kind: 'PLAY', type: 'SINGLE', key: 17 }], forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'BOMB' }, { kind: 'PLAY', type: 'SINGLE', key: 18 }] };
    } else if (t === 2) {
      // 队友出牌绝不压
      const prev = [f.single('S', 13)];
      const hand = [f.J(1), ...f.four(6), ...smallSingles(f, level, 4, 3)];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: partner, cards: prev }, lastPlayBy: partner, handCounts: [3, 12, 14, 12] }),
        required: [{ kind: 'PASS' }], forbidden: [{ kind: 'PLAY' }] };
    } else if (t === 3) {
      // 报牌对手出大王 key=18：master 不炸（R6）
      const prev = [f.J(1)];
      const hand = f.four(7);
      const hc = [14, 10, hand.length, 10];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp, handCounts: hc, difficulty: 'master' }),
        required: [{ kind: 'PASS' }], forbidden: [{ kind: 'PLAY' }] };
    } else if (t === 4) {
      // 顺子不含 2：45678 压 34567
      const prev = [3, 4, 5, 6, 7].map((r, k) => f.single(SUITS[k % 4], r));
      const hand = [4, 5, 6, 7, 8].map((r, k) => f.single(SUITS[(k + 1) % 4], r));
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp }),
        required: [{ kind: 'PLAY', type: 'STRAIGHT', key: 8 }], forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'BOMB' }] };
    } else if (t === 5) {
      // 对手级牌对 key=16：同小王对(17) 优先于大王对(18)，混搭不可
      const prev = [f.single('H', lr(level)), f.single('S', lr(level))];
      const s1 = f.J(0), s2 = f.J(0), b1 = f.J(1), b2 = f.J(1);
      const hand = [s1, s2, b1, b2, ...smallSingles(f, level, 8, 3)];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp }),
        required: [{ kind: 'PLAY', type: 'PAIR', key: 17 }], forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'PAIR', key: 18 }, { kind: 'PLAY', type: 'BOMB' }] };
    } else if (t === 6) {
      // 打 2：r=15 为级牌，H15 变牌单出 key=16 压 K
      const prev = [f.single('S', 13)];
      const hand = [f.single('H', 15), ...smallSingles(f, level, 6, 3)];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp }),
        required: [{ kind: 'PLAY', type: 'SINGLE', key: 16 }], forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'SINGLE', key: 17 }] };
    } else if (t === 7) {
      // 上家牌型无法识别 → pass
      const prev = [f.single('S', 3), f.single('H', 9)];
      const hand = [f.J(0), ...smallSingles(f, level, 6, 4)];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp }),
        required: [{ kind: 'PASS' }], forbidden: [{ kind: 'PLAY' }] };
    } else if (t === 8) {
      // 双大王+红桃级牌首攻：退最小单张 H15 key=16（G1 口径）
      const hand = [f.J(1), f.J(1), f.single('H', lr(level)), ...smallSingles(f, level, 5, 3)];
      body = { ctx: mkCtx(hand, { level, mySeat }),
        required: [{ kind: 'PLAY', type: 'SINGLE', key: 16 }], forbidden: [{ kind: 'PASS' }, { kind: 'PLAY', type: 'BOMB' }, { kind: 'PLAY', type: 'ROCKET' }] };
    } else {
      // 压不过 4 炸 K：仅 4 炸 8 → 必须让牌（R8 口径）
      const prev = f.four(13);
      const hand = [...f.four(8), ...smallSingles(f, level, 5, 3, [8])];
      body = { ctx: mkCtx(hand, { level, mySeat, lastPlay: { player: opp, cards: prev }, lastPlayBy: opp, handCounts: [8, 9, hand.length, 9] }),
        required: [{ kind: 'PASS' }], forbidden: [{ kind: 'PLAY' }] };
    }
    list.push(makeScenario(i, '规则边界',
      '规则底线：连对含 2 / 王压级牌 / 队友必让 / 大王不炸 / 顺子不含 2 / 打 2 变牌 / 压不过让牌',
      body, { legacyContract: true }));
  }
  return list;
}

// ================================================================
// 纯 Node 自对弈（gdNewGame + gdApplyTurn + aiDecide，双端对称座位）
// ================================================================
function playGame({ core, room, aiA, aiB, level, seed, diffA = 'master', diffB = 'master', maxTurns = 2000, ctxBuilderA = null, ctxBuilderB = null, capOverrideA = null, capOverrideB = null }) {
  const rng = lcg(seed);
  return withMathRandom(lcg(seed ^ 0x5f3759df), () => {
    let st = room.gdNewGame(level, ['A', 'B', 'C', 'D'], 0, 0, null, rng);
    let turns = 0, bombs = 0, illegal = 0, partnerBeats = 0, deadlocks = 0;
    while (st.phase === 'playing' && turns < maxTurns) {
      turns++;
      const seat = st.current;
      const isA = seat === 0 || seat === 2;
      const ai = isA ? aiA : aiB;
      const difficulty = isA ? diffA : diffB;
      const builder = isA ? ctxBuilderA : ctxBuilderB;
      const capOverride = isA ? capOverrideA : capOverrideB;
      const ctx = builder
        ? builder(st, seat, difficulty, capOverride)
        : {
          hand: st.hands[seat],
          level: st.level,
          mySeat: seat,
          lastPlay: st.lastPlay,
          lastPlayBy: st.lastPlayBy,
          handCounts: st.hands.map((h) => h.length),
          finished: st.finished,
          roundPass: st.roundPass,
          difficulty,
        };
      let res;
      try { res = ai.aiDecide(ctx); } catch (e) { deadlocks++; res = { play: null, pass: true, reason: `throw:${e.message}` }; }
      if (res.pass === false && !res.play) deadlocks++;
      let play = res.play;
      if (play) {
        const info = core.analyzePlay(play, st.level);
        const prev = st.lastPlay ? core.analyzePlay(st.lastPlay.cards, st.level) : null;
        if (!info || (prev && !core.canBeat(prev, info))) illegal++;
        if (st.lastPlay && st.lastPlayBy === (seat ^ 2)) partnerBeats++;
        if (info && (info.type === 'BOMB' || info.type === 'ROCKET')) bombs++;
      }
      const next = room.gdApplyTurn(st, seat, play);
      if (next === st && !play) {
        // 合法让牌不应造成状态停滞；停滞则计死锁并强制推进避免死循环
        deadlocks++;
        st = room.gdApplyTurn(st, seat, null);
        break;
      }
      st = next;
    }
    return {
      winnerTeam: st.winnerTeam,
      finished: [...st.finished],
      phase: st.phase,
      turns,
      bombs,
      illegal,
      partnerBeats,
      deadlocks,
      timedOut: turns >= maxTurns,
    };
  });
}

function evaluateAccuracy({ ai, scenarios, core, difficulty, rngValue = 0.99 }) {
  const stats = {
    difficulty,
    total: scenarios.length,
    passed: 0,
    byCategory: {},
    hard: { c7Fail: 0, teamBeat: 0, deadlock: 0, interceptMiss: 0 },
    disagreements: [],
  };
  for (const cat of CATEGORIES) stats.byCategory[cat] = { total: 0, passed: 0 };
  withMathRandom(() => rngValue, () => {
    for (const s of scenarios) {
      const ctx = { ...s.ctx, difficulty: s.ctx.difficulty === 'master' && difficulty !== 'master' ? difficulty : difficulty };
      const evaluation = evaluateScenario((c) => ai.aiDecide(c), { ...s, ctx }, core);
      const cat = stats.byCategory[s.category];
      cat.total++;
      stats.hard.c7Fail += evaluation.hard.c7Legal ? 0 : 1;
      stats.hard.teamBeat += evaluation.hard.teamNoBeat ? 0 : 1;
      stats.hard.deadlock += evaluation.hard.deadlock ? 0 : 1;
      stats.hard.interceptMiss += evaluation.hard.reportInterceptOk ? 0 : 1;
      if (evaluation.tacticPass) { stats.passed++; cat.passed++; }
      if (!evaluation.requiredOk || !evaluation.forbiddenOk) {
        stats.disagreements.push({
          id: s.id,
          category: s.category,
          principle: s.principle,
          level: s.ctx.level,
          difficulty,
          desc: evaluation.desc,
          reason: evaluation.action.reason,
          required: s.required,
          forbidden: s.forbidden,
        });
      }
    }
  });
  stats.accuracy = Number((stats.passed / stats.total * 100).toFixed(2));
  for (const cat of CATEGORIES) {
    stats.byCategory[cat].accuracy = Number((stats.byCategory[cat].passed / stats.byCategory[cat].total * 100).toFixed(2));
  }
  return stats;
}

function runHeadToHead({ candidate, baseline, core, room, seeds, pairCount, monoMode = false, ctxBuilderCandidate = null, capabilityOverride = null }) {
  let games = 0, candWins = 0, candHeads = 0, totalTurns = 0, totalBombs = 0;
  let illegal = 0, deadlocks = 0, partnerBeats = 0, timedOut = 0;
  const perDifficulty = monoMode ? Object.fromEntries(DIFFICULTIES.map((d) => [d, { games: 0, wins: 0, heads: 0 }])) : null;

  for (let idx = 0; idx < Math.min(pairCount, seeds.length); idx++) {
    const seed = seeds[idx];
    for (const candidateTeam of [0, 1]) {
      const diff = monoMode ? DIFFICULTIES[idx % 4] : 'master';
      const aiTeam0 = candidateTeam === 0 ? candidate : baseline;
      const aiTeam1 = candidateTeam === 1 ? candidate : baseline;
      const diff0 = candidateTeam === 0 ? diff : 'master';
      const diff1 = candidateTeam === 1 ? diff : 'master';
      const r = playGame({
        core, room, aiA: aiTeam0, aiB: aiTeam1, level: [2, 5, 8, 10, 13][idx % 5], seed, diffA: diff0, diffB: diff1,
        ctxBuilderA: candidateTeam === 0 ? ctxBuilderCandidate : null,
        ctxBuilderB: candidateTeam === 1 ? ctxBuilderCandidate : null,
        capOverrideA: candidateTeam === 0 ? capabilityOverride : null,
        capOverrideB: candidateTeam === 1 ? capabilityOverride : null,
      });
      games++;
      // winnerTeam 仅在打 A 双上结算时非空；常规以头游所属队伍判定胜负
      const firstTeam = r.finished.length > 0 && (r.finished[0] === 0 || r.finished[0] === 2) ? 0 : 1;
      const candidateWon = firstTeam === candidateTeam;
      const candidateHead = r.finished.length > 0 && (candidateTeam === 0 ? (r.finished[0] === 0 || r.finished[0] === 2) : (r.finished[0] === 1 || r.finished[0] === 3));
      if (candidateWon) candWins++;
      if (candidateHead) candHeads++;
      totalTurns += r.turns;
      totalBombs += r.bombs;
      illegal += r.illegal;
      deadlocks += r.deadlocks;
      partnerBeats += r.partnerBeats;
      if (r.timedOut) timedOut++;
      if (monoMode) {
        perDifficulty[diff].games++;
        if (candidateWon) perDifficulty[diff].wins++;
        if (candidateHead) perDifficulty[diff].heads++;
      }
    }
  }
  const out = {
    games,
    candidateWins: candWins,
    winRate: Number((candWins / games * 100).toFixed(2)),
    headRate: Number((candHeads / games * 100).toFixed(2)),
    avgTurns: Number((totalTurns / games).toFixed(2)),
    bombsPerGame: Number((totalBombs / games).toFixed(2)),
    illegal,
    deadlocks,
    partnerBeats,
    timedOut,
  };
  if (perDifficulty) {
    out.byDifficulty = Object.fromEntries(DIFFICULTIES.map((d) => [d, {
      games: perDifficulty[d].games,
      winRate: Number((perDifficulty[d].wins / perDifficulty[d].games * 100).toFixed(2)),
      headRate: Number((perDifficulty[d].heads / perDifficulty[d].games * 100).toFixed(2)),
    }]));
  }
  return out;
}

function computeDisagreements({ candidate, baseline, scenarios, core }) {
  const out = [];
  withMathRandom(() => 0.99, () => {
    for (const s of scenarios) {
      const b = evaluateScenario((c) => baseline.aiDecide(c), s, core);
      const c = evaluateScenario((c) => candidate.aiDecide(c), s, core);
      if (JSON.stringify(b.desc) !== JSON.stringify(c.desc) || b.action.reason !== c.action.reason) {
        out.push({
          id: s.id,
          category: s.category,
          principle: s.principle,
          level: s.ctx.level,
          baseline: { ...b.desc, reason: b.action.reason, tacticPass: b.tacticPass },
          candidate: { ...c.desc, reason: c.action.reason, tacticPass: c.tacticPass },
          required: s.required,
          forbidden: s.forbidden,
          adjudication: b.tacticPass !== c.tacticPass
            ? (c.tacticPass ? '候选更符合本类口诀（建议采纳）' : '候选劣于基线（建议回退）')
            : '双方均满足/均不满足，需人工按口诀裁决',
        });
      }
    }
  });
  return out;
}

function verdictOf(hard, accuracy, h2h, mono) {
  const hardOk = hard.c7Fail === 0 && hard.teamBeat === 0 && hard.deadlock === 0 && hard.interceptMiss === 0
    && h2h.illegal === 0 && h2h.deadlocks === 0 && h2h.partnerBeats === 0 && h2h.timedOut === 0;
  const thresholds = { easy: 48, medium: 68, hard: 82, master: 90 };
  const accOk = DIFFICULTIES.every((d) => (accuracy[d]?.accuracy ?? 0) >= thresholds[d]);
  const h2hOk = h2h.winRate >= 55;
  const monoOk = mono.strict && mono.minAdjacentDelta >= 10;
  if (hardOk && accOk && h2hOk && monoOk) return 'PASS';
  if (hardOk && h2h.winRate >= 50 && (accuracy.master?.accuracy ?? 0) >= 80 && mono.strict) return 'CONCERNS';
  return 'FAIL';
}

/** 能力位消融：逐组关闭 pro capability，定位胜率损失与受影响场景 */
function runAblation({ candidate, baseline, core, room, scenarios, ctxBuilderCandidate, tacticsMod, fullH2H }) {
  const baseCap = tacticsMod.getAICapability('master');
  const out = [];
  withMathRandom(() => 0.99, () => {
    for (const sc of scenarios) {
      const full = evaluateScenario((c) => candidate.aiDecide({ ...c, difficulty: 'master', proTactics: true, capability: baseCap }), { ...sc, ctx: { ...sc.ctx, difficulty: 'master' } }, core);
      sc._fullOk = full.tacticPass;
    }
  });
  for (const g of ABLATION_GROUPS) {
    const capOverride = Object.fromEntries(g.disabled.map((k) => [k, false]));
    const ablH2H = runHeadToHead({
      candidate, baseline, core, room, seeds: SEEDS_H2H, pairCount: H2H_PAIRS,
      ctxBuilderCandidate, capabilityOverride: capOverride,
    });
    const newlyFailed = [];
    withMathRandom(() => 0.99, () => {
      for (const sc of scenarios) {
        const cap = { ...baseCap, ...capOverride };
        const e = evaluateScenario((c) => candidate.aiDecide({ ...c, difficulty: 'master', proTactics: true, capability: cap }), { ...sc, ctx: { ...sc.ctx, difficulty: 'master' } }, core);
        if (sc._fullOk && !e.tacticPass) newlyFailed.push({ id: sc.id, category: sc.category, desc: e.desc, reason: e.action.reason });
      }
    });
    const winDelta = Number((ablH2H.winRate - fullH2H.winRate).toFixed(2));
    out.push({
      group: g.name,
      disabled: g.disabled,
      winRate: ablH2H.winRate,
      winDeltaVsFull: winDelta,
      headRate: ablH2H.headRate,
      avgTurns: ablH2H.avgTurns,
      bombsPerGame: ablH2H.bombsPerGame,
      illegal: ablH2H.illegal,
      deadlocks: ablH2H.deadlocks,
      partnerBeats: ablH2H.partnerBeats,
      newlyFailedScenarioCount: newlyFailed.length,
      newlyFailedScenarios: newlyFailed,
      interpretation: winDelta > 0.5
        ? '关闭该能力后胜率上升 → 该能力在基准中疑似负贡献（需结合场景清单裁决）'
        : winDelta < -0.5
          ? '关闭该能力后胜率下降 → 该能力为真实正贡献'
          : '胜率影响在 ±0.5pp 内 → 非主要胜负来源',
    });
  }
  for (const sc of scenarios) delete sc._fullOk;
  return out;
}

// ================================================================
// 主流程
// ================================================================
export async function main(argv = process.argv.slice(2)) {
  const args = new Set(argv);
  const quick = args.has('--quick');
  const selfTestOnly = args.has('--self-test');
  const strict = args.has('--strict');
  const ablate = args.has('--ablate');

  const [core, room, baseline, candidate, ctxBuilderMod, tacticsMod] = await Promise.all([
    loadTsModule(CORE_PATH),
    loadTsModule(ROOM_PATH),
    loadTsModule(BASELINE_AI_PATH),
    loadTsModule(CANDIDATE_AI_PATH),
    loadTsModule(path.join(ROOT, 'src/engine/guandan/buildAIDecisionContext.ts')),
    loadTsModule(path.join(ROOT, 'src/engine/guandan/tactics.ts')),
  ]);
  // 候选使用与三端一致的生产决策上下文构造器（含历史记牌/进贡上下文）；基线忽略额外字段
  const buildCandidateCtx = (st, seat, difficulty, capOverride) => {
    const ctx = ctxBuilderMod.buildAIDecisionContext(st, seat, { difficulty, proTactics: true });
    if (capOverride) ctx.capability = { ...tacticsMod.getAICapability(difficulty), ...capOverride };
    return ctx;
  };

  const scenarios = buildScenarios(core);
  fs.mkdirSync(path.dirname(SCENARIOS_FILE), { recursive: true });
  const scenariosPayload = {
    version: 'm4-pro-tactics-1.0',
    generatedBy: 'scripts/guandan-ai-bench.mjs',
    note: '合成多王手牌沿用既有 golden 约定（tests/guandan/m3-pairseq-joker.spec.ts）；required 为 OR 语义、forbidden 为 AND-NOT 语义，均按牌型语义而非 card id 断言。',
    categories: CATEGORIES,
    count: scenarios.length,
    scenarios,
  };
  fs.writeFileSync(SCENARIOS_FILE, `${JSON.stringify(scenariosPayload, null, 2)}\n`);

  const cmd = `node scripts/guandan-ai-bench.mjs ${argv.join(' ')}`.trim();
  const gitHead = (() => {
    try { return execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim(); }
    catch { return 'unknown'; }
  })();

  // 基线自身自测：候选=基线，验证脚手架正确性
  const selfAccuracy = DIFFICULTIES.map((d) => evaluateAccuracy({ ai: baseline, scenarios, core, difficulty: d }));
  const selfH2H = runHeadToHead({ candidate: baseline, baseline, core, room, seeds: SEEDS_H2H, pairCount: quick ? 16 : H2H_PAIRS });
  const selfHard = {
    c7Fail: selfAccuracy.reduce((n, x) => n + x.hard.c7Fail, 0),
    teamBeat: selfAccuracy.reduce((n, x) => n + x.hard.teamBeat, 0),
    deadlock: selfAccuracy.reduce((n, x) => n + x.hard.deadlock, 0),
    interceptMiss: selfAccuracy.reduce((n, x) => n + x.hard.interceptMiss, 0),
  };
  const selfTest = {
    note: '候选=基线；自对弈胜率应≈50%，硬性门应全 0（战术正确率反映旧 AI 尚未职业化，不影响脚手架正确性）',
    scenarioAccuracy: Object.fromEntries(selfAccuracy.map((x) => [x.difficulty, x.accuracy])),
    scenarioByCategoryMaster: selfAccuracy.find((x) => x.difficulty === 'master').byCategory,
    hardGates: selfHard,
    headToHead: selfH2H,
    // 冻结基线为 origin/main(115ad18，#37 报牌必拦之前)，故 interceptMiss 不作为脚手架正确性判据；
    // 脚手架判据：自对弈≈50%、C7/队友不压/死锁/非法出牌全 0。
    scaffoldOk: selfHard.c7Fail === 0 && selfHard.teamBeat === 0 && selfHard.deadlock === 0
      && selfH2H.illegal === 0 && selfH2H.deadlocks === 0
      && Math.abs(selfH2H.winRate - 50) <= 6,
  };

  if (selfTestOnly) {
    const report = {
      version: 'm4-ai-bench-1.0', mode: 'self-test-only', generatedAt: new Date().toISOString(),
      gitHead, command: cmd, exitCode: 0,
      baselinePath: 'scripts/aiBaseline/guandanAI.baseline.ts',
      candidatePath: 'src/engine/guandanAI.ts',
      seeds: { headToHead: SEEDS_H2H.slice(0, quick ? 16 : H2H_PAIRS), monotonicity: SEEDS_MONO },
      scenariosFile: 'docs/restructure/qa/m4-ai-bench-scenarios.json',
      scenarioCount: scenarios.length,
      selfTest,
    };
    fs.writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`);
    console.log(JSON.stringify({ mode: 'self-test', selfTest }, null, 2));
    return report;
  }

  const accuracy = DIFFICULTIES.map((d) => evaluateAccuracy({ ai: candidate, scenarios, core, difficulty: d }));
  const byDifficulty = Object.fromEntries(accuracy.map((x) => [x.difficulty, x]));
  const hard = {
    c7Fail: accuracy.reduce((n, x) => n + x.hard.c7Fail, 0),
    teamBeat: accuracy.reduce((n, x) => n + x.hard.teamBeat, 0),
    deadlock: accuracy.reduce((n, x) => n + x.hard.deadlock, 0),
    interceptMiss: accuracy.reduce((n, x) => n + x.hard.interceptMiss, 0),
  };
  const h2h = runHeadToHead({ candidate, baseline, core, room, seeds: SEEDS_H2H, pairCount: quick ? 16 : H2H_PAIRS, ctxBuilderCandidate: buildCandidateCtx });
  const monoH2H = runHeadToHead({ candidate, baseline, core, room, seeds: SEEDS_MONO, pairCount: SEEDS_MONO.length, monoMode: true, ctxBuilderCandidate: buildCandidateCtx });

  const monoAcc = DIFFICULTIES.map((d) => byDifficulty[d].accuracy);
  const monoWin = DIFFICULTIES.map((d) => monoH2H.byDifficulty[d].winRate);
  const accDeltas = monoAcc.slice(1).map((v, i) => Number((v - monoAcc[i]).toFixed(2)));
  const winDeltas = monoWin.slice(1).map((v, i) => Number((v - monoWin[i]).toFixed(2)));
  const monotonicity = {
    accuracyByDifficulty: Object.fromEntries(DIFFICULTIES.map((d, i) => [d, monoAcc[i]])),
    winRateByDifficulty: Object.fromEntries(DIFFICULTIES.map((d, i) => [d, monoWin[i]])),
    accuracyAdjacentDeltas: accDeltas,
    winRateAdjacentDeltas: winDeltas,
    minAdjacentDelta: Math.min(...accDeltas, ...winDeltas),
    strict: accDeltas.every((x) => x > 0) && winDeltas.every((x) => x > 0),
  };

  const disagreements = computeDisagreements({ candidate, baseline, scenarios, core });
  const verdict = verdictOf(hard, byDifficulty, h2h, monotonicity);

  const report = {
    version: 'm4-ai-bench-1.0',
    mode: quick ? 'quick' : 'full',
    generatedAt: new Date().toISOString(),
    gitHead,
    baselineCommit: 'origin/main',
    baselinePath: 'scripts/aiBaseline/guandanAI.baseline.ts',
    candidatePath: 'src/engine/guandanAI.ts',
    command: cmd,
    exitCode: strict && verdict === 'FAIL' ? 1 : 0,
    seeds: {
      headToHead: SEEDS_H2H.slice(0, quick ? 16 : H2H_PAIRS),
      headToHeadGames: h2h.games,
      monotonicity: SEEDS_MONO,
      monotonicityGames: monoH2H.games,
    },
    scenariosFile: 'docs/restructure/qa/m4-ai-bench-scenarios.json',
    scenarioCount: scenarios.length,
    categoryCounts: Object.fromEntries(CATEGORIES.map((c) => [c, scenarios.filter((s) => s.category === c).length])),
    selfTest,
    candidate: {
      tacticalAccuracy: {
        overall: byDifficulty.master.accuracy,
        byDifficulty: Object.fromEntries(DIFFICULTIES.map((d) => [d, byDifficulty[d].accuracy])),
        byCategoryMaster: byDifficulty.master.byCategory,
      },
      hardGates: hard,
      headToHead: h2h,
      monotonicity,
      disagreementCount: disagreements.length,
      disagreements,
      verdict,
    },
  };
  if (ablate && !quick) {
    report.ablation = runAblation({ candidate, baseline, core, room, scenarios, ctxBuilderCandidate: buildCandidateCtx, tacticsMod, fullH2H: h2h });
  }
  fs.writeFileSync(REPORT_FILE, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    mode: report.mode,
    ablation: report.ablation?.map((a) => ({ group: a.group, winRate: a.winRate, winDeltaVsFull: a.winDeltaVsFull, newlyFailedScenarioCount: a.newlyFailedScenarioCount, interpretation: a.interpretation })),
    selfTestScaffoldOk: selfTest.scaffoldOk,
    selfTestWinRate: selfTest.headToHead.winRate,
    hardGates: hard,
    accuracy: report.candidate.tacticalAccuracy.byDifficulty,
    accuracyByCategoryMaster: Object.fromEntries(Object.entries(byDifficulty.master.byCategory).map(([k, v]) => [k, v.accuracy])),
    headToHead: { winRate: h2h.winRate, games: h2h.games, avgTurns: h2h.avgTurns, bombsPerGame: h2h.bombsPerGame, headRate: h2h.headRate, illegal: h2h.illegal, deadlocks: h2h.deadlocks, partnerBeats: h2h.partnerBeats, timedOut: h2h.timedOut },
    monotonicity,
    disagreementCount: disagreements.length,
    verdict,
  }, null, 2));
  if (strict && verdict === 'FAIL') process.exitCode = 1;
  return report;
}

if (process.argv[1] && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  main().catch((err) => { console.error(err); process.exitCode = 1; });
}
