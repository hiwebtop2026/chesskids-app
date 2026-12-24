/**
 * 第一轮「全面优化」· 引擎与状态稳定性回归测试（Vitest）
 *
 * 覆盖：A-06 围棋 9/13/19 路胜负门槛、A-03 变牌补顺子顶端、A-04 含变牌三带二、
 * A-05 变牌凑对/三（findSmallestBeat + allBeats 同口径）、A-08 gameStore AI 定时器竞态、
 * A-09 象棋 Worker onerror 回退、A-12 学习档案清洗与不可变性、A-19 跨级加经验与均匀洗牌。
 *
 * 防凑绿口径：期望值独立推演/硬编码，不复用被测函数输出生成期望；定时器和随机源全部桩化。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGoBoard, goCountScore, type GoBoard } from '../../src/engine/go.ts';
import {
  analyzePlay, allBeats, bombCandidates, bombCandidatesFull, canBeat, findSmallestBeat,
  groupHand, type GCard, type PlayInfo,
} from '../../src/engine/guandan/core.ts';
import { deriveLastPlayInfo, evaluateSelection, nextHintSelection, GD_HINT_INITIAL_CYCLE } from '../../src/engine/guandan/selection.ts';
import {
  GD_DEFAULT_PARAMS, getLearningProfile, recordGameResult,
  type GuandanLearningProfile,
} from '../../src/engine/guandanLearning.ts';
import { useGameStore } from '../../src/store/gameStore.ts';
import { useProgressStore } from '../../src/store/progressStore.ts';
import { generateAINames } from '../../src/engine/guandanAI.ts';
import { xiangqiBestMoveAsync, trainSelfPlayAsync } from '../../src/utils/xiangqiAIAsync.ts';
import { cloneXiangqiBoard, XIANGQI_INITIAL_BOARD } from '../../src/engine/xiangqi.ts';

const LEVEL = 2;
let seq = 10000;
const c = (r: number, s = 'S', k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });
/** 级牌 2 = 红桃 2（r=15, s='H'），即逢人配变牌 */
const wild = (): GCard => c(15, 'H');
const prev = (type: PlayInfo['type'], key: number, size: number): PlayInfo => ({ type, key, size, cards: [] });
const ids = (cards: GCard[] | null) => cards?.map((x) => x.id) ?? null;

// ================================================================
// A-06 围棋 9/13/19 路胜负门槛
// ================================================================
describe('A-06 · goCountScore 按棋盘尺寸派生黑胜门槛', () => {
  /** 填满棋盘（无空点 → 无领地干扰），前 blackCount 格为黑，其余为白 */
  const filled = (n: number, blackCount: number): GoBoard => {
    const b = createGoBoard(n as 9 | 13 | 19);
    let left = blackCount;
    for (let r = 0; r < n; r++) {
      for (let col = 0; col < n; col++) {
        b[r][col] = left-- > 0 ? 'b' : 'w';
      }
    }
    return b;
  };

  it('9 路：黑 45 子胜、黑 44 子负（门槛 n²/2 + 7.5/2 = 44.25）', () => {
    const win = goCountScore(filled(9, 45));
    expect(win.black).toBe(45);
    expect(win.white).toBe(36 + 7.5);
    expect(win.blackWins).toBe(true);
    const lose = goCountScore(filled(9, 44));
    expect(lose.black).toBe(44);
    expect(lose.blackWins).toBe(false);
  });

  it('13 路：黑 89 子胜、黑 88 子负（门槛 88.25）', () => {
    expect(goCountScore(filled(13, 89)).blackWins).toBe(true);
    expect(goCountScore(filled(13, 88)).blackWins).toBe(false);
  });

  it('19 路：黑 185 子胜、黑 184 子负（与原硬编码 184.5 行为完全一致）', () => {
    expect(goCountScore(filled(19, 185)).blackWins).toBe(true);
    expect(goCountScore(filled(19, 184)).blackWins).toBe(false);
  });
});

// ================================================================
// A-03 / A-04 / A-05 逢人配规则边界
// ================================================================
describe('A-03 · analyzePlay 变牌补顺子顶端', () => {
  it('[3,4,5,6,变] 成 3-4-5-6-7 顺子（key=7）', () => {
    const info = analyzePlay([c(3), c(4, 'H'), c(5), c(6, 'D'), wild()], LEVEL);
    expect(info).not.toBeNull();
    expect(info!.type).toBe('STRAIGHT');
    expect(info!.key).toBe(7);
  });

  it('[10,J,Q,K,变] 杂花色时优先补最大顶端 A（key=14）', () => {
    const info = analyzePlay([c(10, 'S'), c(11, 'H'), c(12, 'C'), c(13, 'D'), wild()], LEVEL);
    expect(info?.type).toBe('STRAIGHT');
    expect(info?.key).toBe(14);
  });

  it('无变牌顺子 [3,4,5,6,7] 保持 key=7 不变', () => {
    const info = analyzePlay([3, 4, 5, 6, 7].map((r, i) => c(r, ['S', 'H', 'C', 'D', 'S'][i])), LEVEL);
    expect(info?.type).toBe('STRAIGHT');
    expect(info?.key).toBe(7);
  });
});

describe('A-04 · analyzePlay 含变牌三带二', () => {
  it('变牌补对 / 补三张 / 两侧各补 1 张，均识别为 TRIPLE_PAIR 且 key=4', () => {
    // 注：[4,4,4,变,变] 会凑成 5 张 4 炸弹（牌型优先级高于三带二），故不列入三带二用例
    const cases: GCard[][] = [
      [c(4), c(4, 'H'), wild(), c(6), c(6, 'H')],         // 变牌补三张 + 纯对子
      [c(4), c(4, 'H'), c(4, 'C'), c(6), wild()],         // 三张纯牌 + 1 张变牌补对
      [c(4), c(4, 'H'), wild(), c(6), wild()],            // 两侧各补 1 张变牌
    ];
    for (const cards of cases) {
      const info = analyzePlay(cards, LEVEL);
      expect(info, JSON.stringify(cards.map((x) => [x.r, x.s]))).not.toBeNull();
      expect(info!.type).toBe('TRIPLE_PAIR');
      expect(info!.key).toBe(4);
    }
  });

  it('纯牌三带二 [4,4,4,6,6] 保持 key=4 不变', () => {
    const info = analyzePlay([c(4), c(4, 'H'), c(4, 'C'), c(6), c(6, 'H')], LEVEL);
    expect(info?.type).toBe('TRIPLE_PAIR');
    expect(info?.key).toBe(4);
  });
});

describe('A-05 · findSmallestBeat 变牌凑对/三/三带二并与 allBeats 同口径', () => {
  it('跟对子 9：手牌 [10,变] 可用 10+变 压过且 allBeats 含同组', () => {
    const hand = [c(10), wild()];
    const p = prev('PAIR', 9, 2);
    const beat = findSmallestBeat(hand, p, LEVEL);
    expect(beat).not.toBeNull();
    const info = analyzePlay(beat!, LEVEL);
    expect(info?.type).toBe('PAIR');
    expect(info?.key).toBe(10);
    expect(canBeat(p, info!)).toBe(true);
    expect(allBeats(hand, p, LEVEL).some((b) => ids(b).join(',') === ids(beat).join(','))).toBe(true);
  });

  it('跟对子 9：手牌 [4,变] 凑成 4 对压不过（key=4），返回 null', () => {
    expect(findSmallestBeat([c(4), wild()], prev('PAIR', 9, 2), LEVEL)).toBeNull();
  });

  it('跟三张 9：手牌 [10,10,变] 凑成 10 三张可压', () => {
    const hand = [c(10), c(10, 'H'), wild()];
    const p = prev('TRIPLE', 9, 3);
    const beat = findSmallestBeat(hand, p, LEVEL);
    expect(beat).not.toBeNull();
    expect(analyzePlay(beat!, LEVEL)?.type).toBe('TRIPLE');
    expect(analyzePlay(beat!, LEVEL)?.key).toBe(10);
    expect(allBeats(hand, p, LEVEL).some((b) => ids(b).join(',') === ids(beat).join(','))).toBe(true);
  });

  it('跟三带二 9：手牌 [10,10,变,4,4] 可用变牌补三张压过', () => {
    const hand = [c(10), c(10, 'H'), wild(), c(4), c(4, 'H')];
    const p = prev('TRIPLE_PAIR', 9, 5);
    const beat = findSmallestBeat(hand, p, LEVEL);
    expect(beat).not.toBeNull();
    expect(analyzePlay(beat!, LEVEL)?.type).toBe('TRIPLE_PAIR');
    expect(analyzePlay(beat!, LEVEL)?.key).toBe(10);
    expect(allBeats(hand, p, LEVEL).some((b) => ids(b).join(',') === ids(beat).join(','))).toBe(true);
  });

  it('无变牌时 allBeats 顺序与纯牌口径一致（PAIR/TRIPLE 升序）', () => {
    const hand = [c(8), c(8, 'H'), c(10), c(10, 'H'), c(12), c(12, 'H')];
    expect(allBeats(hand, prev('PAIR', 9, 2), LEVEL).map((b) => ids(b)))
      .toEqual([[hand[2].id, hand[3].id], [hand[4].id, hand[5].id]]);
    expect(allBeats(hand, prev('TRIPLE', 9, 3), LEVEL)).toEqual([]);
  });
});

// ================================================================
// A-08 gameStore AI 定时器竞态
// ================================================================
describe('A-08 · gameStore AI 定时器代次与取消', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useGameStore.getState().resetGame();
    useGameStore.setState({ playerColor: 'w' });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('快速连续 startGame("b") 两次：仅最后一次 AI 定时器生效（moves 长度 = 1）', () => {
    const s = useGameStore.getState();
    s.startGame('b');
    useGameStore.getState().startGame('b');
    vi.advanceTimersByTime(600);
    expect(useGameStore.getState().moves.length).toBe(1);
    expect(useGameStore.getState().isAIThinking).toBe(false);
  });

  it('玩家落子后立即 resetGame("w")：300ms 后旧 AI 回调不写入新局（moves 长度 = 0）', () => {
    const s = useGameStore.getState();
    s.setDifficulty(1);
    s.makeMove([6, 0], [5, 0]); // 白兵 e2→e3
    expect(useGameStore.getState().isAIThinking).toBe(true);
    useGameStore.getState().resetGame();
    vi.advanceTimersByTime(600);
    expect(useGameStore.getState().moves.length).toBe(0);
    expect(useGameStore.getState().isAIThinking).toBe(false);
  });

  it('startGame("b") 后 500ms 内切到 startGame("w")：AI 不落子', () => {
    useGameStore.getState().startGame('b');
    useGameStore.getState().startGame('w');
    vi.advanceTimersByTime(600);
    expect(useGameStore.getState().moves.length).toBe(0);
  });
});

// ================================================================
// A-09 象棋 Worker onerror 回退
// ================================================================
describe('A-09 · xiangqiAIAsync Worker 崩溃回退', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('走子请求在 worker.onerror 时回退主线程并返回着法；训练请求仍 reject', async () => {
    const instances: Array<{ onerror?: (e: { message: string }) => void; postMessage: (d: unknown) => void; terminate: () => void }> = [];
    class FakeWorker {
      onerror?: (e: { message: string }) => void;
      onmessage?: (e: MessageEvent) => void;
      constructor() { instances.push(this); }
      postMessage() { /* 模拟 Worker 加载即崩溃，由测试触发 onerror */ }
      terminate() { /* noop */ }
    }
    vi.stubGlobal('Worker', FakeWorker);

    const board = cloneXiangqiBoard(XIANGQI_INITIAL_BOARD);
    const movePromise = xiangqiBestMoveAsync(board, 'r', 'easy');
    const trainPromise = trainSelfPlayAsync(1, null);
    expect(instances.length).toBe(1);
    instances[0].onerror?.({ message: 'simulated worker crash' });

    const move = await movePromise;
    expect(move).not.toBeNull();
    expect(move!.length).toBe(2);
    await expect(trainPromise).rejects.toThrow('AI worker error');
  });
});

// ================================================================
// A-12 学习档案清洗与 recordGameResult 不可变性
// ================================================================
describe('A-12 · 学习档案校验与不可变性', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('畸形存档逐字段清洗：NaN/Infinity/越界/非法牌型/超长数组被钳制或丢弃', () => {
    store.set('guandan-learning-v1', JSON.stringify({
      playerElo: 'broken',
      totalGames: -5,
      wins: 1e9,
      evalParams: { bombWeight: 1e6, kingWeight: 'bad', straightWeight: -999 },
      opponentStyles: {
        '甲': { aggression: 500, teamwork: -10, conservatism: 42, bombFrequency: 2, sampleCount: 3.7 },
        '坏条目': null,
      },
      openingPatterns: [
        { firstPlayType: 'PAIR', firstPlayStrength: 500, count: -2, winRate: 9 },
        { firstPlayType: 'NOT_A_TYPE', firstPlayStrength: 10, count: 1, winRate: 0.5 },
        null,
      ],
      selfPlayRounds: Infinity,
      lastLearnTime: 'x',
    }));
    const p = getLearningProfile();
    expect(p.playerElo).toBe(1000);
    expect(p.totalGames).toBe(0);
    expect(p.wins).toBe(1e7);
    expect(p.evalParams.bombWeight).toBe(100);
    expect(p.evalParams.kingWeight).toBe(GD_DEFAULT_PARAMS.kingWeight);
    expect(p.evalParams.straightWeight).toBe(-100);
    expect(p.opponentStyles).toEqual({
      '甲': { aggression: 100, teamwork: 0, conservatism: 42, bombFrequency: 1, sampleCount: 3 },
    });
    expect(p.openingPatterns).toEqual([
      { firstPlayType: 'PAIR', firstPlayStrength: 100, count: 0, winRate: 1 },
    ]);
    expect(p.selfPlayRounds).toBe(0);
    expect(p.lastLearnTime).toBe(0);
  });

  it('超长 openingPatterns（>200 条）被截断到 200', () => {
    store.set('guandan-learning-v1', JSON.stringify({
      openingPatterns: Array.from({ length: 250 }, () => ({ firstPlayType: 'SINGLE', firstPlayStrength: 10, count: 1, winRate: 0.5 })),
    }));
    expect(getLearningProfile().openingPatterns.length).toBe(200);
  });

  it('recordGameResult 深拷贝 openingPatterns / opponentStyles，原入参不被原地改写', () => {
    const profile: GuandanLearningProfile = {
      playerElo: 1000, totalGames: 3, wins: 1, winStreak: 0, bestStreak: 1,
      evalParams: { ...GD_DEFAULT_PARAMS },
      openingPatterns: [{ firstPlayType: 'PAIR', firstPlayStrength: 50, count: 2, winRate: 0.5 }],
      opponentStyles: { '甲': { aggression: 50, teamwork: 50, conservatism: 50, bombFrequency: 0.3, sampleCount: 2 } },
      selfPlayRounds: 0, lastLearnTime: 0,
    };
    const next = recordGameResult(profile, 'win', 'medium', {
      handStrength: 55, bombsUsed: 0, partnerRank: 2, myRank: 1,
      firstPlayType: 'PAIR', opponentName: '甲', opponentAggression: 100,
    });
    expect(profile.openingPatterns[0].count).toBe(2);
    expect(profile.openingPatterns.length).toBe(1);
    expect(profile.opponentStyles['甲'].sampleCount).toBe(2);
    expect(profile.opponentStyles['甲'].aggression).toBe(50);
    expect(next.openingPatterns[0].count).toBe(3);
    expect(next.opponentStyles['甲'].sampleCount).toBe(3);
    expect(next.opponentStyles['甲'].aggression).toBe(60);
  });
});

// ================================================================
// A-19 跨级 addXp 与均匀洗牌
// ================================================================
describe('A-19 · addXp 跨多级与 generateAINames Fisher-Yates', () => {
  it('一次加 1000 XP 从 1 级升到 3 级（阈值 250→400→550，余 350）', () => {
    useProgressStore.getState().resetProgress();
    useProgressStore.getState().addXp(1000);
    const p = useProgressStore.getState().progress;
    expect(p.level).toBe(3);
    expect(p.xp).toBe(350);
    expect(p.xpToNextLevel).toBe(550);
    expect(p.totalXp).toBe(1000);
  });

  it('Math.random=0 时 Fisher-Yates 产生确定且无偏的置换序列', () => {
    const rnd = vi.spyOn(Math, 'random').mockReturnValue(0);
    expect(generateAINames(8)).toEqual([
      '小蛋', '小掼', '阿贯', '阿蛋', '掼神', '蛋王', '牌仙', '小贯',
    ]);
    expect(generateAINames(4)).toEqual(['小蛋', '小掼', '阿贯', '阿蛋']);
    rnd.mockRestore();
  });
});

// ================================================================
// A-01 / A-02 炸弹 4 张截断与元数据 n 口径分裂
// ================================================================
describe('A-01/A-02 · 5/6 炸完整牌组与 canBeat 出口复验', () => {
  const nOf = (r: number, n: number, suits = ['S', 'H', 'C', 'D', 'S', 'H']): GCard[] =>
    Array.from({ length: n }, (_, i) => c(r, suits[i % suits.length]));

  it('bombCandidates 保留 4 张截断历史契约，bombCandidatesFull 返回完整牌组', () => {
    const hand = [...nOf(9, 5), ...nOf(5, 6)];
    const legacy = bombCandidates(hand, LEVEL).filter((b) => b.kind === 0);
    expect(legacy.map((b) => b.cards.length)).toEqual([4, 4]);
    expect(legacy.map((b) => b.n)).toEqual([5, 6]);
    const full = bombCandidatesFull(hand, LEVEL).filter((b) => b.kind === 0);
    expect(full.map((b) => b.cards.length)).toEqual([5, 6]);
    expect(full.map((b) => b.n)).toEqual([5, 6]);
    expect(full.map((b) => analyzePlay(b.cards, LEVEL)?.size)).toEqual([5, 6]);
    // 同花顺/王炸候选口径一致
    expect(bombCandidatesFull(hand, LEVEL).map((b) => b.kind))
      .toEqual(bombCandidates(hand, LEVEL).map((b) => b.kind));
  });

  it('5 炸压 4 炸：findSmallestBeat 返回完整 5 张且 canBeat 为真', () => {
    const fourK = nOf(13, 4);
    const five8 = nOf(8, 5);
    const p = analyzePlay(fourK, LEVEL)!;
    expect(p.type).toBe('BOMB');
    expect(p.size).toBe(4);
    const beat = findSmallestBeat([...fourK, ...five8], p, LEVEL);
    expect(ids(beat)).toEqual(five8.map((x) => x.id));
    expect(canBeat(p, analyzePlay(beat!, LEVEL)!)).toBe(true);
  });

  it('6 炸压同花顺：findSmallestBeat 返回完整 6 张，4 张截断不再误报', () => {
    // 同花顺取 8~Q，避免与 7 炸共用 7S 而意外拼出 7 张 7 炸
    const sf = [8, 9, 10, 11, 12].map((r) => c(r, 'S'));
    const six7 = nOf(7, 6);
    const p = analyzePlay(sf, LEVEL)!;
    expect(p.type).toBe('STRAIGHT_FLUSH');
    const hand = [...sf, ...six7];
    const beat = findSmallestBeat(hand, p, LEVEL);
    expect(ids(beat)).toEqual(six7.map((x) => x.id));
    expect(canBeat(p, analyzePlay(beat!, LEVEL)!)).toBe(true);
    // 4 张 8 绝不能压同花顺（旧截断 bug 的典型现场）
    const four8 = nOf(8, 4);
    expect(findSmallestBeat(four8, p, LEVEL)).toBeNull();
  });

  it('findSmallestBeat 与 allBeats 对 5/6 炸同口径，每个候选均可通过 canBeat', () => {
    const fourK = nOf(13, 4);
    const five8 = nOf(8, 5);
    const six6 = nOf(6, 6);
    const hand = [...five8, ...six6];
    const p4 = analyzePlay(fourK, LEVEL)!;
    const beats = allBeats(hand, p4, LEVEL);
    expect(beats.map((b) => b.length)).toEqual([5, 6]);
    for (const b of beats) {
      const info = analyzePlay(b, LEVEL);
      expect(info).not.toBeNull();
      expect(canBeat(p4, info!)).toBe(true);
    }
    const smallest = findSmallestBeat(hand, p4, LEVEL);
    expect(ids(smallest)).toEqual(ids(beats[0]));
    expect(ids(smallest)).toEqual(five8.map((x) => x.id));
  });

  it('U1 hasBeat 语义（allBeats 驱动）：5/6 炸在手时对 4 炸为真，仅 4 张小炸时为假', () => {
    const fourK = nOf(13, 4);
    const p4 = analyzePlay(fourK, LEVEL)!;
    const hasBeat = (hand: GCard[]) => allBeats(hand, p4, LEVEL).length > 0;
    expect(hasBeat(nOf(8, 4))).toBe(false);        // 4 张 8 压不过 4 张 K
    expect(hasBeat(nOf(8, 5))).toBe(true);         // 5 张 8 可压
    expect(hasBeat(nOf(8, 6))).toBe(true);         // 6 张 8 可压
    expect(hasBeat([c(0, 'J', 0), c(0, 'J', 0), c(0, 'J', 1), c(0, 'J', 1)])).toBe(true); // 王炸
  });
});

// ================================================================
// 对小王 / 对大王成对应大于级牌对（用户实机 bug 修复）
// ================================================================
describe('同王对：对小王(17) > 对级牌(16)，对大王(18) > 对小王(17)', () => {
  const sJ1 = () => c(0, 'J', 0);
  const sJ2 = () => c(0, 'J', 0);
  const bJ1 = () => c(0, 'J', 1);
  const bJ2 = () => c(0, 'J', 1);
  const levelPair = () => [c(15, 'D'), c(15, 'C')]; // 打 2：r=15 级牌，key=16

  it('analyzePlay：同小王/同大王识别为 PAIR，大小王混搭、变牌+王、三张王均不成对', () => {
    const prev = analyzePlay(levelPair(), LEVEL)!;
    expect(prev).toMatchObject({ type: 'PAIR', key: 16, size: 2 });

    const smallPair = analyzePlay([sJ1(), sJ2()], LEVEL)!;
    const bigPair = analyzePlay([bJ1(), bJ2()], LEVEL)!;
    expect(smallPair).toMatchObject({ type: 'PAIR', key: 17, size: 2 });
    expect(bigPair).toMatchObject({ type: 'PAIR', key: 18, size: 2 });
    expect(canBeat(prev, smallPair)).toBe(true);   // 用户实机现场：对小王压对级牌 2
    expect(canBeat(smallPair, bigPair)).toBe(true);
    expect(canBeat(bigPair, smallPair)).toBe(false);

    expect(analyzePlay([bJ1(), sJ1()], LEVEL)).toBeNull();        // 混搭不成对
    expect(analyzePlay([wild(), sJ1()], LEVEL)).toBeNull();       // 变牌不可变王
    expect(analyzePlay([sJ1(), sJ2(), c(0, 'J', 0)], LEVEL)).toBeNull(); // 三张王不成牌型
    expect(analyzePlay([sJ1(), sJ2(), bJ1(), bJ2()], LEVEL))
      .toMatchObject({ type: 'ROCKET', key: 19, size: 4 });        // 四张王仍是王炸
  });

  it('findSmallestBeat / allBeats / 提示与出牌按钮与引擎同口径', () => {
    const pair2 = levelPair();
    const prev = analyzePlay(pair2, LEVEL)!;
    const smalls = [sJ1(), sJ2()];
    const bigs = [bJ1(), bJ2()];
    const hand = [...smalls, ...bigs, ...[7, 7, 7, 7].map((r) => c(r))];
    const smallest = findSmallestBeat(hand, prev, LEVEL)!;
    expect(ids(smallest)).toEqual(smalls.map((x) => x.id));

    const beats = allBeats(hand, prev, LEVEL);
    expect(beats.map((b) => analyzePlay(b, LEVEL)!.type)).toEqual(['PAIR', 'PAIR', 'BOMB', 'ROCKET']);
    expect(beats.map((b) => analyzePlay(b, LEVEL)!.key)).toEqual([17, 18, 7, 19]); // 对小王→对大王→4炸7→王炸
    expect(ids(beats[0])).toEqual(ids(smallest));
    expect(ids(beats[1])).toEqual(bigs.map((x) => x.id));
    for (const b of beats) expect(canBeat(prev, analyzePlay(b, LEVEL)!)).toBe(true);

    const verdict = evaluateSelection(analyzePlay(smalls, LEVEL), deriveLastPlayInfo({ player: 0, cards: pair2 }, LEVEL));
    expect(verdict).toEqual({ selBeats: true, canPlay: true });
    const hint = nextHintSelection({
      hand, level: LEVEL, lastPlay: { player: 0, cards: pair2 }, lastPlayBy: 0, cycle: GD_HINT_INITIAL_CYCLE,
    });
    expect(hint.selection).toEqual(smalls.map((x) => x.id));
  });

  it('一键理牌把同王对归入「对小王 / 对大王」组', () => {
    const groups = groupHand([sJ1(), sJ2(), bJ1(), bJ2()], LEVEL, 3);
    expect(groups.map((g) => [g.label, g.cards.length])).toEqual([
      ['对大王', 2],
      ['对小王', 2],
    ]);
  });
});
