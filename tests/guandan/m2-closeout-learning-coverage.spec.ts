/**
 * M2 收口 · G10：掼蛋自适应学习引擎（guandanLearning.ts）引擎层覆盖补测（Vitest）
 *
 * 背景：接入 @vitest/coverage-v8 后发现 guandanLearning.ts 仅 21.72% 行 / 13.33% 函数，
 * 是《QA 方案》§3.2 引擎层 80% 目标的主要缺口。本文件按「测试缺口」处理，补齐
 * L1 对局结果学习 / L2 对手风格适配 / L3 自对弈调参 / 学习档案持久化的真实断言。
 *
 * 防凑绿口径（沿用 m2c 系列）：
 *   - 期望值一律硬编码或由独立算术推演，不以被测函数自身输出生成期望；
 *   - localStorage 用注入的 Map 桩，Math.random 用 vi.spyOn 固定，afterEach 全量恢复；
 *   - 不修改 src/ 任何文件，不 skip、不放宽断言、不降低阈值。
 *
 * 运行：npx vitest run
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  adaptToOpponent, analyzeOpponentStyle, eloToDifficulty, getBestOpening,
  getLearningProfile, getLearningSummary, learnFromGame, recordGameResult,
  resetLearning, resolveAutoAiDifficulty, runSelfPlayTuning, saveLearningProfile,
  updateElo, GD_AI_DIFFICULTIES, GD_DEFAULT_PARAMS, GD_DIFFICULTY_RANK,
  type GDEvalParams, type GuandanLearningProfile,
} from '../../src/engine/guandanLearning.ts';
import type { GCard, PlayType } from '../../src/engine/guandan/core.ts';

const KEY = 'guandan-learning-v1';
let store: Map<string, string>;

/** 本地存储桩：与浏览器 localStorage 的 getItem/setItem/removeItem 语义一致 */
function fakeStorage() {
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
  };
}

const profile = (over: Partial<GuandanLearningProfile> = {}): GuandanLearningProfile => ({
  playerElo: 1000,
  totalGames: 0,
  wins: 0,
  winStreak: 0,
  bestStreak: 0,
  evalParams: { ...GD_DEFAULT_PARAMS },
  opponentStyles: {},
  openingPatterns: [],
  selfPlayRounds: 0,
  lastLearnTime: 0,
  ...over,
});

const stats = (over: Partial<{
  handStrength: number; bombsUsed: number; partnerRank: number; myRank: number;
  firstPlayType?: PlayType; opponentName?: string; opponentAggression?: number;
}> = {}) => ({
  handStrength: 50, bombsUsed: 0, partnerRank: 2, myRank: 1, ...over,
});

let seq = 0;
const c = (r: number, s = 'S', k?: number): GCard => ({ id: ++seq, s, r, ...(k === undefined ? {} : { k }) });

beforeEach(() => {
  store = new Map();
  vi.stubGlobal('localStorage', fakeStorage());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('常量表（golden）', () => {
  it('四档难度顺序与 ELO 文案固定', () => {
    expect(GD_AI_DIFFICULTIES).toEqual(['easy', 'medium', 'hard', 'master']);
    expect(GD_DIFFICULTY_RANK.easy.elo).toBe(600);
    expect(GD_DIFFICULTY_RANK.medium.label).toBe('业余中等');
    expect(GD_DIFFICULTY_RANK.hard.elo).toBe(1500);
    expect(GD_DIFFICULTY_RANK.master.elo).toBe(2000);
    expect(GD_DEFAULT_PARAMS).toEqual({
      bombWeight: 10, rocketWeight: 30, straightFlushWeight: 22, kingWeight: 5,
      bigCardWeight: 2, straightWeight: 3, singlePenalty: 2, wildValue: 6,
      aggressiveThreshold: 65, supportThreshold: 35, mustBombThreshold: 5,
      partnerSaveThreshold: 5,
    });
  });
});

describe('学习档案存取（getLearningProfile / saveLearningProfile / resetLearning）', () => {
  it('无存档时返回默认档案，且 evalParams 为独立副本', () => {
    const p = getLearningProfile();
    expect(p).toEqual(profile());
    p.evalParams.bombWeight = 999;
    expect(getLearningProfile().evalParams.bombWeight).toBe(10);
    expect(GD_DEFAULT_PARAMS.bombWeight).toBe(10);
  });

  it('存档往返与字段补全：缺字段用默认值补齐', () => {
    const p = profile({ playerElo: 1320, totalGames: 7, evalParams: { ...GD_DEFAULT_PARAMS, bombWeight: 12 } });
    saveLearningProfile(p);
    expect(store.get(KEY)).toBe(JSON.stringify(p));
    expect(getLearningProfile()).toEqual(p);

    store.set(KEY, JSON.stringify({ playerElo: 900, evalParams: { kingWeight: 9 } }));
    const merged = getLearningProfile();
    expect(merged.playerElo).toBe(900);
    expect(merged.totalGames).toBe(0);
    expect(merged.opponentStyles).toEqual({});
    expect(merged.evalParams.kingWeight).toBe(9);
    expect(merged.evalParams.bombWeight).toBe(10);
    expect(merged.evalParams.aggressiveThreshold).toBe(65);
  });

  it('坏 JSON 与存储异常均吞掉并回退默认档案；resetLearning 删除键', () => {
    store.set(KEY, '{not json');
    expect(getLearningProfile()).toEqual(profile());
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    });
    expect(getLearningProfile()).toEqual(profile());
    expect(() => saveLearningProfile(profile())).not.toThrow();
    expect(() => resetLearning()).not.toThrow();
    vi.stubGlobal('localStorage', fakeStorage());
    store.set(KEY, JSON.stringify(profile({ wins: 2 })));
    resetLearning();
    expect(store.has(KEY)).toBe(false);
    expect(getLearningProfile().wins).toBe(0);
  });
});

describe('ELO 与难度（updateElo / eloToDifficulty / resolveAutoAiDifficulty）', () => {
  it('等势对局：胜 +16 / 负 -16 / 平 0', () => {
    expect(updateElo(1000, 1000, 'win')).toBe(1016);
    expect(updateElo(1000, 1000, 'loss')).toBe(984);
    expect(updateElo(1000, 1000, 'draw')).toBe(1000);
  });

  it('跨档对局按期望得分缩放（独立推算，保留四舍五入口径）', () => {
    // expected = 1/(1+10^((2000-1000)/400)) = 1/317.2278... = 0.003152
    expect(updateElo(1000, 2000, 'win')).toBe(1032);
    expect(updateElo(1000, 2000, 'loss')).toBe(1000);
    expect(updateElo(1000, 2000, 'draw')).toBe(1016);
    // 打新手（600）：expected = 1/(1+10^(-1)) = 0.90909
    expect(updateElo(1000, 600, 'win')).toBe(1003);
    expect(updateElo(1000, 600, 'loss')).toBe(971);
  });

  it('ELO 分档边界 800 / 1250 / 1800', () => {
    expect(eloToDifficulty(0)).toBe('easy');
    expect([799, 800, 1249, 1250, 1799, 1800].map(eloToDifficulty)).toEqual([
      'easy', 'medium', 'medium', 'hard', 'hard', 'master',
    ]);
  });

  it('连胜按 +20/场抬档、连败按 -20/场降档', () => {
    expect(resolveAutoAiDifficulty(1000)).toBe('medium');
    expect(resolveAutoAiDifficulty(1000, 13)).toBe('hard');   // 1000+260=1260
    expect(resolveAutoAiDifficulty(1000, 40)).toBe('master'); // 1800
    expect(resolveAutoAiDifficulty(1000, -11)).toBe('easy');  // 780
    expect(resolveAutoAiDifficulty(1900, -10)).toBe('hard');  // 1700
  });
});

describe('L1 · learnFromGame 分支矩阵', () => {
  it('强牌输 → 降炸弹权重、抬主攻阈值；不触及其它参数', () => {
    const p = learnFromGame(GD_DEFAULT_PARAMS, 'loss', 60, 0, 0);
    expect(p.bombWeight).toBeCloseTo(9.8, 10);
    expect(p.aggressiveThreshold).toBe(67);
    expect(p.straightWeight).toBe(3);
    expect(p.singlePenalty).toBe(2);
    expect(GD_DEFAULT_PARAMS.bombWeight).toBe(10);
  });

  it('弱牌赢 → 抬炸弹权重；赢且牌型规划好 → straightWeight +0.1；配合≥2 → supportThreshold +2', () => {
    const p = learnFromGame(GD_DEFAULT_PARAMS, 'win', 40, 0, 2);
    expect(p.bombWeight).toBeCloseTo(10.2, 10);
    expect(p.straightWeight).toBeCloseTo(3.1, 10);
    expect(p.supportThreshold).toBe(37);
    expect(p.aggressiveThreshold).toBe(65);
  });

  it('多炸输 → mustBombThreshold -1；弱牌输 → singlePenalty +0.1', () => {
    const p = learnFromGame(GD_DEFAULT_PARAMS, 'loss', 30, 2, 0);
    expect(p.mustBombThreshold).toBe(4);
    expect(p.singlePenalty).toBeCloseTo(2.1, 10);
  });

  it('各上限钳位：bombWeight≤20 / aggressiveThreshold≤80 / mustBombThreshold≥3 / supportThreshold≤45 / straightWeight≤6 / singlePenalty≤4', () => {
    const hi: GDEvalParams = {
      ...GD_DEFAULT_PARAMS, bombWeight: 19.99, aggressiveThreshold: 79,
      mustBombThreshold: 3, supportThreshold: 44, straightWeight: 5.99, singlePenalty: 3.99,
    };
    const a = learnFromGame(hi, 'win', 10, 0, 2);
    expect(a.bombWeight).toBeLessThanOrEqual(20);
    expect(a.supportThreshold).toBe(45);
    expect(a.straightWeight).toBeLessThanOrEqual(6);
    const b = learnFromGame(hi, 'loss', 70, 2, 0);
    expect(b.aggressiveThreshold).toBe(80);
    expect(b.mustBombThreshold).toBe(3);
    expect(b.singlePenalty).toBeLessThanOrEqual(4);
    const lo = learnFromGame({ ...hi, bombWeight: 5, mustBombThreshold: 3 }, 'loss', 70, 2, 0);
    expect(lo.bombWeight).toBeGreaterThanOrEqual(5);
  });

  it('入参不可变、无命中分支时逐字段等价', () => {
    const base = { ...GD_DEFAULT_PARAMS };
    const snapshot = { ...base };
    expect(learnFromGame(base, 'win', 70, 0, 0)).toEqual(snapshot);
    expect(base).toEqual(snapshot);
  });
});

describe('L1 · recordGameResult 档案更新', () => {
  it('显式 hard 难度胜局：ELO / 场次 / 连胜 / 最高连胜 / 时间戳 / 持久化', () => {
    const before = Date.now();
    const p = recordGameResult(profile(), 'win', 'hard', stats());
    // expected(1000 vs 1500) = 1/(1+10^1.25) = 0.05321 → 1000+round(32*0.94679)=1030
    expect(p.playerElo).toBe(1030);
    expect(p.totalGames).toBe(1);
    expect(p.wins).toBe(1);
    expect(p.winStreak).toBe(1);
    expect(p.bestStreak).toBe(1);
    expect(p.lastLearnTime).toBeGreaterThanOrEqual(before);
    expect(JSON.parse(store.get(KEY)!).playerElo).toBe(1030);
  });

  it('auto 难度按当前 ELO 取档；败局清零连胜但保留最高连胜；平局不调参', () => {
    const base = profile({ playerElo: 1000, wins: 3, totalGames: 5, winStreak: 2, bestStreak: 4 });
    const loss = recordGameResult(base, 'loss', 'auto', stats());
    // auto → medium(1000)：负 -16 → 984
    expect(loss.playerElo).toBe(984);
    expect(loss.winStreak).toBe(0);
    expect(loss.bestStreak).toBe(4);
    const draw = recordGameResult(base, 'draw', 'master', stats());
    expect(draw.evalParams).toEqual(GD_DEFAULT_PARAMS);
    expect(draw.wins).toBe(3);
    expect(draw.totalGames).toBe(6);
    expect(draw.winStreak).toBe(0);
  });

  it('团队配合度按名次和映射（2=3 / 3=2 / 5=1 / 7=0），≥2 且胜才抬 supportThreshold', () => {
    const winStrong = recordGameResult(profile(), 'win', 'medium', stats({ myRank: 1, partnerRank: 1, handStrength: 45 }));
    expect(winStrong.evalParams.supportThreshold).toBe(37); // 双上 coordination=3
    const winMid = recordGameResult(profile(), 'win', 'medium', stats({ myRank: 1, partnerRank: 2, handStrength: 45 }));
    expect(winMid.evalParams.supportThreshold).toBe(37);    // 3 → 2
    const winWeak = recordGameResult(profile(), 'win', 'medium', stats({ myRank: 2, partnerRank: 3, handStrength: 45 }));
    expect(winWeak.evalParams.supportThreshold).toBe(35);   // 5 → 1
  });

  it('开局模式：新建 / 累加胜率 / 按 count 排序 / 只保留前 20', () => {
    let p = recordGameResult(profile(), 'win', 'medium', stats({ handStrength: 55, firstPlayType: 'PAIR' }));
    expect(p.openingPatterns).toEqual([
      { firstPlayType: 'PAIR', firstPlayStrength: 50, count: 1, winRate: 1 },
    ]);
    p = recordGameResult(p, 'loss', 'medium', stats({ handStrength: 57, firstPlayType: 'PAIR' }));
    expect(p.openingPatterns[0].count).toBe(2);
    expect(p.openingPatterns[0].winRate).toBe(0.5);
    // 不同强度桶另起一条，count 降序排序
    p = recordGameResult(p, 'win', 'medium', stats({ handStrength: 25, firstPlayType: 'SINGLE' }));
    expect(p.openingPatterns.map(o => o.firstPlayStrength)).toEqual([50, 20]);
    const many = profile({
      openingPatterns: Array.from({ length: 21 }, (_, i) => ({
        firstPlayType: 'SINGLE' as PlayType, firstPlayStrength: i * 10, count: i + 1, winRate: 0.5,
      })),
    });
    const trimmed = recordGameResult(many, 'win', 'medium', stats({ handStrength: 0, firstPlayType: 'SINGLE' }));
    expect(trimmed.openingPatterns.length).toBe(20);
    expect(trimmed.openingPatterns[0].count).toBe(21);
  });

  it('对手风格画像：首次建库、样本递增、激进程度指数移动平均', () => {
    let p = recordGameResult(profile(), 'win', 'medium', stats({ opponentName: '甲', opponentAggression: 100 }));
    expect(p.opponentStyles['甲']).toEqual({
      aggression: 60, teamwork: 50, conservatism: 50, bombFrequency: 0.3, sampleCount: 1,
    });
    p = recordGameResult(p, 'loss', 'medium', stats({ opponentName: '甲', opponentAggression: 0 }));
    expect(p.opponentStyles['甲'].sampleCount).toBe(2);
    expect(p.opponentStyles['甲'].aggression).toBeCloseTo(48, 10);
    p = recordGameResult(p, 'draw', 'medium', stats({ opponentName: '甲' }));
    expect(p.opponentStyles['甲'].aggression).toBeCloseTo(48, 10);
    expect(Object.keys(p.opponentStyles)).toEqual(['甲']);
  });
});

describe('L2 · analyzeOpponentStyle / adaptToOpponent', () => {
  const hist = (rows: Array<{ player: number; cards: GCard[] | null; level: number }>) => rows;
  const row = (player: number, cards: GCard[] | null, level = 2) => ({ player, cards, level });

  it('目标玩家无出牌 → 50/50 中性画像', () => {
    expect(analyzeOpponentStyle(hist([row(0, [c(9)])]), 1, 4)).toEqual({ aggression: 50, conservatism: 50 });
  });

  it('炸弹（四张同点）+ 大牌压牌 → 激进分；pass 率 → 保守分', () => {
    const same4 = [c(7, 'S'), c(7, 'H'), c(7, 'C'), c(7, 'D')];
    const h = hist([
      row(1, same4), row(1, [c(14)]), row(1, null), row(1, null),
      row(0, [c(3)]), row(2, [c(4)]), row(3, [c(5)]), row(0, [c(6)]),
    ]);
    // plays=2, bombCount=1 → bombFreq=0.5 → 75；大牌压牌仅 [A] 一手 → highCardPlays=1/2 → +25 → 100
    // passCount=2, playHistory.length/4=2 → passRate=1 → 80 + (1-0.5)*20 = 90
    expect(analyzeOpponentStyle(h, 1, 4)).toEqual({ aggression: 100, conservatism: 90 });
  });

  it('全是小牌且无 pass → 激进 0、保守 20', () => {
    const h = hist([row(1, [c(3)]), row(0, [c(4)]), row(2, [c(5)]), row(3, [c(6)])]);
    const r = analyzeOpponentStyle(h, 1, 4);
    expect(r.aggression).toBe(0);
    expect(r.conservatism).toBe(20);
  });

  it('王牌（k 有值）参与同点炸弹判定时不算同点', () => {
    const mixed = [c(7, 'S'), c(7, 'H'), c(7, 'C'), c(14, 'D', 0)];
    const r = analyzeOpponentStyle(hist([row(1, mixed), row(0, [c(3)]), row(2, [c(4)]), row(3, [c(5)])]), 1, 4);
    expect(r.aggression).toBe(50); // 只有大牌比例 0.5*50，没有炸弹加成
  });

  it('adaptToOpponent：激进 / 保守 / 双高 / 均不触发，且入参不可变', () => {
    const base = { ...GD_DEFAULT_PARAMS };
    expect(adaptToOpponent(base, 0, 0)).toEqual(base);
    const aggressive = adaptToOpponent(base, 80, 0);
    expect(aggressive.mustBombThreshold).toBe(4);
    expect(aggressive.aggressiveThreshold).toBe(70);
    const conservative = adaptToOpponent(base, 0, 80);
    expect(conservative.aggressiveThreshold).toBe(60);
    expect(conservative.supportThreshold).toBe(38);
    const both = adaptToOpponent(base, 80, 80);
    expect(both.aggressiveThreshold).toBe(65); // 70 → max(50, 65) = 65
    expect(both.mustBombThreshold).toBe(4);
    expect(both.supportThreshold).toBe(38);
    expect(base).toEqual(GD_DEFAULT_PARAMS);
  });

  it('adaptToOpponent 钳位：mustBombThreshold≥3 / aggressiveThreshold≥50 / supportThreshold≤45', () => {
    const hi: GDEvalParams = { ...GD_DEFAULT_PARAMS, mustBombThreshold: 3, aggressiveThreshold: 51, supportThreshold: 44 };
    expect(adaptToOpponent(hi, 90, 90).mustBombThreshold).toBe(3);
    expect(adaptToOpponent(hi, 90, 90).aggressiveThreshold).toBe(51); // 56 → max(50,51)=51
    expect(adaptToOpponent(hi, 90, 90).supportThreshold).toBe(45);
  });
});

describe('L3 · runSelfPlayTuning / getBestOpening / getLearningSummary', () => {
  it('iterations=0 返回入参副本', () => {
    const base = { ...GD_DEFAULT_PARAMS };
    const got = runSelfPlayTuning(base, 0);
    expect(got).toEqual(base);
    expect(got).not.toBe(base);
  });

  it('Math.random=0.5 无微扰，参数落在合理区间 → 选中候选但数值不变', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const got = runSelfPlayTuning(GD_DEFAULT_PARAMS, 5);
    expect(got).toEqual(GD_DEFAULT_PARAMS);
    expect(GD_DEFAULT_PARAMS).toEqual({ ...GD_DEFAULT_PARAMS, bombWeight: 10 });
  });

  it('Math.random=0 固定负向微扰：严格大于阈值才更新，故停在首轮 0.95×', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const got = runSelfPlayTuning(GD_DEFAULT_PARAMS, 3);
    // 首轮候选 0.95×，四项合理性检查仍全中 → score=0.75 > 基线 0.5 → 采纳；
    // 次轮 0.95²× 的 score 仍为 0.75，与 bestScore 相等（条件是严格 >）→ 不再更新。
    expect(got.bombWeight).toBeCloseTo(9.5, 6);
    expect(got.aggressiveThreshold).toBeCloseTo(61.75, 6);
    expect(got.singlePenalty).toBeCloseTo(1.9, 6);
    expect(got.supportThreshold).toBeCloseTo(33.25, 6);
  });

  it('参数不合理区间时代理分数不达 0.5 基线 → 不更新 best', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1); // 正向微扰 1.05×
    const bad: GDEvalParams = {
      ...GD_DEFAULT_PARAMS, bombWeight: 1, singlePenalty: 0.5,
      aggressiveThreshold: 10, supportThreshold: 5,
    };
    expect(runSelfPlayTuning(bad, 4)).toEqual(bad);
  });

  it('getBestOpening：无样本 / 样本不足 / 强度桶超窗 → null；按胜率取最优且限 ±20 强度窗', () => {
    expect(getBestOpening(profile(), 55)).toBeNull();
    const p = profile({ openingPatterns: [
      { firstPlayType: 'PAIR', firstPlayStrength: 50, count: 2, winRate: 0.4 },
      { firstPlayType: 'SINGLE', firstPlayStrength: 60, count: 3, winRate: 0.9 },
      { firstPlayType: 'STRAIGHT', firstPlayStrength: 10, count: 9, winRate: 1 },
      { firstPlayType: 'TRIPLE', firstPlayStrength: 50, count: 1, winRate: 1 },
    ] });
    expect(getBestOpening(p, 55)).toBe('SINGLE');   // bucket=50，窗口 30..70
    expect(getBestOpening(p, 10)).toBe('STRAIGHT'); // bucket=10，SINGLE/PAIR 出窗
    expect(getBestOpening(p, 90)).toBeNull();       // bucket=90，无样本落窗
  });

  it('getLearningSummary：胜率格式化、段位标签与统计字段', () => {
    expect(getLearningSummary(profile())).toEqual({
      elo: 1000, rank: '业余中等', totalGames: 0, wins: 0, winRate: '0.0%',
      winStreak: 0, bestStreak: 0, learnedOpenings: 0, knownOpponents: 0, selfPlayRounds: 0,
    });
    expect(getLearningSummary(profile({
      playerElo: 1850, totalGames: 3, wins: 2, winStreak: 1, bestStreak: 2,
      openingPatterns: [{ firstPlayType: 'PAIR', firstPlayStrength: 50, count: 1, winRate: 1 }],
      opponentStyles: { 甲: { aggression: 50, teamwork: 50, conservatism: 50, bombFrequency: 0.3, sampleCount: 1 } },
      selfPlayRounds: 4,
    }))).toEqual({
      elo: 1850, rank: '大师级', totalGames: 3, wins: 2, winRate: '66.7%',
      winStreak: 1, bestStreak: 2, learnedOpenings: 1, knownOpponents: 1, selfPlayRounds: 4,
    });
  });
});
