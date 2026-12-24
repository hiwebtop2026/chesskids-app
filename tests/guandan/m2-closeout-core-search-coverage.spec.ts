/**
 * M2 收口 · G10：core.ts 理牌搜索 / 牌型识别未覆盖分支的真实断言补测（Vitest）
 *
 * 背景：G10 coverage 落地后 core.ts 仅 66.76% 行，缺口集中在
 * findSmallestBeat / findBombBeat / findStraightFlush / analyzePlay 的变牌补牌与
 * 组合牌型分支。本文件以独立手写夹具补齐这些引擎层契约，不使用被测函数输出生成期望。
 *
 * 口径：level=2 → levelRank=15（r=15 为级牌，cardVal=16；红桃 r=15 为「逢人配」变牌）；
 * 王：k=0 小王(cardVal=17) / k=1 大王(cardVal=18)。所有 id 全局唯一且硬编码。
 * 运行：npx vitest run
 */

import { describe, expect, it } from 'vitest';
import {
  analyzePlay, canBeat, findSeq, findSmallestBeat, findStraightFlush,
  type GCard, type PlayInfo,
} from '../../src/engine/guandan/core.ts';

const LEVEL = 2;
let seq = 0;
const c = (r: number, s = 'S', k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });
const ids = (cards: GCard[] | null) => cards?.map(x => x.id) ?? null;
const nOf = (r: number, n: number, suits = ['S', 'H', 'C', 'D']): GCard[] =>
  Array.from({ length: n }, (_, i) => c(r, suits[i % suits.length]));
const prev = (type: PlayInfo['type'], key: number, size: number): PlayInfo => ({ type, key, size, cards: [] });

describe('findSmallestBeat · 同型最小压牌', () => {
  it('SINGLE：优先普通牌中最小能压者，王只在无普通牌可用时按小王优先', () => {
    const a = c(3), b = c(10, 'H'), d = c(14, 'C'), small = c(0, 'J', 0), big = c(0, 'J', 1);
    const hand = [a, b, d, small, big];
    expect(ids(findSmallestBeat(hand, prev('SINGLE', 9, 1), LEVEL))).toEqual([b.id]);
    expect(ids(findSmallestBeat(hand, prev('SINGLE', 16, 1), LEVEL))).toEqual([small.id]); // 级牌只能用王压
    expect(findSmallestBeat(hand, prev('SINGLE', 18, 1), LEVEL)).toBeNull();
  });

  it('PAIR / TRIPLE：取点数最小且足够的同点组，忽略王组', () => {
    const p8 = nOf(8, 2), p10 = nOf(10, 2), p12 = nOf(12, 2);
    expect(ids(findSmallestBeat([...p8, ...p10, ...p12], prev('PAIR', 9, 2), LEVEL))).toEqual(p10.map(x => x.id));
    const t8 = nOf(8, 3), t11 = nOf(11, 3);
    expect(ids(findSmallestBeat([...t8, ...t11], prev('TRIPLE', 9, 3), LEVEL))).toEqual(t11.map(x => x.id));
  });

  it('TRIPLE_PAIR：三张按点数升序找第一个能压的，配首个可用对子', () => {
    const t8 = nOf(8, 3), p4 = nOf(4, 2), t11 = nOf(11, 3);
    const hand = [...t8, ...p4, ...t11];
    // threeG 升序 [8,11,4?]（4 只有 2 张不进 threeG）；8<=9 跳过，11 命中，配首个非自身的 ≥2 组（8）
    expect(ids(findSmallestBeat(hand, prev('TRIPLE_PAIR', 9, 5), LEVEL)))
      .toEqual([...t11, ...t8.slice(0, 2)].map(x => x.id));
    expect(findSmallestBeat([...t8, ...p4], prev('TRIPLE_PAIR', 9, 5), LEVEL)).toBeNull();
  });

  it('STRAIGHT / PAIR_SEQ / PLANE：由 findSeq 找最小连续段', () => {
    const low = [3, 4, 5, 6, 7].map(r => c(r));
    const high = [9, 10, 11, 12, 13].map(r => c(r, 'H'));
    expect(ids(findSmallestBeat([...low, ...high], prev('STRAIGHT', 8, 5), LEVEL))).toEqual(high.map(x => x.id));

    const lowPairs = [3, 4, 5].flatMap(r => nOf(r, 2));
    const highPairs = [7, 8, 9].flatMap(r => nOf(r, 2));
    expect(ids(findSmallestBeat([...lowPairs, ...highPairs], prev('PAIR_SEQ', 6, 6), LEVEL)))
      .toEqual(highPairs.map(x => x.id));

    const lowTriples = [3, 4].flatMap(r => nOf(r, 3));
    const highTriples = [6, 7].flatMap(r => nOf(r, 3));
    expect(ids(findSmallestBeat([...lowTriples, ...highTriples], prev('PLANE', 5, 6), LEVEL)))
      .toEqual(highTriples.map(x => x.id));
    expect(findSeq([...lowTriples, ...highTriples], 6, 99, false, true)).toBeNull();
  });

  it('STRAIGHT_FLUSH：同花更大顺压；否则 6 张及以上炸弹可压', () => {
    const sf = [9, 10, 11, 12, 13].map(r => c(r, 'S'));
    const got = findSmallestBeat(sf, prev('STRAIGHT_FLUSH', 8, 5), LEVEL);
    expect(ids(got)).toEqual([...sf].reverse().map(x => x.id)); // 按最高牌降序返回
    const sixBomb = nOf(7, 6, ['S', 'H', 'C', 'D', 'S', 'H']);
    // 6 张 7 才能压同花顺（职业规则：≥6 张炸弹）；旧 golden 期望 4 张截断属非法结果，已更正
    expect(ids(findSmallestBeat(sixBomb, prev('STRAIGHT_FLUSH', 10, 5), LEVEL)))
      .toEqual(sixBomb.map(x => x.id));
  });

  it('BOMB / ROCKET：炸弹候选按 kind→张数→点数升序，王炸不可压', () => {
    const equal = nOf(7, 4), four9 = nOf(9, 4), six5 = nOf(5, 6, ['S', 'H', 'C', 'D', 'S', 'H']);
    const kings = [c(0, 'J', 0), c(0, 'J', 1), c(0, 'J', 0), c(0, 'J', 1)];
    const hand = [...equal, ...four9, ...six5, ...kings];
    expect(ids(findSmallestBeat(hand, prev('BOMB', 7, 4), LEVEL))).toEqual(four9.map(x => x.id));
    expect(findSmallestBeat(hand, prev('ROCKET', 19, 4), LEVEL)).toBeNull();
  });

  it('同型找不到时的炸弹兜底（STRAIGHT 无顺子可用）', () => {
    const bomb = nOf(9, 4);
    const hand = [c(3), c(5), c(7), ...bomb];
    expect(ids(findSmallestBeat(hand, prev('STRAIGHT', 10, 5), LEVEL))).toEqual(bomb.map(x => x.id));
  });
});

describe('findStraightFlush / canBeat 交叉牌型', () => {
  it('findStraightFlush 只认同花色 5 张连续（不含 2 / 王）', () => {
    const h = [3, 4, 5, 6, 7].map(r => c(r, 'H'));
    const got = findStraightFlush([c(9, 'S'), ...h, c(14, 'C')]);
    expect(ids(got)).toEqual([...h].reverse().map(x => x.id));
    expect(findStraightFlush([3, 4, 5, 6, 7].map(r => c(r, ['S', 'H', 'C', 'D', 'S'][r - 3])))).toBeNull();
  });

  it('canBeat：同花顺之间需同长且点数更大；6 炸压同花顺、5 炸不行', () => {
    expect(canBeat(prev('STRAIGHT_FLUSH', 8, 5), prev('STRAIGHT_FLUSH', 9, 5))).toBe(true);
    expect(canBeat(prev('STRAIGHT_FLUSH', 9, 5), prev('STRAIGHT_FLUSH', 8, 5))).toBe(false);
    expect(canBeat(prev('STRAIGHT_FLUSH', 8, 5), prev('STRAIGHT_FLUSH', 9, 6))).toBe(false);
    expect(canBeat(prev('STRAIGHT_FLUSH', 8, 5), prev('BOMB', 9, 6))).toBe(true);
    expect(canBeat(prev('STRAIGHT_FLUSH', 8, 5), prev('BOMB', 9, 5))).toBe(false);
    expect(canBeat(prev('BOMB', 9, 4), prev('STRAIGHT_FLUSH', 13, 5))).toBe(true);
    expect(canBeat(prev('BOMB', 9, 6), prev('STRAIGHT_FLUSH', 13, 5))).toBe(false);
    expect(canBeat(prev('ROCKET', 19, 4), prev('BOMB', 16, 6))).toBe(false);
  });
});

describe('analyzePlay · 变牌补牌与组合牌型', () => {
  it('三带二（纯牌 3+2）→ TRIPLE_PAIR，key 取三张点数', () => {
    const info = analyzePlay([...nOf(9, 3), ...nOf(4, 2)], LEVEL);
    expect(info).toMatchObject({ type: 'TRIPLE_PAIR', key: 9, size: 5 });
  });

  it('钢板（连续两组的三张）→ PLANE，key 取最高原点数', () => {
    const info = analyzePlay([...nOf(3, 3), ...nOf(4, 3)], LEVEL);
    expect(info).toMatchObject({ type: 'PLANE', key: 4, size: 6 });
  });

  it('变牌补连对 / 补钢板（红桃级牌 H15）', () => {
    const wild = c(15, 'H');
    const pairSeq = analyzePlay([...nOf(3, 2, ['S', 'C']), c(4, 'S'), ...nOf(5, 2, ['S', 'C']), wild], LEVEL);
    expect(pairSeq).toMatchObject({ type: 'PAIR_SEQ', key: 5, size: 6 });
    const plane = analyzePlay([...nOf(3, 3), ...nOf(4, 2, ['S', 'C']), c(15, 'H')], LEVEL);
    expect(plane).toMatchObject({ type: 'PLANE', key: 4, size: 6 });
  });

  it('顺子 / 同花顺变牌补缺口；非法 5 张组合返回 null', () => {
    const wild = c(15, 'H');
    const mixed = analyzePlay([c(3), c(4, 'H'), c(5, 'C'), c(7, 'D'), wild], LEVEL);
    expect(mixed).toMatchObject({ type: 'STRAIGHT', key: 7, size: 5 });
    const sf = analyzePlay([c(3, 'S'), c(4, 'S'), c(5, 'S'), c(7, 'S'), wild], LEVEL);
    expect(sf).toMatchObject({ type: 'STRAIGHT_FLUSH', key: 7, size: 5 });
    expect(analyzePlay([c(3), c(3, 'H'), c(4), c(4, 'H'), c(5)], LEVEL)).toBeNull();
  });
});
