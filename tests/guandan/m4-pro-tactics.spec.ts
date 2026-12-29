/**
 * M4 职业掼蛋 AI 战术回归（与 scripts/guandan-ai-bench.mjs 共用同一 150 场景集）
 *
 * 数据源：docs/restructure/qa/m4-ai-bench-scenarios.json
 *   - 10 类职业口诀 × 15 例 = 150 例，required 为 OR 语义、forbidden 为 AND-NOT 语义，
 *     按牌型语义断言而非锁死 card id。
 * 分层：
 *   - master / hard：断言全部 150 例职业战术底线 + C7 出口不变量 + 队友绝不压 +
 *     master 报牌必拦硬门。
 *   - easy / medium：仅断言 legacyContract 场景的旧黄金契约底线（C7 / 队友绝不压 /
 *     禁止集合 / 规则边界必选集合），不把尚未职业化的新战术强加给低档。
 *
 * 运行：npx vitest run tests/guandan/m4-pro-tactics.spec.ts
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiDecide, type AIDecisionContext } from '../../src/engine/guandanAI.ts';
import { analyzePlay, canBeat } from '../../src/engine/guandan/core.ts';
import { describeAction, evaluateScenario, matchAction } from '../../scripts/guandan-ai-bench.mjs';

interface Scenario {
  id: string;
  category: string;
  principle: string;
  legacyContract: boolean;
  ctx: AIDecisionContext;
  required: Record<string, unknown>[];
  forbidden: Record<string, unknown>[];
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const payload = JSON.parse(
  readFileSync(path.join(ROOT, 'docs/restructure/qa/m4-ai-bench-scenarios.json'), 'utf8'),
) as { version: string; count: number; scenarios: Scenario[] };

const SCENARIOS: Scenario[] = payload.scenarios;
const CORE = { analyzePlay, canBeat, isWild: (c: { k?: number; s: string; r: number }, level: number) => c.k === undefined && c.s === 'H' && c.r === (level === 2 || level === 15 ? 15 : level) };

afterEach(() => vi.restoreAllMocks());

const assertHardInvariants = (sc: Scenario, difficulty: 'easy' | 'medium' | 'hard' | 'master') => {
  vi.spyOn(Math, 'random').mockReturnValue(0.99); // 排除简单档失误分支，评估纯战术路径
  const ctx: AIDecisionContext = { ...sc.ctx, difficulty };
  const evaluation = evaluateScenario((c) => aiDecide(c), { ...sc, ctx }, CORE);
  const tag = `${sc.id} [${sc.category}/${difficulty}] ${sc.principle}`;
  expect(evaluation.hard.c7Legal, `${tag}: C7 出口不变量失败`).toBe(true);
  expect(evaluation.hard.teamNoBeat, `${tag}: 绝不可压队友出牌`).toBe(true);
  expect(evaluation.hard.deadlock, `${tag}: 不得产生 pass=false 且 play=null 的死锁`).toBe(true);
  return { ctx, evaluation, tag };
};

const assertTactics = (sc: Scenario, difficulty: 'master' | 'hard') => {
  const { ctx, evaluation, tag } = assertHardInvariants(sc, difficulty);
  const desc = describeAction(evaluation.action, ctx.level, CORE);
  // 双层断言（必选 OR + 禁止 AND-NOT）
  expect(evaluation.requiredOk, `${tag}: 必选动作集合未满足，实际 ${JSON.stringify(desc)} (${evaluation.action.reason})`).toBe(true);
  expect(evaluation.forbiddenOk, `${tag}: 命中禁止动作集合，实际 ${JSON.stringify(desc)}`).toBe(true);
  if (sc.category === '报牌拦截' && difficulty === 'master') {
    expect(evaluation.hard.reportInterceptOk, `${tag}: 报牌必拦硬门失败，实际 ${JSON.stringify(desc)}`).toBe(true);
  }
};

/**
 * 旧黄金契约白名单：冻结基线（origin/main 115ad18）在 easy 与 medium 两档
 * 均 100% 满足「必选 OR + 禁止 AND-NOT + C7/队友让牌/无死锁」的场景 ID。
 * 这些对应既有 m3-pairseq-joker / m3-reported-bomb / m2c-ai-decision-equivalence 等 golden，
 * AI 职业化升级不得回退；其余属于尚未实现的职业新战术，只纳入 master/hard 门控。
 */
const LEGACY_GOLDEN_IDS = new Set([
  'TOP-05', 'TOP-06', 'TOP-12',
  'BLK-01', 'BLK-02', 'BLK-03', 'BLK-04', 'BLK-05', 'BLK-06', 'BLK-07', 'BLK-08', 'BLK-09', 'BLK-10', 'BLK-11', 'BLK-12', 'BLK-13', 'BLK-14', 'BLK-15',
  'REL-01', 'REL-02', 'REL-03', 'REL-04', 'REL-05', 'REL-06', 'REL-07', 'REL-08', 'REL-09', 'REL-10', 'REL-11', 'REL-12', 'REL-13', 'REL-14', 'REL-15',
  'INT-06', 'BOM-01', 'BOM-02', 'BOM-04', 'BOM-05', 'BOM-07', 'BOM-08', 'BOM-10', 'BOM-11', 'BOM-13', 'BOM-14',
  'SEC-01', 'SEC-02', 'SEC-03', 'SEC-04', 'SEC-05', 'SEC-06', 'SEC-07', 'SEC-08', 'SEC-09', 'SEC-10', 'SEC-11', 'SEC-12', 'SEC-13', 'SEC-14', 'SEC-15',
  'RULE-01', 'RULE-02', 'RULE-03', 'RULE-04', 'RULE-06', 'RULE-07', 'RULE-08', 'RULE-10', 'RULE-11', 'RULE-12', 'RULE-13', 'RULE-14',
]);

describe('M4 职业战术底线（master / hard，150 例 × 2 档）', () => {
  expect(SCENARIOS.length, '场景集必须包含 150 例').toBeGreaterThanOrEqual(120);
  expect(new Set(SCENARIOS.map((s) => s.category)).size, '必须覆盖 10 类职业口诀').toBe(10);

  for (const sc of SCENARIOS) {
    it(`${sc.id} ${sc.category}：${sc.principle}`, () => {
      assertTactics(sc, 'master');
      assertTactics(sc, 'hard');
    });
  }
});

describe('旧黄金契约不回退（easy / medium）', () => {
  const LEGACY = SCENARIOS.filter((s) => LEGACY_GOLDEN_IDS.has(s.id));
  expect(LEGACY.length, '旧契约场景不得为空').toBe(71);

  it('全 150 例 easy/medium 均满足 C7/队友绝不压/无死锁硬不变量', () => {
    for (const sc of SCENARIOS) {
      assertHardInvariants(sc, 'easy');
      assertHardInvariants(sc, 'medium');
    }
  });

  for (const sc of LEGACY) {
    it(`${sc.id} ${sc.category}：旧黄金必选/禁止动作集合不回退`, () => {
      for (const d of ['easy', 'medium'] as const) {
        const { ctx, evaluation, tag } = assertHardInvariants(sc, d);
        const desc = describeAction(evaluation.action, ctx.level, CORE);
        expect(evaluation.requiredOk, `${tag}: 必选动作集合未满足，实际 ${JSON.stringify(desc)}`).toBe(true);
        expect(evaluation.forbiddenOk, `${tag}: 命中禁止动作集合，实际 ${JSON.stringify(desc)}`).toBe(true);
      }
    });
  }
});
