/**
 * 掼蛋职业战术纯函数模块（M4 / ENG-GD-M4-AI-IMPL）
 *
 * 设计约束：
 * - 纯函数、零 Math.random、零全局状态：同一输入必得同一输出（保单机 ↔ 服务端 L1/L3 等价）。
 * - 不改 core.ts 牌型 / 比牌口径；所有候选出口仍由 aiDecide 做 analyzePlay + canBeat 二次校验。
 * - 能力位按难度分层，仅由 difficulty 决定，不受学习档案 configOverride 影响。
 * - 仅当 AIDecisionContext.proTactics === true（由 buildAIDecisionContext 在真实对局中置位）
 *   时启用；未置位时 guandanAI.ts 走完全等价的 legacy 路径，保证既有逐手动作 golden 一字不改。
 */

import {
  type GCard, type PlayInfo, type PlayType,
  cardVal, isWild, levelRank, groupByR,
  analyzePlay, canBeat, bombCandidatesFull,
} from './core.ts';

// ================================================================
// 能力矩阵（只由 difficulty 决定，不受 configOverride 影响）
// ================================================================
export interface AICapability {
  /** 残局张数表 5/6（medium 起，低风险） */
  endgameTable: boolean;
  /** 基础避让：下家报牌避张数、情况不明对子先行（medium 起） */
  basicAvoidance: boolean;
  /** T20–T27 顶 / 卡 / 送 / 过 / 接队友、消孤单、有鬼打一张（hard 起） */
  topCard: boolean;
  /** T10–T15 完整残局张数表（hard 起） */
  endgameTableFull: boolean;
  /** 基础记牌：已出高张统计（hard 起） */
  cardCounting: boolean;
  /** 炸弹节奏 / 配牌 / 小火在前 / 七炸八不炸 / 封第一顺（hard 起） */
  bombBudget: boolean;
  /** 动态角色与 posture（hard 起） */
  dynamicRole: boolean;
  /** 全牌计数断张推炸（master） */
  fullCardCounting: boolean;
  /** 进贡后先手模板（master） */
  tributeTemplates: boolean;
  /** 收官有限深度搜索（master，末端 ≤10 张） */
  endgameSearch: boolean;
}

const NONE: AICapability = {
  endgameTable: false, basicAvoidance: false, topCard: false, endgameTableFull: false,
  cardCounting: false, bombBudget: false, dynamicRole: false,
  fullCardCounting: false, tributeTemplates: false, endgameSearch: false,
};

const MEDIUM: AICapability = { ...NONE, endgameTable: true, basicAvoidance: true };

const HARD: AICapability = {
  ...MEDIUM,
  topCard: true, endgameTableFull: true, cardCounting: true,
  bombBudget: true, dynamicRole: true, tributeTemplates: true,
};

const MASTER: AICapability = {
  ...HARD,
  fullCardCounting: true, tributeTemplates: true, endgameSearch: true,
};

export type AIDifficultyKey = 'easy' | 'medium' | 'hard' | 'master';

export function getAICapability(difficulty: AIDifficultyKey): AICapability {
  switch (difficulty) {
    case 'easy': return { ...NONE };
    case 'medium': return { ...MEDIUM };
    case 'hard': return { ...HARD };
    case 'master': return { ...MASTER };
  }
}

/** 供 aiDecide 在 proTactics 未启用时使用的空能力集 */
export const NO_CAPABILITY: Readonly<AICapability> = NONE;

export type AIPlayStyle = 'balanced' | 'aggressive' | 'cooperative';

// ================================================================
// 统一决策上下文的增量数据契约
// ================================================================
export interface GDPlayRecord {
  round: number;
  player: number;
  action: 'play' | 'pass';
  cards?: GCard[];
  type?: PlayType;
  countAfter?: number;
}

export interface GDTributeContext {
  /** 本局首出座位（进贡/抗贡规则决定） */
  leadSeat: number;
  /** 是否抗贡 */
  anti: boolean;
  /** 是否双贡 */
  doubleGong: boolean;
  /** 我进贡出去的牌 */
  myGave: GCard[];
  /** 我还贡收到的牌 */
  myReceived: GCard[];
  /** 受贡方座位 */
  receiverSeats: number[];
}

export interface ThreatSnapshot {
  minOppCount: number;
  nextOppCount: number;
  partnerCount: number;
  headSeat: number;
  /** 是否有对手报牌（≤10） */
  opponentReported: boolean;
  /** 上家/下家是否刚出过王或级牌 */
  highPressure: boolean;
}

export interface PlayedCounts {
  /** 已出王数量（按 k=0/1 区分） */
  kings: [number, number];
  /** 已出红桃级牌（变牌）数量 */
  wilds: number;
  /** 已出普通点数数量（key = r） */
  ranks: Record<number, number>;
  /** 已出总牌数 */
  total: number;
}

export function emptyPlayedCounts(): PlayedCounts {
  return { kings: [0, 0], wilds: 0, ranks: {}, total: 0 };
}

/** 从已出牌流水统计高张与点数消耗（纯函数） */
export function countPlayedCards(
  history: readonly GDPlayRecord[] | undefined,
  level: number,
): PlayedCounts {
  const out = emptyPlayedCounts();
  if (!history) return out;
  for (const rec of history) {
    if (rec.action !== 'play' || !rec.cards) continue;
    for (const c of rec.cards) {
      out.total++;
      if (c.k !== undefined) {
        if (c.k === 0 || c.k === 1) out.kings[c.k]++;
        continue;
      }
      if (isWild(c, level)) out.wilds++;
      out.ranks[c.r] = (out.ranks[c.r] ?? 0) + 1;
    }
  }
  return out;
}

/**
 * 断张推炸：统计「对手手中可能成炸的高威胁点数」。
 * 两副牌同点数共 8 张；若我方手牌 + 已出牌已覆盖某点数 ≥6 张，则对手不可能凑出 4 炸。
 */
export function inferBombThreat(
  hand: GCard[],
  played: PlayedCounts,
  level: number,
): { possibleBombRanks: number[]; topCardsLeft: number } {
  const mine = groupByR(hand);
  const possibleBombRanks: number[] = [];
  let topCardsLeft = 0;
  const lr = levelRank(level);
  for (const [r, g] of mine) {
    const known = g.length + (played.ranks[r] ?? 0);
    if (known < 5 && r <= 14) possibleBombRanks.push(r);
  }
  // 未现身的大牌（王、级牌、A/K）张数估计
  const myKings = hand.filter((c) => c.k !== undefined).length;
  const myLevel = hand.filter((c) => c.r === lr).length;
  const myAce = (mine.get(14)?.length ?? 0) + (mine.get(15)?.length ?? 0);
  topCardsLeft = Math.max(0, 8 - played.kings[0] - played.kings[1] - myKings)
    + Math.max(0, 6 - (played.ranks[lr] ?? 0) - myLevel)
    + Math.max(0, 8 - (played.ranks[14] ?? 0) - myAce);
  return { possibleBombRanks, topCardsLeft };
}

// ================================================================
// 战术标签
// ================================================================
export function pushTactic(tags: string[] | undefined, tag: string): void {
  if (tags && !tags.includes(tag)) tags.push(tag);
}

// ================================================================
// 局面威胁快照
// ================================================================
export function assessThreat(
  mySeat: number,
  handCounts: number[],
  finished: number[],
  headSeat: number,
  lastPlay: { cards: GCard[] } | null,
  level: number,
): ThreatSnapshot {
  const partnerSeat = mySeat ^ 2;
  const oppSeats = [(mySeat + 1) % 4, (mySeat + 3) % 4];
  const minOppCount = Math.min(...oppSeats.map((s) => handCounts[s] ?? 27));
  const nextOppCount = handCounts[(mySeat + 1) % 4] ?? 27;
  const lastInfo = lastPlay ? analyzePlay(lastPlay.cards, level) : null;
  const highPressure = !!lastInfo && (
    lastInfo.type === 'ROCKET' || lastInfo.type === 'BOMB' ||
    lastInfo.key >= 16 ||
    (lastInfo.type === 'STRAIGHT_FLUSH' && lastInfo.size >= 5)
  );
  return {
    minOppCount,
    nextOppCount,
    partnerCount: handCounts[partnerSeat] ?? 27,
    headSeat,
    opponentReported: oppSeats.some((s) => !finished.includes(s) && (handCounts[s] ?? 27) <= 10),
    highPressure,
  };
}

// ================================================================
// 手牌结构评估（控张、孤立单张、可整手牌型）
// ================================================================
export function isControlCard(c: GCard, level: number): boolean {
  return c.k !== undefined || isWild(c, level) || c.r === levelRank(level) || c.r === 14;
}

export function countControlCards(hand: GCard[], level: number): number {
  return hand.filter((c) => isControlCard(c, level)).length;
}

/** 「两个小单张不打不健康」：统计 ≤10 且非控张的孤立单张 */
export function isolatedLowSingles(hand: GCard[], level: number): GCard[] {
  const byR = groupByR(hand);
  const out: GCard[] = [];
  for (const [r, g] of byR) {
    if (g.length !== 1 || r > 10 || r < 3) continue;
    const c = g[0];
    if (c.k === undefined && !isWild(c, level)) out.push(c);
  }
  return out.sort((a, b) => cardVal(a, level) - cardVal(b, level));
}

// ================================================================
// 残局张数表口诀：逢五出对 / 逢六出三 / 七八出夯 / 九一十二
// ================================================================
export interface EndgameTableRule {
  tag: string;
  preferred: PlayType[];
  /** 该张数下优先「出这手后剩余张数」 */
  preferredRemain: number[];
}

/**
 * P1 主表（medium 起只用 5/6；hard/master 全表 5–12）
 * 口诀口径：
 * - 5 张：逢五出对（剩 3 张可一次走 / 三带二）
 * - 6 张：逢六出三（剩 3 张）
 * - 7/8 张：七八出夯（出顺子/连对/钢板/三带二等整组夯牌）
 * - 9/10/11/12 张：九一十二，先出单/对调整，保留长套与控张
 */
export function endgameTableRule(
  handCount: number,
  full: boolean,
): EndgameTableRule | null {
  switch (handCount) {
    case 5: return { tag: '逢五出对', preferred: ['PAIR'], preferredRemain: [3] };
    case 6: return { tag: '逢六出三', preferred: ['TRIPLE'], preferredRemain: [3] };
    case 7: case 8:
      return full ? {
        tag: '七八出夯',
        preferred: ['STRAIGHT', 'PAIR_SEQ', 'PLANE', 'TRIPLE_PAIR', 'TRIPLE'],
        preferredRemain: [2, 3, 4],
      } : null;
    case 9: case 10: case 11: case 12:
      return full ? {
        tag: '九一十二',
        preferred: ['SINGLE', 'PAIR'],
        preferredRemain: [handCount - 1, handCount - 2],
      } : null;
    default: return null;
  }
}

const COMBO_TYPES: PlayType[] = ['STRAIGHT', 'PAIR_SEQ', 'PLANE', 'TRIPLE_PAIR'];

/** 把候选按残局张数表打分（仅做加分，不改写牌型合法性） */
export function scoreEndgameTable(
  candidates: GCard[][],
  handCount: number,
  level: number,
  cap: AICapability,
): { cards: GCard[]; tag: string } | null {
  if (!cap.endgameTable) return null;
  const rule = endgameTableRule(handCount, cap.endgameTableFull);
  if (!rule) return null;
  let best: { cards: GCard[]; tag: string; score: number } | null = null;
  for (const cards of candidates) {
    const info = analyzePlay(cards, level);
    if (!info) continue;
    const remain = handCount - cards.length;
    let score = 0;
    if (rule.preferred.includes(info.type)) score += 10;
    if (rule.preferredRemain.includes(remain)) score += 6;
    if (COMBO_TYPES.includes(info.type) && rule.tag === '七八出夯') score += 3;
    // 不拆控张的候选额外优先
    if (!cards.some((c) => isControlCard(c, level))) score += 2;
    if (score > 0 && (!best || score > best.score)) {
      best = { cards, tag: rule.tag, score };
    }
  }
  return best ? { cards: best.cards, tag: best.tag } : null;
}

/** 生成合法首攻候选（单/对/三/组合/炸弹；不含王炸与同花顺，保留作压轴） */
export function generateLeadCandidates(hand: GCard[], level: number): GCard[][] {
  const out: GCard[][] = [];
  const byR = groupByR(hand);
  const seen = new Set<string>();
  const add = (cards: GCard[]) => {
    const info = analyzePlay(cards, level);
    if (!info || info.type === 'ROCKET' || info.type === 'STRAIGHT_FLUSH') return;
    const key = `${info.type}:${info.key}:${cards.map((c) => c.id).sort((a, b) => a - b).join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(cards);
  };
  for (const g of byR.values()) {
    add(g.slice(0, 1));
    if (g.length >= 2) add(g.slice(0, 2));
    if (g.length >= 3) add(g.slice(0, 3));
  }
  // 三带二 / 顺子 / 连对 / 钢板：借助 allBeats 的反面——直接枚举连续段
  const ranks = [...byR.keys()].filter((r) => r >= 3 && r <= 14).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    // 顺子（5..12 张）
    for (let len = 5; len <= 12 && i + len <= ranks.length; len++) {
      const seq = ranks.slice(i, i + len);
      let ok = true;
      for (let j = 1; j < seq.length; j++) if (seq[j] !== seq[j - 1] + 1) { ok = false; break; }
      if (!ok) continue;
      const cards = seq.map((r) => byR.get(r)![0]);
      add(cards);
    }
    // 连对（3..6 连）
    for (let len = 3; len <= 6 && i + len <= ranks.length; len++) {
      const seq = ranks.slice(i, i + len);
      let ok = true;
      for (let j = 1; j < seq.length; j++) if (seq[j] !== seq[j - 1] + 1) { ok = false; break; }
      if (ok && seq.every((r) => byR.get(r)!.length >= 2)) {
        add(seq.flatMap((r) => byR.get(r)!.slice(0, 2)));
      }
    }
    // 钢板（2..4 连三）
    for (let len = 2; len <= 4 && i + len <= ranks.length; len++) {
      const seq = ranks.slice(i, i + len);
      let ok = true;
      for (let j = 1; j < seq.length; j++) if (seq[j] !== seq[j - 1] + 1) { ok = false; break; }
      if (ok && seq.every((r) => byR.get(r)!.length >= 3)) {
        add(seq.flatMap((r) => byR.get(r)!.slice(0, 3)));
      }
    }
  }
  // 三带二
  for (const [r3, g3] of byR) {
    if (g3.length < 3 || r3 < 3 || r3 > 14) continue;
    for (const [r2, g2] of byR) {
      if (r2 === r3 || g2.length < 2 || r2 < 3 || r2 > 14) continue;
      add([...g3.slice(0, 3), ...g2.slice(0, 2)]);
      break;
    }
  }
  return out;
}

// ================================================================
// 首攻职业规则：有鬼打一张 / 无鬼打一夯 / 情况不明对子先行 / 消孤单
// ================================================================
export interface LeadTacticPick {
  cards: GCard[];
  tags: string[];
}

export function chooseProLead(
  hand: GCard[],
  level: number,
  cap: AICapability,
  threat: ThreatSnapshot,
  played: PlayedCounts,
  tribute: GDTributeContext | undefined,
  style: AIPlayStyle,
  fallback: GCard[],
): LeadTacticPick {
  const tags: string[] = [];
  const candidates = generateLeadCandidates(hand, level);
  if (candidates.length === 0) return { cards: fallback, tags };

  // 「鬼」指王 / 变牌 / 级牌这类真正能回收牌权的控制牌（A 不算鬼）
  const controls = hand.filter((c) => c.k !== undefined || isWild(c, level) || c.r === levelRank(level)).length;
  const singles = isolatedLowSingles(hand, level);
  const bombThreat = cap.fullCardCounting ? inferBombThreat(hand, played, level) : null;

  // 1. 进贡后模板（master）：进贡方小牌试探保大牌 / 双贡转主攻 / 抗贡头游顶牌
  if (cap.tributeTemplates && tribute) {
    const mySeatGave = tribute.myGave.length > 0;
    const mySeatReceived = tribute.myReceived.length > 0;
    const nonControl = candidates.filter((cs) => !cs.some((c) => isControlCard(c, level)));
    const pool = nonControl.length > 0 ? nonControl : candidates;
    if (tribute.anti) {
      const top = [...pool].sort((a, b) => {
        const ia = analyzePlay(a, level)!; const ib = analyzePlay(b, level)!;
        return ib.key - ia.key || b.length - a.length;
      })[0];
      pushTactic(tags, '抗贡主动顶牌');
      return { cards: top, tags };
    }
    if (tribute.doubleGong && (mySeatReceived || style === 'aggressive')) {
      const combo = pool.filter((cs) => COMBO_TYPES.includes(analyzePlay(cs, level)!.type))
        .sort((a, b) => b.length - a.length || (analyzePlay(b, level)!.key - analyzePlay(a, level)!.key))[0];
      if (combo) {
        pushTactic(tags, '双贡转主攻');
        return { cards: combo, tags };
      }
    }
    if (mySeatGave) {
      const small = [...pool].sort((a, b) => {
        const ia = analyzePlay(a, level)!; const ib = analyzePlay(b, level)!;
        return ia.key - ib.key || a.length - b.length;
      })[0];
      if (small) {
        pushTactic(tags, '进贡小牌试探');
        return { cards: small, tags };
      }
    }
  }

  // 2. 残局张数表唯一入口在 guandanAI.ts:aiLead，此处不再二次调用，
  //    消除与「情况不明对子先行 / 有鬼打一张」等模板的冲突。

  // 3. 顶牌 / 控下家：对手报牌时出下家最难接的张数与点数
  if (cap.topCard && threat.opponentReported) {
    const oppCount = threat.nextOppCount <= 10 ? threat.nextOppCount : threat.minOppCount;
    const safe = candidates.filter((cs) => {
      const info = analyzePlay(cs, level)!;
      return info.size !== oppCount && !cs.some((c) => isControlCard(c, level));
    });
    if (safe.length > 0) {
      // 顶到其接不了：在安全牌里选点数最大但不浪费王/级牌的牌
      const top = [...safe].sort((a, b) => {
        const ia = analyzePlay(a, level)!; const ib = analyzePlay(b, level)!;
        return ib.key - ia.key || b.length - a.length;
      })[0];
      pushTactic(tags, '顶牌控下家');
      return { cards: top, tags };
    }
  }

  // 4. 有鬼打一张 / 无鬼打一夯（开局与中盘主模板）
  if (cap.topCard) {
    const hasGhost = controls >= 3;
    if (hasGhost) {
      const singlePool = candidates.filter((cs) => cs.length === 1 && !isControlCard(cs[0], level));
      // 消孤单：两个小单张时优先打掉其中最小的，不留两孤张
      const isolated = singles.filter((c) => singlePool.some((cs) => cs[0].id === c.id));
      const pick = isolated.length >= 2 ? [isolated[0]] : singlePool.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level))[0];
      if (pick) {
        if (isolated.length >= 2) pushTactic(tags, '消孤单');
        pushTactic(tags, '有鬼打一张');
        return { cards: pick, tags };
      }
    } else {
      const comboPool = candidates.filter((cs) => COMBO_TYPES.includes(analyzePlay(cs, level)!.type));
      if (comboPool.length > 0) {
        // 无鬼打一夯：出最长、点数较大的整夯，避免小顺被下家一手压回
        const best = [...comboPool].sort((a, b) => {
          const ia = analyzePlay(a, level)!; const ib = analyzePlay(b, level)!;
          return b.length - a.length || ib.key - ia.key;
        })[0];
        pushTactic(tags, '无鬼打一夯');
        return { cards: best, tags };
      }
    }
  }

  // 5. 情况不明对子先行（medium 起，低风险）
  if (cap.basicAvoidance && !threat.opponentReported) {
    const pairs = candidates.filter((cs) => analyzePlay(cs, level)!.type === 'PAIR' && !cs.some((c) => isControlCard(c, level)));
    if (pairs.length > 0) {
      const best = [...pairs].sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level))[0];
      pushTactic(tags, '情况不明对子先行');
      return { cards: best, tags };
    }
  }

  // 6. 断张推炸后的保守修正：仅当已出牌 ≥24 且高威胁点数 ≤3 时，避免首攻大牌型
  //    （derivePlayHistory 只含当前轮 + 进贡牌，若不加 total 门槛会几乎恒触发）
  if (bombThreat && played.total >= 24 && bombThreat.possibleBombRanks.length <= 3) {
    const lowSingles = candidates.filter((cs) => {
      const info = analyzePlay(cs, level)!;
      return info.type === 'SINGLE' && info.key <= 10;
    });
    if (lowSingles.length > 0) {
      pushTactic(tags, '断张避大');
      return { cards: lowSingles.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level))[0], tags };
    }
  }

  return { cards: fallback, tags };
}

// ================================================================
// 跟牌意图：打上家 / 控下家 / 送对家 / 过 / 接队友
// ================================================================
export type FollowIntent = 'top' | 'card' | 'feed' | 'let' | 'save';

export function decideFollowIntent(
  mySeat: number,
  handCount: number,
  threat: ThreatSnapshot,
  prev: PlayInfo,
): { intent: FollowIntent; tag: string } {
  // 队友报牌且我方出牌会挡队友路（下家即队友、队友≤4）→ 让
  const nextAfterMe = (mySeat + 1) % 4;
  const partnerSeat = mySeat ^ 2;
  if (threat.partnerCount <= 4 && nextAfterMe === partnerSeat && threat.minOppCount > 2) {
    return { intent: 'let', tag: '让牌给对家' };
  }
  // 队友报牌（≤6）且对手逼近 → 送对家 / 接回
  if (threat.partnerCount <= 6 && threat.minOppCount <= 10) {
    return { intent: prev.size === threat.partnerCount ? 'feed' : 'card', tag: '接对家' };
  }
  // 残局对手领跑中等单张（9~K，且自己 ≤10 张）→ 有王时用王顶住夺回轮次；
  // 中盘不用王压 9，避免过早消耗控张
  if (handCount <= 10 && prev.type === 'SINGLE' && prev.key >= 8 && prev.key <= 13 && threat.minOppCount <= 15) {
    return { intent: 'top', tag: '顶大不顶小' };
  }
  // 下家对手报牌 → 顶牌控下家
  if (threat.nextOppCount <= 10) {
    return { intent: 'top', tag: '控下家' };
  }
  // 上家对手出大牌 / 长牌型 → 打上家、卡牌
  if (threat.highPressure || prev.type === 'STRAIGHT' || prev.type === 'PAIR_SEQ') {
    return { intent: 'card', tag: '打上家' };
  }
  if (handCount <= 8) return { intent: 'card', tag: '冲刺抢权' };
  return { intent: 'save', tag: '送对家' };
}

/** 送对家：按队友报牌张数挑选同张数的小牌（非王/级牌/变牌） */
export function pickFeedBeat(
  beats: GCard[][],
  partnerCount: number,
  level: number,
): GCard[] | null {
  const exact = beats.filter((cs) => cs.length === partnerCount && !cs.some((c) => isControlCard(c, level)));
  if (exact.length > 0) {
    return [...exact].sort((a, b) => (analyzePlay(a, level)?.key ?? 99) - (analyzePlay(b, level)?.key ?? 99))[0];
  }
  return null;
}

/** 顶牌顶到其接不了：在可压方案中选「不用王/级牌且点数最大」的一手 */
export function pickTopBeat(
  beats: GCard[][],
  level: number,
  played: PlayedCounts,
  fullCounting: boolean,
): GCard[] | null {
  const usable = beats.filter((cs) => {
    const info = analyzePlay(cs, level);
    return info && info.type !== 'BOMB' && info.type !== 'ROCKET' && info.type !== 'STRAIGHT_FLUSH';
  });
  if (usable.length === 0) return null;
  const noControl = usable.filter((cs) => !cs.some((c) => isControlCard(c, level)));
  const pool = noControl.length > 0 ? noControl : usable;
  // 全牌计数：若对手已无 Higher 高张，选最小够用牌即可（省控张）
  if (fullCounting && played.kings[0] >= 2 && played.kings[1] >= 2) {
    return [...pool].sort((a, b) =>
      (analyzePlay(a, level)?.key ?? 99) - (analyzePlay(b, level)?.key ?? 99))[0];
  }
  return [...pool].sort((a, b) =>
    (analyzePlay(b, level)?.key ?? -1) - (analyzePlay(a, level)?.key ?? -1) || a.length - b.length)[0];
}

// ================================================================
// 炸弹节奏：小火在前 / 七炸八不炸 / 封第一顺 / 配牌首选配大牌
// ================================================================
export interface BombBudget {
  total: number;
  /** 保留底炸数量（王炸/同花顺永远优先保留） */
  reserve: number;
  /** 是否允许动用普通炸 */
  allowBomb: boolean;
  /** 是否允许动用同花顺/王炸 */
  allowTopBomb: boolean;
  tag?: string;
}

export function decideBombBudget(
  hand: GCard[],
  level: number,
  threat: ThreatSnapshot,
  cap: AICapability,
  minOppCount: number,
  prevKey = 0,
): BombBudget {
  const bombs = bombCandidatesFull(hand, level);
  const total = bombs.length;
  if (!cap.bombBudget) {
    return { total, reserve: 0, allowBomb: true, allowTopBomb: true };
  }
  // 七炸八不炸：对手剩 8 张且未进入 T03 报牌硬拦时，不主动耗炸；
  // T03 外例外：对手报 8 张且出王（prevKey ≥ 17）时允许最小普通炸拦回，消除唯一漏拦
  if (minOppCount === 8) {
    if (prevKey < 17) {
      return { total, reserve: 1, allowBomb: false, allowTopBomb: false, tag: '七炸八不炸' };
    }
    return { total, reserve: 0, allowBomb: true, allowTopBomb: false };
  }
  // 封第一顺：对手牌仍多但起手长牌型，且我方有 ≥2 炸 → 用最小普通炸抢回轮次
  if (minOppCount >= 12 && total >= 2) {
    return { total, reserve: 1, allowBomb: true, allowTopBomb: false, tag: '封第一顺' };
  }
  // 保留 1 个底炸：仅手牌较多、对手未报牌且尚远时克制，避免中盘错失夺权
  const reserve = threat.opponentReported || minOppCount <= 12 ? 0 : 1;
  return {
    total,
    reserve,
    allowBomb: true,
    allowTopBomb: threat.opponentReported || total >= 3,
    tag: '小火在前',
  };
}

/** 配牌首选配大牌：变牌参与候选时，优先把变牌配进高分牌型 */
export function scoreWildUsage(cards: GCard[], level: number): number {
  const wilds = cards.filter((c) => isWild(c, level));
  if (wilds.length === 0) return 0;
  const info = analyzePlay(cards, level);
  if (!info) return -100;
  return info.key >= 12 ? 2 : 0;
}

// ================================================================
// 收官有限深度搜索（master，末端 ≤10 张，确定性节点预算）
// ================================================================
/**
 * 确定性 beam/DFS：枚举当前合法首攻，判断是否能在 1–2 手内一次脱手，
 * 并惩罚「出完这一手后留给对手同张数机会」。
 * 节点上限固定（候选 ≤12 × 深度 ≤3），不读时钟 / 随机数，保证同 ctx 同输出。
 */
export function searchEndgameLead(
  hand: GCard[],
  level: number,
  threat: ThreatSnapshot,
): { cards: GCard[]; tag: string } | null {
  if (hand.length > 10 || hand.length === 0) return null;
  const whole = analyzePlay(hand, level);
  if (whole) return { cards: hand, tag: '一手收官' };
  const candidates = generateLeadCandidates(hand, level)
    .sort((a, b) => b.length - a.length)
    .slice(0, 12);
  let best: { cards: GCard[]; score: number } | null = null;
  for (const first of candidates) {
    const rest = hand.filter((c) => !first.some((f) => f.id === c.id));
    if (rest.length === 0) return { cards: first, tag: '一手收官' };
    let score = -rest.length * 2;
    if (analyzePlay(rest, level)) score += 14; // 第二手可直接脱手
    if (rest.length <= 3 && countControlCards(rest, level) >= 1) score += 5;
    if (first.length === threat.nextOppCount && threat.nextOppCount <= 10) score -= 8;
    if (!best || score > best.score) best = { cards: first, score };
  }
  return best && best.score >= 10 ? { cards: best.cards, tag: '收官搜索' } : null;
}

/** 跟牌出口的确定性合法性复验（与 aiDecide C7 同口径） */
export function isLegalBeat(cards: GCard[], prev: PlayInfo, level: number): boolean {
  const info = analyzePlay(cards, level);
  return !!info && canBeat(prev, info);
}
