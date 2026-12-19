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
  gdApplyTurn, gdNewGame, validateGDState, nextAliveSeat, type GDGameState,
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

/** 从同一确定性牌堆推演某座位应进贡的最大牌 / 应还贡的最小 ≤10 牌 */
function expectedTribute(rngFactory: () => () => number, level: number, from: number, to: number) {
  const dealt: GCard[][] = [[], [], [], []];
  shuffle(buildDeck(), rngFactory()).forEach((card, i) => dealt[i % 4].push(card));
  const f = dealt[from]; const t = dealt[to];
  const anti = f.some((x) => isWild(x, level)) || f.filter((x) => x.k === 1).length >= 2;
  if (anti) return { anti: true as const, given: null as GCard | null, back: null as GCard | null };
  let maxIdx = 0;
  for (let i = 1; i < f.length; i++) if (cardVal(f[i], level) > cardVal(f[maxIdx], level)) maxIdx = i;
  let backIdx = -1;
  for (let i = 0; i < t.length; i++) {
    const x = t[i];
    if (x.k === undefined && cardVal(x, level) <= 10 && !isWild(x, level)) {
      if (backIdx < 0 || cardVal(x, level) < cardVal(t[backIdx], level)) backIdx = i;
    }
  }
  return { anti: false as const, given: f[maxIdx], back: backIdx >= 0 ? t[backIdx] : null };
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

  it('两路正常进贡+还贡：牌张按「最大牌给出 / 最小 ≤10 牌还贡」转移，各 27 张不丢牌', () => {
    const end = opponentDuoSettlement(5);
    expect(end.level).toBe(8);
    const plan = end.tributePlan!;
    const g = gdNewGame(end.level, NAMES, 0, end.aStrikes, plan, fixedZero());

    // 文案：两路都出现「进贡」与「还贡」，且使用传入的 NAMES（单机旧文案逐字一致）
    expect(g.gongMessage.startsWith('🔄 ')).toBe(true);
    expect(g.gongMessage.match(/进贡/g)?.length).toBe(2);
    expect(g.gongMessage.match(/还贡/g)?.length).toBe(2);
    expect(g.gongMessage).toContain('队友 进贡');
    expect(g.gongMessage).toContain('你 进贡');
    expect(g.gongMessage).toContain('对手A 还贡');
    expect(g.gongMessage).toContain('对手B 还贡');

    // 牌张守恒与精确转移（期望值由独立推演固定牌堆得出，不复用 gdNewGame 结果）
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(g.hands.flat().map((x) => x.id)).size).toBe(108);
    for (const t of plan) {
      const exp = expectedTribute(fixedZero, end.level, t.from, t.to);
      expect(exp.anti).toBe(false);
      expect(g.hands[t.to].some((x) => x.id === exp.given!.id)).toBe(true);
      expect(g.hands[t.from].some((x) => x.id === exp.back!.id)).toBe(true);
      expect(g.hands[t.from].some((x) => x.id === exp.given!.id)).toBe(false);
    }
    // 无抗贡 → firstSeat 保持调用方传入值
    expect(g.current).toBe(0);
    expect(g.turnStart).toBe(0);
    expect(g.aStrikes).toBe(end.aStrikes);
    expect(g.tributePlan).toBeNull();
  });

  it('红桃级牌抗贡：两路免进贡、不产生「进贡」文案，且改由上盘头游先出', () => {
    const end = opponentDuoSettlement(6); // → level 9，两个 from 座位均持红桃级牌
    expect(end.level).toBe(9);
    const plan = end.tributePlan!;
    const g = gdNewGame(end.level, NAMES, 0, 0, plan, fixedZero());

    expect(g.gongMessage.match(/持有红桃级牌，抗贡！/g)?.length).toBe(2);
    expect(g.gongMessage).not.toContain('进贡');
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(g.hands.flat().map((x) => x.id)).size).toBe(108);
    // 抗贡后继续由上盘头游 tributePlan[0].to 先出，覆盖传入的 firstSeat=0
    expect(plan[0].to).toBe(1);
    expect(g.current).toBe(1);
    expect(g.turnStart).toBe(1);
  });

  it('两张大王抗贡 + 另一路正常进贡：两条分支同一局共存，firstSeat2 仍取 plan[0].to', () => {
    const end = opponentDuoSettlement(5); // level 8
    const plan = end.tributePlan!;
    const g = gdNewGame(end.level, NAMES, 0, 0, plan, seed66());

    expect(g.gongMessage).toContain('队友 持有两张大王，抗贡！');
    expect(g.gongMessage.match(/进贡/g)?.length).toBe(1);
    expect(g.gongMessage.match(/还贡/g)?.length).toBe(1);
    expect(g.hands.map((h) => h.length)).toEqual([27, 27, 27, 27]);
    expect(new Set(g.hands.flat().map((x) => x.id)).size).toBe(108);

    const anti = expectedTribute(seed66, end.level, plan[0].from, plan[0].to);
    const normal = expectedTribute(seed66, end.level, plan[1].from, plan[1].to);
    expect(anti.anti).toBe(true);
    expect(normal.anti).toBe(false);
    expect(g.hands[plan[1].to].some((x) => x.id === normal.given!.id)).toBe(true);
    expect(g.hands[plan[1].from].some((x) => x.id === normal.back!.id)).toBe(true);
    expect(g.current).toBe(1);
  });

  it('names 缺省时回退 SEAT_NAMES（归一化文案差异项：names[t.from] || SEAT_NAMES[t.from]）', () => {
    const end = opponentDuoSettlement(6); // level 9 → 抗贡文案用到名字
    const g = gdNewGame(end.level, ['', '', '', ''], 0, 0, end.tributePlan, fixedZero());
    expect(g.gongMessage).toContain(`${SEAT_NAMES[2]} 持有红桃级牌，抗贡！`);
    expect(g.gongMessage).toContain(`${SEAT_NAMES[0]} 持有红桃级牌，抗贡！`);
    expect(g.gongMessage).not.toContain(' 持有红桃级牌，抗贡！；；');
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

  it('头游且对家也已出完 → nextAliveSeat 兜底找下一位活人（接风不死循环）', () => {
    // finish order [0,3,1]：lastPlayBy=1、partner=3 均已出完，且非 duo 早结算
    const hands = [[c('S', 3)], [c('S', 4)], hand(2), [c('S', 7)]];
    let st = gdApplyTurn(base(8, hands), 0, [hands[0][0]]);
    st = gdApplyTurn(st, 3, [hands[3][0]]);
    st = gdApplyTurn(st, 1, [hands[1][0]]);
    expect(st.phase).toBe('playing');
    expect(st.finished).toEqual([0, 3, 1]);
    expect(st.lastPlayBy).toBe(1);

    st = gdApplyTurn(st, 2, null); // 唯一活人 pass 一次即满足 aliveNotBy.length=1
    expect(st.roundEnded).toBe(true);
    expect(st.current).toBe(2); // nextAliveSeat(2, [0,3,1]) = 2
    expect(st.lastPlayBy).toBe(2);
    expect(st.roundId).toBe(1);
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
    expect(end.finished).toEqual([0, 1, 2, 3]);
    expect(end.level).toBe(12);
    expect(end.resultText).toBe('升 2 级');
    expect(end.current).toBe(0); // order[0]
    expect(end.lastPlay).toBeNull();
    expect(end.lastPlayBy).toBe(-1);
    expect(end.roundPlays).toHaveLength(4); // 归一后保留（旧 commitTurn 清空）
    expect(end.roundEnded).toBe(false);
    expect(end.roundId).toBe(0);
    expect(end.roundPass).toEqual([]);
    expect(end.winnerTeam).toBeNull();
  });

  it('结算态显示层语义：roundPlays 仍匹配当前 roundId 会被渲染，但 lastPlayBy=-1 使 gd-latest 消失', () => {
    const end = playInOrder(oneCardState(10, 0, [0, 1, 2, 3]), [0, 1, 2, 3]);
    // GuandanGame.tsx:1173-1185 roundPlaysOf 的过滤条件
    const visible = end.roundPlays.filter((pl) => pl.roundId === end.roundId);
    expect(visible.length).toBeGreaterThan(0);
    // isLatest = game.lastPlayBy === pl.player && !game.roundEnded
    expect(visible.some((pl) => end.lastPlayBy === pl.player && !end.roundEnded)).toBe(false);
    // 最后一手确实还在出牌区（风险 4 观感差异的引擎侧根因）
    expect(visible[visible.length - 1].player).toBe(3);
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
