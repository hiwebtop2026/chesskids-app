/**
 * 掼蛋「选牌口径 + 提示循环」纯函数核（M2 核心归一）
 *
 * 单机 GuandanGame 与联机 GuandanOnlineGame 曾各自写一份
 * `analyzePlay(lastPlay.cards)` / `canBeat(prevInfo, selInfo)` / `selText`，
 * 以及各自的 3-refs 连续点击提示循环；联机还内联了 allBeats 旧副本。
 * 本模块把全部纯逻辑收敛为唯一来源，可被 Vitest 直接调用（无 React / DOM 依赖）：
 * - deriveLastPlayInfo / evaluateSelection / selectionText：lastPlay 与 canPlay 口径
 * - smallestLeadIds / smallestLegalHintIds：无上家牌时的最小单张、单次提示
 * - hintCycleKey / hintBeatIds / advanceHintCycle / nextHintSelection：循环推进与 key 失效
 *
 * React hook（src/modules/guandan/useGdHint.ts）只负责 refs 与组件绑定。
 * 保持与 room.ts / core.ts 一致：纯 TS，无 DOM / React / Node 依赖。
 */
import {
  allBeats, analyzePlay, canBeat, cardVal, findSmallestBeat, groupByR,
  type GCard, type PlayInfo,
} from './core.ts';

/** 状态里的上一手牌（room.ts GDGameState.lastPlay 的形状） */
export interface GdLastPlayLike {
  player: number;
  cards: GCard[];
}

/**
 * 由状态中的 lastPlay.cards + level 派生牌型分析结果。
 * M2B 已确立「派生不写回状态」，这里是两端的唯一派生入口。
 */
export function deriveLastPlayInfo(lastPlay: GdLastPlayLike | null | undefined, level: number): PlayInfo | null {
  return lastPlay ? analyzePlay(lastPlay.cards, level) : null;
}

export interface SelectionVerdict {
  /** 选中牌成型，且能压过上家（或本轮自由出牌） */
  selBeats: boolean;
  /** 纯规则意义上的「可以出牌」，不含轮次门禁 */
  canPlay: boolean;
}

/**
 * 选牌判定：唯一口径，等价原联机 `!!selInfo && (!prevInfo || canBeat(prevInfo, selInfo))`。
 * 原单机写作 `!lastPlay || (lastPlayInfo ? canBeat(...) : false)`，
 * 因为 lastPlayInfo 本身就是由 lastPlay.cards 派生的，在所有可达状态下两者等价
 * （lastPlay 只可能来自经校验的合法出牌，不会出现「存在却无法识别」）。
 *
 * canPlay 不含 isMyTurn：单机直接用于按钮，联机在 UI 适配层显式 `&& isMyTurn`。
 */
export function evaluateSelection(
  selInfo: PlayInfo | null,
  prevInfo: PlayInfo | null,
): SelectionVerdict {
  const selBeats = !!selInfo && (!prevInfo || canBeat(prevInfo, selInfo));
  return { selBeats, canPlay: !!selInfo && selBeats };
}

/**
 * 选牌提示文案。牌型名称由调用方注入 describePlay，
 * 避免引擎层反向依赖 components（GuandanCardFace）。
 */
export function selectionText(
  selectedCount: number,
  selInfo: PlayInfo | null,
  selBeats: boolean,
  describe: (info: PlayInfo) => string,
): string {
  if (selectedCount === 0) return '';
  if (!selInfo) return `${selectedCount} 张 · 不成牌型`;
  return `${describe(selInfo)}${selBeats ? '' : ' · 压不过上家'}`;
}

// ================================================================
// 提示循环纯函数核
// ================================================================

/** 无上家牌（自由出牌）时的最小单张：按 groupByR 分组，取 cardVal 最小的一张 */
export function smallestLeadIds(hand: GCard[], level: number): number[] {
  let best: GCard[] | null = null;
  for (const gr of groupByR(hand).values()) {
    if (!best || cardVal(gr[0], level) < cardVal(best[0], level)) best = gr.slice(0, 1);
  }
  return best ? best.map((c) => c.id) : [];
}

/** 单次提示：无上家牌 → 最小单张；有上家牌 → 最小能压（含炸弹兜底） */
export function smallestLegalHintIds(
  hand: GCard[],
  level: number,
  lastPlay: GdLastPlayLike | null | undefined,
): number[] {
  if (!lastPlay) return smallestLeadIds(hand, level);
  const prevInfo = deriveLastPlayInfo(lastPlay, level);
  if (!prevInfo) return [];
  const beat = findSmallestBeat(hand, prevInfo, level);
  return beat ? beat.map((c) => c.id) : [];
}

/**
 * 提示循环的缓存 key：`${lastPlayBy}:${牌 id 列表}`。
 * 牌面 id 参与 key，故「同一 lastPlayBy 换了牌面」也会重置循环。
 */
export function hintCycleKey(lastPlayBy: number, cards: GCard[]): string {
  return `${lastPlayBy}:${cards.map((c) => c.id).join(',')}`;
}

/** 所有可压方案（core.allBeats 的 id 化）：同型从小到大 + 炸弹/同花顺/王炸 */
export function hintBeatIds(hand: GCard[], prevInfo: PlayInfo, level: number): number[][] {
  return allBeats(hand, prevInfo, level).map((b) => b.map((c) => c.id));
}

export interface GdHintCycleState {
  /** 上一次生效的 key（空串表示尚未开始循环） */
  key: string;
  /** 当前展示的候选下标（-1 表示尚未开始） */
  idx: number;
  /** key 未变时复用的候选列表 */
  beats: number[][];
}

export const GD_HINT_INITIAL_CYCLE: GdHintCycleState = { key: '', idx: -1, beats: [] };

/**
 * 纯状态推进：key 变化则重置 idx=-1 并采用新 beats，否则复用旧 beats；
 * 之后 `(idx+1) % beats.length` 取下一手；空候选返回 null（不改动选择）。
 */
export function advanceHintCycle(
  state: GdHintCycleState,
  key: string,
  beats: number[][],
): { state: GdHintCycleState; selection: number[] | null } {
  const reset = state.key !== key;
  const nextBeats = reset ? beats : state.beats;
  const fromIdx = reset ? -1 : state.idx;
  if (nextBeats.length === 0) {
    return { state: { key, idx: fromIdx, beats: nextBeats }, selection: null };
  }
  const idx = (fromIdx + 1) % nextBeats.length;
  return { state: { key, idx, beats: nextBeats }, selection: nextBeats[idx] };
}

export interface GdHintInput {
  hand: GCard[];
  level: number;
  lastPlay: GdLastPlayLike | null;
  lastPlayBy: number;
  cycle: GdHintCycleState;
  /** 轮次门禁：非本人回合不响应（两端按钮另有 disabled 兜底） */
  enabled?: boolean;
}

export interface GdHintResult {
  cycle: GdHintCycleState;
  /** 应写入选中态的牌 id；null 表示本次不改变选择 */
  selection: number[] | null;
}

/**
 * 「点击提示」的完整纯逻辑（hook 只把结果写回 React 状态）。
 * - enabled=false：不动状态、不选牌
 * - 无上家牌：给出最小单张（不进循环，与原两端一致）
 * - 有上家牌但牌型无法识别：不选牌
 * - 有上家牌：key 失效时重算 allBeats，否则复用缓存，再推进循环
 */
export function nextHintSelection(input: GdHintInput): GdHintResult {
  const { hand, level, lastPlay, lastPlayBy, cycle, enabled = true } = input;
  if (!enabled) return { cycle, selection: null };
  if (!lastPlay) {
    const ids = smallestLeadIds(hand, level);
    return { cycle, selection: ids.length ? ids : null };
  }
  const prevInfo = deriveLastPlayInfo(lastPlay, level);
  if (!prevInfo) return { cycle, selection: null };
  const key = hintCycleKey(lastPlayBy, lastPlay.cards);
  const beats = cycle.key === key ? cycle.beats : hintBeatIds(hand, prevInfo, level);
  const advanced = advanceHintCycle(cycle, key, beats);
  return { cycle: advanced.state, selection: advanced.selection };
}
