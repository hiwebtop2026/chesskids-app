/**
 * 掼蛋 AI 对家引擎（联机模式专用）
 *
 * 功能：
 * - 自动出牌（自由出牌 / 跟牌 / 出牌 / 不出）
 * - 团队配合策略：队友头游后全力送牌、不压队友
 * - 角色分工：主攻型（冲头游）/ 辅助型（送队友）/ 防守型（压对手）
 * - 动态角色切换：根据手牌强度和队友状态实时调整
 * - 炸弹决策：精准把握炸与不炸的时机
 *
 * 使用场景：联机房间人数不足时，用 AI 补位，实现 1 人 + 3 AI / 2 人 + 2 AI / 3 人 + 1 AI
 */

import {
  type GCard, type PlayInfo,
  cardVal, isWild, levelRank, groupByR, groupHand,
  analyzePlay, canBeat, bombCandidates, bombCandidatesFull, allBeats,
} from './guandan/core.ts';
import {
  type AICapability, type AIPlayStyle, type GDPlayRecord, type GDTributeContext,
  type PlayedCounts, type ThreatSnapshot, type FollowIntent,
  NO_CAPABILITY, getAICapability, assessThreat, countPlayedCards,
  scoreEndgameTable, generateLeadCandidates, chooseProLead,
  decideFollowIntent, pickFeedBeat, pickTopBeat,
  decideBombBudget, scoreWildUsage, searchEndgameLead, pushTactic,
} from './guandan/tactics.ts';

export {
  type AICapability, type AIPlayStyle, type GDPlayRecord, type GDTributeContext,
  type PlayedCounts, type ThreatSnapshot, getAICapability,
} from './guandan/tactics.ts';

/** 职业战术运行上下文：仅 aiDecide 内部构造；proTactics 未启用时为 undefined，走完全等价 legacy 路径 */
interface ProContext {
  cap: AICapability;
  tags: string[];
  threat: ThreatSnapshot;
  played: PlayedCounts;
  tribute?: GDTributeContext;
  style: AIPlayStyle;
  mySeat: number;
  handCounts: number[];
  finished: number[];
  roundPass: number[];
}

/** AI 侧炸弹候选：真实对局统一用完整牌组（修复 5/6 炸 4 张截断），legacy 路径保旧黄金 */
function aiBombCandidates(hand: GCard[], level: number, pro: boolean) {
  return pro ? bombCandidatesFull(hand, level) : bombCandidates(hand, level);
}

// ================================================================
// 炸弹候选比牌口径
// ================================================================
/**
 * 用「候选真实牌张」的牌型去比牌，而不是用 bombCandidates 的元数据拼装 PlayInfo。
 *
 * 根因（Playtest 实采 17 例「压不过上家」）：core.bombCandidates 返回的
 *   { cards: g.slice(0, 4), n: g.length, key, kind }
 * 中 n 是「同点数整组张数」（供提示循环按整组展示），但 cards 只取前 4 张。
 * 旧实现在 decideBomb / aiFollow 里合成 { type:'BOMB', size: b.n, key: b.key }，
 * 于是 5/6 张同点数组会「以 5/6 炸的名义」通过 canBeat，最终却只返回 4 张牌，
 * 被 analyzePlay 识别为 4 炸、canBeat 为假（如 4 张 8「压」4 张 K）。
 * 同花顺(kind=1)/王炸(kind=2) 候选同理被错误标成 BOMB。
 * 统一改用 analyzePlay(cards) —— 与 C7 合法性复验、gdApplyTurn 消费侧完全同口径。
 */
function bombBeatInfo(cards: GCard[], level: number, prev: PlayInfo): PlayInfo | null {
  const info = analyzePlay(cards, level);
  return info && canBeat(prev, info) ? info : null;
}

// ================================================================
// 智能跟牌工具：避免浪费关键牌 / 拆散牌型
// ================================================================
/** 关键牌：大小王、变牌（红桃级牌）、级牌 */
function isKeyCard(c: GCard, level: number): boolean {
  return c.k !== undefined || isWild(c, level) || c.r === levelRank(level);
}

/**
 * 智能选择跟牌：在所有可压方案中综合实战取舍
 * - pressure=true（冲刺/拦截）：直接用最小能压（速度优先，不纠结）
 * - 普通局面：优先"不拆对/三、不含关键牌"的方案；再退而求其次"不含王/变牌"；最后最小
 * 炸弹/同花顺/王炸不在本函数范围（由 decideBomb 单独决策）
 */
function pickSmartBeat(
  hand: GCard[],
  prev: PlayInfo,
  level: number,
  pressure: boolean,
  avoidSize = 0, // 下家报牌张数：压制时避免出同张数牌型（防止直接送下家过）
  proCtx?: ProContext,
  intent?: FollowIntent,
): GCard[] | null {
  const beats = allBeats(hand, prev, level);
  if (beats.length === 0) return null;
  const sameType = beats.filter((cards) => {
    const info = analyzePlay(cards, level);
    return info && info.type !== 'BOMB' && info.type !== 'ROCKET' && info.type !== 'STRAIGHT_FLUSH';
  });
  if (sameType.length === 0) return null; // 只有炸弹能压 → 交给炸弹决策

  // ===== 职业战术：意图化跟牌（仅 proTactics 且 capability 允许） =====
  if (proCtx && proCtx.cap.topCard && intent) {
    if (intent === 'let') {
      pushTactic(proCtx.tags, '让牌给对家');
      return null;
    }
    if (intent === 'feed') {
      const feed = pickFeedBeat(sameType, proCtx.threat.partnerCount, level);
      if (feed) {
        pushTactic(proCtx.tags, '送对家');
        return feed;
      }
    }
    if (intent === 'top') {
      // 顶大不顶小：残局（≤10 张）对手中等单张领跑时，手握王直接用小王/大王顶死；
      // 中盘不提前消耗王压 9~K
      if (hand.length <= 10 && prev.type === 'SINGLE' && prev.key >= 8 && prev.key <= 13) {
        const joker = sameType.filter((cs) => cs.length === 1 && cs[0].k !== undefined)
          .sort((a, b) => (a[0].k ?? 9) - (b[0].k ?? 9))[0]; // 小王(k=1)优先于大王(k=0)
        if (joker) {
          pushTactic(proCtx.tags, '顶大不顶小');
          return joker;
        }
      }
      const top = pickTopBeat(sameType, level, proCtx.played, false);
      if (top) {
        pushTactic(proCtx.tags, '顶牌控下家');
        return top;
      }
    }
    if (intent === 'card' && prev.type === 'SINGLE' && proCtx.threat.nextOppCount <= 10) {
      const top = pickTopBeat(sameType, level, proCtx.played, proCtx.cap.fullCardCounting);
      if (top) {
        pushTactic(proCtx.tags, '打上家');
        return top;
      }
    }
  }
  if (pressure) {
    // 下家报 1 张（即将脱手）且我压单张 → 用最大单张压死，绝不给下家接牌机会（职业打法）
    if (avoidSize === 1 && prev.type === 'SINGLE') {
      let maxSingle: GCard[] | null = null;
      let maxKey = -1;
      for (const cards of sameType) {
        const info = analyzePlay(cards, level);
        if (info && info.type === 'SINGLE' && info.key > maxKey) { maxKey = info.key; maxSingle = cards; }
      }
      if (maxSingle) return maxSingle;
    }
    // 下家报牌：优先非"同张数"牌型压制（炸弹除外），无替代再退回最小
    if (avoidSize > 0) {
      const alt = sameType.find((cards) => {
        const info = analyzePlay(cards, level);
        return info && info.size !== avoidSize;
      });
      if (alt) return alt;
    }
    return sameType[0]; // 冲刺/拦截：最小能压直接出
  }

  const byR = groupByR(hand);
  // 第一优先：完整牌型（对子/三张/顺子等）且不含关键牌
  for (const cards of sameType) {
    if (cards.some((c) => isKeyCard(c, level))) continue;
    const info = analyzePlay(cards, level);
    if (!info) continue;
    if (info.type === 'PAIR' || info.type === 'TRIPLE') return cards; // 完整对/三
    if (info.type === 'SINGLE' && byR.get(cards[0].r)!.length === 1) return cards; // 不拆对的单张
    // 顺子/连对/三带二/钢板：完整牌型直接出
    if (info.type === 'STRAIGHT' || info.type === 'PAIR_SEQ' || info.type === 'PLANE' || info.type === 'TRIPLE_PAIR') return cards;
  }
  // 第二优先：不含王/变牌（可含级牌）
  for (const cards of sameType) {
    if (!cards.some((c) => c.k !== undefined || isWild(c, level))) return cards;
  }
  // 兜底：最小
  return sameType[0];
}

// ================================================================
// 难度配置
// ================================================================
export type GDAIDifficulty = 'easy' | 'medium' | 'hard' | 'master';

export interface GDAIConfig {
  difficulty: GDAIDifficulty;
  /** 思考延迟（毫秒），模拟真人思考 */
  thinkDelay: number;
}

const DIFFICULTY_CONFIG: Record<GDAIDifficulty, {
  thinkDelay: number;
  bombWeight: number; rocketWeight: number; straightFlushWeight: number;
  kingWeight: number; bigCardWeight: number; straightWeight: number;
  singlePenalty: number; wildValue: number;
  aggressiveThreshold: number; supportThreshold: number;
  mustBombThreshold: number; partnerSaveThreshold: number;
  /** 失误概率（0-1），简单难度有概率乱出 */
  mistakeChance: number;
}> = {
  easy: {
    thinkDelay: 1200,
    bombWeight: 8, rocketWeight: 25, straightFlushWeight: 18,
    kingWeight: 4, bigCardWeight: 1.5, straightWeight: 2,
    singlePenalty: 1, wildValue: 4,
    aggressiveThreshold: 75, supportThreshold: 25,
    mustBombThreshold: 3, partnerSaveThreshold: 3,
    mistakeChance: 0.25,
  },
  medium: {
    thinkDelay: 900,
    bombWeight: 10, rocketWeight: 30, straightFlushWeight: 22,
    kingWeight: 5, bigCardWeight: 2, straightWeight: 3,
    singlePenalty: 2, wildValue: 6,
    aggressiveThreshold: 65, supportThreshold: 35,
    mustBombThreshold: 5, partnerSaveThreshold: 5,
    mistakeChance: 0.08,
  },
  hard: {
    thinkDelay: 700,
    bombWeight: 12, rocketWeight: 35, straightFlushWeight: 26,
    kingWeight: 6, bigCardWeight: 2.5, straightWeight: 4,
    singlePenalty: 2.5, wildValue: 7,
    aggressiveThreshold: 58, supportThreshold: 40,
    mustBombThreshold: 7, partnerSaveThreshold: 7,
    mistakeChance: 0.02,
  },
  master: {
    thinkDelay: 500,
    bombWeight: 14, rocketWeight: 40, straightFlushWeight: 30,
    kingWeight: 7, bigCardWeight: 3, straightWeight: 5,
    singlePenalty: 3, wildValue: 8,
    aggressiveThreshold: 52, supportThreshold: 45,
    mustBombThreshold: 9, partnerSaveThreshold: 8,
    mistakeChance: 0,
  },
};

export function getAIConfig(difficulty: GDAIDifficulty): GDAIConfig & typeof DIFFICULTY_CONFIG.easy {
  return { ...DIFFICULTY_CONFIG[difficulty], difficulty };
}

// ================================================================
// 手牌强度评估
// ================================================================
export function evaluateHandStrength(
  hand: GCard[],
  level: number,
  config: ReturnType<typeof getAIConfig>,
): number {
  let score = 0;

  // 1. 炸弹数量与质量
  const bombs = bombCandidates(hand, level);
  for (const b of bombs) {
    if (b.kind === 2) score += config.rocketWeight;
    else if (b.kind === 1) score += config.straightFlushWeight;
    else score += config.bombWeight + (b.n - 4) * 5;
  }

  // 2. 大牌数量
  const kings = hand.filter(c => c.k !== undefined).length;
  score += kings * config.kingWeight;

  const groups = groupByR(hand);
  const lr = levelRank(level);
  for (const [r, g] of groups) {
    if (r === 20 || r === 19) continue;
    const v = r === lr ? 16 : r === 15 ? 2 : r;
    if (v >= 13) score += g.length * config.bigCardWeight;
    else if (v >= 11) score += g.length * (config.bigCardWeight / 2);
  }

  // 3. 牌型完整度
  let straightCount = 0;
  const ranks = [...new Set(hand.filter(c => c.k === undefined).map(c => c.r))]
    .filter(r => r >= 3 && r <= 14).sort((a, b) => a - b);
  let runLen = 1;
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i] === ranks[i - 1] + 1) { runLen++; if (runLen >= 5) straightCount++; }
    else runLen = 1;
  }
  score += straightCount * config.straightWeight;

  // 4. 单张数量惩罚
  let singleCount = 0;
  for (const g of groups.values()) {
    if (g.length === 1 && g[0].k === undefined) singleCount++;
  }
  score -= singleCount * config.singlePenalty;

  // 5. 变牌加分
  const wilds = hand.filter(c => isWild(c, level)).length;
  score += wilds * config.wildValue;

  return Math.max(0, Math.min(100, Math.round(score)));
}

// ================================================================
// 角色判断
// ================================================================
export type AIRole = 'aggressive' | 'normal' | 'support';

export function determineAIRole(
  handStrength: number,
  mySeat: number,
  partnerHandCount: number,
  _opponentHandCounts: number[],
  config: ReturnType<typeof getAIConfig>,
  headSeat: number,
): AIRole {
  const partnerSeat = mySeat ^ 2;

  // 队友已经头游 → 转为全力主攻（冲二游）
  if (headSeat === partnerSeat) return 'aggressive';

  // 自己已经快出完了 → 主攻
  if (partnerHandCount <= 5 && handStrength >= 40) return 'aggressive';

  // 队友牌很少（快出完了）→ 辅助送牌
  if (partnerHandCount <= 8) return 'support';

  // 根据手牌强度决定
  if (handStrength >= config.aggressiveThreshold) return 'aggressive';
  if (handStrength <= config.supportThreshold) return 'support';
  return 'normal';
}

// ================================================================
// 自由出牌（首攻）策略
// ================================================================
function aiLead(
  hand: GCard[],
  level: number,
  role: AIRole,
  _partnerHandCount: number,
  partnerHeadStart: boolean, // 队友是否头游（已出完）
  nextOppCount: number = 27, // 下家（左手边对手）手牌数：报牌后用于防守避让
  proCtx?: ProContext,
): GCard[] {
  // 一手能走完永远优先（各档统一，且早于残局张数表 / 进贡模板）
  const whole = analyzePlay(hand, level);
  if (whole) {
    if (proCtx) pushTactic(proCtx.tags, '一手收官');
    return hand;
  }
  const avoidLen = nextOppCount >= 1 && nextOppCount <= 10 ? nextOppCount : 0;
  const pickAvoiding = (pairsIn: GCard[][], triplesIn: GCard[][], singlesIn: GCard[]): GCard[] | null => {
    if (avoidLen === 0) return null;
    if (avoidLen === 1 && singlesIn.length > 0 && (pairsIn.length > 0 || triplesIn.length > 0)) {
      return pairsIn.length > 0 ? pairsIn[0] : triplesIn[0];
    }
    if (avoidLen === 2 && pairsIn.length > 0 && (singlesIn.length > 0 || triplesIn.length > 0)) {
      return singlesIn.length > 0 ? [singlesIn[0]] : triplesIn[0];
    }
    if (avoidLen === 3 && triplesIn.length > 0 && (singlesIn.length > 0 || pairsIn.length > 0)) {
      return singlesIn.length > 0 ? [singlesIn[0]] : pairsIn[0];
    }
    return null;
  };

  // ===== 职业战术首攻（仅 proTactics 且 capability 允许；P0 报牌必拦在跟牌侧不受影响） =====
  if (proCtx) {
    // medium 下家报 1/2/3 张时切牌型避让生效（早于残局张数表，避免被模板覆盖）
    if (proCtx.cap.basicAvoidance && !proCtx.cap.topCard && avoidLen >= 1 && avoidLen <= 3) {
      const byRankEarly = groupByR(hand);
      const pairsE: GCard[][] = [];
      const triplesE: GCard[][] = [];
      const singlesE: GCard[] = [];
      for (const g of byRankEarly.values()) {
        if (!g.every((c) => c.k === undefined) || isWild(g[0], level)) continue;
        if (g.length >= 3) triplesE.push(g.slice(0, 3));
        if (g.length >= 2) pairsE.push(g.slice(0, 2));
        if (g.length === 1) singlesE.push(g[0]);
      }
      pairsE.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
      triplesE.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
      singlesE.sort((a, b) => cardVal(a, level) - cardVal(b, level));
      const avoiding = pickAvoiding(pairsE, triplesE, singlesE);
      if (avoiding) return avoiding;
    }
    const partnerSeat = proCtx.mySeat ^ 2;
    const partnerAlive = partnerSeat >= 0
      && !proCtx.finished.includes(partnerSeat)
      && !proCtx.roundPass.includes(partnerSeat);
    const singles = [...hand].filter((c) => c.k === undefined)
      .sort((a, b) => cardVal(a, level) - cardVal(b, level));

    // 送对家：队友报牌只剩 1–3 张时出最小单张送其接回，不抢权、不浪费炸弹
    if (proCtx.cap.topCard && partnerAlive && proCtx.threat.partnerCount <= 3 && singles.length > 0) {
      const small = singles.find((c) => cardVal(c, level) <= 6) ?? singles[0];
      pushTactic(proCtx.tags, '送对家');
      return [small];
    }
    // 防双下：对手两人合计 ≤8 张时先出大单张控轮次，不送对子/炸弹
    const oppSeats = partnerSeat >= 0 ? [(partnerSeat + 1) % 4, (partnerSeat + 3) % 4] : [1, 3];
    const oppSum = oppSeats.reduce((s, seat) => s + (proCtx.handCounts[seat] ?? 27), 0);
    if (proCtx.cap.topCard && oppSum <= 8 && singles.length > 0) {
      const top = [...singles].sort((a, b) => cardVal(b, level) - cardVal(a, level))[0];
      if (cardVal(top, level) >= 16) {
        pushTactic(proCtx.tags, '防双下顶单');
        return [top];
      }
    }
    // 进贡后 / 手握红桃级牌变牌：仅临近脱手（≤10 张）时单出变牌（级牌单 key=16）控场；
    // 中盘 ≥11 张不提前消耗逢人配，避免胜率拖累
    if (proCtx.cap.tributeTemplates && hand.length >= 8 && hand.length <= 10) {
      const wild = hand.find((c) => isWild(c, level));
      if (wild) {
        pushTactic(proCtx.tags, proCtx.tribute ? '进贡变牌控场' : '变牌控场');
        return [wild];
      }
    }
    // 收口校准：残局模板仅在「己方接近脱手（≤8）」或「对手报牌且己方 ≤10」时启用，
    // 避免中盘过拟合触发；全部口诀标签与能力位保持不变
    const endgameWindow = hand.length <= 8 || (proCtx.threat.opponentReported && hand.length <= 10);
    // master 收官有限深度搜索（确定性节点预算）
    if (proCtx.cap.endgameSearch && endgameWindow) {
      const found = searchEndgameLead(hand, level, proCtx.threat);
      if (found) {
        pushTactic(proCtx.tags, found.tag);
        return found.cards;
      }
    }
    // 残局张数表：逢五出对 / 逢六出三 / 七八出夯 / 九一十二（避开下家报牌张数）
    if (proCtx.cap.endgameTable && endgameWindow) {
      const table = scoreEndgameTable(generateLeadCandidates(hand, level), hand.length, level, proCtx.cap);
      const avoidNext = nextOppCount >= 2 && nextOppCount <= 4;
      if (table && !(avoidNext && table.cards.length === nextOppCount)) {
        pushTactic(proCtx.tags, table.tag);
        if (nextOppCount >= 1 && nextOppCount <= 10 && table.cards.length !== nextOppCount) {
          pushTactic(proCtx.tags, '炸后避下家张数');
        }
        return table.cards;
      }
      if (avoidNext && singles.length > 0) {
        pushTactic(proCtx.tags, '卡牌避张数');
        return [singles[0]];
      }
    }
    // 进贡后先手模板（master）
    if (proCtx.cap.tributeTemplates && proCtx.tribute) {
      const pick = chooseProLead(hand, level, { ...proCtx.cap, endgameTable: false, topCard: false },
        proCtx.threat, proCtx.played, proCtx.tribute, proCtx.style, []);
      if (pick.cards.length > 0) {
        for (const t of pick.tags) pushTactic(proCtx.tags, t);
        return pick.cards;
      }
    }
  }
  const groups = groupHand(hand, level);
  const byRank = groupByR(hand);
  // 职业首攻模板（有鬼打一张 / 无鬼打一夯 / 消孤单 / 情况不明对子先行）
  // 中盘（>10 张）职业首攻模板收窄至「对手报牌 / 进贡上下文」，
  // 保留全部口诀标签但避免中盘过拟合出最小单/整夯送分
  if (proCtx && (proCtx.cap.topCard || proCtx.cap.basicAvoidance)
      && hand.length > 10 && hand.length <= 12 && proCtx.threat.opponentReported
      && proCtx.cap.endgameSearch) {
    const smallest = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level))[0];
    if (smallest) {
      const pick = chooseProLead(hand, level, proCtx.cap, proCtx.threat, proCtx.played,
        proCtx.tribute, proCtx.style, [smallest]);
      for (const t of pick.tags) pushTactic(proCtx.tags, t);
      return pick.cards;
    }
  }

  // 【下家防守】下家报牌（≤10 张）→ 避免出"下家剩余张数"的牌型（防止下家一次脱手过）

  // 【冲刺】自己快出完（≤5 张）：能整组脱手就整组（炸弹/王炸/同花顺/顺子/三张/对子），绝不拆炸弹
  if (hand.length <= 5) {
    // 1. 整手本身是合法牌型 → 一次脱手
    const whole = analyzePlay(hand, level);
    if (whole) return hand;
    // 2. 炸弹占绝大多数（剩 ≤1 张散牌）→ 整组出，不拆炸弹
    const bombs = bombCandidates(hand, level);
    if (bombs.length > 0) {
      const big = [...bombs].sort((a, b) => b.n - a.n || b.key - a.key)[0];
      if (hand.length - big.n <= 1) return big.cards;
    }
    // 3. 组合牌型（顺子/连对/钢板/三带）出最大——同花顺除外（保留用于跟牌压制/关键时刻，绝不先出）
    const combos = groups.filter(g =>
      !g.label.includes('同花顺') &&
      (g.label.includes('顺') || g.label.includes('连对') ||
      g.label.includes('钢板') || g.label.includes('三带'))
    );
    if (combos.length > 0) {
      combos.sort((a, b) => cardVal(b.cards[0], level) - cardVal(a.cards[0], level));
      return combos[0].cards; // 出最大组合，一次脱手概率高
    }
    // 4. 有对子优先出最小对子（保留散牌更灵活）
    // 王不主动成对：同小王/同大王本就是合法对子（key=17/18），但保留王作单张或
    // 冲王炸更有价值；与下文 support / 普通型的对子构造一致，排除王、允许变牌。
    // 历史上这里曾因 analyzePlay 拒绝王对而产出非法首攻（Playtest 实采 85 例）。
    const sorted = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level));
    const pairsNow: GCard[][] = [];
    for (const g of byRank.values()) {
      if (g.length >= 2 && g.every((c) => c.k === undefined)) pairsNow.push(g.slice(0, 2));
    }
    pairsNow.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
    if (pairsNow.length > 0) return pairsNow[0];
    // 5. 出最小单张
    return [sorted[0]];
  }

  // 队友已头游，自己冲刺：优先出整组牌型，尽快跑（同花顺除外——保留用于跟牌压制，首攻不出）
  if (partnerHeadStart) {
    let comboGroups = groups.filter(g =>
      !g.label.includes('同花顺') &&
      (g.label.includes('顺') || g.label.includes('连对') ||
      g.label.includes('钢板') || g.label.includes('三带'))
    );
    // 下家报牌：避开下家张数组合，防一次脱手
    if (avoidLen > 0) {
      const safe = comboGroups.filter(g => g.cards.length !== avoidLen);
      if (safe.length > 0) comboGroups = safe;
    }
    if (comboGroups.length > 0) {
      // 职业口径：队友头游后自己冲刺，出「最长 / 最不易被压」组合，保留回手控张
      comboGroups.sort(proCtx
        ? (a, b) => b.cards.length - a.cards.length || cardVal(b.cards[0], level) - cardVal(a.cards[0], level)
        : (a, b) => cardVal(a.cards[0], level) - cardVal(b.cards[0], level));
      if (proCtx) pushTactic(proCtx.tags, '长套冲二游');
      return comboGroups[0].cards;
    }
  }

  // 辅助型：出最小的牌送队友（下家报 1 张时改出对/三，不送单给下家）
  if (role === 'support') {
    // 优先出单张（队友大概率要单张）
    const singles: GCard[] = [];
    for (const g of byRank.values()) {
      if (g.length === 1 && g[0].k === undefined && !isWild(g[0], level)) {
        singles.push(g[0]);
      }
    }
    singles.sort((a, b) => cardVal(a, level) - cardVal(b, level));
    if (avoidLen === 1 && singles.length > 0) {
      const pairsS: GCard[][] = [];
      for (const g of byRank.values()) {
        if (g.length >= 2 && g.every(c => c.k === undefined) && !isWild(g[0], level)) pairsS.push(g.slice(0, 2));
      }
      pairsS.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
      if (pairsS.length > 0) return pairsS[0];
    }
    if (singles.length > 0) return [singles[0]];

    // 没单张出最小对子
    const pairs: GCard[][] = [];
    for (const g of byRank.values()) {
      if (g.length >= 2 && g.every(c => c.k === undefined) && !isWild(g[0], level)) {
        pairs.push(g.slice(0, 2));
      }
    }
    pairs.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
    if (pairs.length > 0) return pairs[0];
  }

  // 主攻型：出最大的组合牌（同花顺除外——保留用于跟牌压制，首攻不出）
  if (role === 'aggressive') {
    let comboGroups = groups.filter(g =>
      !g.label.includes('同花顺') &&
      (g.label.includes('顺') || g.label.includes('连对') ||
      g.label.includes('钢板') || g.label.includes('三带'))
    );
    // 下家报牌：避开下家张数组合
    if (avoidLen > 0) {
      const safe = comboGroups.filter(g => g.cards.length !== avoidLen);
      if (safe.length > 0) comboGroups = safe;
    }
    if (comboGroups.length > 0) {
      // 职业口径：主攻出「最长 / 最不易被压」组合，留有回手控张（冲刺分支仍出最大）
      comboGroups.sort(proCtx
        ? (a, b) => b.cards.length - a.cards.length || cardVal(b.cards[0], level) - cardVal(a.cards[0], level)
        : (a, b) => cardVal(a.cards[0], level) - cardVal(b.cards[0], level));
      if (proCtx) pushTactic(proCtx.tags, '长套主攻');
      return comboGroups[0].cards;
    }
  }

  // 普通型：根据牌型数量决定
  const pairs: GCard[][] = [];
  const triples: GCard[][] = [];
  const singles: GCard[] = [];
  for (const g of byRank.values()) {
    if (g.length >= 3 && g.every(c => c.k === undefined) && !isWild(g[0], level)) {
      triples.push(g.slice(0, 3));
    }
    if (g.length >= 2 && g.every(c => c.k === undefined) && !isWild(g[0], level)) {
      pairs.push(g.slice(0, 2));
    }
    if (g.length === 1 && g[0].k === undefined && !isWild(g[0], level)) {
      singles.push(g[0]);
    }
  }
  pairs.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
  triples.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
  singles.sort((a, b) => cardVal(a, level) - cardVal(b, level));

  // 【下家防守】下家报 1/2/3 张 → 优先换牌型，不给下家创造一次脱手机会
  const avoiding = pickAvoiding(pairs, triples, singles);
  if (avoiding) return avoiding;

  if (singles.length >= pairs.length && singles.length > 0) return [singles[0]];
  if (pairs.length > 0) return pairs[0];
  if (singles.length > 0) return [singles[0]];

  // 只剩变牌/王，出最小的
  const remaining = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level));
  return [remaining[0]];
}

// ================================================================
// 报牌必拦（对手报牌且领跑时的炸弹拦截）
// ================================================================
/**
 * 【实战·报牌必拦】任一对手报牌（剩余 ≤10 张）且当前由对手领跑（出牌者是对手）时，
 * 若其出的不是「小王/大王/王炸」这类已消耗顶级牌的压轴牌（prev.key ≤ 16），
 * 我方只要有能压的炸弹就必须立即夺回出牌权，绝不能留炸等到对手头游之后。
 * 注意：报牌对手未必是「最后一手」的出牌者（另一对手可能刚压过他），故按两名对手
 * 的剩余牌数判定威胁，而不是只看 lastPlayBy。
 *
 * 该判定必须在 aiFollow 的 pickSmartBeat 之前执行：否则普通单牌/顺子会先被选中
 * 并直接返回，decideBomb 根本不会被调用，炸弹仍攥在手里放对手跑出头游。
 * 优先级高于 support 保留炸弹、炸弹数量门槛、上家方向限制与档位 mustBombThreshold。
 */
function reportedBombBeat(
  hand: GCard[],
  prev: PlayInfo,
  level: number,
  mySeat: number,
  lastPlayBy: number,
  handCounts: number[],
  pro: boolean,
  proCtx?: ProContext,
): GCard[] | null {
  const partnerSeat = mySeat ^ 2;
  if (lastPlayBy === mySeat || lastPlayBy === partnerSeat) return null;
  if (prev.key > 16) return null;
  const oppSeats = [(mySeat + 1) % 4, (mySeat + 3) % 4];
  const reported = oppSeats.some((s) => handCounts[s] >= 1 && handCounts[s] <= 10);
  if (!reported) return null;
  const bombs = aiBombCandidates(hand, level, pro);
  // 小火在前：完整牌组 ascending 已按 4 炸 → 5/6 炸 → 同花顺 → 王炸排序
  for (const b of bombs) {
    if (bombBeatInfo(b.cards, level, prev)) {
      if (proCtx) pushTactic(proCtx.tags, '报牌必拦');
      return b.cards;
    }
  }
  return null;
}

// ================================================================
// 炸弹决策
// ================================================================
function decideBomb(
  hand: GCard[],
  prev: PlayInfo,
  level: number,
  mySeat: number,
  lastPlayBy: number,
  handCounts: number[],
  role: AIRole,
  config: ReturnType<typeof getAIConfig>,
  headSeat: number,
  pro: boolean,
  proCtx?: ProContext,
): GCard[] | null {
  const bombs = aiBombCandidates(hand, level, pro);
  if (bombs.length === 0) return null;

  const isMyTeamLast = (lastPlayBy === (mySeat ^ 2));
  const partnerSeat = mySeat ^ 2;

  // 队友刚出的牌 → 绝对不炸队友（P0 T00）
  if (isMyTeamLast) return null;

  // 对手座位（两个）
  const opp1Seat = (mySeat + 1) % 4;
  const opp2Seat = (mySeat + 3) % 4;
  const opp1Count = handCounts[opp1Seat];
  const opp2Count = handCounts[opp2Seat];
  const minOppCount = Math.min(opp1Count, opp2Count);
  const partnerCount = handCounts[partnerSeat];

  // ===== 职业炸弹节奏（仅 proTactics 且 capability.bombBudget；P0 T03 已在 aiFollow 前置） =====
  // 对手出大王/王炸压轴且未到档位必炸阈值时，沿用既有稳健口径不硬炸
  const preserveAgainstTopKing = prev.key >= 18 && minOppCount > config.mustBombThreshold;
  if (proCtx && proCtx.cap.bombBudget && !preserveAgainstTopKing) {
    const budget = decideBombBudget(hand, level, proCtx.threat, proCtx.cap, minOppCount, prev.key);
    if (!budget.allowBomb) {
      if (budget.tag) pushTactic(proCtx.tags, budget.tag);
      return null;
    }
    // 保留底炸 / 王炸：手牌几乎全是炸弹时必须用炸，否则对手未报牌且仅剩 1 个炸时保留
    const bombOnly = hand.length <= bombs[0].n + 1;
    if (!bombOnly && bombs.length <= budget.reserve && !proCtx.threat.opponentReported && minOppCount > 5) {
      pushTactic(proCtx.tags, '保留底炸');
      return null;
    }
    const usable = bombs.filter((b) => {
      if (!bombBeatInfo(b.cards, level, prev)) return false;
      if (!bombOnly && !budget.allowTopBomb && (b.kind === 1 || b.kind === 2)) return false;
      return true;
    });
    if (usable.length > 0) {
      // 小火在前：最小够用炸；同价时配牌首选配大牌
      const best = [...usable].sort((a, b) =>
        a.n - b.n || a.kind - b.kind || a.key - b.key ||
        scoreWildUsage(b.cards, level) - scoreWildUsage(a.cards, level))[0];
      if (budget.tag) pushTactic(proCtx.tags, budget.tag);
      if (best.kind === 0) pushTactic(proCtx.tags, '小火在前');
      return best.cards;
    }
    return null;
  }

  // 【实战·炸弹多早炸】炸弹 ≥3 且对手牌不多（≤15）→ 主动用炸弹抢出牌权
  if (bombs.length >= 3 && minOppCount <= 15) {
    for (const b of bombs) {
      if (bombBeatInfo(b.cards, level, prev) && b.kind === 0 && b.n <= 5) return b.cards;
    }
  }

  // 【实战·长牌型压制】对手自由出的顺子/连对/钢板/同花顺且对手牌还多（≥12）→ 用炸弹拿回轮次
  if (
    (prev.type === 'STRAIGHT' || prev.type === 'PAIR_SEQ' || prev.type === 'PLANE' ||
      prev.type === 'TRIPLE_PAIR' || prev.type === 'STRAIGHT_FLUSH') &&
    minOppCount >= 12 && bombs.length >= 2
  ) {
    for (const b of bombs) {
      if (bombBeatInfo(b.cards, level, prev) && b.kind === 0 && b.n <= 5) return b.cards;
    }
  }

  // 【实战·炸最后大王】对手出单张级牌/大王（≥16）且对手牌不多（≤8）→ 炸掉夺回单牌控制权
  if (prev.type === 'SINGLE' && prev.key >= 16 && minOppCount <= 8) {
    for (const b of bombs) {
      if (bombBeatInfo(b.cards, level, prev)) return b.cards;
    }
  }

  // 队友已头游 → 自己要冲，少用炸弹（除非必要）
  if (headSeat === partnerSeat) {
    if (minOppCount <= 3 && prev.type !== 'BOMB' && prev.type !== 'ROCKET') {
      for (const b of bombs) {
        if (bombBeatInfo(b.cards, level, prev) && b.kind === 0 && b.n <= 5) return b.cards;
      }
    }
    return null;
  }

  // 对手剩牌极少（≤ 必须炸阈值）→ 必须炸
  if (minOppCount <= config.mustBombThreshold) {
    for (const b of bombs) {
      if (bombBeatInfo(b.cards, level, prev)) return b.cards;
    }
  }

  // 上家（对手）剩牌不多且出较大牌 → 考虑炸
  const upperOppSeat = (mySeat + 3) % 4; // 上家是左手边
  const upperOppCount = handCounts[upperOppSeat];
  if (upperOppSeat === lastPlayBy && upperOppCount <= config.mustBombThreshold + 3) {
    for (const b of bombs) {
      if (bombBeatInfo(b.cards, level, prev) && b.kind === 0 && b.n <= 5) return b.cards;
    }
  }

  // 辅助型：队友牌少的时候不浪费炸弹，让队友冲
  if (role === 'support' && partnerCount <= config.partnerSaveThreshold + 3) {
    return null;
  }

  // 主攻型：手牌好的时候可以用炸弹抢出牌权
  if (role === 'aggressive' && hand.length <= 15) {
    for (const b of bombs) {
      if (bombBeatInfo(b.cards, level, prev) && b.kind === 0 && b.n <= 4) return b.cards;
    }
  }

  // 对手牌很多 → 不炸
  if (minOppCount > config.mustBombThreshold + 12) return null;

  return null;
}

// ================================================================
// 跟牌决策
// ================================================================
function aiFollow(
  hand: GCard[],
  prev: PlayInfo,
  level: number,
  mySeat: number,
  lastPlayBy: number,
  handCounts: number[],
  role: AIRole,
  config: ReturnType<typeof getAIConfig>,
  headSeat: number,
  finished: number[] = [],
  roundPass: number[] = [],
  pro: boolean = false,
  proCtx?: ProContext,
): GCard[] | null {
  const isMyTeamLast = (lastPlayBy === (mySeat ^ 2));

  // 队友刚出最大牌 → 让
  if (isMyTeamLast) return null;

  const partnerSeat = mySeat ^ 2;
  const partnerCount = handCounts[partnerSeat];
  const opponentSeats = [(mySeat + 1) % 4, (mySeat + 3) % 4];
  const minOppCount = Math.min(...opponentSeats.map(s => handCounts[s]));
  // 下家（左手边，即将接我出牌/让牌的对手）手牌数：快出完时必须拦截，不能放行
  const nextOppCount = handCounts[(mySeat + 1) % 4];

  // 【对手级牌必须用王压回出牌权】级牌单/对（key=16）除王外无普通牌可压；
  // 面对对手时默认出王压回（小王优先于大王，对子用同小王对/同大王对），
  // 不被下方「保留王」策略分支否决。队友即将出完（≤2 张）且下家正是队友时让牌给队友。
  if (
    lastPlayBy !== mySeat && !isMyTeamLast &&
    ((prev.type === 'SINGLE' && prev.key === 16) || (prev.type === 'PAIR' && prev.key === 16))
  ) {
    const nextAfterAI = (mySeat + 1) % 4;
    const letPartner =
      partnerCount <= 2 &&
      nextAfterAI === partnerSeat &&
      !finished.includes(partnerSeat) &&
      !roundPass.includes(partnerSeat);
    if (!letPartner) {
      const jokers = hand.filter((c) => c.k !== undefined);
      const need = prev.type === 'SINGLE' ? 1 : 2;
      const candidates: GCard[][] = [0, 1]
        .map((k) => jokers.filter((c) => c.k === k).slice(0, need))
        .filter((cs) => cs.length === need);
      for (const cards of candidates) {
        const info = analyzePlay(cards, level);
        if (info && canBeat(prev, info)) {
          if (proCtx) pushTactic(proCtx.tags, '小王压级牌');
          return cards;
        }
      }
    }
  }

  // 【实战·报牌必拦】任一对手报牌（≤10 张）且当前由对手领跑时，有能压的炸弹优先于普通跟牌与
  // support 保留炸弹策略，立即夺回出牌权，避免对手顺势头游。
  // 队友即将出完（≤2 张）且让牌后正好轮到队友时仍让队友跑，不夺队友出牌权。
  const nextAfterReport = (mySeat + 1) % 4;
  const letPartnerFinish =
    partnerCount <= 2 &&
    nextAfterReport === partnerSeat &&
    !finished.includes(partnerSeat) &&
    !roundPass.includes(partnerSeat) &&
    minOppCount > 2;
  if (!letPartnerFinish) {
    const reportedBomb = reportedBombBeat(hand, prev, level, mySeat, lastPlayBy, handCounts, pro, proCtx);
    if (reportedBomb) return reportedBomb;
  }

  // 【接队友】对手压了队友的牌（当前是对手出的）且队友快出完（≤6 张）→ 能压必压，帮队友接回出牌权
  if (!isMyTeamLast && partnerCount <= 6 && minOppCount <= 10) {
    // 智能跟牌（枚举含变牌凑组方案）：变牌逢人配补短板，能压必压
    const beat = pickSmartBeat(hand, prev, level, true, 0, proCtx, proCtx ? 'card' : undefined);
    if (beat) {
      if (proCtx) pushTactic(proCtx.tags, '接对家');
      return beat;
    }
    // 普通牌压不了 → 队友只剩 ≤3 张、对手也少 → 敢用小炸弹接回
    if (partnerCount <= 3 && minOppCount <= 4) {
      for (const b of aiBombCandidates(hand, level, pro)) {
        if (bombBeatInfo(b.cards, level, prev) && b.kind === 0 && b.n <= 5) {
          if (proCtx) pushTactic(proCtx.tags, '接对家');
          return b.cards;
        }
      }
    }
    return null;
  }

  // 【智能跟牌】压力大（冲刺/拦截）→ 直接最小能压；否则实战取舍（不拆牌型、不浪费关键牌）
  const pressure =
    hand.length <= 3 ||                       // 自己快出完：冲
    minOppCount <= 3 ||                       // 对手快出完：拦
    nextOppCount <= 3 ||                      // 下家快出完（报牌）：必须拦，不能放行
    headSeat === partnerSeat ||               // 队友已头游：自己冲刺
    (partnerCount <= 2 && minOppCount <= 8);  // 队友快出完且局面紧迫

  // 下家报牌避让：下家是敌方且报牌（≤10 张）时，压牌避免出"同张数"牌型（防止直接送下家一次脱手）
  const nextSeat = (mySeat + 1) % 4;
  const avoidSize = (nextSeat !== partnerSeat && nextOppCount >= 1 && nextOppCount <= 10)
    ? nextOppCount
    : 0;
  // 职业跟牌意图（top/card/feed/let/save）：仅在 topCard 能力开启时介入
  const intent = proCtx && proCtx.cap.topCard
    ? decideFollowIntent(mySeat, hand.length, proCtx.threat, prev).intent
    : undefined;
  const beat = pickSmartBeat(hand, prev, level, pressure, avoidSize, proCtx, intent);
  if (!beat) {
    // 没普通牌可大 → 考虑炸弹
    return decideBomb(hand, prev, level, mySeat, lastPlayBy, handCounts, role, config, headSeat, pro, proCtx);
  }

  const beatInfo = analyzePlay(beat, level);
  if (!beatInfo) return null;

  // 队友快出完（≤2 张）且我让牌后正好轮到队友 → 让牌给队友压（团队配合）
  const nextAfterAI = ((mySeat + 1) % 4 + 4) % 4;
  if (
    partnerCount <= 2 &&
    nextAfterAI === partnerSeat &&
    !finished.includes(partnerSeat) &&
    !roundPass.includes(partnerSeat) &&
    minOppCount > 2
  ) {
    return null;
  }

  // 对手/下家即将出完（≤2 张）→ 能压必压，阻止抢先
  if (minOppCount <= 2 || nextOppCount <= 2) {
    return beat;
  }

  // 【冲刺】自己手牌不多（≤8 张）→ 能压就压，抢出牌权尽快跑（压后大概率能快速出完）
  if (hand.length <= 8) return beat;

  // 辅助型策略：尽量不压牌，保留大牌给队友
  if (role === 'support') {
    // 用王/大牌单压 → 尽量不出，留给关键时候
    if (beat.length === 1 && beat[0].k !== undefined) {
      if (hand.length > 8 && minOppCount > 10) {
        const bomb = decideBomb(hand, prev, level, mySeat, lastPlayBy, handCounts, role, config, headSeat, pro, proCtx);
        if (bomb) return bomb;
        return null;
      }
      if (minOppCount <= config.mustBombThreshold) return beat;
    }

    // 用变牌单压 → 手牌多时保留
    if (beat.length === 1 && isWild(beat[0], level)) {
      if (hand.length > 10 && minOppCount > 8) return null;
    }

    // 差距太大 → 过
    const valDiff = beatInfo.key - prev.key;
    if (prev.type === 'SINGLE' && valDiff > 6 && hand.length > 12 && minOppCount > 10) {
      return null;
    }
  }

  // 主攻型策略：能压就压，抢出牌权
  if (role === 'aggressive') {
    // 手牌不多了 → 尽量压
    if (hand.length <= 12) return beat;

    // 用王压的情况：谨慎
    if (beat.length === 1 && beat[0].k !== undefined && hand.length > 15 && minOppCount > 12) {
      // 看看有没有炸弹能替代
      const bomb = decideBomb(hand, prev, level, mySeat, lastPlayBy, handCounts, role, config, headSeat, pro, proCtx);
      if (bomb) return bomb;
      return null;
    }
  }

  // 普通型：综合判断
  if (beat.length === 1 && beat[0].k !== undefined) {
    if (hand.length > 8 && minOppCount > 10) {
      const bomb = decideBomb(hand, prev, level, mySeat, lastPlayBy, handCounts, role, config, headSeat, pro, proCtx);
      if (bomb) return bomb;
      return null;
    }
    if (minOppCount <= 5) return beat;
  }

  if (beat.length === 1 && isWild(beat[0], level)) {
    if (hand.length > 10 && minOppCount > 8) return null;
  }

  const valDiff = beatInfo.key - prev.key;
  if (prev.type === 'SINGLE' && valDiff > 5 && hand.length > 12 && minOppCount > 10) {
    return null;
  }

  return beat;
}

// ================================================================
// 主决策函数
// ================================================================
export interface AIDecisionContext {
  hand: GCard[];
  level: number;
  mySeat: number;
  lastPlay: { player: number; cards: GCard[] } | null;
  lastPlayBy: number;
  handCounts: number[]; // 4 个方位的剩余牌数
  finished: number[];   // 已出完的座位
  roundPass: number[];  // 本轮已 pass 的座位
  difficulty: GDAIDifficulty;
  /**
   * 可选配置注入（M2 / D2：单机把学习档案的 evalParams 注入四档 AI）。
   * 只覆盖权重/阈值，不覆盖 difficulty：四档（含 mistakeChance）仍是唯一难度真相。
   */
  configOverride?: Partial<ReturnType<typeof getAIConfig>>;
  /** 职业战术总开关：仅由 buildAIDecisionContext 在真实对局中置 true；未传保持 legacy 逐字段等价 */
  proTactics?: boolean;
  /** 能力位：只由 difficulty 决定，绝不受 configOverride 影响 */
  capability?: AICapability;
  /** 已出牌流水（记牌/推牌输入，可选） */
  history?: readonly GDPlayRecord[];
  /** 已出牌统计（可选，可由 history 派生） */
  playedCounts?: PlayedCounts;
  /** 进贡后上下文（可选） */
  tributeContext?: GDTributeContext;
  /** 风格（可选扩展位） */
  style?: AIPlayStyle;
}

export interface AIDecisionResult {
  play: GCard[] | null;
  pass: boolean;
  reason: string;
  /** 命中职业战术标签（仅 proTactics 启用时提供；不改 reason） */
  tactics?: string[];
}

export function aiDecide(ctx: AIDecisionContext): AIDecisionResult {
  const { hand, level, mySeat, lastPlay, lastPlayBy, handCounts, finished, difficulty } = ctx;
  // M2 / D2：默认走四档配置；单机可注入学习档案 evalParams 覆盖权重/阈值。
  // difficulty / mistakeChance / thinkDelay 属于四档难度梯度，强制回写为档位本身，
  // 保证注入只影响 13 个评估权重字段，不会冲刷难度分级与失误概率。
  const base = getAIConfig(difficulty);
  const config: ReturnType<typeof getAIConfig> = ctx.configOverride
    ? {
        ...base, ...ctx.configOverride,
        difficulty: base.difficulty,
        mistakeChance: base.mistakeChance,
        thinkDelay: base.thinkDelay,
      }
    : base;

  // 职业战术：medium 起按 capability 分层启用（easy 保持 legacy；显式 proTactics 可覆盖）；
  // 能力位只由 difficulty 决定，不受 configOverride 影响。
  const pro = ctx.proTactics === true
    || (ctx.proTactics !== false && difficulty !== 'easy');
  const cap: AICapability = pro ? (ctx.capability ?? getAICapability(difficulty)) : NO_CAPABILITY;
  const headSeat = finished.length > 0 ? finished[0] : -1;
  const proCtx: ProContext | undefined = pro ? {
    cap,
    tags: [],
    threat: assessThreat(mySeat, handCounts, finished, headSeat, lastPlay, level),
    played: ctx.playedCounts ?? countPlayedCards(ctx.history, level),
    tribute: ctx.tributeContext,
    style: ctx.style ?? 'balanced',
    mySeat,
    handCounts: [...handCounts],
    finished: [...finished],
    roundPass: [...ctx.roundPass],
  } : undefined;
  const finishResult = (r: AIDecisionResult): AIDecisionResult =>
    proCtx && proCtx.tags.length > 0 ? { ...r, tactics: [...proCtx.tags] } : r;

  // 已出完 → 不该调用
  if (finished.includes(mySeat)) {
    return finishResult({ play: null, pass: true, reason: '已出完' });
  }

  // 评估手牌强度
  const handStrength = evaluateHandStrength(hand, level, config);

  // 头游座位
  const partnerSeat = mySeat ^ 2;

  // 确定角色
  let role = determineAIRole(
    handStrength,
    mySeat,
    handCounts[partnerSeat],
    [(mySeat + 1) % 4, (mySeat + 3) % 4].map(s => handCounts[s]),
    config,
    headSeat,
  );
  // 职业动态角色与 posture（hard 起）：仅在统一 builder 提供完整局面上下文时启用，
  // 保证直接构造的既有 golden ctx 上 evaluateHandStrength / configOverride 仍是角色唯一真相。
  const richCtx = ctx.history !== undefined || ctx.playedCounts !== undefined || ctx.tributeContext !== undefined;
  if (proCtx && cap.dynamicRole && richCtx) {
    const t = proCtx.threat;
    if (t.headSeat === partnerSeat || hand.length <= 5) {
      role = 'aggressive';
      pushTactic(proCtx.tags, '冲二游');
    } else if (t.minOppCount <= 3) {
      role = 'normal';
      pushTactic(proCtx.tags, '报牌拦截');
    } else if (t.partnerCount <= 8) {
      role = 'support';
      pushTactic(proCtx.tags, '配合对家');
    }
  }

  // 失误概率（简单难度）
  if (config.mistakeChance > 0 && Math.random() < config.mistakeChance) {
    // 失误：随机选择出最小牌或 pass
    if (!lastPlay) {
      // 自由出牌时失误：随便出一张最小单张
      const sorted = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level));
      return finishResult({ play: [sorted[0]], pass: false, reason: '失误(随机)' });
    }
    return finishResult({ play: null, pass: true, reason: '失误(让牌)' });
  }

  // ===== 自由出牌 =====
  if (!lastPlay) {
    // 下家（左手边）手牌数：报牌后用于防守避让（不出下家张数牌型）
    const nextOppCount = handCounts[(mySeat + 1) % 4];
    const play = aiLead(hand, level, role, handCounts[partnerSeat], headSeat === partnerSeat, nextOppCount, proCtx);
    // 出口不变量（防御纵深）：根因已在 aiLead 候选侧修复；万一未来新增候选分支越界，
    // 绝不把「不成牌型」的组合交给 gdApplyTurn。首攻不能 pass，退到最小单张（SINGLE 恒合法）。
    if (!analyzePlay(play, level)) {
      const smallest = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level))[0];
      return finishResult(smallest
        ? { play: [smallest], pass: false, reason: `首攻(${role})` }
        : { play: null, pass: true, reason: '已出完' });
    }
    return finishResult({ play, pass: false, reason: `首攻(${role})` });
  }

  // ===== 跟牌 =====
  const prevInfo = analyzePlay(lastPlay.cards, level);
  if (!prevInfo) {
    return finishResult({ play: null, pass: true, reason: '无法识别上家牌型' });
  }

  const play = aiFollow(hand, prevInfo, level, mySeat, lastPlayBy, handCounts, role, config, headSeat, finished, ctx.roundPass, pro, proCtx);

  if (play) {
    // 出口不变量（防御纵深）：与 C7 合法性复验同口径；根因已在 decideBomb / aiFollow
    // 候选侧修复，此处仅保证「跟牌必须成牌型且能压上家」，非法候选一律让牌。
    const info = analyzePlay(play, level);
    if (!info || !canBeat(prevInfo, info)) {
      return finishResult({ play: null, pass: true, reason: `无法压(${role})` });
    }
    return finishResult({ play, pass: false, reason: `跟牌(${role}, ${info.type})` });
  }

  return finishResult({ play: null, pass: true, reason: `无法压(${role})` });
}

// ================================================================
// AI 玩家管理
// ================================================================
export interface AIPlayer {
  seat: number;
  name: string;
  difficulty: GDAIDifficulty;
}

/**
 * 为 AI 玩家生成名字
 */
export function generateAINames(count: number): string[] {
  const names = ['小贯', '小蛋', '小掼', '阿贯', '阿蛋', '掼神', '蛋王', '牌仙'];
  // Fisher-Yates 均匀洗牌（原 sort(() => Math.random() - 0.5) 比较器非传递，分布有偏）
  const shuffled = [...names];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, count);
}

/**
 * 根据当前已连接的真实玩家数量，计算需要补位的 AI 数量
 */
export function calcNeededAIs(connectedPlayers: number, totalNeeded = 4): number {
  return Math.max(0, totalNeeded - connectedPlayers);
}
