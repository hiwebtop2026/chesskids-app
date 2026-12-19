/**
 * QA-GD-M1：掼蛋引擎规则烟测（Vitest）
 * 仅覆盖 analyzePlay / canBeat 基础用例，API 取自 src/engine/guandan/core.ts 实际导出：
 *   analyzePlay(cards: GCard[], level: number): PlayInfo | null   (:357)
 *   canBeat(prev: PlayInfo, cur: PlayInfo): boolean               (:517)
 *   GCard { id; s; r; k? } / PlayInfo { type; key; size; cards }  (:6,:63)
 *
 * 运行前置：npm i -D vitest
 * 运行命令：npx vitest run tests/guandan/core-smoke.spec.ts
 */

import { describe, it, expect } from 'vitest';
import { analyzePlay, canBeat, type GCard } from '../../src/engine/guandan/core.ts';

/** level=2 → levelRank=15（core.ts:25）；r=9 普通牌 cardVal=9 */
const LEVEL = 2;
let seq = 0;
const card = (s: string, r: number, k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });
const sameRank = (r: number, n: number): GCard[] =>
  ['S', 'H', 'C', 'D', 'S', 'H'].slice(0, n).map((s) => card(s, r));

describe('analyzePlay（牌型识别，core.ts:357）', () => {
  it('单张 → SINGLE，key 为牌面点数', () => {
    const info = analyzePlay([card('S', 9)], LEVEL);
    expect(info?.type).toBe('SINGLE');
    expect(info?.key).toBe(9);
    expect(info?.size).toBe(1);
  });

  it('对子 → PAIR', () => {
    const info = analyzePlay(sameRank(9, 2), LEVEL);
    expect(info?.type).toBe('PAIR');
    expect(info?.size).toBe(2);
  });

  it('四张同点数 → BOMB', () => {
    const info = analyzePlay(sameRank(9, 4), LEVEL);
    expect(info?.type).toBe('BOMB');
    expect(info?.size).toBe(4);
  });

  it('四张王 → ROCKET', () => {
    const jokers = [card('J', 0, 0), card('J', 0, 0), card('J', 0, 1), card('J', 0, 1)];
    expect(analyzePlay(jokers, LEVEL)?.type).toBe('ROCKET');
  });

  it('非法组合（两张杂牌）→ null', () => {
    expect(analyzePlay([card('S', 9), card('H', 10)], LEVEL)).toBeNull();
    expect(analyzePlay([], LEVEL)).toBeNull();
  });
});

describe('canBeat（比牌，core.ts:517）', () => {
  const single = (r: number) => analyzePlay([card('S', r)], LEVEL)!;
  const bomb = (r: number) => analyzePlay(sameRank(r, 4), LEVEL)!;

  it('同型点数更大可压', () => {
    expect(canBeat(single(9), single(10))).toBe(true);
    expect(canBeat(single(10), single(9))).toBe(false);
  });

  it('炸弹可压普通牌型，反之不可', () => {
    expect(canBeat(single(9), bomb(3))).toBe(true);
    expect(canBeat(bomb(9), single(14))).toBe(false);
  });

  it('异型不可比', () => {
    expect(canBeat(single(9), analyzePlay(sameRank(3, 2), LEVEL)!)).toBe(false);
  });

  it('王炸不可被任何牌压', () => {
    const rocket = analyzePlay(
      [card('J', 0, 0), card('J', 0, 0), card('J', 0, 1), card('J', 0, 1)], LEVEL,
    )!;
    expect(canBeat(rocket, bomb(9))).toBe(false);
    expect(canBeat(single(9), rocket)).toBe(true);
  });
});
