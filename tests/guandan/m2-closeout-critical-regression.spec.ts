/**
 * M2 收口 · Playtest 实采 2 项 Critical 的确定性残局 golden 回归
 *
 * 背景：G8 采集（6 难度对 × 200 局 = 1200 局 / 160141 次决策）发现 102 次非法动作
 * （102 局，8.50%）：「不成牌型」85（全部是首攻出「双大王 / 双小王」这一不存在的对子）、
 * 「压不过上家」17（全部是用小 4 炸「压」大 4 炸）。
 *
 * 根因（精确代码行，修复见 src/engine/guandanAI.ts）：
 *  ① aiLead 冲刺分支（hand.length<=5）第 4 步用 groupByR 造对子时缺少 `c.k===undefined`
 *     守卫；groupByR 把两张大王/小王归到 r=20/19 且 length=2，旧 core.analyzePlay 的
 *     PAIR 分支要求 `cards.every(c => c.k === undefined)` → 双王组合 analyzePlay=null。
 *     【规则校准 2026-12】同小王/同大王本就是合法对子（对小王 17 > 对级牌 16，
 *     对大王 18 > 对小王 17），故 core 已支持同王对；AI 侧仍保守地不主动拆王成对，
 *     保留王作单张/王炸，使下方 G1/G4/G5 残局决策 golden 不变。
 *  ② core.bombCandidates 返回 { cards: g.slice(0,4), n: g.length, key, kind }，
 *     n 是「同点数整组张数」而 cards 只有 4 张；旧 decideBomb / aiFollow 用
 *     { type:'BOMB', size: b.n, key: b.key } 合成 PlayInfo 去 canBeat，
 *     于是 5/6 张同点数组「以 5/6 炸的名义」通过比牌，实际返回的 4 张牌却是 4 炸。
 *     修复统一改用 analyzePlay(b.cards, level)（与 C7 复验、gdApplyTurn 消费侧同口径）。
 *
 * 防凑绿：
 *  - 期望值（play.id / PlayInfo.type,key,size / reason）全部硬编码，由牌面点数、
 *    cardVal 表与 4 档配置阈值独立推演，不用 aiDecide / bombCandidates 的输出生成期望；
 *  - Math.random 固定为 0.99（> 四档最大 mistakeChance 0.25），排除失误分支随机性；
 *  - 每组决策都用 C7 口径复验：手牌子集 / analyzePlay !== null / canBeat(上家, 本手)；
 *  - 不 skip、不放宽断言、不改既有 spec 与阈值。
 *
 * 运行：npx vitest run
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiDecide, type AIDecisionContext, type AIDecisionResult } from '../../src/engine/guandanAI.ts';
import {
  analyzePlay, bombCandidates, canBeat, cardVal, type GCard, type PlayInfo,
} from '../../src/engine/guandan/core.ts';
import { gdApplyTurn, gdNewGame } from '../../src/engine/guandan/room.ts';

const LEVEL = 2; // levelRank(2)=15：r=15 为级牌(cardVal=16)，H15 是红桃级牌(变牌)
const c = (id: number, s: string, r: number, k?: number): GCard => ({ id, s, r, ...(k === undefined ? {} : { k }) });
const ids = (play: GCard[] | null): number[] => play ? play.map((x) => x.id) : [];
const fixedRandom = (v: number) => vi.spyOn(Math, 'random').mockReturnValue(v);
afterEach(() => vi.restoreAllMocks());

const baseCtx = (over: Partial<AIDecisionContext>): AIDecisionContext => ({
  hand: [], level: LEVEL, mySeat: 2,
  lastPlay: null, lastPlayBy: -1,
  handCounts: [5, 5, 3, 5], finished: [], roundPass: [],
  difficulty: 'medium', ...over,
});

/** C7 口径：手牌子集 + 无重复 id + analyzePlay !== null + 跟牌 canBeat(上家, 本手) === true */
function assertLegalDecision(res: AIDecisionResult, ctx: AIDecisionContext): PlayInfo | null {
  expect(res.pass).toBe(res.play === null);
  if (!res.play) return null;
  const handIds = new Set(ctx.hand.map((x) => x.id));
  const pids = ids(res.play);
  expect(pids.every((id) => handIds.has(id)), `非手牌子集: ${pids}`).toBe(true);
  expect(new Set(pids).size).toBe(pids.length);
  const info = analyzePlay(res.play, ctx.level);
  expect(info, `不成牌型: ${pids}`).not.toBeNull();
  if (ctx.lastPlay) {
    const prev = analyzePlay(ctx.lastPlay.cards, ctx.level);
    expect(prev).not.toBeNull();
    expect(canBeat(prev!, info!), `压不过上家: ${pids}`).toBe(true);
  }
  return info;
}

// ================================================================
// 1. BUG-001：AI 首攻不主动拆王成对（同王对本身合法，但战略上保留王作单张/王炸）
// ================================================================
// i=23 seed=1023 firstSeat=3 step=119 seat=2 diff=medium：两大大王 + 红桃级牌(变牌)
const LEAD_BIG_JOKERS: GCard[] = [c(107, 'J', 0, 1), c(79, 'H', 15), c(53, 'J', 0, 1)];
// i=161 seed=1161 step=117 seat=2 diff=medium：两张小王 + 两张散牌
const LEAD_SMALL_JOKERS: GCard[] = [c(52, 'J', 0, 0), c(106, 'J', 0, 0), c(87, 'C', 10), c(89, 'C', 12)];
// i=109 seed=1109 step=144 seat=3 diff=easy 队友已头游(aggressive)：两大王 + 一小王
const LEAD_MIXED_JOKERS: GCard[] = [c(107, 'J', 0, 1), c(53, 'J', 0, 1), c(106, 'J', 0, 0)];

describe('BUG-001 双王残局：aiLead 冲刺分支的「对子」候选排除王', () => {
  it('同小王/同大王成对合法（17/18），大小王混搭不成对，四张王才是王炸', () => {
    expect(analyzePlay([LEAD_BIG_JOKERS[0], LEAD_BIG_JOKERS[2]], LEVEL))
      .toMatchObject({ type: 'PAIR', key: 18, size: 2 });
    expect(analyzePlay([LEAD_SMALL_JOKERS[0], LEAD_SMALL_JOKERS[1]], LEVEL))
      .toMatchObject({ type: 'PAIR', key: 17, size: 2 });
    expect(analyzePlay([LEAD_MIXED_JOKERS[1], LEAD_MIXED_JOKERS[2]], LEVEL)).toBeNull();
    // 四张王才是王炸；两张王不能当炸弹/王炸压
    expect(analyzePlay([c(1, 'J', 0, 0), c(2, 'J', 0, 0), c(3, 'J', 0, 1), c(4, 'J', 0, 1)], LEVEL))
      .toMatchObject({ type: 'ROCKET', key: 19, size: 4 });
  });

  it('G1 双大王+红桃级牌（i=23/step119）：退最小单张 H15，SINGLE key=16', () => {
    fixedRandom(0.99);
    const ctx = baseCtx({
      hand: LEAD_BIG_JOKERS, mySeat: 2, difficulty: 'medium',
      lastPlay: null, lastPlayBy: 2, handCounts: [1, 7, 3, 4],
    });
    const res = aiDecide(ctx);
    // cardVal: H15(变牌/级牌)=16 < 大王=18 → 冲刺分支无合法对子/组合时出最小单张
    expect(ids(res.play)).toEqual([79]);
    expect(res.pass).toBe(false);
    expect(res.reason).toBe('首攻(support)');
    expect(assertLegalDecision(res, ctx)).toMatchObject({ type: 'SINGLE', key: 16, size: 1 });
    expect(cardVal(LEAD_BIG_JOKERS[1], LEVEL)).toBe(16);
  });

  it('G4 双小王+两张散牌（i=161/step117）：退 C10，SINGLE key=10', () => {
    fixedRandom(0.99);
    const ctx = baseCtx({
      hand: LEAD_SMALL_JOKERS, mySeat: 2, difficulty: 'medium',
      lastPlay: null, lastPlayBy: 2, handCounts: [4, 5, 4, 6],
    });
    const res = aiDecide(ctx);
    // cardVal: C10=10 < CQ(12)=12 < 小王=17
    expect(ids(res.play)).toEqual([87]);
    expect(res.reason).toBe('首攻(support)');
    expect(assertLegalDecision(res, ctx)).toMatchObject({ type: 'SINGLE', key: 10, size: 1 });
    expect(analyzePlay(LEAD_SMALL_JOKERS, LEVEL)).toBeNull(); // 整手也不成牌型
  });

  it('G5 一大王两小王/队友头游 aggressive（i=109/step144）：退小王，SINGLE key=17', () => {
    fixedRandom(0.99);
    const ctx = baseCtx({
      hand: LEAD_MIXED_JOKERS, mySeat: 3, difficulty: 'easy',
      lastPlay: null, lastPlayBy: 3, handCounts: [3, 0, 7, 3], finished: [1],
    });
    const res = aiDecide(ctx);
    // finished[0]=1=partnerSeat(3^2) → determineAIRole 返回 aggressive
    expect(ids(res.play)).toEqual([106]);
    expect(res.reason).toBe('首攻(aggressive)');
    expect(assertLegalDecision(res, ctx)).toMatchObject({ type: 'SINGLE', key: 17, size: 1 });
  });
});

// ================================================================
// 2. BUG-002：炸弹候选的 n（整组张数）不得冒充实际出牌张数
// ================================================================
// i=69 seed=1069 firstSeat=1 step=112 seat=1 diff=easy：手牌含 6 张 8、3 张 7
const BOMB_HAND: GCard[] = [
  c(72, 'H', 8), c(44, 'D', 8), c(85, 'C', 8), c(30, 'C', 7), c(97, 'D', 7),
  c(5, 'S', 8), c(31, 'C', 8), c(59, 'S', 8), c(58, 'S', 7),
];
const FOUR_KINGS: GCard[] = [c(23, 'H', 13), c(103, 'D', 13), c(49, 'D', 13), c(77, 'H', 13)];
const FOUR_SIXES: GCard[] = [201, 202, 203, 204].map((id, i) => c(id, ['S', 'H', 'C', 'D'][i], 6));

const followCtx = (cards: GCard[]): AIDecisionContext => baseCtx({
  hand: BOMB_HAND, mySeat: 1, difficulty: 'easy',
  lastPlay: { player: 0, cards }, lastPlayBy: 0,
  handCounts: [1, 9, 9, 10],
});

describe('BUG-002 炸弹候选：canBeat 入参必须与实际 4 张候选同口径', () => {
  it('根因固化：6 张 8 的候选 n=6 但 cards 只有 4 张，合成 6 炸能压、真实 4 炸压不过', () => {
    const cands = bombCandidates(BOMB_HAND, LEVEL);
    // 手牌点数独立推演：r8 共 6 张、r7 共 3 张 → 只有 1 个炸弹候选
    expect(cands).toHaveLength(1);
    expect(cands[0].kind).toBe(0);
    expect(cands[0].key).toBe(8);   // cardVal(r8, level2) = 8
    expect(cands[0].n).toBe(6);     // 整组 6 张
    expect(cands[0].cards).toHaveLength(4); // 但只 slice(0,4)
    expect(ids(cands[0].cards)).toEqual([72, 44, 85, 5]);

    const prev = analyzePlay(FOUR_KINGS, LEVEL);
    expect(prev).toMatchObject({ type: 'BOMB', key: 13, size: 4 });
    const synthetic = { type: 'BOMB', key: cands[0].key, size: cands[0].n, cards: cands[0].cards } as PlayInfo;
    expect(canBeat(prev!, synthetic)).toBe(true);                       // 旧实现据此误判「能压」
    const actual = analyzePlay(cands[0].cards, LEVEL);
    expect(actual).toMatchObject({ type: 'BOMB', key: 8, size: 4 });
    expect(canBeat(prev!, actual!)).toBe(false);                        // 实际 4 张 8 压不过 4 张 K
  });

  it('G2 4 张 K 在前（i=69/step112）：小 4 炸不得出，让牌且 C7 复验通过', () => {
    fixedRandom(0.99);
    const ctx = followCtx(FOUR_KINGS);
    const res = aiDecide(ctx);
    // minOppCount=1 <= easy.mustBombThreshold=3，但唯一 6 张 8 组只产出 4 张 8 → 不炸
    expect(res.play).toBeNull();
    expect(res.pass).toBe(true);
    expect(res.reason).toBe('无法压(support)');
    expect(assertLegalDecision(res, ctx)).toBeNull();
    expect(ids(res.play)).not.toEqual([72, 44, 85, 5]);
  });

  it('G3 换成 4 张 6（key=6）在前：合法 4 炸仍须出，且 canBeat=true（防过度修复）', () => {
    fixedRandom(0.99);
    const ctx = followCtx(FOUR_SIXES);
    const res = aiDecide(ctx);
    expect(ids(res.play)).toEqual([72, 44, 85, 5]);
    expect(res.pass).toBe(false);
    expect(res.reason).toBe('跟牌(support, BOMB)');
    const info = assertLegalDecision(res, ctx);
    expect(info).toMatchObject({ type: 'BOMB', key: 8, size: 4 });
    expect(canBeat(analyzePlay(FOUR_SIXES, LEVEL)!, info!)).toBe(true);
  });
});

// ================================================================
// 3. 同口径简化采集不变量：确定性 LCG 复跑多难度对
// ================================================================
/** 32-bit LCG（Numerical Recipes）：与 G8 采集脚本同口径 */
function lcg(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const DIFFS = ['easy', 'medium', 'hard', 'master'] as const;
const PAIRS: [typeof DIFFS[number], typeof DIFFS[number]][] = [];
for (let i = 0; i < DIFFS.length; i++) {
  for (let j = i + 1; j < DIFFS.length; j++) PAIRS.push([DIFFS[i], DIFFS[j]]);
}
// 0..29 覆盖 i=23（BUG-001），另加 i=69（BUG-002）；局数 6 × 31 = 186
const INDICES = [...Array(30).keys(), 69];

describe('G8 同口径简化采集不变量', () => {
  it('6 难度对 × 31 种子 = 186 局，AI 动作 100% 合法（C7 口径）', () => {
    const orig = Math.random;
    const illegal: string[] = [];
    let games = 0, decisions = 0, stuck = 0;
    try {
      for (const [X, Y] of PAIRS) {
        for (const i of INDICES) {
          const swap = i % 2 === 1;
          const seatDiffs = swap ? [Y, X, Y, X] : [X, Y, X, Y];
          const firstSeat = i % 4;
          const rng = lcg(1000 + i);
          Math.random = rng;
          let st = gdNewGame(2, ['南', '东', '北', '西'], firstSeat, 0, null, rng);
          let steps = 0;
          while (st.phase === 'playing' && steps < 3000) {
            const seat = st.current;
            const ctx: AIDecisionContext = {
              hand: st.hands[seat], level: st.level, mySeat: seat,
              lastPlay: st.lastPlay, lastPlayBy: st.lastPlayBy,
              handCounts: st.hands.map((h) => h.length),
              finished: st.finished, roundPass: st.roundPass,
              difficulty: seatDiffs[seat],
            };
            const res = aiDecide(ctx);
            decisions++;
            const play = res.pass ? null : (res.play ?? null);
            if (play) {
              const handIds = new Set(st.hands[seat].map((x) => x.id));
              const info = analyzePlay(play, st.level);
              const prev = st.lastPlay ? analyzePlay(st.lastPlay.cards, st.level) : null;
              if (!play.every((x) => handIds.has(x.id))) illegal.push(`${X}/${Y}#${i}@${steps}: 非手牌子集`);
              else if (!info) illegal.push(`${X}/${Y}#${i}@${steps}: 不成牌型 ${ids(play)}`);
              else if (st.lastPlay && (!prev || !canBeat(prev, info))) {
                illegal.push(`${X}/${Y}#${i}@${steps}: 压不过上家 ${ids(play)}`);
              }
            }
            st = gdApplyTurn(st, seat, play);
            steps++;
          }
          if (st.phase !== 'over') stuck++;
          games++;
        }
      }
    } finally {
      Math.random = orig;
    }
    expect(games).toBe(186);
    expect(stuck).toBe(0);
    expect(decisions).toBeGreaterThan(10000);
    expect(illegal).toEqual([]);
  });
});
