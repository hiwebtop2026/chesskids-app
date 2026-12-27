/**
 * ENG-GD-M3-PAIRSEQ-JOKER 回归测试（Vitest）
 *
 * A 组：连对含 2（非打 2 时 r=15 映射为最低端 2，2-3-4 三连对 key=4）
 *       + 打 2 例外（levelRank(level)===15 时 r=15 为级牌，绝不进连对）
 *       + 顺子/同花顺/钢板维持 3..14 不变 + 理牌 scheme 3 + 提示/炸弹同口径
 * B 组：人机对局中 AI 面对对手级牌单/对（key=16）用王压回出牌权，
 *       小王优先于大王、王优先于炸弹、队友出牌必让、C7 出口不变量。
 *
 * 防凑绿：期望值全部按牌面点数与 cardVal 表独立推演；Math.random 固定 0.99 排除失误随机分支。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  analyzePlay, allBeats, canBeat, cardVal, findSeq, findSmallestBeat,
  groupHand, isWild, seqRank, type GCard, type PlayInfo,
} from '../../src/engine/guandan/core.ts';
import {
  deriveLastPlayInfo, evaluateSelection, hintBeatIds, smallestLegalHintIds,
} from '../../src/engine/guandan/selection.ts';
import { aiDecide, type AIDecisionContext } from '../../src/engine/guandanAI.ts';

const LEVEL = 5; // 打 5：levelRank=5，r=15 是普通点数 2；H5 为逢人配变牌
let seq = 30000;
const c = (r: number, s = 'S', k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });
const pair = (r: number): GCard[] => [c(r, 'S'), c(r, 'C')];
const ids = (cards: GCard[] | null) => cards?.map((x) => x.id) ?? null;
const prev = (type: PlayInfo['type'], key: number, size: number): PlayInfo => ({ type, key, size, cards: [] });

afterEach(() => {
  vi.restoreAllMocks();
});

// ================================================================
// A 组 · 连对含 2
// ================================================================
describe('A1–A8 · 连对含 2（非打 2）与打 2 例外', () => {
  it('A1 223344 → PAIR_SEQ key=4；334455 key=5 可压，反向不可压', () => {
    expect(seqRank(15, LEVEL)).toBe(2);
    const low = [...pair(15), ...pair(3), ...pair(4)]; // 223344
    const high = [...pair(3), ...pair(4), ...pair(5)]; // 334455
    const l = analyzePlay(low, LEVEL);
    const h = analyzePlay(high, LEVEL);
    expect(l).toMatchObject({ type: 'PAIR_SEQ', key: 4, size: 6 });
    expect(h).toMatchObject({ type: 'PAIR_SEQ', key: 5, size: 6 });
    expect(canBeat(l!, h!)).toBe(true);
    expect(canBeat(h!, l!)).toBe(false);
  });

  it('A2 2233445566 → PAIR_SEQ key=6，2 仅在最低端；3344556677 key=7 可压', () => {
    const withTwo = [15, 3, 4, 5, 6].flatMap(pair); // 2233445566（5 连对）
    const noTwo = [3, 4, 5, 6, 7].flatMap(pair);    // 3344556677（5 连对）
    expect(analyzePlay(withTwo, LEVEL)).toMatchObject({ type: 'PAIR_SEQ', key: 6, size: 10 });
    expect(analyzePlay(noTwo, LEVEL)).toMatchObject({ type: 'PAIR_SEQ', key: 7, size: 10 });
    expect(canBeat(analyzePlay(withTwo, LEVEL)!, analyzePlay(noTwo, LEVEL)!)).toBe(true);
  });

  it('A3 打 2（level=2）时 r=15 是级牌（cardVal=16，H15 为变牌），绝不能进连对', () => {
    expect(seqRank(15, 2)).toBe(15);
    expect(cardVal(c(15, 'S'), 2)).toBe(16);
    expect(isWild(c(15, 'H'), 2)).toBe(true);
    // 打 2 时 223344（r=15/3/4 各一对）不成任何牌型，r=15 不映射为 2
    expect(analyzePlay([...pair(15), ...pair(3), ...pair(4)], 2)).toBeNull();
    expect(findSeq([...pair(15), ...pair(3), ...pair(4)], 6, 0, true, false, 2)).toBeNull();
    expect(groupHand([...pair(15), ...pair(3), ...pair(4)], 2, 3).map((g) => g.label))
      .not.toContain('三连对 4');
  });

  it('A4 打 5 时 H5 变牌补 223344 缺口：2♠2♣3♠4♠4♣+H5 → PAIR_SEQ key=4', () => {
    expect(isWild(c(5, 'H'), LEVEL)).toBe(true);
    const hand = [c(15, 'S'), c(15, 'C'), c(3, 'S'), c(4, 'S'), c(4, 'C'), c(5, 'H')];
    expect(analyzePlay(hand, LEVEL)).toMatchObject({ type: 'PAIR_SEQ', key: 4, size: 6 });
  });

  it('A5 顺子 / 同花顺 / 钢板严格保持 3..14，2 不得进入', () => {
    const five = [15, 3, 4, 5, 6].map((r) => c(r, 'S'));
    expect(analyzePlay(five, LEVEL)).toBeNull(); // 不是顺子也不是同花顺
    expect(findSeq(five, 5, 0, false, false, LEVEL)).toBeNull();
    const plane = [15, 3, 4].flatMap((r) => [c(r, 'S'), c(r, 'H'), c(r, 'C')]);
    expect(analyzePlay(plane, LEVEL)).toBeNull(); // 不是钢板
    expect(findSeq(plane, 9, 0, false, true, LEVEL)).toBeNull();
    // 3..7 顺子 / 同花顺仍正常
    expect(analyzePlay([3, 4, 5, 6, 7].map((r) => c(r, 'D')), LEVEL))
      .toMatchObject({ type: 'STRAIGHT_FLUSH', key: 7, size: 5 });
  });

  it('A6 findSmallestBeat / allBeats / hintBeatIds / smallestLegalHintIds 与 analyzePlay 同口径', () => {
    const low = [...pair(15), ...pair(3), ...pair(4)];
    const high = [...pair(3), ...pair(4), ...pair(5)];
    const hand = [...high, ...[7, 7, 7, 7].map((r) => c(r))];
    const p = analyzePlay(low, LEVEL)!;
    const smallest = findSmallestBeat(hand, p, LEVEL);
    expect(ids(smallest)).toEqual(ids(high));
    const beats = allBeats(hand, p, LEVEL);
    expect(beats.length).toBeGreaterThanOrEqual(2); // 334455 + 4 炸 7
    expect(ids(beats[0])).toEqual(ids(high));
    for (const b of beats) expect(canBeat(p, analyzePlay(b, LEVEL)!)).toBe(true);
    expect(hintBeatIds(hand, p, LEVEL)).toEqual(beats.map((b) => ids(b)));
    expect(smallestLegalHintIds(hand, LEVEL, { player: 1, cards: low })).toEqual(ids(high));
    expect(evaluateSelection(analyzePlay(high, LEVEL), deriveLastPlayInfo({ player: 1, cards: low }, LEVEL)))
      .toEqual({ selBeats: true, canPlay: true });
  });

  it('A7 groupHand scheme 3 把 223344 归为「三连对 4」', () => {
    const groups = groupHand([...pair(15), ...pair(3), ...pair(4)], LEVEL, 3);
    expect(groups).toHaveLength(1);
    expect(groups[0].label).toBe('三连对 4');
    expect(groups[0].cards).toHaveLength(6);
    // 变牌补 2 的连对同样归组
    const wildGroups = groupHand(
      [c(15, 'S'), c(15, 'C'), c(3, 'S'), c(4, 'S'), c(4, 'C'), c(5, 'H')], LEVEL, 3,
    );
    expect(wildGroups[0].label).toBe('三连对 4');
    expect(wildGroups[0].cards).toHaveLength(6);
  });

  it('A8 炸弹 / 同花顺仍能压 223344 三连对，且 canBeat 全真', () => {
    const low = [...pair(15), ...pair(3), ...pair(4)];
    const p = analyzePlay(low, LEVEL)!;
    const bomb = [7, 7, 7, 7].map((r) => c(r));
    const sf = [9, 10, 11, 12, 13].map((r) => c(r, 'H'));
    const beats = allBeats([...bomb, ...sf], p, LEVEL);
    expect(beats.map((b) => analyzePlay(b, LEVEL)!.type)).toEqual(['BOMB', 'STRAIGHT_FLUSH']);
    for (const b of beats) expect(canBeat(p, analyzePlay(b, LEVEL)!)).toBe(true);
  });
});

// ================================================================
// B 组 · AI 用王压级牌
// ================================================================
describe('B1–B8 · AI 面对对手级牌用王压回出牌权', () => {
  const sJ = (i = 0) => c(0, 'J', 0); // 小王 key=17
  const bJ = (i = 0) => c(0, 'J', 1); // 大王 key=18
  const levelSingle = () => c(5, 'S'); // 打 5：cardVal=16
  const levelPair = () => [c(5, 'S'), c(5, 'C')]; // PAIR key=16
  const filler = (n: number) => Array.from({ length: n }, (_, i) => c(3 + (i % 10), ['S', 'H', 'C', 'D'][i % 4]));

  const baseCtx = (over: Partial<AIDecisionContext> = {}): AIDecisionContext => ({
    hand: [sJ(), bJ(), ...filler(16)],
    level: LEVEL,
    mySeat: 0,
    lastPlay: { player: 1, cards: [levelSingle()] },
    lastPlayBy: 1,       // 对手（seat 1），队友是 seat 2
    handCounts: [18, 18, 18, 18],
    finished: [],
    roundPass: [],
    difficulty: 'medium',
    ...over,
  });

  beforeEach(() => vi.spyOn(Math, 'random').mockReturnValue(0.99)); // > 最大失误概率

  const assertC7 = (res: ReturnType<typeof aiDecide>, ctx: AIDecisionContext) => {
    if (!res.play) return;
    const info = analyzePlay(res.play, ctx.level);
    expect(info, `不成牌型: ${ids(res.play)}`).not.toBeNull();
    if (ctx.lastPlay) {
      const p = analyzePlay(ctx.lastPlay.cards, ctx.level)!;
      expect(canBeat(p, info!), `压不过上家: ${ids(res.play)}`).toBe(true);
    }
  };

  it('B1 对手级牌单张：support / normal / aggressive 各档均出小王（minOppCount=20 也压）', () => {
    const hand = [sJ(), bJ(), ...filler(16)]; // 18 张，触发「保留王」大手牌分支
    const cases: Array<{ name: string; over: Partial<AIDecisionContext> }> = [
      { name: 'support', over: { handCounts: [18, 20, 5, 20] } }, // partnerCount<=8 → support
      { name: 'aggressive', over: { finished: [2] } },           // 队友头游 → aggressive
      { name: 'normal', over: { configOverride: { supportThreshold: 0, aggressiveThreshold: 100 } } },
    ];
    for (const cs of cases) {
      const ctx = baseCtx({ hand, ...cs.over });
      const res = aiDecide(ctx);
      expect(ids(res.play), cs.name).toEqual([hand[0].id]); // 小王优先
      expect(res.pass).toBe(false);
      expect(res.reason).toContain(cs.name);
      assertC7(res, ctx);
    }
  });

  it('B2 变牌级牌单出 key=16：对手出 H5 同样被小王压', () => {
    const wildCard = c(5, 'H');
    expect(analyzePlay([wildCard], LEVEL)).toMatchObject({ type: 'SINGLE', key: 16 });
    const ctx = baseCtx({ lastPlay: { player: 1, cards: [wildCard] } });
    const res = aiDecide(ctx);
    expect(ids(res.play)).toEqual([ctx.hand[0].id]);
    assertC7(res, ctx);
  });

  it('B3 队友出级牌必须 pass（isMyTeamLast 早退守卫不可绕过）', () => {
    const ctx = baseCtx({ lastPlay: { player: 2, cards: [levelSingle()] }, lastPlayBy: 2 });
    const res = aiDecide(ctx);
    expect(res.play).toBeNull();
    expect(res.pass).toBe(true);
  });

  it('B4 对手牌少且 AI 手握炸弹时，小王优先于 decideBomb 炸牌分支', () => {
    const bomb = [7, 7, 7, 7].map((r) => c(r));
    const hand = [sJ(), bJ(), ...bomb, ...filler(12)];
    const ctx = baseCtx({ hand, handCounts: [18, 2, 18, 18] });
    const res = aiDecide(ctx);
    expect(ids(res.play)).toEqual([hand[0].id]); // 小王，不是 4 炸
    assertC7(res, ctx);
  });

  it('B5 对手级牌对（key=16）：同小王对(17) 优先于同大王对(18)，大小王混搭不可', () => {
    const s1 = sJ(), s2 = sJ(), b1 = bJ(), b2 = bJ();
    const ctx = baseCtx({
      hand: [s1, s2, b1, b2, ...filler(14)],
      lastPlay: { player: 1, cards: levelPair() },
    });
    expect(analyzePlay(levelPair(), LEVEL)).toMatchObject({ type: 'PAIR', key: 16 });
    expect(analyzePlay([s1, s2], LEVEL)).toMatchObject({ type: 'PAIR', key: 17 });
    expect(analyzePlay([s1, b1], LEVEL)).toBeNull(); // 混搭不成对
    const res = aiDecide(ctx);
    expect(ids(res.play)).toEqual([s1.id, s2.id]);
    assertC7(res, ctx);
    // 只有一对大王时也能压
    const ctxBig = baseCtx({ hand: [b1, b2, ...filler(16)], lastPlay: { player: 1, cards: levelPair() } });
    expect(ids(aiDecide(ctxBig).play)).toEqual([b1.id, b2.id]);
  });

  it('B6 support / aggressive 大手牌（>15 张、minOppCount>12）仍用小王压', () => {
    const hand = [sJ(), ...filler(16)]; // 17 张
    for (const over of [
      { handCounts: [17, 20, 5, 20] },  // support
      { finished: [2], handCounts: [17, 20, 17, 20] }, // aggressive
    ]) {
      const ctx = baseCtx({ hand, ...over });
      const res = aiDecide(ctx);
      expect(ids(res.play)).toEqual([hand[0].id]);
      assertC7(res, ctx);
    }
  });

  it('B7 队友≤6 张时接回：对手出级牌，AI 仍用小王抢回出牌权', () => {
    const ctx = baseCtx({ hand: [sJ(), bJ(), ...filler(16)], handCounts: [18, 18, 5, 18] });
    const res = aiDecide(ctx);
    expect(ids(res.play)).toEqual([ctx.hand[0].id]);
    assertC7(res, ctx);
  });

  it('B8 C7 出口不变量：所有压牌决策均成型且 canBeat 为真', () => {
    const scenarios = [
      baseCtx(),
      baseCtx({ difficulty: 'easy' }),
      baseCtx({ difficulty: 'hard' }),
      baseCtx({ difficulty: 'master' }),
      baseCtx({ lastPlay: { player: 1, cards: levelPair() }, hand: [sJ(), sJ(), bJ(), bJ(), ...filler(14)] }),
      baseCtx({ finished: [2] }),
    ];
    for (const ctx of scenarios) {
      const res = aiDecide(ctx);
      assertC7(res, ctx);
    }
  });
});
