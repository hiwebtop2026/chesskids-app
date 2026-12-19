/**
 * QA-GD-M2A：room.ts「finished 写回丢失」bug 修复回归测试（Vitest）
 *
 * 背景（QA 实跑取证）：
 *  - 修复前 room.ts:185-189 非结算分支 return 展开 `...st` 未写回局部 finished
 *    （:108 副本、:124 push），玩家出完牌后 finished 更新丢失，只能等下一次
 *    gdApplyTurn 入口 validateGDState(room.ts:70-76) 补登记。
 *  - 更严重：order 0,1,2,3 第 4 人出牌前，validateGDState(room.ts:86-94) 因
 *    「只剩 1 活人且已登记 ≥3 人出完」直接 phase='over'，gdApplyTurn 入口(:104)
 *    中断，结算块 :151-169 从不执行 →「连续 3 把退回 2」分支不可达。
 *  - 修复目标：非结算分支写回 finished，且最后一手出牌能进入结算块。
 *
 * 本文件断言「修复后正确行为」：finished 立即写回、打A未过分支可达、
 * 正常结算（双上过A / 普通局升级）不受损。
 * 签名与字段取自实际导出：gdApplyTurn(:99)/validateGDState(:66)/GDGameState(:20-47)。
 *
 * 运行：npx vitest run tests/guandan/room-finished.spec.ts tests/guandan/room-a-strike.spec.ts
 */

import { describe, it, expect } from 'vitest';
import { gdApplyTurn, validateGDState, type GDGameState } from '../../src/engine/guandan/room.ts';
import type { GCard } from '../../src/engine/guandan/core.ts';

let seq = 0;
const c = (s: string, r: number): GCard => ({ id: ++seq, s, r });

function baseState(level: number, aStrikes: number, hands: GCard[][]): GDGameState {
  return {
    hands,
    level,
    current: 0,
    lastPlay: null,
    lastPlayBy: -1,
    turnStart: 0,
    finished: [],
    roundPass: [],
    roundPlays: [],
    roundEnded: false,
    roundId: 0,
    phase: 'playing',
    winnerTeam: null,
    resultText: '',
    playerNames: ['房主', '对手A', '队友', '对手B'],
    aStrikes,
    tributePlan: null,
    gongMessage: '',
  };
}

/** 每人 1 张的最小对局：order 中玩家各 1 张，其余空手（用于强制走完 4 手） */
function makeOneCardState(level: number, aStrikes: number, order: number[]): GDGameState {
  const hands = [0, 1, 2, 3].map((p) => (order.includes(p) ? [c('S', 3)] : []));
  return baseState(level, aStrikes, hands);
}

/** 按 order 顺序出掉每人唯一的手牌 */
function playInOrder(st: GDGameState, order: number[]): GDGameState {
  return order.reduce((acc, player) => gdApplyTurn(acc, player, acc.hands[player].slice(0, 1)), st);
}

describe('核心回归：finished 立即写回（room.ts:185-189）', () => {
  it('玩家出完最后一张牌但未触发 duo/4人结算时，返回状态 finished 立即包含该玩家', () => {
    // 玩家 0 仅 1 张，其余各 2 张 → 出完后只有玩家 0 出完，不结算（走非结算分支）
    const hands = [[c('S', 3)], [c('S', 4), c('S', 5)], [c('S', 6), c('S', 7)], [c('S', 8), c('S', 9)]];
    const st = baseState(10, 0, hands);
    const after = gdApplyTurn(st, 0, hands[0].slice(0, 1));

    expect(after.hands[0]).toHaveLength(0);
    expect(after.phase).toBe('playing'); // 未结算，确认走的是 :185-189 非结算分支
    // 核心：修复前 `...st` 未写回局部 finished → after.finished=[]；修复后 =[0]
    expect(after.finished).toEqual([0]);
    // 间接验证「不再依赖 validateGDState 补登记」：已写回后校验器不应改变 finished
    expect(validateGDState(after).finished).toEqual(after.finished);
    // 轮次推进跳过已出完玩家
    expect(after.current).toBe(1);
  });
});

describe('打 A 分支可达性（room.ts:160-168）', () => {
  it('aStrikes=2 且打 A 未过（前两名非同队 0,1,2,3）：触发「连续 3 把退回 2」', () => {
    // 修复前此分支不可达（第 4 手被 validateGDState 提前结束）；修复后应可达
    const end = playInOrder(makeOneCardState(14, 2, [0, 1, 2, 3]), [0, 1, 2, 3]);
    expect(end.phase).toBe('over');
    expect(end.resultText).toContain('连续 3 把未过 A，退回 2');
    expect(end.level).toBe(2);
    expect(end.aStrikes).toBe(0);
    expect(end.winnerTeam).toBeNull(); // 未双上过 A，不判胜
  });
});

describe('核心结算逻辑不受损', () => {
  it('双上过 A（前两名同队 0,2）：winnerTeam=0，停在 14', () => {
    const end = playInOrder(makeOneCardState(14, 0, [0, 2, 1, 3]), [0, 2]);
    expect(end.phase).toBe('over'); // duo 提前结算（room.ts:127）
    expect(end.winnerTeam).toBe(0);
    expect(end.level).toBe(14);
    expect(end.resultText).toContain('双上打过 A');
  });

  it('普通局 4 人依次出完（level=10）正常升级为 12、不判胜', () => {
    const end = playInOrder(makeOneCardState(10, 0, [0, 1, 2, 3]), [0, 1, 2, 3]);
    expect(end.phase).toBe('over');
    // 头游我方(0)、二游对方(1)、三游我方(2) → 升 2 级（room.ts:140）
    expect(end.level).toBe(12);
    expect(end.resultText).toBe('升 2 级');
    expect(end.winnerTeam).toBeNull(); // 非打 A 局不判胜
  });
});
