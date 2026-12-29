/**
 * 统一 AI 决策上下文组装（M4 / ENG-GD-M4-AI-IMPL · Phase 0）
 *
 * 单机（GuandanGame.tsx）、联机 P2P（GuandanOnlineGame.tsx）、服务端（server/guandan.js）
 * 三处均调用本纯函数，杜绝 ctx 组装分叉（保护 C6 双端等价与 L1/L3 parity）。
 *
 * 严格不修改 GDGameState 结构：记牌数据从已有统一 state 的 roundPlays / tributeInfo /
 * tributePlan 派生，可选追加外部历史（history），不影响 validateGDState 与 parity 19 字段白名单。
 */

import { type GCard, analyzePlay } from './core.ts';
import type { GDGameState } from './room.ts';
import { type AIDecisionContext, type GDAIDifficulty } from '../guandanAI.ts';
import {
  type AIPlayStyle, type GDPlayRecord, type GDTributeContext,
  type PlayedCounts, countPlayedCards, getAICapability,
} from './tactics.ts';

export interface BuildAIDecisionContextOptions {
  difficulty: GDAIDifficulty;
  /** 学习档案评估权重注入（仅单机），由 aiDecide 合并回写 difficulty/mistakeChance/thinkDelay */
  configOverride?: AIDecisionContext['configOverride'];
  /** 可选外部累计出牌流水；不传则仅用当前 state 可见流水，保证三端同构 */
  history?: readonly GDPlayRecord[];
  /** 风格（可选，扩展位） */
  style?: AIPlayStyle;
  /** 职业战术总开关：真实对局置 true；未传默认 true */
  proTactics?: boolean;
}

/** 从 GDGameState 派生当前可见出牌流水（不改动 state） */
export function derivePlayHistory(state: GDGameState): GDPlayRecord[] {
  const out: GDPlayRecord[] = [];
  for (const rp of state.roundPlays ?? []) {
    out.push({
      round: rp.roundId ?? state.roundId,
      player: rp.player,
      action: 'play',
      cards: rp.cards,
      type: analyzePlay(rp.cards, state.level)?.type,
    });
  }
  // 进贡牌是双方可见的公开信息，纳入记牌统计
  for (const ex of state.tributeInfo?.exchanges ?? []) {
    if (ex.given) {
      out.push({ round: -1, player: ex.from, action: 'play', cards: [ex.given] });
    }
    if (ex.back) {
      out.push({ round: -1, player: ex.to, action: 'play', cards: [ex.back] });
    }
  }
  return out;
}

/** 从 GDGameState 派生进贡上下文 */
export function deriveTributeContext(state: GDGameState, seat: number): GDTributeContext | undefined {
  const info = state.tributeInfo;
  const plan = state.tributePlan;
  if (!info && (!plan || plan.length === 0)) return undefined;
  const exchanges = info?.exchanges ?? [];
  const myGave: GCard[] = exchanges.filter((e) => e.from === seat && e.given).map((e) => e.given!);
  const myReceived: GCard[] = exchanges.filter((e) => e.to === seat && e.back).map((e) => e.back!);
  const receiverSeats = [...new Set([...(plan ?? []).map((p) => p.to), ...exchanges.map((e) => e.to)])];
  return {
    leadSeat: info?.leadSeat ?? state.turnStart ?? state.current,
    anti: !!info?.anti,
    doubleGong: (plan?.length ?? 0) >= 2 || (info?.exchanges?.length ?? 0) >= 2,
    myGave,
    myReceived,
    receiverSeats,
  };
}

export function buildAIDecisionContext(
  state: GDGameState,
  seat: number,
  opts: BuildAIDecisionContextOptions,
): AIDecisionContext {
  const history: GDPlayRecord[] = [...derivePlayHistory(state), ...(opts.history ?? [])];
  const playedCounts: PlayedCounts = countPlayedCards(history, state.level);
  const proTactics = opts.proTactics !== false;
  return {
    hand: state.hands[seat],
    level: state.level,
    mySeat: seat,
    lastPlay: state.lastPlay,
    lastPlayBy: state.lastPlayBy,
    handCounts: state.hands.map((h) => h.length),
    finished: [...state.finished],
    roundPass: [...state.roundPass],
    difficulty: opts.difficulty,
    ...(opts.configOverride ? { configOverride: opts.configOverride } : {}),
    // 能力位只由 difficulty 决定；configOverride 不参与能力计算
    capability: getAICapability(opts.difficulty),
    proTactics,
    history,
    playedCounts,
    tributeContext: deriveTributeContext(state, seat),
    ...(opts.style ? { style: opts.style } : {}),
  };
}
