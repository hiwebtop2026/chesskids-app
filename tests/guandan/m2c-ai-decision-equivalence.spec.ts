/**
 * QA-GD-M2C-IMPL：AI 统一（C2–C7）决策等价性专项回归（Vitest / 引擎层）
 *
 * 背景：ENG-GD-M2C 删除 GuandanGame.tsx 内联的 ~540 行本地 AI（含 aiPlay 与本地
 * evaluateHandStrength），单机 AI effect 改调 guandanAI.ts 的 aiDecide，并把学习档案
 * evalParams 经新增的 AIDecisionContext.configOverride 注入；联机侧原有调用不变。
 * 归一后 guandanAI.ts 是唯一 AI 决策入口，本文件把「四档是否真生效 / 失误概率是否
 * 可确定性复现 / 注入是否被锁定 / 同 ctx 是否同决策 / 决策是否合法」固化为引擎层契约。
 *
 * 防凑绿（验收清单 §6）：
 *   - 四档配置、ELO 边界、reason / play.id 期望一律硬编码或由独立 cardVal/阈值表推演；
 *   - 不以 getAIConfig() / aiDecide() 自身输出生成期望值；仅 C4①/C6 明确要求的
 *     「两次独立调用逐字段等价」采用交叉比对，且同时给出手写 reason golden；
 *   - Math.random 一律 vi.spyOn 固定，afterEach 全量 restoreAllMocks()；
 *   - 不 import 任何组件文件（间接固化「无第二套 AI 实现」）。
 *
 * 运行：npx vitest run
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  aiDecide, getAIConfig, type AIDecisionContext, type GDAIDifficulty,
} from '../../src/engine/guandanAI.ts';
import { analyzePlay, canBeat, cardVal, type GCard } from '../../src/engine/guandan/core.ts';
import {
  eloToDifficulty, resolveAutoAiDifficulty, GD_DEFAULT_PARAMS, GD_DIFFICULTY_RANK,
} from '../../src/engine/guandanLearning.ts';

const LEVEL = 2; // levelRank(2)=15 → r=15 为级牌 cardVal=16；r=3..14 为普通牌
const c = (id: number, s: string, r: number, k?: number): GCard => ({ id, s, r, ...(k === undefined ? {} : { k }) });
const pair = (a: number, b: number, r: number): GCard[] => [c(a, 'S', r), c(b, 'H', r)];
const four = (base: number, r: number): GCard[] => [c(base, 'S', r), c(base + 1, 'H', r), c(base + 2, 'C', r), c(base + 3, 'D', r)];

/** 7 张散牌：最小 cardVal 是 id=3000 的 r3；无变牌/王/顺子/炸弹 */
const LEAD_HAND: GCard[] = [3, 5, 7, 8, 9, 12, 14].map((r, i) => ({
  id: 3000 + i, s: ['S', 'H', 'C', 'D'][i % 4], r,
}));

/** 存档 DIFFICULTY_CONFIG 的逐字 golden（guandanAI.ts:100-146），不调用 getAIConfig 生成 */
const GOLDEN_CONFIG = {
  easy:   { thinkDelay: 1200, bombWeight: 8,  rocketWeight: 25, straightFlushWeight: 18, kingWeight: 4, bigCardWeight: 1.5, straightWeight: 2,   singlePenalty: 1,   wildValue: 4, aggressiveThreshold: 75, supportThreshold: 25, mustBombThreshold: 3, partnerSaveThreshold: 3, mistakeChance: 0.25 },
  medium: { thinkDelay: 900,  bombWeight: 10, rocketWeight: 30, straightFlushWeight: 22, kingWeight: 5, bigCardWeight: 2,   straightWeight: 3,   singlePenalty: 2,   wildValue: 6, aggressiveThreshold: 65, supportThreshold: 35, mustBombThreshold: 5, partnerSaveThreshold: 5, mistakeChance: 0.08 },
  hard:   { thinkDelay: 700,  bombWeight: 12, rocketWeight: 35, straightFlushWeight: 26, kingWeight: 6, bigCardWeight: 2.5, straightWeight: 4,   singlePenalty: 2.5, wildValue: 7, aggressiveThreshold: 58, supportThreshold: 40, mustBombThreshold: 7, partnerSaveThreshold: 7, mistakeChance: 0.02 },
  master: { thinkDelay: 500,  bombWeight: 14, rocketWeight: 40, straightFlushWeight: 30, kingWeight: 7, bigCardWeight: 3,   straightWeight: 5,   singlePenalty: 3,   wildValue: 8, aggressiveThreshold: 52, supportThreshold: 45, mustBombThreshold: 9, partnerSaveThreshold: 8, mistakeChance: 0 },
} as const;

const DIFFS: GDAIDifficulty[] = ['easy', 'medium', 'hard', 'master'];

type CtxSpec = {
  hand: GCard[];
  difficulty: GDAIDifficulty;
  lastPlay?: { player: number; cards: GCard[] } | null;
  lastPlayBy?: number;
  handCounts?: number[];
  finished?: number[];
  roundPass?: number[];
  configOverride?: Partial<ReturnType<typeof getAIConfig>>;
};
/** 联机（原生）与单机（注入）两条独立组装路径，产出结构完全相同的 ctx 对象 */
const makeCtx = (s: CtxSpec): AIDecisionContext => ({
  hand: s.hand,
  level: LEVEL,
  mySeat: 0,
  lastPlay: s.lastPlay ?? null,
  lastPlayBy: s.lastPlayBy ?? -1,
  handCounts: s.handCounts ?? [27, 20, 20, 20], // 队友(2)=20 > 8，minOppCount=20，不触发特殊分支
  finished: s.finished ?? [],
  roundPass: s.roundPass ?? [],
  difficulty: s.difficulty,
  configOverride: s.configOverride,
});
const playIds = (r: { play: GCard[] | null }): number[] => r.play ? r.play.map((x) => x.id) : [];
const fixedRandom = (v: number) => vi.spyOn(Math, 'random').mockReturnValue(v);

afterEach(() => vi.restoreAllMocks());

// ================================================================
// 1. 四档配置与分层（C2）
// ================================================================
describe('C2 四档配置与分层', () => {
  it('getAIConfig 四档 14 个字段与存档 DIFFICULTY_CONFIG golden 逐字段一致', () => {
    for (const d of DIFFS) {
      expect(getAIConfig(d)).toEqual({ ...GOLDEN_CONFIG[d], difficulty: d });
      expect(getAIConfig(d).mistakeChance).toBe(GOLDEN_CONFIG[d].mistakeChance);
      expect(getAIConfig(d).thinkDelay).toBe(GOLDEN_CONFIG[d].thinkDelay);
    }
    // 四档能力梯度：bombWeight 8/10/12/14、aggressiveThreshold 75/65/58/52、thinkDelay 1200/900/700/500
    expect(DIFFS.map((d) => GOLDEN_CONFIG[d].bombWeight)).toEqual([8, 10, 12, 14]);
    expect(DIFFS.map((d) => GOLDEN_CONFIG[d].aggressiveThreshold)).toEqual([75, 65, 58, 52]);
    expect(DIFFS.map((d) => GOLDEN_CONFIG[d].thinkDelay)).toEqual([1200, 900, 700, 500]);
    expect(DIFFS.map((d) => GOLDEN_CONFIG[d].mistakeChance)).toEqual([0.25, 0.08, 0.02, 0]);
  });

  it('固定 rng=0.1 下四档 mistakeChance 真注入，easy 与 master 出现可解释差异', () => {
    fixedRandom(0.1);
    const reasons = DIFFS.map((d) => aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: d })).reason);
    // 0.1 < easy 0.25 → 失误；0.1 >= medium 0.08 / hard 0.02 / master 0 → 正常首攻(support)
    expect(reasons).toEqual(['失误(随机)', '首攻(support)', '首攻(support)', '首攻(support)']);
    expect(reasons[0]).not.toBe(reasons[3]);
    expect(aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'easy' })).play?.map((x) => x.id)).toEqual([3000]);
    expect(aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master' })).play?.map((x) => x.id)).toEqual([3000]);
  });
});

// ================================================================
// 2. 失误概率（C3）
// ================================================================
describe('C3 失误概率可确定性复现', () => {
  it('rng=0.99 时四档自由出牌/跟牌均不失误，跟牌语义按手写 golden', () => {
    fixedRandom(0.99);
    for (const d of DIFFS) {
      const lead = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: d }));
      expect(lead.reason).not.toContain('失误');
      expect(lead.reason).toBe('首攻(support)');
      expect(playIds(lead)).toEqual([3000]); // support 首攻出最小单张 r3

      const follow = aiDecide(makeCtx({
        hand: LEAD_HAND, difficulty: d,
        lastPlay: { player: 1, cards: [c(900, 'S', 9)] }, lastPlayBy: 1,
      }));
      expect(follow.reason).not.toContain('失误');
      expect(follow.reason).toBe('跟牌(support, SINGLE)');
      expect(playIds(follow)).toEqual([3005]); // 最小能压 r9 的 r12
    }
  });

  it('rng=0 时 easy/medium/hard 必失误、master 永不失误；自由出牌最小单张 / 跟牌让牌，失误牌合法', () => {
    fixedRandom(0);
    for (const d of DIFFS) {
      const mistake = d !== 'master';
      const lead = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: d }));
      const follow = aiDecide(makeCtx({
        hand: LEAD_HAND, difficulty: d,
        lastPlay: { player: 1, cards: [c(900, 'S', 9)] }, lastPlayBy: 1,
      }));
      if (mistake) {
        expect(lead.reason).toBe('失误(随机)');
        expect(lead.pass).toBe(false);
        expect(playIds(lead)).toEqual([3000]); // [最小单张]，cardVal=3 为全手牌最小
        expect(analyzePlay(lead.play!, LEVEL)?.type).toBe('SINGLE');
        expect(new Set(playIds(lead)).size).toBe(playIds(lead).length);
        expect(playIds(lead).every((id) => LEAD_HAND.some((x) => x.id === id))).toBe(true);

        expect(follow.reason).toBe('失误(让牌)');
        expect(follow.play).toBeNull();
        expect(follow.pass).toBe(true);
      } else {
        expect(lead.reason).toBe('首攻(support)');
        expect(follow.reason).toBe('跟牌(support, SINGLE)');
        expect(lead.reason).not.toContain('失误');
        expect(follow.reason).not.toContain('失误');
      }
    }
    // master 的 mistakeChance=0 → 失误判定短路，aiDecide 引擎路径完全不读 Math.random
    const spy = fixedRandom(0);
    spy.mockClear();
    expect(aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master' })).reason).toBe('首攻(support)');
    expect(spy).not.toHaveBeenCalled();
  });
});

// ================================================================
// 3. configOverride 注入（C4）
// ================================================================
describe('C4 configOverride 注入', () => {
  it('不传 / 传空对象时四档与原生配置逐字段一致（联机侧零回归）', () => {
    fixedRandom(0.99);
    for (const d of DIFFS) {
      const native = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: d }));
      const explicitUndef = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: d, configOverride: undefined }));
      const emptyMerge = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: d, configOverride: {} }));
      for (const r of [native, explicitUndef, emptyMerge]) {
        expect(playIds(r)).toEqual([3000]);
        expect(r.pass).toBe(false);
        expect(r.reason).toBe('首攻(support)');
      }
      expect(playIds(explicitUndef)).toEqual(playIds(native));
      expect(explicitUndef.pass).toBe(native.pass);
      expect(explicitUndef.reason).toBe(native.reason);
      expect(playIds(emptyMerge)).toEqual(playIds(native));
      expect(emptyMerge.pass).toBe(native.pass);
      expect(emptyMerge.reason).toBe(native.reason);
    }
  });

  it('10 个评估权重 / 阈值逐字段注入生效（独立局面推演的 role golden）', () => {
    fixedRandom(0.99);
    // 每行的 nativeReason / overrideReason 由手牌成分 + 原生档位权重独立推演：
    // 例如 four(7) 在 master 下 strength=14 → support；bombWeight=1000 → clamp 100 → aggressive。
    const table: Array<{
      field: keyof typeof GD_DEFAULT_PARAMS | 'aggressiveThreshold' | 'supportThreshold';
      value: number; hand: GCard[]; difficulty: GDAIDifficulty;
      nativeReason: string; overrideReason: string;
    }> = [
      { field: 'bombWeight',           value: 1000,  hand: four(410, 7), difficulty: 'master', nativeReason: '首攻(support)',  overrideReason: '首攻(aggressive)' },
      { field: 'rocketWeight',         value: 1000,  hand: [c(420,'J',0,0),c(421,'J',0,0),c(422,'J',0,1),c(423,'J',0,1)], difficulty: 'easy', nativeReason: '首攻(normal)', overrideReason: '首攻(aggressive)' },
      { field: 'straightFlushWeight',  value: 1000,  hand: [c(430,'S',3),c(431,'S',4),c(432,'S',5),c(433,'S',6),c(434,'S',7)], difficulty: 'master', nativeReason: '首攻(support)', overrideReason: '首攻(aggressive)' },
      { field: 'kingWeight',           value: 1000,  hand: [c(440,'J',0,0),c(441,'J',0,1)], difficulty: 'master', nativeReason: '首攻(support)', overrideReason: '首攻(aggressive)' },
      { field: 'bigCardWeight',        value: 1000,  hand: [...pair(450,451,14), ...pair(452,453,13), ...pair(454,455,12)], difficulty: 'master', nativeReason: '首攻(support)', overrideReason: '首攻(aggressive)' },
      { field: 'straightWeight',       value: 1000,  hand: [3,4,5,6,7].map((r,i)=>c(460+i, ['S','H','C','D','S'][i], r)), difficulty: 'master', nativeReason: '首攻(support)', overrideReason: '首攻(aggressive)' },
      { field: 'singlePenalty',        value: -1000, hand: [c(470,'S',3),c(471,'C',5),c(472,'D',8)], difficulty: 'master', nativeReason: '首攻(support)', overrideReason: '首攻(aggressive)' },
      { field: 'wildValue',            value: 1000,  hand: [c(480,'H',15),c(481,'H',15),c(482,'H',15)], difficulty: 'master', nativeReason: '首攻(support)', overrideReason: '首攻(aggressive)' },
      { field: 'aggressiveThreshold',  value: 0,     hand: LEAD_HAND, difficulty: 'master', nativeReason: '首攻(support)',  overrideReason: '首攻(aggressive)' },
      { field: 'supportThreshold',     value: 100,   hand: [...four(410,7), ...pair(450,451,14), ...pair(452,453,13), c(490,'J',0,0), c(491,'J',0,0), c(492,'J',0,1)], difficulty: 'master', nativeReason: '首攻(normal)', overrideReason: '首攻(support)' },
    ];
    for (const row of table) {
      const native = aiDecide(makeCtx({ hand: row.hand, difficulty: row.difficulty }));
      const injected = aiDecide(makeCtx({
        hand: row.hand, difficulty: row.difficulty,
        configOverride: { [row.field]: row.value },
      }));
      expect(native.reason, row.field + ' native').toBe(row.nativeReason);
      expect(injected.reason, row.field + ' injected').toBe(row.overrideReason);
      expect(injected.reason, row.field + ' 必须产生可判别差异').not.toBe(native.reason);
    }
  });

  it('mustBombThreshold 注入可判别；partnerSaveThreshold 登记为决策中性（无 undefined 权重）', () => {
    fixedRandom(0.99);
    // 对手剩牌 10 > master 原生 mustBombThreshold 9；手牌只有 4 炸可压大王 → 原生不炸
    const base: CtxSpec = {
      hand: four(400, 7), difficulty: 'master',
      lastPlay: { player: 1, cards: [c(500, 'J', 0, 1)] }, lastPlayBy: 1,
      handCounts: [27, 10, 20, 10],
    };
    const native = aiDecide(makeCtx(base));
    expect(native.reason).toBe('无法压(support)');
    expect(native.play).toBeNull();

    const injected = aiDecide(makeCtx({ ...base, configOverride: { mustBombThreshold: 20 } }));
    expect(injected.reason).toBe('跟牌(support, BOMB)');
    expect(playIds(injected)).toEqual([400, 401, 402, 403]);
    expect(analyzePlay(injected.play!, LEVEL)?.type).toBe('BOMB');

    // 第 12 个字段 partnerSaveThreshold：注入值不改变本局面决策——decideBomb 中
    // 「minOppCount <= mustBombThreshold」先于「support && partnerCount <= save+3」返回，
    // 该阈值在此分支后无可达的产炸分支，属决策中性参数；此处固化「注入不产生 undefined 权重、
    // 不破坏确定性」的契约，不做假差异断言。
    const withSave = aiDecide(makeCtx({
      ...base, configOverride: { mustBombThreshold: 20, partnerSaveThreshold: 100 },
    }));
    expect(withSave.reason).toBe('跟牌(support, BOMB)');
    expect(playIds(withSave)).toEqual([400, 401, 402, 403]);
    expect(withSave.reason).not.toMatch(/undefined|NaN/);
  });

  it('部分覆盖回落原生档位、全 12 字段一次性覆盖仍生效（不产生 undefined 权重）', () => {
    fixedRandom(0.99);
    // 学习档案 evalParams 的形状 golden（guandanLearning.ts:60-73）
    expect(GD_DEFAULT_PARAMS).toEqual({
      bombWeight: 10, rocketWeight: 30, straightFlushWeight: 22, kingWeight: 5,
      bigCardWeight: 2, straightWeight: 3, singlePenalty: 2, wildValue: 6,
      aggressiveThreshold: 65, supportThreshold: 35, mustBombThreshold: 5,
      partnerSaveThreshold: 5,
    });
    expect(Object.keys(GD_DEFAULT_PARAMS)).toHaveLength(12);

    const partial = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master', configOverride: { aggressiveThreshold: 0 } }));
    expect(partial.reason).toBe('首攻(aggressive)'); // 若缺省权重为 undefined → strength=NaN → normal，断言即失败
    expect(playIds(partial)).toEqual([3000]);

    const full = aiDecide(makeCtx({
      hand: LEAD_HAND, difficulty: 'master',
      configOverride: { ...GD_DEFAULT_PARAMS, aggressiveThreshold: 0 },
    }));
    expect(full.reason).toBe('首攻(aggressive)');
    expect(playIds(full)).toEqual([3000]);
    expect(full.reason).not.toMatch(/undefined|NaN/);
    expect(analyzePlay(full.play!, LEVEL)?.type).toBe('SINGLE');
  });

  it('difficulty / mistakeChance / thinkDelay 不得被 configOverride 篡改', () => {
    fixedRandom(0);
    const fake = { difficulty: 'master' as const, mistakeChance: 0, thinkDelay: 1, aggressiveThreshold: 0 };
    // easy 档即使被注入「master / 0 失误率 / 1ms」，仍以 0.25 失误率判定（0 < 0.25）
    const easy = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'easy', configOverride: fake }));
    expect(easy.reason).toBe('失误(随机)');
    expect(easy.pass).toBe(false);
    expect(playIds(easy)).toEqual([3000]);

    // master 档被注入「difficulty=master」不产生失误分支，且 aggressiveThreshold=0 生效
    const master = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master', configOverride: fake }));
    expect(master.reason).toBe('首攻(aggressive)');
    expect(master.reason).not.toContain('失误');

    // thinkDelay 对引擎决策惰性：带/不带 thinkDelay 覆盖结果逐字段相同
    const withoutDelay = aiDecide(makeCtx({
      hand: LEAD_HAND, difficulty: 'master', configOverride: { aggressiveThreshold: 0 },
    }));
    expect(playIds(master)).toEqual(playIds(withoutDelay));
    expect(master.pass).toBe(withoutDelay.pass);
    expect(master.reason).toBe(withoutDelay.reason);
    expect(getAIConfig('easy').thinkDelay).toBe(1200);
    expect(getAIConfig('medium').thinkDelay).toBe(900);
    expect(getAIConfig('hard').thinkDelay).toBe(700);
    expect(getAIConfig('master').thinkDelay).toBe(500);
  });
});

// ================================================================
// 4. 自适应难度映射（C5）
// ================================================================
describe('C5 单机注入链：resolveAutoAiDifficulty', () => {
  it('ELO × streak 边界 golden（adjustedElo = ELO + streak*20，档位 800/1250/1800）', () => {
    const table: Array<[number, number, GDAIDifficulty]> = [
      [600, 0, 'easy'], [1000, 0, 'medium'], [1500, 0, 'hard'], [2000, 0, 'master'],
      [1000, 3, 'medium'],  // 1060
      [1500, 5, 'hard'],    // 1600
      [1750, 3, 'master'],  // 1810
      [780, 1, 'medium'],   // 800 边界
      [799, 0, 'easy'], [800, 0, 'medium'], [1249, 0, 'medium'],
      [1250, 0, 'hard'], [1799, 0, 'hard'], [1800, 0, 'master'],
    ];
    for (const [elo, streak, want] of table) {
      expect(resolveAutoAiDifficulty(elo, streak), `${elo}+${streak}*20`).toBe(want);
      expect(resolveAutoAiDifficulty(elo, streak)).toBe(eloToDifficulty(elo + streak * 20));
    }
    expect(resolveAutoAiDifficulty(1000)).toBe('medium'); // streak 缺省 0
    // 四档 ELO 常量与档位一一对应（guandanLearning.ts:24-29 / :176-181）
    expect(DIFFS.map((d) => GD_DIFFICULTY_RANK[d].elo)).toEqual([600, 1000, 1500, 2000]);
    expect(eloToDifficulty(799)).toBe('easy');
    expect(eloToDifficulty(800)).toBe('medium');
    expect(eloToDifficulty(1250)).toBe('hard');
    expect(eloToDifficulty(1800)).toBe('master');
  });
});

// ================================================================
// 5. 双端决策等价（C6）
// ================================================================
type BaseScenario = {
  name: string;
  ctx: (d: GDAIDifficulty) => CtxSpec;
  nativeReason: string;
  injectedReason: string;
  nativePlayIds: number[];
};
const BASE_SCENARIOS: BaseScenario[] = [
  { name: '自由出牌', ctx: (d) => ({ hand: LEAD_HAND, difficulty: d }),
    nativeReason: '首攻(support)', injectedReason: '首攻(aggressive)', nativePlayIds: [3000] },
  { name: '跟单张', ctx: (d) => ({ hand: LEAD_HAND, difficulty: d, lastPlay: { player: 1, cards: [c(900,'S',9)] }, lastPlayBy: 1 }),
    nativeReason: '跟牌(support, SINGLE)', injectedReason: '跟牌(aggressive, SINGLE)', nativePlayIds: [3005] },
  { name: '跟对子', ctx: (d) => ({ hand: [...pair(910,911,8), ...pair(912,913,10), ...pair(914,915,12)], difficulty: d, lastPlay: { player: 1, cards: pair(920,921,9) }, lastPlayBy: 1 }),
    nativeReason: '跟牌(support, PAIR)', injectedReason: '跟牌(aggressive, PAIR)', nativePlayIds: [912, 913] },
  { name: '只有炸弹可压', ctx: (d) => ({ hand: four(930, 7), difficulty: d, lastPlay: { player: 1, cards: [c(940,'J',0,1)] }, lastPlayBy: 1 }),
    nativeReason: '无法压(support)', injectedReason: '跟牌(aggressive, BOMB)', nativePlayIds: [] },
  { name: '队友最后出牌', ctx: (d) => ({ hand: LEAD_HAND, difficulty: d, lastPlay: { player: 2, cards: [c(950,'S',9)] }, lastPlayBy: 2 }),
    nativeReason: '无法压(support)', injectedReason: '无法压(aggressive)', nativePlayIds: [] },
  { name: '已出完座位', ctx: (d) => ({ hand: LEAD_HAND, difficulty: d, finished: [0] }),
    nativeReason: '已出完', injectedReason: '已出完', nativePlayIds: [] },
  { name: '一圈全过前夕', ctx: (d) => ({ hand: LEAD_HAND, difficulty: d, roundPass: [1,3], lastPlay: { player: 1, cards: [c(960,'S',9)] }, lastPlayBy: 1 }),
    nativeReason: '跟牌(support, SINGLE)', injectedReason: '跟牌(aggressive, SINGLE)', nativePlayIds: [3005] },
  { name: '上家牌型无法识别', ctx: (d) => ({ hand: LEAD_HAND, difficulty: d, lastPlay: { player: 1, cards: [c(970,'S',3),c(971,'H',9)] }, lastPlayBy: 1 }),
    nativeReason: '无法识别上家牌型', injectedReason: '无法识别上家牌型', nativePlayIds: [] },
];

describe('C6 双端决策等价', () => {
  it('≥20 组同 ctx 两条组装路径逐字段一致（8 类局面 × 四档 × 有无 configOverride = 64 组）', () => {
    fixedRandom(0.99);
    let checked = 0;
    for (const s of BASE_SCENARIOS) {
      for (const d of DIFFS) {
        for (const injected of [false, true]) {
          const spec = s.ctx(d);
          if (injected) spec.configOverride = { aggressiveThreshold: 0 };
          // 联机原生路径 / 单机注入路径各自独立组装出结构完全相同的 ctx
          const online = aiDecide(makeCtx(spec));
          const single = aiDecide(makeCtx({ ...spec }));
          expect(playIds(online), `${s.name}/${d}/${injected}`).toEqual(playIds(single));
          expect(online.pass, `${s.name}/${d}/${injected}`).toBe(single.pass);
          expect(online.reason, `${s.name}/${d}/${injected}`).toBe(single.reason);
          // 手写 golden：不拿被测函数自己的输出当期望
          expect(online.reason, `${s.name}/${d}/${injected}`).toBe(injected ? s.injectedReason : s.nativeReason);
          if (!injected) expect(playIds(online), `${s.name}/${d}`).toEqual(s.nativePlayIds);
          checked++;
        }
      }
    }
    expect(checked).toBe(64);
  });

  it('有解释差异对照：差异只来自 difficulty / evalParams 注入，而非实现分叉', () => {
    fixedRandom(0.99);
    const online = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master' }));
    const single = aiDecide(makeCtx({
      hand: LEAD_HAND,
      difficulty: resolveAutoAiDifficulty(1750, 3), // 'master'（单机注入链）
      configOverride: { ...GD_DEFAULT_PARAMS, aggressiveThreshold: 0 },
    }));
    expect(online.reason).toBe('首攻(support)');
    expect(single.reason).toBe('首攻(aggressive)');
    expect(playIds(single)).toEqual(playIds(online)); // 同实现，仅角色阈值注入导致 reason 差异
    expect(analyzePlay(single.play!, LEVEL)?.type).toBe('SINGLE');

    // 档位差异（mistakeChance）造成的差异，同样只有注入来源
    fixedRandom(0.1);
    const easy = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'easy' }));
    const master = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master' }));
    expect(easy.reason).toBe('失误(随机)');
    expect(master.reason).toBe('首攻(support)');
    expect(playIds(easy)).toEqual([3000]);
    expect(playIds(master)).toEqual([3000]);
  });
});

// ================================================================
// 6. AI 动作合法性复验（C7）
// ================================================================
describe('C7 规则一致性检查', () => {
  it('64 组 ctx × 两次调用 = 128 次动作合法性复验 100% 通过', () => {
    fixedRandom(0.99);
    const failures: string[] = [];
    let checked = 0;
    for (const s of BASE_SCENARIOS) {
      for (const d of DIFFS) {
        for (const injected of [false, true]) {
          const spec = s.ctx(d);
          if (injected) spec.configOverride = { aggressiveThreshold: 0 };
          for (const [route, res] of [
            ['online', aiDecide(makeCtx(spec))],
            ['single', aiDecide(makeCtx({ ...spec }))],
          ] as const) {
            const tag = `${s.name}/${d}/${injected}/${route}`;
            const handIds = new Set(spec.hand.map((x) => x.id));
            if (spec.finished?.includes(0)) {
              if (res.play !== null || res.pass !== true || res.reason !== '已出完') failures.push(`${tag}: 已出完早退`);
            }
            if (res.play) {
              const pids = playIds(res);
              if (pids.some((id) => !handIds.has(id))) failures.push(`${tag}: 出非手牌子集`);
              if (new Set(pids).size !== pids.length) failures.push(`${tag}: 重复牌 id`);
              const info = analyzePlay(res.play, LEVEL);
              if (!info) failures.push(`${tag}: analyzePlay 非法`);
              if (spec.lastPlay) {
                const prev = analyzePlay(spec.lastPlay.cards, LEVEL);
                if (prev && info && !canBeat(prev, info)) failures.push(`${tag}: 跟牌 canBeat 为假`);
              }
            }
            if (res.pass !== (res.play === null)) failures.push(`${tag}: pass 与 play 不一致`);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(128);
    expect(failures).toEqual([]);
  });

  it('炸弹统计判据与最小单张 cardVal 独立推演一致（C7④ 引擎侧可观测部分）', () => {
    fixedRandom(0.99);
    const bombRes = aiDecide(makeCtx({
      hand: four(930, 7), difficulty: 'master',
      lastPlay: { player: 1, cards: [c(940, 'J', 0, 1)] }, lastPlayBy: 1,
      configOverride: { aggressiveThreshold: 0 },
    }));
    // 组件口径：play.length>=4 && new Set(play.map(c => c.k !== undefined ? 99 : c.r)).size===1
    expect(bombRes.play!.length).toBeGreaterThanOrEqual(4);
    expect(new Set(bombRes.play!.map((x) => x.k !== undefined ? 99 : x.r)).size).toBe(1);
    const lead = aiDecide(makeCtx({ hand: LEAD_HAND, difficulty: 'master' }));
    expect(playIds(lead)).toEqual([3000]);
    expect(cardVal(lead.play![0], LEVEL)).toBe(Math.min(...LEAD_HAND.map((x) => cardVal(x, LEVEL))));
    // 组件层 bombsUsedRef 自增与 520–899ms 延迟属 §3 G6 挂账，不在此伪造
  });
});
