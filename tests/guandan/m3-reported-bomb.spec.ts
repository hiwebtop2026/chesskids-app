/**
 * M3 实战拦截回归：对手「报牌（≤10 张）」后，我方 AI 有炸弹必须拦截
 *
 * 用户反馈：人机对局中，对手 AI 报牌后，对家手上有炸弹却没有拦，
 * 导致对手 AI 顺势跑出头游（结算复盘显示队友直到残局才打出 2222 炸弹）。
 * 根因：guandanAI.ts decideBomb 只在炸弹≥3、长牌型+炸弹≥2、对手单张级牌/大王、
 *      minOppCount<=mustBombThreshold(3/5/7/9) 或上家对手<=阈值+3 时才炸；
 *      对手报牌(≤10)但仅剩 1 个炸弹、且出牌者非上家时，所有分支均不触发。
 * 修复：对手报牌(≤10)且由该对手出牌领跑、prev.key<=16 时，有能压的炸弹必拦，
 *      优先于 support 保留炸弹、炸弹数量门槛、方向限制与档位 mustBombThreshold。
 *
 * 运行：npx vitest run tests/guandan/m3-reported-bomb.spec.ts
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiDecide, type AIDecisionContext } from '../../src/engine/guandanAI.ts';
import { analyzePlay, canBeat, type GCard } from '../../src/engine/guandan/core.ts';

const LEVEL = 10; // 打 10：levelRank=10，r=10 为级牌；手牌散牌均 < K(13)、不含级牌与红桃级牌
let seq = 50000;
const c = (r: number, s = 'S', k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });
const four = (r: number): GCard[] => [
  c(r, 'S'), c(r, 'H'), c(r, 'C'), c(r, 'D'),
];
const ids = (cards: GCard[] | null) => cards?.map((x) => x.id) ?? null;

/** 除炸弹外的散牌：点数均 < K(13)、不含级牌 10 与红桃变牌，无法压 K(13) 单张 */
const smallSingles = (): GCard[] => [3, 4, 5, 6, 7, 9, 11, 12].map((r) => c(r, ['S', 'C', 'D'][r % 3]));

afterEach(() => vi.restoreAllMocks());

const ctx = (over: Partial<AIDecisionContext> = {}): AIDecisionContext => ({
  hand: [...four(8), ...smallSingles()], // 手握 4 炸 8 + 9 张小散牌
  level: LEVEL,
  mySeat: 2,                             // 对家 AI（与真人 seat 0 同队），对手是 seat 1 / 3
  lastPlay: { player: 3, cards: [c(13, 'S')] }, // 对手B 出单张 K
  lastPlayBy: 3,
  handCounts: [10, 8, 13, 8],            // 对手A/B 均已报牌（≤10）
  finished: [],
  roundPass: [],
  difficulty: 'medium',
  ...over,
});

const assertC7 = (res: ReturnType<typeof aiDecide>, c0: AIDecisionContext) => {
  if (!res.play) return;
  const info = analyzePlay(res.play, c0.level);
  expect(info, `不成牌型: ${ids(res.play)}`).not.toBeNull();
  if (c0.lastPlay) {
    const prev = analyzePlay(c0.lastPlay.cards, c0.level)!;
    expect(canBeat(prev, info!), `压不过上家: ${ids(res.play)}`).toBe(true);
  }
};

describe('对手报牌后对家 AI 炸弹拦截（aiFollow 报牌必拦）', () => {
  beforeEach(() => vi.spyOn(Math, 'random').mockReturnValue(0.99)); // 排除简单档失误分支

  it('R1 下家对手B 报牌 8 张出单张 K：四档难度均用唯一 4 炸 8 拦截', () => {
    for (const difficulty of ['easy', 'medium', 'hard', 'master'] as const) {
      const c0 = ctx({ difficulty });
      const res = aiDecide(c0);
      expect(ids(res.play), difficulty).toEqual(ids(c0.hand.slice(0, 4)));
      expect(res.reason, difficulty).toContain('BOMB');
      assertC7(res, c0);
    }
  });

  it('R2 上家对手A 报牌 8 张出单张 K：同样必须拦（原 upperOppSeat 方向限制被突破）', () => {
    const c0 = ctx({ lastPlay: { player: 1, cards: [c(13, 'S')] }, lastPlayBy: 1 });
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual(ids(c0.hand.slice(0, 4)));
    assertC7(res, c0);
  });

  it('R3 support 角色且队友只剩 2 张：报牌拦截优先于「保留炸弹给队友」分支', () => {
    const c0 = ctx({ handCounts: [2, 8, 13, 8] }); // partnerCount=2 → support
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual(ids(c0.hand.slice(0, 4)));
    assertC7(res, c0);
  });

  it('R4 队友出牌（即使队友报牌）绝不炸队友，isMyTeamLast 守卫不可绕过', () => {
    const c0 = ctx({ lastPlay: { player: 0, cards: [c(13, 'S')] }, lastPlayBy: 0, handCounts: [3, 8, 13, 8] });
    const res = aiDecide(c0);
    expect(res.play).toBeNull();
    expect(res.pass).toBe(true);
  });

  it('R5 对手未报牌（>10 张）且只有一个炸弹：不误炸，保留炸弹策略不变', () => {
    const c0 = ctx({ handCounts: [20, 11, 13, 11] });
    const res = aiDecide(c0);
    expect(res.play).toBeNull();
    expect(res.pass).toBe(true);
  });

  it('R6 对手报牌出大王（key=18）：沿用档位阈值，master 原生不炸（锁定既有 golden）', () => {
    const c0 = ctx({
      difficulty: 'master',
      hand: four(7),
      lastPlay: { player: 3, cards: [c(0, 'J', 1)] }, // 下家对手出大王，与上家方向阈值不重合
      lastPlayBy: 3,
      handCounts: [27, 10, 14, 10],
    });
    const res = aiDecide(c0);
    expect(res.play).toBeNull();
    expect(res.reason).toBe('无法压(support)');
  });

  it('R7 多个炸弹时优先最小合法 4 炸，不浪费高炸/同花顺/王炸', () => {
    const bomb5 = four(5);
    const bomb8 = four(8);
    const bomb10 = four(10);
    // 排除散牌中的 5，避免与 bomb5 组成 5 张同点影响「最小 4 炸」排序
    const c0 = ctx({ hand: [...bomb8, ...smallSingles().filter((x) => x.r !== 5), ...bomb10, ...bomb5] });
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual(ids(bomb5));
    assertC7(res, c0);
  });

  it('R8 报牌对手出 4 炸 K 而我方仅 4 炸 8：压不过必须让牌（C7 不变量）', () => {
    const c0 = ctx({
      hand: [...four(8), ...smallSingles()],
      lastPlay: { player: 3, cards: four(13) },
      lastPlayBy: 3,
      handCounts: [10, 8, 13, 1],
    });
    const res = aiDecide(c0);
    expect(res.play).toBeNull();
    expect(res.pass).toBe(true);
  });

  it('R9 报牌对手出 4 炸 6 而我方 4 炸 8：合法炸弹反压并夺回出牌权', () => {
    const c0 = ctx({
      hand: [...four(8), ...smallSingles()],
      lastPlay: { player: 3, cards: four(6) },
      lastPlayBy: 3,
      handCounts: [10, 8, 13, 5],
    });
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual(ids(c0.hand.slice(0, 4)));
    assertC7(res, c0);
  });

  it('R10 对手报牌出级牌（key=16）且我方有小王：仍按小王优先，不与王压规则冲突', () => {
    const joker = c(0, 'J', 0);
    const c0 = ctx({
      level: 5, // 打 5：c(5,'S') 是级牌 key=16
      hand: [joker, ...four(8), ...smallSingles()],
      lastPlay: { player: 3, cards: [c(5, 'S')] },
      lastPlayBy: 3,
      handCounts: [10, 8, 13, 6],
    });
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual([joker.id]);
    assertC7(res, c0);
  });

  it('R11 对手报牌出长牌型（顺子）且仅 1 个炸弹：立刻炸弹拦截，不让对手冲头游', () => {
    // 混合花色，确保是普通顺子（STRAIGHT）而非同花顺（4 炸压不过同花顺）
    const straight = [...[3, 4, 5, 6].map((r) => c(r, 'D')), c(7, 'S')];
    const c0 = ctx({
      hand: [...four(8), ...smallSingles()],
      lastPlay: { player: 3, cards: straight },
      lastPlayBy: 3,
      handCounts: [10, 8, 13, 6],
    });
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual(ids(c0.hand.slice(0, 4)));
    assertC7(res, c0);
  });

  it('R12 报牌对手B(8张)未直接出牌、另一对手A出牌领跑时：仍用炸弹夺回出牌权', () => {
    const c0 = ctx({
      lastPlay: { player: 1, cards: [c(13, 'S')] },
      lastPlayBy: 1,
      handCounts: [10, 20, 13, 8], // 对手B 报牌 8 张，对手A 出的牌
    });
    const res = aiDecide(c0);
    expect(ids(res.play)).toEqual(ids(c0.hand.slice(0, 4)));
    assertC7(res, c0);
  });
});
