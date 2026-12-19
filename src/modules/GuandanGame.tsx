import { useState, useRef, useCallback, useEffect, useMemo, type CSSProperties } from 'react';
import { enterFullscreen, exitFullscreen } from '../utils/fullscreen';
import { openGameWindow } from '../utils/gameWindow';
import { playGdBombEffect, playGdWinEffect } from '../utils/gdEffects';
import { GuandanCardFace, describePlay } from '../components/GuandanCardFace';
import { GuandanResultPanel } from '../components/GuandanResultPanel';
import {
  playGdSfx, gdVibrate, unlockGdAudio,
  isGdSfxOn, setGdSfxOn, isGdVibrateOn, setGdVibrateOn,
} from '../utils/gdSound';
import '../styles/guandan-stage.css';
import {
  getLearningProfile, recordGameResult,
  resolveAutoAiDifficulty,
  type GDAIDifficulty,
  type GuandanLearningProfile,
} from '../engine/guandanLearning';

/**
 * 掼蛋 · 人机对战（经典规则，四人两两组队）
 * - 两副牌 108 张，每人 27 张
 * - 牌型：单张/对子/三张/三带二/顺子/连对/钢板/炸弹/同花顺/天王炸
 * - 从 2 打起逐级升级，打 A 双上获胜
 * - 双下进贡还贡
 */

// ================================================================
// 纯规则统一从共享引擎导入（单机 / 联机 / 服务端 / AI 共用同一份实现）
import {
  type GCard, type PlayInfo, type PlayType,
  SUIT_SYMBOL, rankName, levelRank, cardVal, isWild, groupByR, groupHand,
  analyzePlay, canBeat, buildDeck, shuffle, findSmallestBeat, allBeats,
  bombCandidates, findStraightFlush,
} from '../engine/guandan/core.ts';
export * from '../engine/guandan/core.ts';


// ================================================================
// 牌局记录器：逐步出牌记录 + localStorage 最近 10 局 + 导出 JSON
// ================================================================
export interface GDMove {
  round: number;          // 轮次（roundId）
  player: number;         // 座位 0~3
  action: 'play' | 'pass';
  type?: string;          // 牌型名
  cards?: string[];       // 牌面（rank+suit 字符串）
  countAfter: number;     // 出牌后剩余手牌数
}
export interface GDMatchRecord {
  id: string;
  ts: number;
  level: number;
  result: 'win' | 'loss';
  resultText: string;
  headOrder: number[];    // 头游顺序（座位）
  moves: GDMove[];
}
const GD_HISTORY_KEY = 'gd-match-history';
export function loadGDHistory(): GDMatchRecord[] {
  try {
    const raw = localStorage.getItem(GD_HISTORY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function saveGDHistory(rec: GDMatchRecord): GDMatchRecord[] {
  const list = loadGDHistory();
  list.unshift(rec);
  const trimmed = list.slice(0, 10);
  try { localStorage.setItem(GD_HISTORY_KEY, JSON.stringify(trimmed)); } catch { /* 忽略 */ }
  return trimmed;
}
function moveCardText(c: GCard): string {
  if (c.k !== undefined) return c.k === 1 ? '大王' : '小王';
  return `${rankName(c.r)}${SUIT_SYMBOL[c.s]}`;
}

// ================================================================
// 职业级 AI 出牌引擎
// - 手牌强度评估 + 牌型规划 + 团队配合 + 智能炸弹
// - 自由出牌：根据手牌强度决定主攻/辅助策略
// - 跟牌：最小牌型压制，队友领先时让牌
// - 炸弹：对手剩牌少必炸，队友冲刺不炸
// ================================================================

/** 手牌强度评估：0-100 分（支持学习参数调优） */
function evaluateHandStrength(hand: GCard[], level: number, params?: Partial<{
  bombWeight: number; rocketWeight: number; straightFlushWeight: number;
  kingWeight: number; bigCardWeight: number; straightWeight: number;
  singlePenalty: number; wildValue: number;
}>): number {
  const p = {
    bombWeight: 10, rocketWeight: 30, straightFlushWeight: 22,
    kingWeight: 5, bigCardWeight: 2, straightWeight: 3,
    singlePenalty: 2, wildValue: 6,
    ...params,
  };
  let score = 0;

  // 1. 炸弹数量与质量（权重最高）
  const bombs = bombCandidates(hand, level);
  for (const b of bombs) {
    if (b.kind === 2) score += p.rocketWeight;       // 天王炸
    else if (b.kind === 1) score += p.straightFlushWeight; // 同花顺
    else score += p.bombWeight + (b.n - 4) * 5;     // 4炸基准 + 每多1张+5
  }

  // 2. 大牌数量（王、级牌、A、K）
  const kings = hand.filter(c => c.k !== undefined).length;
  score += kings * p.kingWeight;

  const groups = groupByR(hand);
  const lr = levelRank(level);
  for (const [r, g] of groups) {
    if (r === 20 || r === 19) continue; // 王已算
    const v = r === lr ? 16 : r === 15 ? 2 : r;
    if (v >= 13) score += g.length * p.bigCardWeight;  // A/K
    else if (v >= 11) score += g.length * (p.bigCardWeight / 2); // Q/J
  }

  // 3. 牌型完整度（顺子、连对、飞机）
  const sf = findStraightFlush(hand);
  if (sf) score += p.straightFlushWeight * 0.4;

  // 顺子数量
  let straightCount = 0;
  const ranks = [...new Set(hand.filter(c => c.k === undefined).map(c => c.r))]
    .filter(r => r >= 3 && r <= 14).sort((a, b) => a - b);
  let runLen = 1;
  for (let i = 1; i < ranks.length; i++) {
    if (ranks[i] === ranks[i - 1] + 1) {
      runLen++;
      if (runLen >= 5) straightCount++;
    } else {
      runLen = 1;
    }
  }
  score += straightCount * p.straightWeight;

  // 4. 单张数量（单张越多越弱）
  let singleCount = 0;
  for (const g of groups.values()) {
    if (g.length === 1 && g[0].k === undefined) singleCount++;
  }
  score -= singleCount * p.singlePenalty;

  // 5. 变牌加分
  const wilds = hand.filter(c => isWild(c, level)).length;
  score += wilds * p.wildValue;

  return Math.max(0, Math.min(100, Math.round(score)));
}

/** 自由出牌：选择最优首攻牌型 */
function aiLead(hand: GCard[], level: number, strategy: 'aggressive' | 'normal' | 'support', nextOppCount: number = 27): GCard[] {
  const groups = groupHand(hand, level);
  const byRank = groupByR(hand);

  // 【下家防守】下家报牌（≤10 张）→ 避免出"下家剩余张数"的牌型（防止下家一次脱手过）
  // 例：下家报 5 张尽量不出 5 张顺子、报 2 张不出对子、报 1 张不出单张
  const avoidLen = nextOppCount >= 1 && nextOppCount <= 10 ? nextOppCount : 0;
  /** 避让下家报牌：下家报 X 张 → 优先换其他张数牌型；无替代返回 null 走原逻辑 */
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

  // 【冲刺】自己快出完（≤5 张）：能整组脱手就整组（炸弹/同花顺/王炸/顺子/三张/对子），绝不拆炸弹
  if (hand.length <= 5) {
    // 1. 整手本身是合法牌型（炸弹/王炸/同花顺/顺子/三张/对子）→ 一次脱手
    const whole = analyzePlay(hand, level);
    if (whole) return hand;
    // 2. 炸弹/同花顺占绝大多数（剩 ≤1 张散牌）→ 整组出，不拆炸弹
    const bombs = bombCandidates(hand, level);
    if (bombs.length > 0) {
      const big = [...bombs].sort((a, b) => b.n - a.n || b.key - a.key)[0];
      if (hand.length - big.n <= 1) return big.cards;
    }
    const sfNow = findStraightFlush(hand);
    if (sfNow && hand.length - sfNow.length <= 1) return sfNow;
    // 3. 组合牌型（顺子/连对/钢板/三带）出最大，一次少一手
    const comboGroups = groups.filter(g =>
      g.label.includes('顺') || g.label.includes('连对') ||
      g.label.includes('钢板') || g.label.includes('三带')
    );
    if (comboGroups.length > 0) {
      comboGroups.sort((a, b) => cardVal(b.cards[0], level) - cardVal(a.cards[0], level));
      return comboGroups[0].cards;
    }
    // 4. 有对子优先出最小对子（保留散牌更灵活）
    const sorted = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level));
    const pairsNow: GCard[][] = [];
    for (const g of byRank.values()) {
      if (g.length >= 2) pairsNow.push(g.slice(0, 2));
    }
    pairsNow.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
    if (pairsNow.length > 0) return pairsNow[0];
    // 5. 出最小单张
    return [sorted[0]];
  }

  // 策略1：主攻型 — 优先出整组牌型（顺子/连对/飞机/三带二）；同花顺保留（关键压制，首攻不出）
  if (strategy === 'aggressive') {
    // 找最大的组合牌型优先出（减少手数）；明确排除同花顺——首攻/自由出牌不出同花顺（职业打法：同花顺留作压制利器）
    let comboGroups = groups.filter(g =>
      !g.label.includes('同花顺') &&
      (g.label.includes('顺') || g.label.includes('连对') ||
        g.label.includes('钢板') || g.label.includes('三带'))
    );
    // 下家报牌：避开下家张数的组合（如报 5 张不出顺子、报 3 张不出三带），防一次脱手
    if (avoidLen > 0) {
      const safe = comboGroups.filter(g => g.cards.length !== avoidLen);
      if (safe.length > 0) comboGroups = safe;
    }
    if (comboGroups.length > 0) {
      // 出最小的组合牌，保留大牌
      comboGroups.sort((a, b) => cardVal(a.cards[0], level) - cardVal(b.cards[0], level));
      return comboGroups[0].cards;
    }
  }

  // 策略2：辅助型 — 出最小单张送队友（下家报 1 张时改出对/三，不送单给下家）
  if (strategy === 'support') {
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
      const trisS: GCard[][] = [];
      for (const g of byRank.values()) {
        if (g.length >= 3 && g.every(c => c.k === undefined) && !isWild(g[0], level)) trisS.push(g.slice(0, 3));
      }
      trisS.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));
      if (trisS.length > 0) return trisS[0];
    }
    if (singles.length > 0) return [singles[0]];
  }

  // 【实战·组合先行】普通型也优先出组合牌型（顺/连对/钢板/三带二）——先压缩手牌张数，
  // 避免散牌缠身；同花顺仍保留（关键时刻压制，首攻不出）。下家报牌时避开同张数组合。
  const comboGroupsN = groups.filter(g =>
    !g.label.includes('同花顺') &&
    (g.label.includes('顺') || g.label.includes('连对') ||
      g.label.includes('钢板') || g.label.includes('三带'))
  );
  if (comboGroupsN.length > 0) {
    // 优先最短组合（最接近脱手），同长取小
    comboGroupsN.sort((a, b) => a.cards.length - b.cards.length || cardVal(a.cards[0], level) - cardVal(b.cards[0], level));
    if (avoidLen > 0) {
      const safe = comboGroupsN.filter(g => g.cards.length !== avoidLen);
      if (safe.length > 0) return safe[0].cards;
    }
    return comboGroupsN[0].cards;
  }

  // 策略3：普通型 — 优先出对子/三张，其次最小单张
  // 先找最小的对子
  const pairs: GCard[][] = [];
  for (const g of byRank.values()) {
    if (g.length >= 2 && g.every(c => c.k === undefined) && !isWild(g[0], level)) {
      pairs.push(g.slice(0, 2));
    }
  }
  pairs.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));

  // 三张
  const triples: GCard[][] = [];
  for (const g of byRank.values()) {
    if (g.length >= 3 && g.every(c => c.k === undefined) && !isWild(g[0], level)) {
      triples.push(g.slice(0, 3));
    }
  }
  triples.sort((a, b) => cardVal(a[0], level) - cardVal(b[0], level));

  // 单张
  const singles: GCard[] = [];
  for (const g of byRank.values()) {
    if (g.length === 1 && g[0].k === undefined && !isWild(g[0], level)) {
      singles.push(g[0]);
    }
  }
  singles.sort((a, b) => cardVal(a, level) - cardVal(b, level));

  // 【下家防守】下家报 1/2/3 张 → 优先换牌型，不给下家创造一次脱手机会
  const avoiding = pickAvoiding(pairs, triples, singles);
  if (avoiding) return avoiding;

  // 单张多于对子时出单张，反之出对子
  if (singles.length >= pairs.length && singles.length > 0) {
    return [singles[0]];
  }
  if (pairs.length > 0) {
    return pairs[0];
  }
  if (singles.length > 0) {
    return [singles[0]];
  }

  // 只剩变牌/王，出最小的
  const remaining = [...hand].sort((a, b) => cardVal(a, level) - cardVal(b, level));
  return [remaining[0]];
}

/** 判断是否应该炸 */
function shouldBomb(
  hand: GCard[],
  prev: PlayInfo,
  level: number,
  opponentHandCount: number,
  partnerHandCount: number,
  isMyTeamLast: boolean,
  params?: Partial<{ mustBombThreshold: number; partnerSaveThreshold: number }>,
): GCard[] | null {
  const mustBomb = params?.mustBombThreshold ?? 5;
  const partnerSave = params?.partnerSaveThreshold ?? 5;
  const bombs = bombCandidates(hand, level);
  if (bombs.length === 0) return null;

  // 队友刚出最大牌 → 绝对不炸
  if (isMyTeamLast) return null;

  // 【实战·炸弹多早炸】炸弹 ≥3 且对手牌不多（≤15）→ 主动用炸弹抢出牌权（用数量换轮次优势）
  if (bombs.length >= 3 && opponentHandCount <= 15) {
    for (const b of bombs) {
      const info = { type: 'BOMB' as PlayType, key: b.key, size: b.n, cards: b.cards };
      if (canBeat(prev, info) && b.kind === 0 && b.n <= 5) return b.cards;
    }
  }

  // 【实战·长牌型压制】对手自由出的顺子/连对/钢板/同花顺且对手牌还多（≥12）→ 用炸弹拿回轮次（实战：首轮顺子必须炸，避免被动）
  if (
    (prev.type === 'STRAIGHT' || prev.type === 'PAIR_SEQ' || prev.type === 'PLANE' ||
      prev.type === 'TRIPLE_PAIR' || prev.type === 'STRAIGHT_FLUSH') &&
    opponentHandCount >= 12 && bombs.length >= 2
  ) {
    for (const b of bombs) {
      const info = { type: 'BOMB' as PlayType, key: b.key, size: b.n, cards: b.cards };
      if (canBeat(prev, info) && b.kind === 0 && b.n <= 5) return b.cards;
    }
  }

  // 【实战·炸最后大王】对手出单张级牌/大王（≥16）且对手牌不多（≤8）→ 炸掉夺回单牌控制权
  if (prev.type === 'SINGLE' && prev.key >= 16 && opponentHandCount <= 8) {
    for (const b of bombs) {
      const info = { type: 'BOMB' as PlayType, key: b.key, size: b.n, cards: b.cards };
      if (canBeat(prev, info)) return b.cards;
    }
  }

  // 对手剩牌很少 → 必须炸（阻止对方头游）
  if (opponentHandCount <= mustBomb) {
    // 找最小的能压住的炸弹
    for (const b of bombs) {
      const info = { type: 'BOMB' as PlayType, key: b.key, size: b.n, cards: b.cards };
      if (canBeat(prev, info)) return b.cards;
    }
  }

  // 对手剩 6-10 张 → 有较大概率头游，考虑炸
  if (opponentHandCount <= mustBomb + 5) {
    // 手牌也不多了（自己也有冲头游潜力）→ 炸
    if (hand.length <= 12) {
      for (const b of bombs) {
        const info = { type: 'BOMB' as PlayType, key: b.key, size: b.n, cards: b.cards };
        if (canBeat(prev, info) && b.kind === 0 && b.n <= 5) return b.cards; // 只用小炸
      }
    }
  }

  // 队友牌也很少 → 不浪费炸弹，让队友冲
  if (partnerHandCount <= partnerSave) return null;

  // 对手牌很多 → 不用炸，等后面
  if (opponentHandCount > mustBomb + 10) return null;

  return null;
}

/** 人机引擎：关键牌（大小王/变牌/级牌）判断 */
function aiKeyCard(c: GCard, level: number): boolean {
  return c.k !== undefined || isWild(c, level) || c.r === levelRank(level);
}

/**
 * 人机引擎：智能跟牌选择（非机械最小）
 * - pressure=true（冲刺/拦截）：直接最小能压（下家报牌时避开同张数，报1张用最大单压死）
 * - 普通局面：优先不拆对/三、不含关键牌；其次不含王/变牌；最后最小
 * 炸弹/同花顺/王炸由 shouldBomb 单独决策
 */
function aiSmartBeat(hand: GCard[], prev: PlayInfo, level: number, pressure: boolean, avoidSize = 0): GCard[] | null {
  const beats = allBeats(hand, prev, level);
  if (beats.length === 0) return null;
  const sameType = beats.filter((cards) => {
    const info = analyzePlay(cards, level);
    return info && info.type !== 'BOMB' && info.type !== 'ROCKET' && info.type !== 'STRAIGHT_FLUSH';
  });
  if (sameType.length === 0) return null;
  if (pressure) {
    // 【下家报牌拦截】下家报 1~2 张（即将脱手）→ 用最大能压的牌拦截，不给下家接牌机会
    if (avoidSize === 1 || avoidSize === 2) {
      // 报 1 张且压单张 → 最大单张压死（下家只剩 1 张，只有单张能接）
      if (avoidSize === 1 && prev.type === 'SINGLE') {
        let maxSingle: GCard[] | null = null;
        let maxKey = -1;
        for (const cards of sameType) {
          const info = analyzePlay(cards, level);
          if (info && info.type === 'SINGLE' && info.key > maxKey) { maxKey = info.key; maxSingle = cards; }
        }
        if (maxSingle) return maxSingle;
      }
      // 报 2 张且压对子 → 最大对压死（下家一对也接不过）
      if (avoidSize === 2 && prev.type === 'PAIR') {
        let maxPair: GCard[] | null = null;
        let maxKey = -1;
        for (const cards of sameType) {
          const info = analyzePlay(cards, level);
          if (info && info.type === 'PAIR' && info.key > maxKey) { maxKey = info.key; maxPair = cards; }
        }
        if (maxPair) return maxPair;
      }
      // 报 1/2 张且压三张 → 最大三张压死（下家若有三张必接不过）
      if (avoidSize >= 1 && avoidSize <= 2 && prev.type === 'TRIPLE') {
        let maxTriple: GCard[] | null = null;
        let maxKey = -1;
        for (const cards of sameType) {
          const info = analyzePlay(cards, level);
          if (info && info.type === 'TRIPLE' && info.key > maxKey) { maxKey = info.key; maxTriple = cards; }
        }
        if (maxTriple) return maxTriple;
      }
      // 其余下家可接的牌型（单张链）→ 同样取最大拦截
      if (prev.type === 'SINGLE') {
        const last = sameType[sameType.length - 1];
        if (last) return last;
      }
    }
    // 下家报牌：优先非"同张数"牌型压制（防止直接送下家过），无替代再退回最小
    if (avoidSize > 0) {
      const alt = sameType.find((cards) => {
        const info = analyzePlay(cards, level);
        return info && info.size !== avoidSize;
      });
      if (alt) return alt;
    }
    return sameType[0];
  }

  const byR = groupByR(hand);
  for (const cards of sameType) {
    if (cards.some((c) => aiKeyCard(c, level))) continue;
    const info = analyzePlay(cards, level);
    if (!info) continue;
    if (info.type === 'PAIR' || info.type === 'TRIPLE') return cards;
    if (info.type === 'SINGLE' && byR.get(cards[0].r)!.length === 1) return cards;
    if (info.type === 'STRAIGHT' || info.type === 'PAIR_SEQ' || info.type === 'PLANE' || info.type === 'TRIPLE_PAIR') return cards;
  }
  for (const cards of sameType) {
    if (!cards.some((c) => c.k !== undefined || isWild(c, level))) return cards;
  }
  return sameType[0];
}

export function aiPlay(
  hand: GCard[],
  prev: PlayInfo | null,
  level: number,
  isMyTeamLast: boolean,
  opponentHandCount: number = 27,
  partnerHandCount: number = 27,
  evalParams?: Partial<{
    bombWeight: number; rocketWeight: number; straightFlushWeight: number;
    kingWeight: number; bigCardWeight: number; straightWeight: number;
    singlePenalty: number; wildValue: number;
    aggressiveThreshold: number; supportThreshold: number;
    mustBombThreshold: number; partnerSaveThreshold: number;
  }>,
  nextOppCount: number = 27, // 下家（左手边对手）手牌数：报牌后用于防守避让
  avoidSize: number = 0,     // 下家报牌张数（1~10）：跟牌/压制时避开同张数牌型，防止送下家一次脱手
): { play: GCard[] | null; pass: boolean } {
  const handStrength = evaluateHandStrength(hand, level, evalParams);

  // 决定策略：根据手牌强度和队友状态
  const aggThresh = evalParams?.aggressiveThreshold ?? 65;
  const supThresh = evalParams?.supportThreshold ?? 35;
  let strategy: 'aggressive' | 'normal' | 'support' = 'normal';
  if (handStrength >= aggThresh) strategy = 'aggressive';
  else if (handStrength <= supThresh) strategy = 'support';

  // 如果队友牌很少，转为辅助策略
  if (partnerHandCount <= 8 && handStrength < 70) {
    strategy = 'support';
  }
  // 队友已头游（0 张）→ 全力冲刺二游
  if (partnerHandCount <= 0) strategy = 'aggressive';

  // ===== 自由出牌 =====
  if (prev === null) {
    const play = aiLead(hand, level, strategy, nextOppCount);
    return { play, pass: false };
  }

  // ===== 队友刚出了最大的牌 → 让牌 =====
  if (isMyTeamLast) {
    return { play: null, pass: true };
  }

  // ===== 接队友：对手压了队友的牌且队友快出完（≤6 张）→ 能压必压，帮队友接回出牌权 =====
  if (partnerHandCount <= 6 && opponentHandCount <= 10) {
    // 智能跟牌（枚举含变牌凑组方案）：变牌逢人配补短板（如 3+变牌凑对/三压牌），能压必压
    const beat = aiSmartBeat(hand, prev, level, true);
    if (beat) return { play: beat, pass: false };
    // 普通牌压不了 → 队友只剩 ≤3 张、对手也少 → 敢用小炸弹接回
    if (partnerHandCount <= 3 && opponentHandCount <= 4) {
      const bomb = shouldBomb(hand, prev, level, opponentHandCount, partnerHandCount, isMyTeamLast, {
        mustBombThreshold: 4, partnerSaveThreshold: evalParams?.partnerSaveThreshold,
      });
      if (bomb) return { play: bomb, pass: false };
    }
    return { play: null, pass: true };
  }

  // ===== 跟牌：智能选择（压力大时直接最小，普通局面不拆牌型、不浪费关键牌） =====
  const pressure =
    hand.length <= 3 ||                  // 自己快出完：冲
    opponentHandCount <= 3 ||            // 对手快出完：拦
    nextOppCount <= 3 ||                 // 下家快出完（报牌）：必须拦，不能放行
    partnerHandCount <= 0 ||             // 队友头游：冲
    (partnerHandCount <= 2 && opponentHandCount <= 8);
  const beat = aiSmartBeat(hand, prev, level, pressure, avoidSize);
  if (beat) {
    const beatInfo = analyzePlay(beat, level);

    // 对手/下家即将出完（≤2 张）→ 能压必压，阻止抢先（除非队友出的牌）
    if ((opponentHandCount <= 2 || nextOppCount <= 2) && !isMyTeamLast) {
      return { play: beat, pass: false };
    }

    // 【冲刺】自己手牌不多（≤8 张）→ 能压就压，抢出牌权尽快跑
    if (hand.length <= 8) return { play: beat, pass: false };

    // 用王单出的情况：谨慎
    if (beat.length === 1 && beat[0].k !== undefined) {
      // 手牌多 + 对手牌多 → 王留着关键时候用
      if (hand.length > 8 && opponentHandCount > 10) {
        // 看看有没有炸弹能替代
        const bomb = shouldBomb(hand, prev, level, opponentHandCount, partnerHandCount, isMyTeamLast, {
          mustBombThreshold: evalParams?.mustBombThreshold,
          partnerSaveThreshold: evalParams?.partnerSaveThreshold,
        });
        if (bomb) return { play: bomb, pass: false };
        return { play: null, pass: true };
      }
      // 对手快出完了 → 王必须出
      if (opponentHandCount <= 5) return { play: beat, pass: false };
    }

    // 用变牌单张压的情况：手牌多时保留
    if (beat.length === 1 && beatInfo && isWild(beat[0], level)) {
      if (hand.length > 10 && opponentHandCount > 8) {
        return { play: null, pass: true };
      }
    }

    // 大牌压制：如果用很大的牌压很小的牌，考虑过
    if (beatInfo) {
      const valDiff = beatInfo.key - prev.key;
      // 单张：差超过 5 点且手牌多，考虑过
      if (prev.type === 'SINGLE' && valDiff > 5 && hand.length > 12 && opponentHandCount > 10) {
        return { play: null, pass: true };
      }
    }

    return { play: beat, pass: false };
  }

  // ===== 没普通牌型可大 → 考虑炸弹 =====
  const bomb = shouldBomb(hand, prev, level, opponentHandCount, partnerHandCount, isMyTeamLast, {
    mustBombThreshold: evalParams?.mustBombThreshold,
    partnerSaveThreshold: evalParams?.partnerSaveThreshold,
  });
  if (bomb) {
    return { play: bomb, pass: false };
  }

  // ===== 【下家报牌·炸弹拦截】下家报 1~2 张即将脱手，普通牌压不了 → 用炸弹拦死（小炸优先） =====
  // 优先级低于普通 shouldBomb（避免浪费炸弹），但高于直接放弃——防下家一手走掉
  if (avoidSize >= 1 && avoidSize <= 2 && !isMyTeamLast) {
    const bombs = bombCandidates(hand, level);
    const winnable = bombs
      .filter((b) => canBeat(prev, { type: 'BOMB' as PlayType, key: b.key, size: b.n, cards: b.cards }))
      .sort((a, b) => a.n - b.n || a.key - b.key);
    if (winnable.length > 0) {
      return { play: winnable[0].cards, pass: false };
    }
  }

  // ===== 实在不行就过 =====
  return { play: null, pass: true };
}

// ================================================================
// 组件
// ================================================================
interface GameState {
  hands: GCard[][];
  level: number;
  current: number;
  lastPlay: { player: number; cards: GCard[]; info: PlayInfo } | null;
  lastPlayBy: number; // 上一出牌人
  turnStart: number;
  finished: number[]; // 出完顺序（玩家 index）
  roundPass: number[]; // 本轮已 pass 的玩家
  /** 本轮各方位已出的牌（一轮出完才清理），用于方位展示 */
  roundPlays: { player: number; cards: GCard[]; roundId: number }[];
  /** 一圈全过后标记为 true：保留出牌信息显示，直到下一次出牌才清除 */
  roundEnded: boolean;
  /** 当前轮次号：出牌区显示层只认当前轮，上一轮记录即使残留也不显示 */
  roundId: number;
  phase: 'idle' | 'playing' | 'over';
  winnerTeam: number | null;
  resultText: string;
  gongMessage: string;
  /** 打 A 连续未过局数（连续 3 把不过退回 2 重新打） */
  aStrikes: number;
  /** 双下进贡计划（结算时设置，下一局发牌后自动进贡/还贡） */
  tributePlan: { from: number; to: number }[] | null;
}

const NAMES = ['你', '对手A', '队友', '对手B'];
const SEAT_NAMES_SHORT = ['南', '西', '北', '东'];
// 座位：0=玩家(南) 2=队友(北) 1=右对手 3=左对手（对家组队 0-2 / 1-3）

export function GuandanGame({ onExit }: { onExit?: () => void }) {
  const [game, setGame] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [sortMode, setSortMode] = useState<'rank' | 'grouped'>('rank');
  const [sortScheme, setSortScheme] = useState(0); // 0~3 四套理牌方案循环切换
  // 浮动窗口全屏模式（默认开启，脱离浏览器布局限制）+ 左上角 ☰ 折叠菜单
  const [floating, setFloating] = useState(true);
  const tableRef = useRef<HTMLDivElement | null>(null);
  const lastFxKeyRef = useRef('');
  const [menuOpen, setMenuOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enteredFsRef = useRef(false);
  // 一键理牌恢复：保存理牌前手牌原始顺序快照
  const preSortRef = useRef<GCard[] | null>(null);
  // 牌局记录器：本局逐步出牌记录 + 历史面板
  const [showHistory, setShowHistory] = useState(false);
  const [historyList, setHistoryList] = useState<GDMatchRecord[]>(() => loadGDHistory());
  const recordRef = useRef<GDMove[]>([]);

  // ===== 音效 / 震动 / 发牌动画 / 对手思考中 / 非法出牌抖动 =====
  const [sfxOn, setSfxOn] = useState(() => isGdSfxOn());
  const [vibOn, setVibOn] = useState(() => isGdVibrateOn());
  const [dealing, setDealing] = useState(false);
  const [thinkingSeat, setThinkingSeat] = useState<number | null>(null);
  const [invalidAt, setInvalidAt] = useState(0);
  const dealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHandLenRef = useRef(0);
  const winFxRef = useRef(false);
  const levelBeforeRef = useRef(2);

  // ===== AI 难度与自适应学习 =====
  const [aiDifficulty] = useState<GDAIDifficulty | 'auto'>('auto');
  const [learningProfile, setLearningProfile] = useState<GuandanLearningProfile | null>(null);
  const firstPlayTypeRef = useRef<PlayType | null>(null);
  const bombsUsedRef = useRef(0);

  // 加载学习档案
  useEffect(() => {
    setLearningProfile(getLearningProfile());
  }, []);

  // 解析当前实际 AI 难度（auto 模式下根据 ELO 动态匹配）
  const actualDifficulty: GDAIDifficulty = (() => {
    if (aiDifficulty !== 'auto') return aiDifficulty;
    if (!learningProfile) return 'medium';
    return resolveAutoAiDifficulty(learningProfile.playerElo, learningProfile.winStreak);
  })();

  // 挂载即进入浮动全屏容器；首次交互（用户手势）尝试隐藏浏览器窗口（桌面全屏 / iOS 沉浸兜底）
  useEffect(() => {
    setFloating(true);
    const t = setTimeout(() => {
      if (!enteredFsRef.current) {
        enteredFsRef.current = true;
        try { enterFullscreen(); } catch { /* 忽略 */ }
      }
    }, 400);
    return () => clearTimeout(t);
  }, []);

  const requestFullscreenOnGesture = useCallback(() => {
    if (enteredFsRef.current) return;
    enteredFsRef.current = true;
    try { enterFullscreen(); } catch { /* 忽略 */ }
  }, []);

  // 首次用户手势解锁掼蛋音频（浏览器自动播放策略）
  useEffect(() => {
    const unlock = () => unlockGdAudio();
    document.addEventListener('pointerdown', unlock, { once: true });
    return () => document.removeEventListener('pointerdown', unlock);
  }, []);

  // 浮动全屏时隐藏页面上下红色导航栏（header/nav），只显示棋盘容器
  useEffect(() => {
    if (floating) document.body.classList.add('gd-float-active');
    else document.body.classList.remove('gd-float-active');
    return () => document.body.classList.remove('gd-float-active');
  }, [floating]);

  const startNew = useCallback((prevLevel?: number, keepStrikes = 0, tributePlan: { from: number; to: number }[] | null = null, firstSeat?: number) => {
    // 新一局：清空逐步记录与理牌快照
    recordRef.current = [];
    preSortRef.current = null;
    setSortMode('rank');
    levelBeforeRef.current = prevLevel ?? 2;
    const deck = shuffle(buildDeck());
    const hands: GCard[][] = [[], [], [], []];
    deck.forEach((c, i) => hands[i % 4].push(c));
    const lv = prevLevel ?? 2;
    // 双下进贡/还贡：末游/三游进贡给头游/二游最大牌，头游/二游还一张 ≤10 的牌
    // 职业规则：进贡方持有红桃级牌（变牌）可抗贡——免进贡（也不收还贡），本局抗贡者先出
    let gong = '';
    let antiSeat: number | undefined;
    if (tributePlan && tributePlan.length > 0) {
      for (const t of tributePlan) {
        const from = hands[t.from];
        const to = hands[t.to];
        if (from.length === 0 || to.length === 0) continue;
        // 抗贡判定（职业规则）：进贡方持有红桃级牌（变牌）或持有两张大王 → 抗贡（免进贡也不收还贡）
        const hasWild = from.some((c) => isWild(c, lv));
        const hasTwoBigJokers = from.filter((c) => c.k === 1).length >= 2;
        if (hasWild || hasTwoBigJokers) {
          gong += `${NAMES[t.from]} ${hasTwoBigJokers ? '持有两张大王' : '持有红桃级牌'}，抗贡！；`;
          if (antiSeat === undefined) antiSeat = t.from;
          continue;
        }
        let maxIdx = 0;
        for (let i = 1; i < from.length; i++) {
          if (cardVal(from[i], lv) > cardVal(from[maxIdx], lv)) maxIdx = i;
        }
        const given = from.splice(maxIdx, 1)[0];
        let backIdx = -1;
        for (let i = 0; i < to.length; i++) {
          const c = to[i];
          if (c.k === undefined && cardVal(c, lv) <= 10 && !isWild(c, lv)) {
            if (backIdx < 0 || cardVal(c, lv) < cardVal(to[backIdx], lv)) backIdx = i;
          }
        }
        if (backIdx >= 0) {
          const back = to.splice(backIdx, 1)[0];
          to.push(given);
          from.push(back);
          gong += `${NAMES[t.from]} 进贡 ${rankName(given.r)}${given.k === undefined ? SUIT_SYMBOL[given.s] : (given.k === 1 ? '大王' : '小王')}，${NAMES[t.to]} 还贡 ${rankName(back.r)}${SUIT_SYMBOL[back.s]}；`;
        } else {
          to.push(given);
          gong += `${NAMES[t.from]} 进贡 ${rankName(given.r)}${given.k === undefined ? SUIT_SYMBOL[given.s] : (given.k === 1 ? '大王' : '小王')}；`;
        }
      }
      gong = `🔄 ${gong}`;
    }
    // 先手：首局随机；重开时默认头游先出（可传 firstSeat 覆盖）；抗贡时继续由上盘头游先出（职业规则）
    const first = antiSeat !== undefined ? tributePlan![0].to : (firstSeat !== undefined ? firstSeat : (prevLevel === undefined ? Math.floor(Math.random() * 4) : 0));
    setGame({
      hands,
      level: lv,
      current: first,
      lastPlay: null,
      lastPlayBy: -1,
      turnStart: first,
      finished: [],
      roundPass: [],
      roundPlays: [],
      roundEnded: false,
      roundId: 0,
      phase: 'playing',
      winnerTeam: null,
      resultText: '',
      gongMessage: gong,
      aStrikes: keepStrikes,
      tributePlan: null,
    });
    setSelected([]);
    // 发牌动画（1.1s 后结束，期间不响应点牌）+ 发牌音效
    setDealing(true);
    playGdSfx('deal');
    if (dealTimerRef.current) clearTimeout(dealTimerRef.current);
    dealTimerRef.current = setTimeout(() => setDealing(false), 1100);
  }, []);

  useEffect(() => {
    startNew();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (dealTimerRef.current) clearTimeout(dealTimerRef.current);
    };
  }, [startNew]);

  const me = game ? game.hands[0] : [];

  // 轮到玩家？
  // 严格判断是否轮到自己：必须是游戏中、是当前座位、未出完、手牌不为空
  const isMyTurn = game !== null
    && game.phase === 'playing'
    && game.current === 0
    && !game.finished.includes(0)
    && game.hands[0].length > 0;

  // 提示：给出一个可出的最小合法牌
  const hint = useCallback((): number[] => {
    if (!game) return [];
    const prev = game.lastPlay;
    if (!prev) {
      // 自由出牌：最小单张/对子
      const g = groupByR(game.hands[0]);
      let best: GCard[] | null = null;
      for (const gr of g.values()) {
        if (!best || cardVal(gr[0], game.level) < cardVal(best[0], game.level)) best = gr.slice(0, 1);
      }
      return best ? best.map((c) => c.id) : [];
    }
    const beat = findSmallestBeat(game.hands[0], prev.info, game.level);
    return beat ? beat.map((c) => c.id) : [];
  }, [game]);

  // 连续点击提示：依次切换所有可压方案（先同型从小到大，再炸弹/同花顺/王炸），不限同类牌型
  const hintBeatsRef = useRef<number[][]>([]);
  const hintKeyRef = useRef('');
  const hintIdxRef = useRef(-1);
  const applyHint = useCallback(() => {
    if (!game) return;
    if (!game.lastPlay) {
      const ids = hint();
      if (ids.length) setSelected(ids);
      return;
    }
    const key = `${game.lastPlayBy}:${game.lastPlay.cards.map((c) => c.id).join(',')}`;
    if (hintKeyRef.current !== key) {
      hintKeyRef.current = key;
      hintIdxRef.current = -1;
      hintBeatsRef.current = allBeats(game.hands[0], game.lastPlay.info, game.level).map((b) => b.map((c) => c.id));
    }
    const beats = hintBeatsRef.current;
    if (!beats.length) return;
    hintIdxRef.current = (hintIdxRef.current + 1) % beats.length;
    setSelected(beats[hintIdxRef.current]);
  }, [game, hint]);

  // 选中牌 → 即时牌型识别（选牌即给“这是什么牌型 / 能不能压”）
  const myHandCards = game ? game.hands[0] : [];
  const selectedCards = useMemo(
    () => myHandCards.filter((c) => selected.includes(c.id)),
    [myHandCards, selected],
  );
  const selInfo = useMemo(
    () => (game && selectedCards.length > 0 ? analyzePlay(selectedCards, game.level) : null),
    [selectedCards, game?.level],
  );
  const selBeats = !!selInfo && (!game?.lastPlay || canBeat(game.lastPlay.info, selInfo));
  const canPlay = !!selInfo && selBeats;
  const selText = selectedCards.length === 0
    ? ''
    : selInfo
      ? `${describePlay(selInfo)}${selBeats ? '' : ' · 压不过上家'}`
      : `${selectedCards.length} 张 · 不成牌型`;

  // 出牌/不出后推进
  // 找到下一个未出完（未 finished）的玩家：头游后跳过，避免轮到空手玩家
  const nextAlive = useCallback((from: number, finished: number[]) => {
    let s = ((from % 4) + 4) % 4;
    for (let i = 0; i < 4; i++) {
      const p = (s + i) % 4;
      if (!finished.includes(p)) return p;
    }
    return s;
  }, []);

  const commitTurn = useCallback((player: number, play: GCard[] | null) => {
    setGame((prev) => {
      if (!prev) return prev;
      // ========== 入口前置校验：确保 prev 状态本身一致 ==========
      // 防御：如果传入状态已经不一致（如 current 指向已出完玩家），先修正再处理
      let changed = false;
      let vFinished = [...prev.finished];
      // 1. 手牌为空但不在 finished → 强制加入
      for (let p = 0; p < 4; p++) {
        if (prev.hands[p].length === 0 && !vFinished.includes(p)) {
          vFinished.push(p);
          changed = true;
        }
      }
      // 2. 手牌不为空但在 finished → 移除
      const vCleaned = vFinished.filter((p) => prev.hands[p].length === 0);
      if (vCleaned.length !== vFinished.length) changed = true;
      // 3. current 指向已出完/无牌玩家 → 推进
      let vCurrent = prev.current;
      if (vCleaned.includes(vCurrent) || prev.hands[vCurrent]?.length === 0) {
        let s = ((vCurrent + 1) % 4 + 4) % 4;
        for (let i = 0; i < 4; i++) {
          const p = (s + i) % 4;
          if (!vCleaned.includes(p) && prev.hands[p].length > 0) { vCurrent = p; changed = true; break; }
        }
      }
      // 4. 游戏已结束 → 直接返回
      if (prev.phase !== 'playing') return prev;
      // 用校验后的状态继续
      const st = changed ? { ...prev, finished: vCleaned, current: vCurrent, turnStart: vCurrent } : prev;

      const hands = st.hands.map((h) => [...h]);
      const lastPlay = play ? { player, cards: play, info: analyzePlay(play, st.level)! } : null;
      const roundPass = [...st.roundPass];
      const finished = [...st.finished];
      // 出牌时：若上一轮已结束（roundEnded），清除旧 roundPlays 重新开始；否则追加
      // 记录一律带 roundId：显示层只显示当前轮，双保险杜绝上轮残留
      const roundPlays = play
        ? (st.roundEnded ? [{ player, cards: play, roundId: st.roundId }] : [...st.roundPlays, { player, cards: play, roundId: st.roundId }])
        : st.roundPlays;

      // 安全修正：如果传入的 player 已经出完，直接推进到下一位活人，避免死循环/空转
      if (finished.includes(player)) {
        const next = nextAlive(player + 1, finished);
        return { ...st, current: next, turnStart: next };
      }

      if (play) {
        hands[player] = hands[player].filter((c) => !play.some((p) => p.id === c.id));
        // 牌局记录：本手出牌
        recordRef.current.push({ round: st.roundId, player, action: 'play', type: analyzePlay(play, st.level)?.type, cards: play.map(moveCardText), countAfter: hands[player].length });
        if (hands[player].length === 0) {
          finished.push(player);
          // 双下判定：前两名同队（0↔2、1↔3）→ 对方必为 3、4 名，胜负已定，立即结算
          const duo = finished.length >= 2 && ((finished[0] ^ 2) === finished[1]);
          if (finished.length === 4 || duo) {
            // 本局结束：结算升级
            const order = [...finished];
            // 双下且对方未打完：按剩余手牌数推定 3、4 游（多者末游进贡、少者三游）
            if (duo && finished.length < 4) {
              const opps = [0, 1, 2, 3].filter((s) => !finished.includes(s));
              const ranked = [...opps].sort((a, b) => hands[b].length - hands[a].length);
              order.push(ranked[1], ranked[0]); // 少者=三游(order[2])、多者=末游(order[3])
            }
            const myTeam = order[0] === 0 || order[0] === 2;
            let win: number; let up: number; let txt: string;
            let tributePlan: { from: number; to: number }[] | null = null;
            if (myTeam) {
              if (order[1] === 0 || order[1] === 2) { win = 0; up = 3; txt = '双下！升 3 级'; tributePlan = [{ from: order[3], to: order[0] }, { from: order[2], to: order[1] }]; }
              else if (order[2] === 0 || order[2] === 2) { win = 0; up = 2; txt = '升 2 级'; }
              else { win = 0; up = 1; txt = '升 1 级'; }
            } else {
              if (order[1] === 1 || order[1] === 3) { win = 1; up = 3; txt = '对方双下，升 3 级'; tributePlan = [{ from: order[3], to: order[0] }, { from: order[2], to: order[1] }]; }
              else if (order[2] === 1 || order[2] === 3) { win = 1; up = 2; txt = '对方升 2 级'; }
              else { win = 1; up = 1; txt = '对方升 1 级'; }
            }
            let newLevel = st.level + up;
            let resultText = txt;
            let winnerTeam: number | null = null;
            let aStrikes = st.aStrikes || 0;
            if (st.level === 14) {
              // 打 A 中：必须双上（己方 1、2 名）才算过 A 获胜
              if (win === 0 && up >= 3) {
                winnerTeam = 0; newLevel = 14; aStrikes = 0;
                resultText = '🏆 双上打过 A！我方获胜！';
              } else if (win === 1 && up >= 3) {
                // 对方双上打过 A：我方退回 2 重新打
                newLevel = 2; aStrikes = 0;
                resultText = '对方双上打过 A，我方退回 2 重新打';
              } else {
                aStrikes += 1;
                if (aStrikes >= 3) {
                  newLevel = 2; aStrikes = 0;
                  resultText = `连续 3 把未过 A，退回 2 重新打`;
                } else {
                  newLevel = 14;
                  resultText = `打 A 未过（第 ${aStrikes} 把，连 3 把不过退回 2）`;
                }
              }
            } else if (newLevel > 14) {
              // 升超 A：一律停在 14（A）继续打 A 局，不直接判胜（打 A 须双上才赢）
              newLevel = 14;
              resultText = win === 0 ? '🚀 打到 A！下一局双上即获胜！' : '对方打到 A，我方须双上才赢';
            } else if (newLevel === 14) {
              // 首次升到 A：下一局双上即获胜
              resultText = win === 0 ? '🚀 打到 A！下一局双上即获胜！' : '对方打到 A，我方须双上才赢';
            }
            return {
              ...st, hands, lastPlay, roundPass: [], roundPlays: [], roundEnded: false, finished,
              phase: 'over', winnerTeam, resultText,
              level: newLevel,
              aStrikes,
              tributePlan,
              current: finished[0],
            };
          }
        }
        // 出牌后推进轮次：跳过头游等已出完玩家
        const nextSeat = nextAlive(player + 1, finished);
        return {
          ...st, hands, lastPlay, lastPlayBy: player, roundPass: [], roundPlays, roundEnded: false, current: nextSeat, turnStart: nextSeat,
        };
      } else {
        // 不出
        roundPass.push(player);
        // 牌局记录：过牌
        recordRef.current.push({ round: st.roundId, player, action: 'pass', countAfter: st.hands[player].length });
        // 一圈结束：除最后出牌者外，所有未出完玩家都已 pass
        // （有玩家头游后活人数减少，pass 满 3 可能永远不满足 → 按"活人-1"判定，避免上一轮牌面残留）
        const aliveNotBy = [0, 1, 2, 3].filter((p) => !finished.includes(p) && p !== st.lastPlayBy);
        if (roundPass.length >= Math.max(1, aliveNotBy.length)) {
          // 一圈全过 → 立即清空四家出牌信息，下一轮出牌从零开始
          // 接风规则：最后出牌者已出完（头游）时，由其对家（队友）接风自由出牌；否则最后出牌者自由出牌
          let freer: number;
          if (finished.includes(st.lastPlayBy)) {
            // 最后出牌者已出完：队友接风；若队友也出完，找下一位活人
            const partner = st.lastPlayBy ^ 2;
            freer = finished.includes(partner) ? nextAlive(st.lastPlayBy + 1, finished) : partner;
          } else {
            freer = st.lastPlayBy;
          }
          // 双重保险：freer 必须是活人
          if (finished.includes(freer)) freer = nextAlive(freer + 1, finished);
          return { ...st, hands, roundPass: [], roundPlays: [], roundEnded: true, roundId: st.roundId + 1, current: freer, lastPlay: null, lastPlayBy: freer };
        }
        const nextSeat = nextAlive(player + 1, finished);
        return { ...st, hands, roundPass, roundPlays, current: nextSeat };
      }
    });
  }, []);

  // 玩家出牌
  const doPlay = useCallback(() => {
    if (!isMyTurn) return;
    // 非法出牌不再静默：抖动 + 音效，并保留选中让玩家调整
    if (!selInfo || !selBeats || selectedCards.length === 0) {
      setInvalidAt(Date.now());
      playGdSfx('pass');
      return;
    }
    setSelected([]);
    playGdSfx('play');
    gdVibrate(12);
    commitTurn(0, selectedCards);
  }, [isMyTurn, selInfo, selBeats, selectedCards, commitTurn]);

  const doPass = useCallback(() => {
    if (!isMyTurn || !game?.lastPlay) return;
    setSelected([]);
    playGdSfx('pass');
    commitTurn(0, null);
  }, [game, commitTurn, isMyTurn]);

  // 一键理牌：首次点击保存原始顺序快照（供"恢复"还原），再点切换理牌方案
  const doOneKeySort = useCallback(() => {
    if (sortMode === 'rank') {
      if (game) preSortRef.current = game.hands[0].map((c) => ({ ...c }));
      setSortMode('grouped');
      setSortScheme(0);
    } else {
      setSortScheme((s) => (s + 1) % 4);
    }
  }, [sortMode, game]);

  // 恢复一键理牌：还原理牌前手牌原始顺序
  const restoreSort = useCallback(() => {
    if (game && preSortRef.current && preSortRef.current.length === game.hands[0].length) {
      setGame((prev) => (prev ? { ...prev, hands: [preSortRef.current!.map((c) => ({ ...c })), prev.hands[1], prev.hands[2], prev.hands[3]] } : prev));
    }
    setSortMode('rank');
    setMenuOpen(false);
  }, [game]);

  // 导出牌局记录：下载 JSON
  const exportHistory = useCallback(() => {
    try {
      const list = loadGDHistory();
      if (list.length === 0) return;
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const name = `guandan-match-history-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
      const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch { /* 忽略 */ }
  }, []);

  // ===== 出牌视觉特效：炸弹 / 同花顺 / 王炸（随机效果，天王炸最炫） =====
  useEffect(() => {
    if (!game || game.phase !== 'playing') return;
    const plays = game.roundPlays;
    if (!plays || plays.length === 0) return;
    const last = plays[plays.length - 1];
    if (!last || !last.cards || last.cards.length === 0) return;
    const info = analyzePlay(last.cards, game.level);
    if (!info) return;
    const isSpecial = info.type === 'BOMB' || info.type === 'STRAIGHT_FLUSH' || info.type === 'ROCKET';
    if (!isSpecial) return;
    const key = `${game.roundId}:${plays.length}:${last.player || ''}`;
    if (lastFxKeyRef.current === key) return;
    lastFxKeyRef.current = key;
    if (tableRef.current) {
      try { playGdBombEffect(tableRef.current, info.type, last.cards); } catch { /* 特效失败不影响游戏 */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.roundPlays, game?.phase]);

  // ===== 游戏结束 → 记录学习 =====
  const gameOverRecordedRef = useRef(false);
  useEffect(() => {
    if (!game || game.phase !== 'over') {
      gameOverRecordedRef.current = false;
      return;
    }
    if (gameOverRecordedRef.current) return;
    gameOverRecordedRef.current = true;

    // 牌局记录器：保存本局完整记录（含结果与逐步出牌）到 localStorage
    try {
      // 结果判定：头游在我队（0/2）= 我方赢（掼蛋规则：头游方必升级）；
      // 不能用 winnerTeam（该字段仅在打 A 双上时非 null，普通局恒 null → 全部误记 loss）
      const head = game.finished.length > 0 && (game.finished[0] === 0 || game.finished[0] === 2);
      const rec: GDMatchRecord = {
        id: `gd-${Date.now()}`,
        ts: Date.now(),
        level: game.level,
        result: head ? 'win' : 'loss',
        resultText: game.resultText,
        headOrder: [...game.finished],
        moves: [...recordRef.current],
      };
      setHistoryList(saveGDHistory(rec));
    } catch { /* 忽略 */ }

    if (!learningProfile) return;

    const myTeamWon = game.finished.length > 0 && (game.finished[0] === 0 || game.finished[0] === 2);
    const result = myTeamWon ? 'win' : 'loss';

    // 自己的名次
    const myRank = game.finished.indexOf(0) + 1;
    const partnerRank = game.finished.indexOf(2) + 1;

    // 手牌强度（估算：用最终手牌数反推，这里取平均值）
    const handStrength = 50; // 简化：实际应该记录初始手牌强度

    // 记录首攻牌型
    const firstPlay = firstPlayTypeRef.current;

    // 更新学习档案
    const newProfile = recordGameResult(learningProfile, result, actualDifficulty, {
      handStrength,
      bombsUsed: bombsUsedRef.current,
      partnerRank,
      myRank,
      firstPlayType: firstPlay || undefined,
    });
    setLearningProfile(newProfile);
  }, [game, learningProfile, actualDifficulty]);

  // ============ 状态一致性自动校正 ============
  // 终极防御：任何状态变更后，如果 current 指向已出完/无牌玩家，自动推进到下一位活人
  useEffect(() => {
    if (!game || game.phase !== 'playing') return;
    // 快速校验：current 必须是活人且有牌
    if (!game.finished.includes(game.current) && game.hands[game.current]?.length > 0) return;
    // 发现不一致 → 自动修复
    setGame((prev) => {
      if (!prev || prev.phase !== 'playing') return prev;
      let changed = false;
      const finished = [...prev.finished];
      // 1. 手牌为空但不在 finished → 强制加入
      for (let p = 0; p < 4; p++) {
        if (prev.hands[p].length === 0 && !finished.includes(p)) {
          finished.push(p);
          changed = true;
        }
      }
      // 2. 手牌不为空但在 finished → 移除
      const cleaned = finished.filter((p) => prev.hands[p].length === 0);
      if (cleaned.length !== finished.length) changed = true;
      // 3. current 指向已出完/无牌玩家 → 推进
      let current = prev.current;
      if (cleaned.includes(current) || prev.hands[current]?.length === 0) {
        let s = ((current + 1) % 4 + 4) % 4;
        for (let i = 0; i < 4; i++) {
          const p = (s + i) % 4;
          if (!cleaned.includes(p) && prev.hands[p].length > 0) { current = p; changed = true; break; }
        }
      }
      if (!changed) return prev;
      return { ...prev, finished: cleaned, current, turnStart: current };
    });
  }, [game?.current, game?.finished, game?.hands, game?.phase]);

  // AI 回合
  useEffect(() => {
    if (!game || game.phase !== 'playing' || game.current === 0) return;
    // 防御：任何一对玩家已双下（同队两人出完）却仍 playing（异常态）→ 停止 AI 出牌，
    // 对手绝不能再出（正常流程 commitTurn 已结算，此处兜底防死循环/残留）
    const fin = game.finished;
    if (fin.length >= 2 && ((fin[0] ^ 2) === fin[1])) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    const p = game.current;
    // 防御：若 current 指向已出完（finished）的座位，直接推进到下一活人，避免死锁
    if (game.finished.includes(p)) {
      const next = nextAlive(p + 1, game.finished);
      if (next !== p) {
        setGame((prev) => {
          if (!prev) return prev;
          // 只在 current 仍然指向该已出完玩家时推进，避免竞态
          if (prev.current !== p) return prev;
          return { ...prev, current: next, turnStart: next };
        });
      }
      return;
    }
    timerRef.current = setTimeout(() => {
      const prev = game.lastPlay;
      const isTeamLast = prev ? (prev.player === (p === 0 ? 2 : p === 2 ? 0 : p === 1 ? 3 : 1)) : false;
      // 队友座位
      const partnerSeat = p === 0 ? 2 : p === 2 ? 0 : p === 1 ? 3 : 1;
      // 对手中剩牌最少的（最危险的）
      const oppSeats = [0, 1, 2, 3].filter(s => s !== p && s !== partnerSeat);
      const opponentHandCount = Math.min(...oppSeats.map(s => game.hands[s].length));
      const partnerHandCount = game.hands[partnerSeat].length;
      // 下家（左手边，p+1）手牌数：报牌后用于防守避让（不出下家张数牌型）
      const nextOppCount = game.hands[(p + 1) % 4].length;
      // 下家报牌避让：下家是对手且报牌（≤10 张）时，跟牌/压制避开同张数牌型（防送下家一次脱手）
      const avoidSize = ((p + 1) % 4 !== partnerSeat && nextOppCount >= 1 && nextOppCount <= 10) ? nextOppCount : 0;
      const res = aiPlay(
        game.hands[p],
        prev ? prev.info : null,
        game.level,
        isTeamLast,
        opponentHandCount,
        partnerHandCount,
        learningProfile?.evalParams,
        nextOppCount,
        avoidSize,
      );
      // 统计 AI 使用炸弹次数（用于学习）
      if (res.play && res.play.length >= 4) {
        const ranks = new Set(res.play.map(c => c.k !== undefined ? 99 : c.r));
        if (ranks.size === 1 && res.play.length >= 4) bombsUsedRef.current++;
      }
      commitTurn(p, res.play);
    }, 520 + Math.floor(Math.random() * 380));
  }, [game, commitTurn]);

  // 对手思考中提示（AI 回合期间）
  useEffect(() => {
    if (!game || game.phase !== 'playing' || game.current === 0) { setThinkingSeat(null); return; }
    setThinkingSeat(game.current);
    return () => setThinkingSeat(null);
  }, [game?.current, game?.phase]);

  // 由“排序后的手牌”派生（memo，避免每次渲染重排 27 张）
  const sortedHand = useMemo(() => {
    const lv = game ? game.level : 2;
    return [...me].sort((a, b) => {
      const va = cardVal(a, lv);
      const vb = cardVal(b, lv);
      if (va !== vb) return vb - va;
      if (a.k !== undefined && b.k !== undefined) return b.k! - a.k!;
      return a.s < b.s ? -1 : 1;
    });
  }, [me, game?.level]);

  // 理牌分组（memo：仅手牌/级别/方案变化时重算）
  const groupedHand = useMemo(
    () => (game ? groupHand(me, game.level, sortScheme) : []),
    [me, game?.level, sortScheme],
  );

  // 窄屏（竖屏手机）：手牌拆两行，步长翻倍 → 角标不再被下一张压掉
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // 窄屏：每行最多 9 张 → 步长可达牌宽 85%（参考图可见率），角标不再被压
  const handRows = useMemo(() => {
    if (!narrow || sortedHand.length <= 9) return [sortedHand];
    const rowCount = Math.ceil(sortedHand.length / 9);
    const per = Math.ceil(sortedHand.length / rowCount);
    const rows: GCard[][] = [];
    for (let i = 0; i < sortedHand.length; i += per) rows.push(sortedHand.slice(i, i + per));
    return rows;
  }, [sortedHand, narrow]);

  // 手牌坞实测高度 → 写进 --gd-hand-h，让悬浮操作区始终贴在牌面上方
  const [handEl, setHandEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const table = tableRef.current;
    if (!handEl || !table) return;
    const apply = () => table.style.setProperty('--gd-hand-h', `${Math.round(handEl.getBoundingClientRect().height)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(handEl);
    return () => ro.disconnect();
  }, [handEl]);

  // 悬浮操作区实测高度 → --gd-actions-h；.gd-table 底部按「手牌 + 操作区」让位，避免南出牌区被压
  const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const table = tableRef.current;
    if (!actionsEl || !table) return;
    const apply = () => table.style.setProperty('--gd-actions-h', `${Math.round(actionsEl.getBoundingClientRect().height)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(actionsEl);
    return () => ro.disconnect();
  }, [actionsEl]);

  // 新一局/进贡后手牌变多 → 清空上一次的预选，避免残留 id 选错牌
  useEffect(() => {
    const len = me.length;
    if (len > lastHandLenRef.current) setSelected([]);
    lastHandLenRef.current = len;
  }, [me.length]);

  // 结算：胜利烟花 + 音效（每局只触发一次）
  useEffect(() => {
    if (!game || game.phase !== 'over') { winFxRef.current = false; return; }
    if (winFxRef.current) return;
    winFxRef.current = true;
    // 打 A 局只有双上过 A（winnerTeam===0）才算胜；普通局按头游所属队判定，避免「打 A 未过」仍放烟花
    const myWin = game.winnerTeam != null
      ? game.winnerTeam === 0
      : levelBeforeRef.current !== 14 && game.finished.length > 0 && (game.finished[0] === 0 || game.finished[0] === 2);
    if (myWin) playGdSfx('win'); else playGdSfx('lose');
    if (myWin && tableRef.current) {
      try { playGdWinEffect(tableRef.current); } catch { /* 特效失败不影响结算 */ }
    }
  }, [game?.phase, game?.finished]);

  const levelName = game ? rankName(game.level) : '-';

  // 各家剩余牌数
  const counts = game ? game.hands.map((h) => h.length) : [0, 0, 0, 0];
  const myTeamCount = game ? counts[0] + counts[2] : 0;
  const oppTeamCount = game ? counts[1] + counts[3] : 0;

  // 出牌区只显示每位玩家当前轮（roundId 匹配）最近一手；上一轮记录即使残留也不显示，一圈结束整体清空
  const roundPlaysOf = (p: number) => {
    if (!game || game.roundPlays.length === 0) return [];
    const mine = game.roundPlays.filter((pl) => pl.player === p && pl.roundId === game.roundId);
    return mine.length > 0 ? [mine[mine.length - 1]] : [];
  };
  const renderRoundPlays = (p: number) => {
    if (!game) return null;
    const plays = roundPlaysOf(p);
    if (plays.length === 0) return null;
    return (
      <div className="gd-play-area">
        {plays.map((pl) => {
          const isLatest = game.lastPlayBy === pl.player && !game.roundEnded;
          const info = analyzePlay(pl.cards, game.level);
          return (
            <div
              key={`${pl.player}-${pl.cards[0]?.id ?? 0}-${pl.cards.length}`}
              className={`gd-play-hand ${isLatest ? 'gd-latest' : ''}`}
            >
              <span className="gd-play-hand-name">{NAMES[pl.player]}</span>
              <div className="gd-play-cards-row">
                {pl.cards.map((c) => (
                  <GuandanCardFace key={c.id} card={c} level={game.level} size="mini" />
                ))}
              </div>
              {info && <span className="gd-play-type">{describePlay(info)}</span>}
            </div>
          );
        })}
      </div>
    );
  };

  // 点击理牌分组名称：整组选中（已全选则取消）
  const selectGroup = (cards: GCard[]) => {
    const ids = cards.map((c) => c.id);
    const all = ids.every((id) => selected.includes(id));
    setSelected((prev) => (all ? prev.filter((id) => !ids.includes(id)) : ids));
    if (!all) { playGdSfx('select'); gdVibrate(8); }
  };

  // 选牌不再受轮次限制：等对手时也能理牌/预选，轮到自己直接出（doPlay 已有 isMyTurn 守门）
  const toggleCard = useCallback((id: number) => {
    if (dealing) return;
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    playGdSfx('select');
    gdVibrate(8);
  }, [dealing]);

  const toggleSfx = () => {
    const next = !sfxOn;
    setSfxOn(next);
    setGdSfxOn(next);
  };
  const toggleVib = () => {
    const next = !vibOn;
    setVibOn(next);
    setGdVibrateOn(next);
  };

  const canPass = game?.lastPlay != null && isMyTurn;

  if (!game) return <div className="module-loading">发牌中…</div>;

  // 头游：第一个出完牌的玩家；对家（搭档）= 头游 ^ 2（0↔2、1↔3）
  // 明牌规则：仅本方（我方 0 或队友 2）头游时，把本队另一人的剩余手牌明牌给本方看；对手头游不泄露对手牌
  const headSeat = game.finished.length > 0 ? game.finished[0] : -1;
  const partnerSeat = headSeat >= 0 ? headSeat ^ 2 : -1;
  const showPartnerCards = headSeat >= 0 && (headSeat === 0 || headSeat === 2) && partnerSeat !== 0;

  // 结算名次：finished 顺序；双下提前结束时按剩余手牌数补齐 3、4 名
  const finalOrder = (() => {
    const order = [...game.finished];
    if (order.length < 4) {
      const rest = [0, 1, 2, 3]
        .filter((s) => !order.includes(s))
        .sort((a, b) => game.hands[a].length - game.hands[b].length);
      order.push(...rest);
    }
    return order;
  })();
  // 胜方：打 A 局须双上过 A（winnerTeam===0）；普通局头游所在队即胜
  const myTeamWin = game.winnerTeam != null
    ? game.winnerTeam === 0
    : levelBeforeRef.current !== 14 && finalOrder.length > 0 && (finalOrder[0] === 0 || finalOrder[0] === 2);

  // 对家明牌（头游后统一渲染，人机 / 联机共用同一套小牌面）
  const renderPartnerCards = (seat: number) => {
    if (!showPartnerCards || partnerSeat !== seat) return null;
    return (
      <div className="gd-partner-cards">
        <span className="gd-partner-label">🤝 对家牌面</span>
        <div className="gd-partner-cards-row">
          {game.hands[seat].map((c) => (
            <GuandanCardFace key={c.id} card={c} level={game.level} size="mini" />
          ))}
          {game.hands[seat].length === 0 && <span className="gd-partner-empty">已出完</span>}
        </div>
      </div>
    );
  };

  // 席位剩余张数（始终显示 + 环形进度）
  const seatCount = (seat: number) => {
    if (game.finished.includes(seat)) return null;
    const n = counts[seat];
    return (
      <span
        className={`gd-seat-count ${n <= 10 ? 'gd-count-low' : ''}`}
        style={{ ['--p' as string]: Math.round((n / 27) * 100) } as CSSProperties}
      >
        {n} 张
      </span>
    );
  };

  // 扇形/弧线：每行独立计算（窄屏两行时每行各自成弧）
  const arcOf = (row: GCard[]) => (i: number) => {
    if (row.length < 8) return 0;
    const m = (row.length - 1) / 2;
    const t = m === 0 ? 0 : (i - m) / m;
    return Math.round(t * t * (row.length >= 20 ? 5 : 4));
  };
  const fanOf = (len: number) => (len >= 20 ? 0.35 : len >= 12 ? 0.55 : 0.8);

  return (
    <div ref={tableRef} className={`gd-table gd3-stage ${floating ? 'gd-floating' : ''} ${!isMyTurn ? 'gd-watching' : ''}`} onClick={requestFullscreenOnGesture}>
      {/* 独立全屏舞台：左上角 ☰ 菜单（理牌/提示/记录/重开/退出） */}
      {(
        <>
          <button
            className={`gd-top-handle ${menuOpen ? 'active' : ''}`}
            onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            title="游戏功能"
            aria-label="游戏功能"
          >
            <span className="gd-handle-bar" />
            <span className="gd-handle-bar" />
            <span className="gd-handle-bar" />
          </button>
          <div className={`gd-menu-panel ${menuOpen ? 'open' : ''}`} onClick={(e) => e.stopPropagation()}>
            <div className="gd-menu-grid">
              <button
                className="gd-menu-btn"
                onClick={() => {
                  doOneKeySort();
                  setMenuOpen(false);
                }}
              >
                {sortMode === 'rank' ? '🃏 一键理牌' : `🔄 方案${sortScheme + 1}/4`}
              </button>
              <button
                className="gd-menu-btn"
                onClick={() => {
                  setMenuOpen(false);
                  if (!openGameWindow('gd-ai')) {
                    window.alert('浏览器拦截了独立窗口，请允许本站弹出窗口后重试');
                  }
                }}
              >
                🪟 独立窗口
              </button>
              <button className="gd-menu-btn" onClick={() => { applyHint(); setMenuOpen(false); }} disabled={!isMyTurn}>
                💡 提示
              </button>
              <button className="gd-menu-btn" onClick={() => { setShowHistory(true); setMenuOpen(false); }}>
                📋 牌局记录
              </button>
              <button className="gd-menu-btn" onClick={() => { startNew(game.level, game.aStrikes || 0, game.tributePlan, game.phase === 'over' ? game.finished[0] : undefined); setMenuOpen(false); }}>
                🔄 重新发牌
              </button>
              <button
                className={`gd-menu-btn gd-menu-toggle ${sfxOn ? '' : 'gd-menu-off'}`}
                onClick={toggleSfx}
                aria-pressed={sfxOn}
              >
                {sfxOn ? '🔊 音效开' : '🔇 音效关'}
              </button>
              <button
                className={`gd-menu-btn gd-menu-toggle ${vibOn ? '' : 'gd-menu-off'}`}
                onClick={toggleVib}
                aria-pressed={vibOn}
              >
                {vibOn ? '📳 震动开' : '📴 震动关'}
              </button>
              <button className="gd-menu-btn danger" onClick={() => { if (onExit) onExit(); else { setFloating(false); try { exitFullscreen(); } catch { /* 忽略 */ } } }}>
                🚪 退出游戏
              </button>
            </div>
            <div className="gd-menu-hint">点击棋盘任意位置关闭面板</div>
          </div>
        </>
      )}
      {/* 顶部状态条 */}
      <div className="gd-topbar">
        <span className="gd-info">🎯 打 <b className="gd-level">{levelName}</b></span>
        <span className="gd-info">🃏 变牌 <b className="gd-wild-gold">红桃{levelName}</b></span>
        <span className="gd-info">我方 <b>{myTeamCount}</b> 张</span>
        <span className="gd-info">对方 <b>{oppTeamCount}</b> 张</span>
      </div>
      {game.gongMessage && <div className="gd-gong-bar">{game.gongMessage}</div>}

      {/* 玩家信息区 + 四方位出牌区 */}
      <div className="gd-seats">
        {/* 队友（上·北） */}
        <div className={`gd-seat gd-seat-top ${game.current === 2 ? 'gd-active' : ''}`}>
          <span className="gd-seat-name">🤝 队友<em className="gd-rank">宗师III</em></span>
          {headSeat === 2 && <span className="gd-head-tag">🏆 头游</span>}
          {seatCount(2)}
          {thinkingSeat === 2 && <span className="gd-seat-thinking"><i /><i /><i /></span>}
          {game.roundPass.includes(2) && <span className="gd-pass-tag">不出</span>}
          {game.finished.includes(2) && <span className="gd-finished-tag">已出完</span>}
        </div>
        {renderPartnerCards(2)}
        <div className="gd-play-area gd-play-north">{renderRoundPlays(2)}</div>
        {/* 对手（左·西 / 右·东） + 中央轮状态 */}
        <div className="gd-side-row">
          <div className="gd-side-col">
            <div className={`gd-seat gd-seat-left ${game.current === 3 ? 'gd-active' : ''}`}>
              <span className="gd-seat-name">😈 对手B<em className="gd-rank">大师IV</em></span>
              {headSeat === 3 && <span className="gd-head-tag">🏆 头游</span>}
              {seatCount(3)}
              {thinkingSeat === 3 && <span className="gd-seat-thinking"><i /><i /><i /></span>}
              {game.roundPass.includes(3) && <span className="gd-pass-tag">不出</span>}
              {game.finished.includes(3) && <span className="gd-finished-tag">已出完</span>}
            </div>
            {renderPartnerCards(3)}
            <div className="gd-play-area gd-play-west">{renderRoundPlays(3)}</div>
          </div>
          <div className="gd-center-play">
            {game.phase === 'over' ? <span className="gd-freetext">{game.resultText}</span> :
              game.lastPlay ? <span className="gd-freetext">跟牌：{NAMES[game.lastPlay.player]}</span> :
              <span className="gd-freetext">自由出牌</span>}
          </div>
          <div className="gd-side-col">
            <div className={`gd-seat gd-seat-right ${game.current === 1 ? 'gd-active' : ''}`}>
              <span className="gd-seat-name">😈 对手A<em className="gd-rank">大师II</em></span>
              {headSeat === 1 && <span className="gd-head-tag">🏆 头游</span>}
              {seatCount(1)}
              {thinkingSeat === 1 && <span className="gd-seat-thinking"><i /><i /><i /></span>}
              {game.roundPass.includes(1) && <span className="gd-pass-tag">不出</span>}
              {game.finished.includes(1) && <span className="gd-finished-tag">已出完</span>}
            </div>
            {renderPartnerCards(1)}
            <div className="gd-play-area gd-play-east">{renderRoundPlays(1)}</div>
          </div>
        </div>
      </div>

      {/* 操作区 */}
      <div
        key={invalidAt}
        ref={setActionsEl}
        className={`gd-actions ${game.finished.includes(0) ? 'gd-actions-finished' : ''} ${invalidAt ? 'gd-shake' : ''}`}
      >
        <span className="gd-turn-hint" aria-live="polite">
          {game.phase === 'over' ? game.resultText
            : game.finished.includes(0)
              ? (headSeat === 0
                ? '🏆 你已头游！' + (game.finished.length < 4 ? ' 明牌查看对家剩余牌' : '')
                : `✅ 你已${game.finished.indexOf(0) + 1}游，等待其他玩家…`)
              : isMyTurn
                ? (canPlay ? '🖐 轮到你出牌（选牌后点"出牌"）'
                  : game.lastPlay ? '🙅 没有牌大过上家（可点"不出"过牌）'
                  : '🖐 轮到你出牌')
                : selectedCards.length > 0
                  ? `已选 ${selectedCards.length} 张 · 轮到你即可出牌`
                  : `等待 ${NAMES[game.current]} 出牌…`}
        </span>
        {/* 选牌即识别牌型：是什么牌型 / 能不能压 */}
        {selText && (
          <span className={`gd-sel-chip ${selInfo && selBeats ? '' : 'gd-sel-bad'}`}>{selText}</span>
        )}
        {/* 已出完玩家：完全隐藏出牌操作按钮，避免误触和混淆 */}
        {!game.finished.includes(0) && game.phase === 'playing' && (
          <>
            <button className="gd-btn gd-btn-pass" onClick={doPass} disabled={!canPass}>不出</button>
            <button className="gd-btn gd-btn-hint" onClick={applyHint} disabled={!isMyTurn}>提示</button>
            <button className="gd-btn gd-btn-play gd-btn-primary" onClick={doPlay} disabled={!canPlay}>出牌</button>
          </>
        )}
        {/* 已出完玩家：理牌/恢复理牌对已无手牌的玩家无意义，一并隐藏 */}
        {!game.finished.includes(0) && (
          <button
            className="gd-btn gd-btn-sort"
            onClick={doOneKeySort}
          >
            {sortMode === 'rank' ? '一键理牌' : `方案${sortScheme + 1}/4`}
          </button>
        )}
        {!game.finished.includes(0) && sortMode === 'grouped' && (
          <button className="gd-btn gd-btn-sort gd-btn-restore" onClick={restoreSort}>↩️ 恢复理牌</button>
        )}
      </div>

      {/* 我方（南）出牌区：手牌上方 */}
      <div className="gd-play-area gd-play-south">{renderRoundPlays(0)}</div>

      {/* 手牌区：按类型竖排 / 普通排序（27 张自适应单行 + 扇形 + 选中留缝） */}
      {sortMode === 'grouped' ? (
        <div className="gd-hand gd-hand-grouped" ref={setHandEl}>
          {groupedHand.map((g, gi) => (
            <div className="gd-hand-group" key={gi}>
              <div className="gd-hand-group-cards">
                {g.cards.map((c, ci) => (
                  <GuandanCardFace
                    key={c.id}
                    card={c}
                    level={game.level}
                    selected={selected.includes(c.id)}
                    dealIndex={ci}
                    onToggle={toggleCard}
                  />
                ))}
              </div>
              <span
                className={`gd-hand-group-label ${g.cards.every((c) => selected.includes(c.id)) ? 'gd-group-selected' : ''}`}
                onClick={() => selectGroup(g.cards)}
              >
                {g.label}
              </span>
            </div>
          ))}
          {me.length === 0 && <div className="gd-hand-empty">牌已出完</div>}
        </div>
      ) : (
        <div ref={setHandEl} className={`gd-hand ${dealing ? 'gd-dealing' : ''}`}>
          {handRows.map((row, ri) => (
            <div
              className="gd-hand-row"
              key={ri}
              style={{ ['--gd-n' as string]: row.length } as CSSProperties}
            >
              {row.map((c, i) => (
                <GuandanCardFace
                  key={c.id}
                  card={c}
                  level={game.level}
                  selected={selected.includes(c.id)}
                  dealIndex={ri * 14 + i}
                  shift={row.slice(0, i).filter((x) => selected.includes(x.id)).length * 9}
                  rotate={(i - (row.length - 1) / 2) * fanOf(row.length)}
                  arc={arcOf(row)(i)}
                  onToggle={toggleCard}
                />
              ))}
            </div>
          ))}
          {sortedHand.length === 0 && <div className="gd-hand-empty">牌已出完</div>}
        </div>
      )}

      {/* 牌局记录面板：容器内居中显示，遮罩仅覆盖棋盘 */}
      {showHistory && (
        <div className="gd-overlay" onClick={() => setShowHistory(false)}>
          <div className="gd-overlay-card gd-history-card" onClick={(e) => e.stopPropagation()}>
            <h2>📋 牌局记录</h2>
            {historyList.length === 0 ? (
              <p className="gd-history-empty">暂无对局记录，完成一局掼蛋后自动保存（最近 10 局）</p>
            ) : (
              <div className="gd-history-list">
                {historyList.map((rec) => (
                  <div key={rec.id} className={`gd-history-item ${rec.result === 'win' ? 'gd-history-win' : 'gd-history-loss'}`}>
                    <div className="gd-history-head">
                      <span className="gd-history-result">{rec.result === 'win' ? '🏆 胜' : '💔 负'}</span>
                      <span className="gd-history-text">{rec.resultText}</span>
                      <span className="gd-history-meta">过 {rankName(rec.level)} · {rec.moves.length} 手 · {new Date(rec.ts).toLocaleString()}</span>
                    </div>
                    <div className="gd-history-moves">
                      {rec.moves.map((m, i) => (
                        <span key={i} className="gd-history-move">
                          <b>{SEAT_NAMES_SHORT[m.player]}</b>
                          {m.action === 'pass' ? ' 过' : ` ${m.type ?? ''}${m.cards ? `[${m.cards.join(' ')}]` : ''} →${m.countAfter}张`}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="gd-overlay-btns">
              {historyList.length > 0 && <button className="gd-btn gd-btn-primary" onClick={exportHistory}>⬇️ 导出记录</button>}
              <button className="gd-btn" onClick={() => setShowHistory(false)}>关闭</button>
            </div>
          </div>
        </div>
      )}

      {/* 结算/升级弹层：独立组件（名次榜 + 升级 + 连胜/ELO + 复盘） */}
      {game.phase === 'over' && (
        <div className="gd-overlay">
          <div className={`gd-overlay-card ${myTeamWin ? 'gd-overlay-win-card' : ''}`}>
            <GuandanResultPanel
              resultText={game.resultText}
              level={game.level}
              levelBefore={levelBeforeRef.current}
              win={myTeamWin}
              order={finalOrder.map((seat) => ({ name: NAMES[seat], mine: seat === 0 || seat === 2 }))}
              moves={recordRef.current}
              seatNames={NAMES}
              profile={learningProfile}
              nextLabel="开始下一局"
              onNext={() => startNew(game.level, game.aStrikes || 0, game.tributePlan, game.finished[0])}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default GuandanGame;
