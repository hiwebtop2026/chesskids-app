/**
 * QA-GD-M2B：M2「单机状态机归一」专项回归（引擎层 / Vitest）
 *
 * 背景：ENG-GD-M2B 删除了 GuandanGame.tsx 内联的 150 行 commitTurn reducer，
 * 单机改用 room.ts 的 gdApplyTurn / gdNewGame / nextAliveSeat，且 lastPlay.info
 * 改为 analyzePlay 纯派生。归一化后「唯一回合引擎」= room.ts，因此本文件把
 * 状态机语义等价性检查点全部固化在**引擎层**，作为单机/联机/服务端共用的规则契约。
 *
 * 取证方式：所有期望值先由确定性夹具（rng=()=>0 / LCG(66)）实跑探测确认，
 * 再写成断言；不改变现有 4 个 spec 的任何断言，不修改 src/ 任何文件。
 *
 * 签名与字段取自实际导出：
 *   gdApplyTurn(prev, player, play)   room.ts:102
 *   gdNewGame(level, names, firstSeat, keepStrikes, tributePlan, rng)  room.ts:218
 *   validateGDState(st) / nextAliveSeat(from, finished) / GDGameState  room.ts:20-100
 *   GCard / analyzePlay / buildDeck / shuffle / cardVal / isWild  core.ts
 *
 * 运行：npx vitest run
 *
 * ⚠️ 覆盖边界（不硬造不可靠测试）：
 *   - 组件层 dispatchTurn 的「recordRef 副作用 + setGame(functional) 时序」、
 *     AI effect 520~900ms 回调节奏、完整一局直至结算弹层、结算遮罩下观感，
 *     Vitest 无 DOM/React 运行时覆盖不到，见 m2-acceptance-checklist.md §5 的
 *     Playwright 验证方案，不在本文件伪造。
 *   - 「文案归一 golden」用例是**当前归一化文案的基线锁定**，供用户拍板差异是否接受；
 *     若用户决定回退措辞，这些断言需随决策一并演进（测试演进 ≠ 凑绿）。
 */

import { describe, it, expect } from 'vitest';
import {
  gdApplyTurn, gdNewGame, validateGDState, nextAliveSeat, gdTributePreview, gdCardText, gdTributeKey,
  gdTributeRoundKey, gdTributeGongText, gdCanReturnCard, gdReturnableCards, gdSetTributeReturn,
  teamOf, type GDGameState, type GDTributeInfo,
} from '../../src/engine/guandan/room.ts';
import {
  analyzePlay, buildDeck, shuffle, cardVal, isWild, type GCard,
} from '../../src/engine/guandan/core.ts';

const NAMES = ['你', '对手A', '队友', '对手B'];
const SEAT_NAMES = ['房主', '对手A', '队友', '对手B'];

let seq = 20_000;
const c = (s: string, r: number, k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });
const hand = (n: number): GCard[] => Array.from({ length: n }, (_, i) => c('S', 3 + (i % 10)));

function base(level: number, hands: GCard[][], over: Partial<GDGameState> = {}): GDGameState {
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
    playerNames: NAMES,
    aStrikes: 0,
    tributePlan: null,
    gongMessage: '',
    ...over,
  };
}

/** 按 order 顺序出掉每人唯一的手牌（每人 1 张，其余空手） */
function oneCardState(level: number, aStrikes: number, order: number[]): GDGameState {
  return base(level, [0, 1, 2, 3].map((p) => (order.includes(p) ? [c('S', 3)] : [])), { aStrikes });
}
function playInOrder(st: GDGameState, order: number[]): GDGameState {
  return order.reduce((acc, p) => gdApplyTurn(acc, p, acc.hands[p].slice(0, 1)), st);
}

/** 确定性 RNG 工厂：每次调用返回独立实例，保证「夹具推演」与 gdNewGame 同一副牌 */
const fixedZero = (): (() => number) => () => 0;
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const seed66 = (): (() => number) => lcg(66);

/**
 * 构造「对方双下」结算：finished=[1,3]，我方 0 剩 3 张、2 剩 5 张，
 * 按剩余手牌数推定 order=[1,3,0,2] → tributePlan=[{from:2,to:1},{from:0,to:3}]。
 * level 参数决定结算后的等级（+3），用于驱动下一局进贡/抗贡分支。
 */
function opponentDuoSettlement(level: number): GDGameState {
  const hands = [hand(3), [c('S', 6)], hand(5), [c('S', 12)]];
  let st = gdApplyTurn(base(level, hands), 1, hands[1].slice(0, 1));
  st = gdApplyTurn(st, 3, hands[3].slice(0, 1));
  return st;
}

/**
 * 从同一确定性牌堆独立推演进贡结果（标准掼蛋口径）：
 * - 抗贡：进贡方合计持有两张大王（单贡=末游一人；双下=下游两家合计）
 * - 进贡：交出最大的一张非变牌（红桃级牌不进贡）
 * - 还贡：受贡方还一张 ≤10 的牌（不含王与红桃级牌）
 */
function expectedTribute(rngFactory: () => () => number, level: number, plan: { from: number; to: number }[]) {
  const dealt: GCard[][] = [[], [], [], []];
  shuffle(buildDeck(), rngFactory()).forEach((card, i) => dealt[i % 4].push(card));
  const payers = [...new Set(plan.map((t) => t.from))];
  const totalBigJokers = payers.reduce((n, s) => n + dealt[s].filter((x) => x.k === 1).length, 0);
  const anti = totalBigJokers >= 2;
  const pairs = plan.map((t) => {
    const f = dealt[t.from]; const to = dealt[t.to];
    let maxIdx = -1;
    for (let i = 0; i < f.length; i++) {
      if (isWild(f[i], level)) continue;
      if (maxIdx < 0 || cardVal(f[i], level) > cardVal(f[maxIdx], level)) maxIdx = i;
    }
    let backIdx = -1;
    for (let i = 0; i < to.length; i++) {
      const x = to[i];
      if (x.k === undefined && cardVal(x, level) <= 10 && !isWild(x, level)) {
        if (backIdx < 0 || cardVal(x, level) < cardVal(to[backIdx], level)) backIdx = i;
      }
    }
    return { from: t.from, to: t.to, given: maxIdx >= 0 ? f[maxIdx] : null, back: backIdx >= 0 ? to[backIdx] : null };
  });
  return { anti, totalBigJokers, hands: dealt, pairs };
}

// ================================================================
// 1. gdNewGame 开局契约（startNew 归一后的唯一发牌入口）
// ================================================================
describe('gdNewGame 开局契约（room.ts:218，单机 startNew 已改调它）', () => {
  it('27×4 发牌、108 张 id 不重复、基础字段与 firstSeat 一致', () => {
    const g = gdNewGame(8, NAMES, 2, 0, null, fixedZero());
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    const ids = g.hands.flat().map((x) => x.id);
    expect(ids).toHaveLength(108);
    expect(new Set(ids).size).toBe(108);
    expect(g.level).toBe(8);
    expect(g.current).toBe(2);
    expect(g.turnStart).toBe(2);
    expect(g.lastPlay).toBeNull();
    expect(g.lastPlayBy).toBe(-1);
    expect(g.phase).toBe('playing');
    expect(g.finished).toEqual([]);
    expect(g.roundPass).toEqual([]);
    expect(g.roundPlays).toEqual([]);
    expect(g.roundEnded).toBe(false);
    expect(g.roundId).toBe(0);
  });

  it('keepStrikes 透传 aStrikes、tributePlan 置空、gongMessage 空、playerNames/handCounts 就位', () => {
    const g = gdNewGame(14, NAMES, 0, 2, null, fixedZero());
    expect(g.aStrikes).toBe(2);
    expect(g.tributePlan).toBeNull();
    expect(g.gongMessage).toBe('');
    expect(g.playerNames).toBe(NAMES);
    expect(g.winnerTeam).toBeNull();
    expect(g.resultText).toBe('');
    expect(g.handCounts).toEqual([27, 27, 27, 27]);
    expect(g.tributeInfo ?? null).toBeNull(); // 无进贡计划的局不产生进贡确认门控明细
  });
});

// ================================================================
// 2. 双下 → 下一局进贡 / 还贡 / 抗贡（风险 2 主链路）
// ================================================================
describe('双下 → 下一局进贡/还贡/抗贡（结算 tributePlan 与 gdNewGame 串联）', () => {
  it('对方双下结算：升 3 级、按剩余牌数推定名次并产出正确的 tributePlan', () => {
    const end = opponentDuoSettlement(5);
    expect(end.phase).toBe('over');
    expect(end.finished).toEqual([1, 3]);
    expect(end.level).toBe(8);
    expect(end.resultText).toBe('对手方双下，升 3 级');
    expect(end.current).toBe(1); // order[0]
    expect(end.tributePlan).toEqual([{ from: 2, to: 1 }, { from: 0, to: 3 }]);
  });

  it('两路正常进贡+还贡：最大非变牌给出 / 最小 ≤10 牌还贡；红桃级牌不抗贡也不进贡', () => {
    const end = opponentDuoSettlement(5); // level 8
    expect(end.level).toBe(8);
    const plan = end.tributePlan!;
    const g = gdNewGame(end.level, NAMES, 1, end.aStrikes, plan, lcg(5));

    // 独立推演：seed 5 下游两家合计 0 张大王 → 不抗贡；座位 2 持红桃 8（变牌，牌值 16）
    // 但最大非变牌是 A♥（14），故进贡 A♥ 而不是变牌；座位 0 进贡小王。
    const exp = expectedTribute(() => lcg(5), end.level, plan);
    expect(exp.anti).toBe(false);
    expect(exp.totalBigJokers).toBe(0);
    expect(exp.pairs[0].given).toMatchObject({ s: 'H', r: 14 });
    expect(exp.pairs[1].given).toMatchObject({ s: 'J', k: 0 });

    expect(g.gongMessage.startsWith('🔄 ')).toBe(true);
    expect(g.gongMessage.match(/进贡/g)?.length).toBe(2);
    expect(g.gongMessage.match(/还贡/g)?.length).toBe(2);
    expect(g.gongMessage).not.toContain('抗贡');
    expect(g.gongMessage).toContain('队友 进贡 A♥');
    expect(g.gongMessage).toContain('你 进贡 小王');
    expect(g.gongMessage).toContain('对手A 还贡');
    expect(g.gongMessage).toContain('对手B 还贡');
    expect(g.gongMessage).not.toMatch(/0[大小]王/); // 进贡王不再显示「0小王」

    // 牌张守恒与精确转移（期望值由独立推演固定牌堆得出，不复用 gdNewGame 结果）
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(g.hands.flat().map((x) => x.id)).size).toBe(108);
    for (const p of exp.pairs) {
      expect(g.hands[p.to].some((x) => x.id === p.given!.id)).toBe(true);
      expect(g.hands[p.from].some((x) => x.id === p.back!.id)).toBe(true);
      expect(g.hands[p.from].some((x) => x.id === p.given!.id)).toBe(false);
    }
    // 未抗贡 → 双贡由进贡牌点数大者先出：你进贡小王(17) > 队友进贡 A♥(14)，故你（座位 0）先出
    expect(g.current).toBe(0);
    expect(g.turnStart).toBe(0);
    expect(g.aStrikes).toBe(end.aStrikes);
    expect(g.tributePlan).toBeNull();

    // 结构化进贡/还贡明细（UI 进贡/还贡确认门控）：与独立推演的交换牌逐一对应
    expect(g.tributeInfo).not.toBeNull();
    expect(g.tributeInfo!.anti).toBe(false);
    expect(g.tributeInfo!.leadSeat).toBe(g.current);
    expect(g.tributeInfo!.exchanges).toHaveLength(2);
    for (const p of exp.pairs) {
      const ex = g.tributeInfo!.exchanges.find((e) => e.from === p.from && e.to === p.to)!;
      expect(ex).toBeTruthy();
      expect(ex.given.id).toBe(p.given!.id);
      expect(ex.back!.id).toBe(p.back!.id);
    }
  });

  it('下游合计两张大王 → 两路全部抗贡（免进贡不还贡、牌面原样），头游先出', () => {
    // seed 8 = 两家各一张（1+1）；seed 41 = 一家独持两张（2+0）
    for (const seed of [8, 41]) {
      const end = opponentDuoSettlement(5); // level 8
      const plan = end.tributePlan!;
      const g = gdNewGame(end.level, NAMES, 0, 0, plan, lcg(seed));
      const exp = expectedTribute(() => lcg(seed), end.level, plan);
      expect(exp.anti).toBe(true);
      expect(exp.totalBigJokers).toBe(2);

      expect(g.gongMessage).toContain('共持有两张大王，抗贡！');
      expect(g.gongMessage).not.toContain('进贡');
      expect(g.gongMessage).not.toContain('还贡');
      expect(g.gongMessage).not.toContain('红桃级牌');
      // 手牌原样未交换
      expect(g.hands.map((h) => h.map((x) => x.id))).toEqual(exp.hands.map((h) => h.map((x) => x.id)));
      expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
      // 抗贡后由上盘头游 tributePlan[0].to 先出，覆盖传入的 firstSeat=0
      expect(plan[0].to).toBe(1);
      expect(g.current).toBe(1);
      expect(g.turnStart).toBe(1);
      // 抗贡结构化明细：无交换牌、payers 为进贡方、先手为头游
      expect(g.tributeInfo).toEqual({ anti: true, payers: [2, 0], exchanges: [], leadSeat: 1 });
    }
  });

  it('names 缺省时回退 SEAT_NAMES，且不出现重复分号', () => {
    const end = opponentDuoSettlement(5);
    const g = gdNewGame(end.level, ['', '', '', ''], 0, 0, end.tributePlan, lcg(8));
    expect(g.gongMessage).toContain(`${SEAT_NAMES[2]}、${SEAT_NAMES[0]} 共持有两张大王，抗贡！；`);
    expect(g.gongMessage).not.toContain('；；');
  });
});

// ================================================================
// 2b. 非双下（单贡）：每局末游→头游都要进贡，不再只在双下时进贡
// ================================================================
describe('非双下结算 → 单贡（末游→头游）与下一局进贡/还贡/抗贡', () => {
  it('普通 4 人出完 order [0,1,2,3]：产出单贡 tributePlan=[{from:3,to:0}]', () => {
    const end = playInOrder(oneCardState(10, 0, [0, 1, 2, 3]), [0, 1, 2, 3]);
    expect(end.phase).toBe('over');
    expect(end.resultText).toBe('升 2 级');
    expect(end.tributePlan).toEqual([{ from: 3, to: 0 }]);
  });

  it('名次 你头游/对手A二游/对手B三游/队友末游（打3升1级）：末游队友向头游你进贡，结算预告同步', () => {
    // 复现线上截图名次：finished/order = [0,1,3,2]（座位 2 队友为末游）
    const end = playInOrder(oneCardState(3, 0, [0, 1, 3, 2]), [0, 1, 3, 2]);
    expect(end.phase).toBe('over');
    expect(end.level).toBe(4);
    expect(end.resultText).toBe('升 1 级');
    expect(end.tributePlan).toEqual([{ from: 2, to: 0 }]);
    const preview = gdTributePreview(end.tributePlan, NAMES);
    expect(preview).toContain('队友 向 你 进贡一张最大牌（红桃级牌除外）');
    expect(preview).toContain('你 还贡一张 ≤10 的牌');
  });

  it('单贡正常进贡+还贡：红桃级牌持有者进贡最大非变牌（A♥），末游（进贡者）先出', () => {
    const plan = [{ from: 3, to: 0 }];
    const g = gdNewGame(8, NAMES, 0, 1, plan, lcg(56));
    const exp = expectedTribute(() => lcg(56), 8, plan);
    expect(exp.anti).toBe(false);
    expect(exp.pairs[0].given).toMatchObject({ s: 'H', r: 14 }); // 座位 3 持红桃 8（变牌）但不进贡它

    expect(g.gongMessage.match(/进贡/g)?.length).toBe(1);
    expect(g.gongMessage.match(/还贡/g)?.length).toBe(1);
    expect(g.gongMessage).not.toContain('抗贡');
    expect(g.gongMessage).toContain('对手B 进贡 A♥');
    expect(g.gongMessage).toContain('你 还贡');
    expect(g.gongMessage).not.toMatch(/0[大小]王/);
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(g.hands.flat().map((x) => x.id)).size).toBe(108);
    expect(g.hands[0].some((x) => x.id === exp.pairs[0].given!.id)).toBe(true);
    expect(g.hands[3].some((x) => x.id === exp.pairs[0].back!.id)).toBe(true);
    // 单贡未抗贡：由进贡者（末游 seat 3）先出，即使调用方传入 firstSeat=0（头游）
    expect(g.current).toBe(3);
    expect(g.turnStart).toBe(3);
    // 结构化明细与实际交换一致（供进贡/还贡确认弹层展示）
    expect(g.tributeInfo).not.toBeNull();
    expect(g.tributeInfo!.anti).toBe(false);
    expect(g.tributeInfo!.leadSeat).toBe(3);
    expect(g.tributeInfo!.exchanges).toHaveLength(1);
    expect(g.tributeInfo!.exchanges[0].from).toBe(3);
    expect(g.tributeInfo!.exchanges[0].to).toBe(0);
    expect(g.tributeInfo!.exchanges[0].given.id).toBe(exp.pairs[0].given!.id);
    expect(g.tributeInfo!.exchanges[0].back!.id).toBe(exp.pairs[0].back!.id);
  });

  it('单贡时末游独持两张大王 → 抗贡免进贡，头游先出', () => {
    const g = gdNewGame(8, NAMES, 0, 0, [{ from: 3, to: 0 }], lcg(32));
    expect(g.gongMessage).toContain('对手B 持有两张大王，抗贡！；');
    expect(g.gongMessage).not.toContain('进贡');
    expect(g.gongMessage).not.toContain('共持有');
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(g.current).toBe(0);
    expect(g.current).toBe(0);
  });

  it('进贡牌为大王时文案为「进贡 大王」而非「进贡 0大王」，且进贡者先出', () => {
    const g = gdNewGame(8, NAMES, 1, 0, [{ from: 2, to: 1 }, { from: 0, to: 3 }], lcg(2));
    expect(g.gongMessage).not.toContain('抗贡');
    expect(g.gongMessage).toContain('你 进贡 大王');
    expect(g.gongMessage).not.toMatch(/0[大小]王/);
    // 你（座位 0）进贡大王，点数最大 → 你（座位 0）先出
    expect(g.current).toBe(0);
    expect(g.turnStart).toBe(0);
  });

  it('双贡进贡牌同点 → 由向头游进贡者（order[3]）先出', () => {
    // seed 52：两路进贡方均交出小王（17 = 17），按规则由向头游进贡者（plan[0].from = seat 2）先出
    const plan = [{ from: 2, to: 1 }, { from: 0, to: 3 }];
    const g = gdNewGame(8, NAMES, 1, 0, plan, lcg(52));
    const exp = expectedTribute(() => lcg(52), 8, plan);
    expect(exp.anti).toBe(false);
    expect(exp.pairs.map((p) => cardVal(p.given!, 8))).toEqual([17, 17]);
    expect(g.gongMessage.match(/进贡 小王/g)?.length).toBe(2);
    expect(g.current).toBe(2);
    expect(g.turnStart).toBe(2);
  });

  it('进贡确认完成后首次出牌即清空 tributeInfo（重连/后续同步不再重复弹确认），进贡键稳定可去重', () => {
    const g = gdNewGame(8, NAMES, 0, 0, [{ from: 3, to: 0 }], lcg(56));
    expect(g.tributeInfo).not.toBeNull();
    const key = gdTributeKey(g.tributeInfo);
    expect(key).not.toBe('');
    expect(gdTributeKey({ ...g.tributeInfo! })).toBe(key); // 同一局状态反复同步键一致
    const lead = g.current;
    const next = gdApplyTurn(g, lead, [g.hands[lead][0]]);
    expect(next.phase).toBe('playing');
    expect(next.tributeInfo).toBeNull();
    expect(gdTributeKey(next.tributeInfo)).toBe('');
  });

  it('多随机种子守恒：单贡/双贡/首局均保持 27×4 张、108 唯一牌、进贡方先手一致', () => {
    for (const plan of [null, [{ from: 3, to: 0 }], [{ from: 2, to: 1 }, { from: 0, to: 3 }]] as ({ from: number; to: number }[] | null)[]) {
      for (let seed = 1; seed <= 40; seed++) {
        const g = gdNewGame(8, NAMES, 1, 0, plan, lcg(seed));
        expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
        expect(new Set(g.hands.flat().map((x) => x.id)).size).toBe(108);
        if (!plan) {
          expect(g.gongMessage).toBe('');
          expect(g.current).toBe(1);
        } else if (g.gongMessage.includes('抗贡')) {
          expect(g.gongMessage).not.toMatch(/进贡/);
          expect(g.current).toBe(plan[0].to);
        } else {
          expect(g.gongMessage).toMatch(/进贡/);
          const exp = expectedTribute(() => lcg(seed), 8, plan);
          const vals = exp.pairs.map((p) => (p.given ? cardVal(p.given, 8) : -1));
          const max = Math.max(...vals);
          const lead = plan[vals.indexOf(max)].from; // 同点取先出现的向头游进贡者
          expect(g.current).toBe(lead);
        }
      }
    }
  });
});

// ================================================================
// 2c. 结算面板进贡预告文案 gdTributePreview
// ================================================================
describe('gdTributePreview 结算预告', () => {
  it('gdCardText 牌面文案：大小王不带点数，普通牌为 点数+花色', () => {
    expect(gdCardText({ id: 1, s: 'S', r: 0, k: 1 })).toBe('大王');
    expect(gdCardText({ id: 2, s: 'S', r: 0, k: 0 })).toBe('小王');
    expect(gdCardText({ id: 3, s: 'H', r: 14 })).toBe('A♥');
    expect(gdCardText({ id: 4, s: 'D', r: 2 })).toBe('2♦');
  });

  it('无进贡计划返回空串；单贡/双贡分别生成对应文案并回退 SEAT_NAMES', () => {
    expect(gdTributePreview(null, NAMES)).toBe('');
    expect(gdTributePreview([], NAMES)).toBe('');

    const single = gdTributePreview([{ from: 3, to: 0 }], NAMES);
    expect(single).toContain('对手B 向 你 进贡一张最大牌（红桃级牌除外）');
    expect(single).toContain('你 还贡一张 ≤10 的牌');
    expect(single).toContain('两张大王可抗贡');

    const double = gdTributePreview([{ from: 2, to: 1 }, { from: 0, to: 3 }], NAMES);
    expect(double).toContain('队友 → 对手A、你 → 对手B 各进贡一张最大牌');
    expect(double).toContain('两路进贡方合计持两张大王可抗贡');

    const fallback = gdTributePreview([{ from: 3, to: 0 }], ['', '', '', '']);
    expect(fallback).toContain(`${SEAT_NAMES[3]} 向 ${SEAT_NAMES[0]} 进贡`);
  });
});

// ================================================================
// 3. gdApplyTurn 接风 / 轮次推进 / 状态快照轨迹（风险 1：头游后跳座与接风卡死）
// ================================================================
describe('gdApplyTurn 接风与轮次语义（room.ts:194-215）', () => {
  it('普通一圈全过 → 最后出牌者自由出牌，roundEnded/roundId/roundPlays/接风者同时自洽', () => {
    const hands = [hand(2), hand(2), hand(2), hand(2)];
    let st = gdApplyTurn(base(8, hands), 0, [hands[0][0]]);
    st = gdApplyTurn(st, 1, null);
    st = gdApplyTurn(st, 2, null);
    expect(st.roundEnded).toBe(false);
    expect(st.roundPass).toEqual([1, 2]);
    st = gdApplyTurn(st, 3, null);

    expect(st.roundEnded).toBe(true);
    expect(st.roundId).toBe(1);
    expect(st.roundPass).toEqual([]);
    expect(st.roundPlays).toEqual([]);
    expect(st.lastPlay).toBeNull();
    expect(st.lastPlayBy).toBe(0); // freer = 最后出牌者 0
    expect(st.current).toBe(0);
    // 已知语义：接风分支只回写 current，不回写 turnStart（沿用旧 commitTurn 行为）。
    // turnStart 全仓无读取点（仅写入），故无功能影响；此处锁定以防未来误用。
    expect(st.turnStart).toBe(1);
    expect(st.phase).toBe('playing');
  });

  it('头游后接风：最后出牌者已出完 → 由其对家（partner）接风，且跳过已出完座位', () => {
    const hands = [[c('S', 3)], hand(2), hand(2), hand(2)];
    let st = gdApplyTurn(base(8, hands), 0, [hands[0][0]]);
    expect(st.finished).toEqual([0]);
    expect(st.current).toBe(1);
    expect(st.turnStart).toBe(1);
    expect(st.lastPlayBy).toBe(0);
    expect(st.phase).toBe('playing'); // 未 duo，继续对局

    st = gdApplyTurn(st, 1, null);
    st = gdApplyTurn(st, 2, null);
    st = gdApplyTurn(st, 3, null);
    expect(st.roundEnded).toBe(true);
    expect(st.current).toBe(2); // 0 的对家 2 接风
    expect(st.lastPlayBy).toBe(2);
    expect(st.roundPlays).toEqual([]);
    expect(st.roundId).toBe(1);
    // 头游后活人数减少，pass 判定按「活人-1」，不会因等满 3 个 pass 卡死
    expect(st.roundPass).toEqual([]);
  });

  it('头游后仅一人出完 → 接风由对家获得，且不会在双方未各出完两人前误结算', () => {
    const hands = [[c('S', 3)], hand(2), hand(2), [c('S', 7), c('S', 8)]];
    let st = gdApplyTurn(base(8, hands), 0, [hands[0][0]]); // 头游 seat 0
    expect(st.phase).toBe('playing');
    expect(st.finished).toEqual([0]);
    expect(st.lastPlayBy).toBe(0);

    st = gdApplyTurn(st, 3, [hands[3][0]]); // 对手 seat 3 跟牌（lastPlayBy=3，仍有 1 张未出完）
    expect(st.phase).toBe('playing');
    expect(st.finished).toEqual([0]);
    expect(st.lastPlayBy).toBe(3);
  });

  it('roundEnded 后下一手出牌：roundPlays 仅含该手且 roundId 匹配、roundEnded 复位到 false', () => {
    const hands = [hand(2), hand(2), hand(2), hand(2)];
    let st = gdApplyTurn(base(8, hands), 0, [hands[0][0]]);
    st = gdApplyTurn(st, 1, null);
    st = gdApplyTurn(st, 2, null);
    st = gdApplyTurn(st, 3, null);
    expect(st.roundEnded).toBe(true);

    const next = st.hands[0][0];
    st = gdApplyTurn(st, 0, [next]);
    expect(st.roundEnded).toBe(false);
    expect(st.roundPlays).toEqual([{ player: 0, cards: [next], roundId: 1 }]);
    expect(st.roundId).toBe(1);
    expect(st.current).toBe(1);
    expect(st.turnStart).toBe(1);
    expect(st.lastPlayBy).toBe(0);
    expect(st.roundPass).toEqual([]);
  });

  it('状态快照轨迹：逐手核对 current/turnStart/lastPlay/lastPlayBy/finished/roundPass/roundId', () => {
    const hands = [hand(2), hand(2), hand(2), hand(2)];
    let st = base(8, hands);
    const trace: Array<Record<string, unknown>> = [];
    const snap = (tag: string) => trace.push({
      tag, current: st.current, turnStart: st.turnStart, lastPlayBy: st.lastPlayBy,
      lastPlay: st.lastPlay ? { player: st.lastPlay.player, ids: st.lastPlay.cards.map((x) => x.id) } : null,
      finished: [...st.finished], roundPass: [...st.roundPass], roundId: st.roundId,
      roundEnded: st.roundEnded, roundPlays: st.roundPlays.length,
    });

    snap('init');
    st = gdApplyTurn(st, 0, [hands[0][0]]); snap('play0');
    st = gdApplyTurn(st, 1, null); snap('pass1');
    st = gdApplyTurn(st, 2, null); snap('pass2');
    st = gdApplyTurn(st, 3, null); snap('pass3/roundEnd');
    st = gdApplyTurn(st, 0, [st.hands[0][0]]); snap('play0/newRound');

    expect(trace[0]).toMatchObject({ current: 0, turnStart: 0, lastPlayBy: -1, lastPlay: null, roundId: 0, roundEnded: false });
    expect(trace[1]).toMatchObject({ current: 1, turnStart: 1, lastPlayBy: 0, roundPlays: 1 });
    expect(trace[1].lastPlay).toEqual({ player: 0, ids: [hands[0][0].id] });
    expect(trace[2]).toMatchObject({ current: 2, roundPass: [1] });
    expect(trace[3]).toMatchObject({ current: 3, roundPass: [1, 2] });
    expect(trace[4]).toMatchObject({ current: 0, lastPlayBy: 0, roundPass: [], roundId: 1, roundEnded: true, roundPlays: 0 });
    expect(trace[4].lastPlay).toBeNull();
    expect(trace[5]).toMatchObject({ current: 1, turnStart: 1, lastPlayBy: 0, roundId: 1, roundEnded: false, roundPlays: 1 });
    // 夹具每人 2 张：第 5 手（新一轮第 1 手）出掉 0 的最后一张 → 同一步登记头游 finished=[0]，
    // 且 current 仍正常推进到 1（跳过头游靠 nextAliveSeat，不靠空转）
    expect(trace.slice(0, 5).every((t) => (t.finished as number[]).length === 0)).toBe(true);
    expect(trace[5].finished).toEqual([0]);
  });

  it('lastPlay 只存 cards（无 info），牌型由 analyzePlay(cards, level) 派生且等价', () => {
    const hands = [hand(2), hand(2), hand(2), hand(2)];
    const st = gdApplyTurn(base(8, hands), 0, [hands[0][0]]);
    expect(st.lastPlay).not.toBeNull();
    expect('info' in st.lastPlay!).toBe(false);
    expect(Object.keys(st.lastPlay!).sort()).toEqual(['cards', 'player']);
    const derived = analyzePlay(st.lastPlay!.cards, st.level);
    expect(derived).not.toBeNull();
    expect(derived!.type).toBe('SINGLE');
    expect(derived!.cards.map((x) => x.id)).toEqual(st.lastPlay!.cards.map((x) => x.id));
    expect('info' in st).toBe(false); // 状态本身也不携带 info
  });
});

// ================================================================
// 4. 最后一手 / 结算块 / 文案归一 / 打 A（风险 3、风险 4 与打 A 链）
// ================================================================
describe('最后一手进入结算块与结算态语义（room.ts:130-183）', () => {
  it('4 人依次出完：最后一手正常进入结算块，lastPlay=null / lastPlayBy=-1 / roundPlays 保留', () => {
    const order = [0, 1, 2, 3];
    let st = oneCardState(10, 0, order);
    let end = st;
    for (const p of order) {
      end = gdApplyTurn(st, p, st.hands[p].slice(0, 1));
      st = end;
    }
    expect(end.phase).toBe('over');
    // 我方(0,2)头游+三游出完即结算，对手(3)不得再继续出牌
    expect(end.finished).toEqual([0, 1, 2]);
    expect(end.level).toBe(12);
    expect(end.resultText).toBe('升 2 级');
    expect(end.current).toBe(0); // order[0]
    expect(end.lastPlay).toBeNull();
    expect(end.lastPlayBy).toBe(-1);
    expect(end.roundPlays).toHaveLength(3); // 归一后保留（旧 commitTurn 清空）
    expect(end.roundEnded).toBe(false);
    expect(end.roundId).toBe(0);
    expect(end.roundPass).toEqual([]);
    expect(end.winnerTeam).toBeNull();
    // 结算后对手再尝试出牌必须被忽略，牌局不再推进
    expect(gdApplyTurn(end, 3, end.hands[3].slice(0, 1))).toBe(end);
  });

  it('结算态显示层语义：roundPlays 仍匹配当前 roundId 会被渲染，但 lastPlayBy=-1 使 gd-latest 消失', () => {
    const end = playInOrder(oneCardState(10, 0, [0, 1, 2, 3]), [0, 1, 2, 3]);
    // GuandanGame.tsx:1173-1185 roundPlaysOf 的过滤条件
    const visible = end.roundPlays.filter((pl) => pl.roundId === end.roundId);
    expect(visible.length).toBeGreaterThan(0);
    // isLatest = game.lastPlayBy === pl.player && !game.roundEnded
    expect(visible.some((pl) => end.lastPlayBy === pl.player && !end.roundEnded)).toBe(false);
    // 最后一手确实还在出牌区（风险 4 观感差异的引擎侧根因）
    expect(visible[visible.length - 1].player).toBe(2);
  });

  it('文案归一 golden：对手方系措辞与不变项对照（待用户拍板的 6 处差异）', () => {
    expect(playInOrder(oneCardState(5, 0, [1, 0, 3, 2]), [1, 0, 3, 2]).resultText).toBe('对手方升 2 级');
    expect(playInOrder(oneCardState(5, 0, [1, 0, 2, 3]), [1, 0, 2, 3]).resultText).toBe('对手方升 1 级');
    expect(opponentDuoSettlement(5).resultText).toBe('对手方双下，升 3 级');
    expect(playInOrder(oneCardState(14, 0, [0, 2, 1, 3]), [0, 2, 1, 3]).resultText).toBe('🏆 双上打过 A！头游方获胜！');
    expect(playInOrder(oneCardState(14, 0, [1, 3, 0, 2]), [1, 3, 0, 2]).resultText).toBe('对手方双上打过 A，退回 2 重新打');
    expect(playInOrder(oneCardState(13, 0, [1, 3, 0, 2]), [1, 3, 0, 2]).resultText).toBe('对手方打到 A，须双上才能赢');
    // 未变化的对照项
    expect(playInOrder(oneCardState(5, 0, [0, 2, 1, 3]), [0, 2, 1, 3]).resultText).toBe('双下！升 3 级');
    expect(playInOrder(oneCardState(13, 0, [0, 2, 1, 3]), [0, 2, 1, 3]).resultText).toBe('🚀 打到 A！下一局双上即获胜！');
  });

  it('打 A 三把不过：keepStrikes 经 gdNewGame 贯通三局，第 3 把退回 2 且 aStrikes 归零', () => {
    const texts: string[] = [];
    let strikes = 0;
    for (let i = 1; i <= 3; i++) {
      // 用真实 gdNewGame 承接上一局 aStrikes，再以最小手牌驱动到结算（保持引擎唯一入口）
      const g = { ...gdNewGame(14, NAMES, 0, strikes, null, fixedZero()), hands: oneCardState(14, strikes, [0, 1, 2, 3]).hands };
      const end = playInOrder(g, [0, 1, 2, 3]);
      texts.push(end.resultText);
      strikes = end.aStrikes;
      if (i < 3) {
        expect(end.level).toBe(14);
        expect(end.aStrikes).toBe(i);
      } else {
        expect(end.level).toBe(2);
        expect(end.aStrikes).toBe(0);
        expect(end.winnerTeam).toBeNull();
      }
    }
    expect(texts).toEqual([
      '打 A 未过（第 1 把，连 3 把不过退回 2）',
      '打 A 未过（第 2 把，连 3 把不过退回 2）',
      '连续 3 把未过 A，退回 2 重新打',
    ]);
  });

  it('双上过 A 把 aStrikes 清零并置 winnerTeam=0（打 A 分支不回归）', () => {
    const end = playInOrder(oneCardState(14, 2, [0, 2, 1, 3]), [0, 2]);
    expect(end.phase).toBe('over');
    expect(end.level).toBe(14);
    expect(end.aStrikes).toBe(0);
    expect(end.winnerTeam).toBe(0);
  });
});

// ================================================================
// 4b. 任一方两人出完即终局（头游+二游 / 头游+三游 / 二游+三游）
// ================================================================
describe('任一方双人出完立即结算（对手不得继续出牌）', () => {
  const cases: { name: string; order: number[]; result: string; level: number; tribute: { from: number; to: number }[] }[] = [
    { name: '我方头游+二游（0,2）→ 双下升 3 级、两路进贡', order: [0, 2, 1, 3], result: '双下！升 3 级', level: 13, tribute: [{ from: 1, to: 0 }, { from: 3, to: 2 }] },
    { name: '我方头游+三游（0,1,2）→ 升 2 级、末游(3)向头游(0)单贡', order: [0, 1, 2, 3], result: '升 2 级', level: 12, tribute: [{ from: 3, to: 0 }] },
    { name: '我方头游+对手二游+对手三游（0,1,3）→ 升 1 级、末游(2)向头游(0)单贡', order: [0, 1, 3, 2], result: '升 1 级', level: 11, tribute: [{ from: 2, to: 0 }] },
    { name: '对手头游+我方二游+我方三游（1,0,2）→ 对手方升 1 级、末游(3)向头游(1)单贡', order: [1, 0, 2, 3], result: '对手方升 1 级', level: 11, tribute: [{ from: 3, to: 1 }] },
    { name: '对手头游+我方二游+对手三游（1,0,3）→ 对手方升 2 级、末游(2)向头游(1)单贡', order: [1, 0, 3, 2], result: '对手方升 2 级', level: 12, tribute: [{ from: 2, to: 1 }] },
    { name: '对手头游+二游（1,3）→ 对手方双下升 3 级、两路进贡', order: [1, 3, 0, 2], result: '对手方双下，升 3 级', level: 13, tribute: [{ from: 0, to: 1 }, { from: 2, to: 3 }] },
  ];
  for (const tc of cases) {
    it(tc.name, () => {
      const st = oneCardState(10, 0, tc.order);
      let cur = st;
      let settledAt = -1;
      for (let i = 0; i < 4; i++) {
        const p = tc.order[i];
        if (cur.phase !== 'playing') break;
        cur = gdApplyTurn(cur, p, cur.hands[p].slice(0, 1));
        if (cur.phase === 'over') settledAt = i + 1;
      }
      // 第二位同队玩家出完的瞬间即结算，轮不到后续玩家继续出牌
      const teamPairIndex = tc.order.findIndex((s, i) => tc.order.slice(0, i + 1).some((t, j) => j < i && teamOf(t) === teamOf(s))) + 1;
      expect(settledAt).toBe(teamPairIndex);
      expect(cur.phase).toBe('over');
      expect(cur.resultText).toBe(tc.result);
      expect(cur.level).toBe(tc.level);
      expect(cur.tributePlan).toEqual(tc.tribute);
      expect(cur.lastPlay).toBeNull();
      expect(cur.lastPlayBy).toBe(-1);
      expect(cur.current).toBe(tc.order[0]);
      // 结算后任何剩余玩家再出牌/过牌都被拒绝（状态引用不变）
      const rest = [0, 1, 2, 3].filter((s) => !cur.finished.includes(s));
      for (const p of rest) {
        expect(gdApplyTurn(cur, p, cur.hands[p].slice(0, 1))).toBe(cur);
        expect(gdApplyTurn(cur, p, null)).toBe(cur);
      }
    });
  }
});

// ================================================================
// 5. 不回归红线（M2a 两处引擎修复；M1 引擎护栏由既有 spec 覆盖）
// ================================================================
describe('M2a 引擎红线复测（归一后单机也走这条路径）', () => {
  it('validateGDState：最后活人仍持牌时不得提前结束（room.ts:91 收紧条件）', () => {
    const st = base(10, [[], [], [], [c('S', 9), c('S', 10)]], { finished: [0, 1, 2], current: 3 });
    const v = validateGDState(st);
    expect(v.phase).toBe('playing');
    expect(v.current).toBe(3);
    // 最后一手（该活人共 2 张）仍可连续出完，结算块可达且产出升级文案
    let end = gdApplyTurn(v, 3, v.hands[3].slice(0, 1));
    expect(end.phase).toBe('playing'); // 还剩 1 张，不得提前结束
    expect(end.finished).toEqual([0, 1, 2]);
    end = gdApplyTurn(end, 3, end.hands[3].slice(0, 1));
    expect(end.phase).toBe('over');
    expect(end.finished).toEqual([0, 1, 2, 3]);
    expect(end.resultText).toBe('升 2 级');
  });

  it('validateGDState：current 指向已出完玩家时推进到下一位活人并回写 turnStart', () => {
    const v = validateGDState(base(10, [[], [], [], [c('S', 9), c('S', 10)]], { finished: [0, 1, 2], current: 0 }));
    expect(v.phase).toBe('playing');
    expect(v.current).toBe(3);
    expect(v.turnStart).toBe(3);
  });

  it('finished 立即写回：出完最后一张但未结算时 finished 当下含该玩家、current 跳过头游', () => {
    const hands = [[c('S', 3)], hand(2), hand(2), hand(2)];
    const after = gdApplyTurn(base(10, hands), 0, [hands[0][0]]);
    expect(after.phase).toBe('playing');
    expect(after.finished).toEqual([0]);
    expect(validateGDState(after).finished).toEqual(after.finished);
    expect(after.current).toBe(1);
    expect(after.turnStart).toBe(1);
    expect(after.lastPlayBy).toBe(0);
  });

  it('nextAliveSeat：头游后跳座与环绕（组件 dispatch 防御分支也改调它）', () => {
    expect(nextAliveSeat(1, [0])).toBe(1);
    expect(nextAliveSeat(1, [0, 1])).toBe(2);
    expect(nextAliveSeat(3, [0, 1, 2])).toBe(3);
    expect(nextAliveSeat(4, [0, 1, 2])).toBe(3);
    expect(nextAliveSeat(2, [0, 3, 1])).toBe(2);
  });
});

// ================================================================
// 6. 还贡牌自由选择（ENG-GD-M3-TRIBUTE-CHOICE）
// ================================================================
describe('还贡牌自由选择（gdCanReturnCard / gdReturnableCards / gdSetTributeReturn）', () => {
  const bigJoker = (id = 901): GCard => ({ id, s: 'S', r: 0, k: 1 });
  const smallJoker = (id = 902): GCard => ({ id, s: 'S', r: 0, k: 0 });

  it('gdCanReturnCard：level 8 时仅 ≤10 非变牌合法（H8/S8/D8/C8/J/Q/K/A/两王全 false，2♠/10♠ true）', () => {
    expect(gdCanReturnCard(c('S', 15), 8)).toBe(true);  // 2♠ (cardVal=2)
    expect(gdCanReturnCard(c('S', 10), 8)).toBe(true);
    expect(gdCanReturnCard(c('H', 9), 8)).toBe(true);
    for (const s of ['S', 'H', 'D', 'C']) expect(gdCanReturnCard(c(s, 8), 8)).toBe(false); // 级牌 + 红桃级牌变牌
    for (const r of [11, 12, 13, 14]) expect(gdCanReturnCard(c('S', r), 8)).toBe(false); // J/Q/K/A
    expect(gdCanReturnCard(bigJoker(), 8)).toBe(false);
    expect(gdCanReturnCard(smallJoker(), 8)).toBe(false);
  });

  it('gdCanReturnCard：level 2 四张 2 全 false（levelRank(2)=15→cardVal=16）；level 10 时 10 全 false、9 true；level 14 时 A/K false、10 true', () => {
    for (const s of ['S', 'H', 'D', 'C']) {
      expect(gdCanReturnCard(c(s, 15), 2)).toBe(false);
      expect(gdCanReturnCard(c(s, 10), 10)).toBe(false);
    }
    expect(gdCanReturnCard(c('S', 9), 10)).toBe(true);
    expect(gdCanReturnCard(c('S', 14), 14)).toBe(false);
    expect(gdCanReturnCard(c('S', 13), 14)).toBe(false);
    expect(gdCanReturnCard(c('S', 10), 14)).toBe(true);
  });

  it('gdReturnableCards：仅列合法牌且按点数升序；无 ≤10 牌回退最小非变牌；仅变牌返回空；excludeIds 排除刚收到的进贡牌', () => {
    const mixed = [c('S', 13), c('H', 8), c('D', 10), c('S', 3), bigJoker(), c('S', 8), c('C', 7)];
    expect(gdReturnableCards(mixed, 8).map((x) => x.id)).toEqual([
      mixed[3].id, mixed[6].id, mixed[2].id,
    ]); // 3♠, 7♣, 10♦（H8 变牌 / S8 级牌 / K / 大王排除）
    expect(gdReturnableCards(mixed, 8, [mixed[3].id]).map((x) => x.id)).toEqual([mixed[6].id, mixed[2].id]);

    const noLow = [c('D', 12), c('S', 11), c('H', 8), bigJoker()];
    expect(gdReturnableCards(noLow, 8).map((x) => x.id)).toEqual([noLow[1].id]); // 兜底最小非变牌 J♠
    expect(gdReturnableCards(noLow, 8, [noLow[1].id]).map((x) => x.id)).toEqual([noLow[0].id]); // 排除后 Q♦
    expect(gdReturnableCards([c('H', 8), c('H', 8)], 8)).toEqual([]); // 全变牌无牌可还
    // 与 gdNewGame 兜底同口径：连非变牌都没有时还最小王（保证 27 张守恒）
    expect(gdReturnableCards([c('H', 8), bigJoker(), smallJoker()], 8).map((x) => x.id)).toEqual([smallJoker().id]);
  });

  it('单贡合法改选：默认 2♠ → 10♦，手牌/文案/明细同步，27×4 与 108 唯一牌守恒，先手与门控不变', () => {
    const g = gdNewGame(8, NAMES, 0, 1, [{ from: 3, to: 0 }], lcg(56));
    const ex0 = g.tributeInfo!.exchanges[0];
    expect(gdCardText(ex0.back!)).toBe('2♠');
    const target = g.hands[0].find((x) => gdCardText(x) === '10♦')!;
    expect(target).toBeTruthy();
    const roundKey = gdTributeRoundKey(g.tributeInfo);
    const exactKey = gdTributeKey(g.tributeInfo);

    const r = gdSetTributeReturn(g, 0, target.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const s = r.state;
    expect(s.tributeInfo!.exchanges[0].back!.id).toBe(target.id);
    expect(gdCardText(s.tributeInfo!.exchanges[0].back!)).toBe('10♦');
    expect(s.gongMessage).toContain('对手B 进贡 A♥，你 还贡 10♦');
    expect(s.gongMessage).not.toContain('还贡 2♠');
    expect(s.gongMessage).toBe(gdTributeGongText(s.tributeInfo!, s.playerNames));
    // 精确交换：旧 2♠ 回到进贡方 3，新 10♦ 交给 3
    expect(s.hands[0].some((x) => x.id === ex0.back!.id)).toBe(true);
    expect(s.hands[0].some((x) => x.id === target.id)).toBe(false);
    expect(s.hands[3].some((x) => x.id === target.id)).toBe(true);
    expect(s.hands[3].some((x) => x.id === ex0.back!.id)).toBe(false);
    expect(s.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(s.hands.flat().map((x) => x.id)).size).toBe(108);
    expect(s.handCounts).toEqual([27, 27, 27, 27]);
    expect(s.current).toBe(g.current);
    expect(s.turnStart).toBe(g.turnStart);
    expect(s.tributeInfo!.leadSeat).toBe(g.tributeInfo!.leadSeat);
    expect(s.tributeInfo).not.toBeNull(); // 门控未解除
    expect(gdTributeRoundKey(s.tributeInfo)).toBe(roundKey); // 同一进贡环节
    expect(gdTributeKey(s.tributeInfo)).not.toBe(exactKey); // 含 back.id 的精确键随改选变化
    // 重复点选当前已还出的牌 → 幂等成功且返回原状态引用（弹层高亮当前还贡牌）
    const again = gdSetTributeReturn(s, 0, target.id);
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.state).toBe(s);
  });

  it('非法改选全拒：J/Q/K/A、级牌/红桃级牌、两王、非手牌、非受贡方、抗贡态、over 态、无 tributeInfo', () => {
    const g = gdNewGame(8, NAMES, 0, 1, [{ from: 3, to: 0 }], lcg(56));
    const illegal = [
      c('S', 11), c('S', 12), c('S', 13), c('S', 14), c('S', 15),
      c('S', 8), c('H', 8), bigJoker(), smallJoker(), { id: 999999, s: 'S', r: 4 },
    ];
    for (const card of illegal) {
      const r = gdSetTributeReturn(g, 0, card.id);
      expect(r.ok).toBe(false);
    }
    const okCard = g.hands[0].find((x) => gdCanReturnCard(x, 8))!;
    expect(gdSetTributeReturn(g, 1, okCard.id).ok).toBe(false); // 非受贡方
    expect(gdSetTributeReturn(g, 3, okCard.id).ok).toBe(false); // 进贡方
    expect(gdSetTributeReturn(g, 0, okCard.id, 1).ok).toBe(false); // 越界 exchangeIndex
    expect(gdSetTributeReturn({ ...g, phase: 'over' }, 0, okCard.id).ok).toBe(false);
    expect(gdSetTributeReturn({ ...g, tributeInfo: null }, 0, okCard.id).ok).toBe(false);
    const antiInfo: GDTributeInfo = { anti: true, payers: [3], exchanges: [], leadSeat: 0 };
    expect(gdSetTributeReturn({ ...g, tributeInfo: antiInfo }, 0, okCard.id).ok).toBe(false);
  });

  it('合成夹具（given ≤10 已在受贡方手中）：候选集合排除 given，提交 given 返回 ok:false 且原状态引用不变', () => {
    const given = c('S', 10);  // level 8 时 10♠ ≤10 且非变牌
    const oldBack = c('H', 3);
    const other = c('D', 7);
    const st = base(8, [[given, oldBack, other, c('S', 8)], [c('S', 4)], [c('S', 5)], [c('S', 6)]], {
      tributeInfo: { anti: false, payers: [3], exchanges: [{ from: 3, to: 0, given, back: oldBack }], leadSeat: 3 },
      gongMessage: gdTributeGongText({ anti: false, payers: [3], exchanges: [{ from: 3, to: 0, given, back: oldBack }], leadSeat: 3 }, NAMES),
    });
    const choices = gdReturnableCards(st.hands[0], st.level, [given.id]);
    expect(choices.map((x) => x.id)).not.toContain(given.id);
    expect(choices.map((x) => x.id)).toEqual([oldBack.id, other.id]);
    const reject = gdSetTributeReturn(st, 0, given.id);
    expect(reject.ok).toBe(false);
    expect(st.tributeInfo!.exchanges[0].back!.id).toBe(oldBack.id);
    // 合法改选成功
    const ok = gdSetTributeReturn(st, 0, other.id);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.state.tributeInfo!.exchanges[0].back!.id).toBe(other.id);
      expect(ok.state.hands[0].some((x) => x.id === given.id)).toBe(true); // 进贡牌仍在受贡方手中
    }
  });

  it('双贡两路链式改选互不覆盖：108 唯一 id 守恒、current/turnStart/leadSeat 不变、gongMessage 两路同步', () => {
    const g = gdNewGame(8, NAMES, 1, 0, [{ from: 1, to: 2 }, { from: 3, to: 0 }], lcg(66));
    expect(g.gongMessage).toContain('队友 还贡 2♠');
    expect(g.gongMessage).toContain('你 还贡 2♦');
    const ex2 = g.tributeInfo!.exchanges.find((e) => e.to === 2)!;
    const ex0 = g.tributeInfo!.exchanges.find((e) => e.to === 0)!;
    const pick = (st: GDGameState, seat: number, givenId: number) =>
      gdReturnableCards(st.hands[seat], st.level, [givenId]).find((x) => cardVal(x, st.level) >= 9)!;
    const card2 = pick(g, 2, ex2.given.id);
    const r1 = gdSetTributeReturn(g, 2, card2.id);
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const card0 = pick(r1.state, 0, ex0.given.id);
    const r2 = gdSetTributeReturn(r1.state, 0, card0.id);
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    const s = r2.state;
    const e2 = s.tributeInfo!.exchanges.find((e) => e.to === 2)!;
    const e0 = s.tributeInfo!.exchanges.find((e) => e.to === 0)!;
    expect(e2.back!.id).toBe(card2.id); // 第一路不被第二路覆盖
    expect(e0.back!.id).toBe(card0.id);
    expect(s.gongMessage).toContain(`队友 还贡 ${gdCardText(card2)}`);
    expect(s.gongMessage).toContain(`你 还贡 ${gdCardText(card0)}`);
    expect(s.gongMessage).not.toContain('还贡 2♠');
    expect(s.gongMessage).not.toContain('还贡 2♦');
    expect(s.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(s.hands.flat().map((x) => x.id)).size).toBe(108);
    expect(s.current).toBe(g.current);
    expect(s.turnStart).toBe(g.turnStart);
    expect(s.tributeInfo!.leadSeat).toBe(g.tributeInfo!.leadSeat);
  });

  it('同一座位双路：exchangeIndex 可分别改选；不传索引按首个匹配处理', () => {
    const given1 = c('S', 13), given2 = c('D', 12);
    const back1 = c('S', 3), back2 = c('D', 4), other = c('H', 9);
    const info: GDTributeInfo = {
      anti: false, payers: [1, 3], leadSeat: 1,
      exchanges: [
        { from: 1, to: 0, given: given1, back: back1 },
        { from: 3, to: 0, given: given2, back: back2 },
      ],
    };
    const st = base(8, [[given1, given2, back1, back2, other], [c('S', 5)], [c('S', 6)], [c('S', 7)]], {
      tributeInfo: info, gongMessage: gdTributeGongText(info, NAMES),
    });
    const r = gdSetTributeReturn(st, 0, other.id, 1);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.tributeInfo!.exchanges[0].back!.id).toBe(back1.id);
    expect(r.state.tributeInfo!.exchanges[1].back!.id).toBe(other.id);
    const rDefault = gdSetTributeReturn(st, 0, other.id); // 默认首个匹配（index 0）
    expect(rDefault.ok).toBe(true);
    if (rDefault.ok) {
      expect(rDefault.state.tributeInfo!.exchanges[0].back!.id).toBe(other.id);
      expect(rDefault.state.tributeInfo!.exchanges[1].back!.id).toBe(back2.id);
    }
  });

  it('兜底场景（无 ≤10 牌）：候选为最小非变牌，仍可在非变牌间改选，变牌/王不可', () => {
    const given = c('S', 13), back = c('S', 11), alt = c('D', 12);
    const wild = c('H', 8), joker = bigJoker();
    const info: GDTributeInfo = { anti: false, payers: [3], exchanges: [{ from: 3, to: 0, given, back }], leadSeat: 3 };
    const st = base(8, [[back, alt, wild, joker], [c('S', 4)], [c('S', 5)], [c('S', 6)]], {
      tributeInfo: info, gongMessage: gdTributeGongText(info, NAMES),
    });
    expect(gdReturnableCards(st.hands[0], 8, [given.id]).map((x) => x.id)).toEqual([back.id]);
    expect(gdSetTributeReturn(st, 0, wild.id).ok).toBe(false);
    expect(gdSetTributeReturn(st, 0, joker.id).ok).toBe(false);
    expect(gdSetTributeReturn(st, 0, alt.id).ok).toBe(false); // 兜底只认最小非变牌
    const r = gdSetTributeReturn(st, 0, back.id);
    expect(r.ok).toBe(true); // 维持默认兜底还贡（幂等返回原状态）
    if (r.ok) {
      expect(r.state).toBe(st);
      expect(r.state.tributeInfo!.exchanges[0].back!.id).toBe(back.id);
      expect(r.state.gongMessage).toContain('你 还贡 J♠');
    }
  });
});
