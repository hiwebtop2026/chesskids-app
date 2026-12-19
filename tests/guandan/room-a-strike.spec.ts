/**
 * QA-GD-M1：打 A 结算语义引擎单测（Vitest）
 * 固化 room.ts:99 gdApplyTurn 在 level=14（打 A）局的真实行为，作为 P2-1 的引擎层证据。
 * 签名与字段取自实际导出：room.ts:99 / room.ts:20-47；夹具由 eng-m1 提供并核对。
 *
 * 边界：引擎只产出 winnerTeam/level/resultText；「UI 不庆祝 win 音效/烟花」是组件的
 * levelBeforeRef.current !== 14 守卫（GuandanGame.tsx:1356/1455、Online:910/1552），
 * 引擎单测覆盖不到，须组件测试或人工对局验证 win=false。
 *
 * ✅ M2a「finished 写回丢失」bug 修复后同步更新（QA-GD-M2A）：
 *  - 原 bug：room.ts:185-189 非结算分支 return 展开 `...st` 未写回局部 `finished`，
 *    且 validateGDState(:87-94) 在最后活人仍持牌时就 phase='over'，两处叠加使
 *    「前两名非同队」路径到不了结算块 :151-169 的打 A 分支。
 *  - 程基岩已修复：①:189 写回 finished；②:91 收紧提前结束为「最后活人也无牌」。
 *  - 原场景①②「锁定不可达现状」的断言已失效，按修复后正确行为更新（见各 it 内注释）：
 *    打 A 未过 / 连续 3 把退回 2 分支现已可达并能产出文案。此为测试演进，非凑绿；
 *    finished 写回与分支可达性的专项回归见 room-finished.spec.ts。
 *  - 场景③④ duo 早结算路径不受影响，保持原样。
 *
 * 运行命令：npx vitest run tests/guandan/room-a-strike.spec.ts
 */

import { describe, it, expect } from 'vitest';
import { gdApplyTurn, teamOf, type GDGameState } from '../../src/engine/guandan/room.ts';
import type { GCard } from '../../src/engine/guandan/core.ts';

let seq = 0;
const c = (s: string, r: number): GCard => ({ id: ++seq, s, r });

/** 每人 1 张的最小对局：order 中的玩家各发 1 张，其余空手（用于触发 finish/强制结束） */
function makeState(level: number, aStrikes: number, order: number[]): GDGameState {
  const cards = order.map(() => c('S', 3));
  const hands = [0, 1, 2, 3].map((p) => {
    const idx = order.indexOf(p);
    return idx >= 0 ? [cards[idx]] : [];
  });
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

/** 按 order 顺序出掉每人唯一的手牌 */
function playInOrder(st: GDGameState, order: number[]): GDGameState {
  return order.reduce((acc, player) => gdApplyTurn(acc, player, acc.hands[player].slice(0, 1)), st);
}

describe('teamOf（座位→队伍，room.ts:15）', () => {
  it('0/2 同队，1/3 同队', () => {
    expect(teamOf(0)).toBe(0);
    expect(teamOf(2)).toBe(0);
    expect(teamOf(1)).toBe(1);
    expect(teamOf(3)).toBe(1);
  });
});

describe('gdApplyTurn 打 A（level=14）结算（room.ts:151-169）', () => {
  /**
   * M2a bug 修复后该分支已可达：order 0,1,2,3 前两名不同队（0=我方、1=对方），
   * 不触发 duo 早结算；最后一手正常进入结算块，产出「打 A 未过」文案。
   * 修复前此处因 validateGDState 提前结束而 resultText 为空、aStrikes 不增；
   * 修复后结算块执行：level 仍 14、aStrikes 0→1、resultText 非空。
   */
  it('头游属我方但未双上（order 0,1,2,3，修复后分支可达）：打A未过第1把，level=14 / aStrikes=1 / winnerTeam=null', () => {
    const end = playInOrder(makeState(14, 0, [0, 1, 2, 3]), [0, 1, 2, 3]);
    expect(end.phase).toBe('over');
    expect(end.winnerTeam).toBeNull(); // 非双上过 A，引擎仍不判胜 → 组件层 win=false
    expect(end.level).toBe(14);
    expect(end.resultText).toContain('打 A 未过（第 1 把'); // 修复后可产出文案
    expect(end.aStrikes).toBe(1); // 结算块 aStrikes += 1
  });

  /**
   * M2a bug 修复后该分支已可达：初始 aStrikes=2，本把未过 → 结算块 aStrikes 3→归零、退回 2。
   * 修复前 room.ts:162-164「连续 3 把退回 2」永远不可达；修复后正常执行。
   */
  it('初始 aStrikes=2 且前两名非同队（修复后分支可达）：连续3把未过A退回2，level=2 / aStrikes=0', () => {
    const end = playInOrder(makeState(14, 2, [0, 1, 2, 3]), [0, 1, 2, 3]);
    expect(end.phase).toBe('over');
    expect(end.winnerTeam).toBeNull();
    expect(end.level).toBe(2); // 触发退回 2
    expect(end.resultText).toContain('连续 3 把未过 A，退回 2');
    expect(end.aStrikes).toBe(0); // +1 达 3 后归零
  });

  it('双上过 A（前两名同队 0,2）：winnerTeam=0，停在 14', () => {
    const end = playInOrder(makeState(14, 0, [0, 2, 1, 3]), [0, 2]);
    expect(end.phase).toBe('over'); // duo 提前结算（room.ts:127）
    expect(end.winnerTeam).toBe(0);
    expect(end.level).toBe(14);
    expect(end.resultText).toContain('双上打过 A');
  });

  /**
   * 固化 ENGINE 现状供主理人决策：客机坐 1/3 席时，若对方双上过 A，
   * winnerTeam 仍为 null（引擎仅 team 0 双上置 0），与客机直觉相反。
   * 该断言不是「期望行为正确」，而是「锁定当前行为，改动时需显式评审」。
   */
  it('对方双上过 A（前两名 1,3）：winnerTeam=null、退回 2（客机 1/3 席判定存疑，报主理人）', () => {
    const end = playInOrder(makeState(14, 0, [1, 3, 0, 2]), [1, 3]);
    expect(end.phase).toBe('over');
    expect(end.winnerTeam).toBeNull();
    expect(end.level).toBe(2);
    expect(end.resultText).toContain('对手方双上打过 A');
  });
});
