/**
 * 掼蛋「提示 / 连续点击提示循环」共享 hook（M2 核心归一）
 *
 * 单机 GuandanGame 与联机 GuandanOnlineGame 原各写一份 3 refs + key 循环，
 * 联机还额外内联了 bombCandidates / allBeats 的旧副本。这里两端复用同一 hook：
 * - 全部纯逻辑（最小单张、key 失效重置、(idx+1)%beats.length、allBeats 枚举）
 *   在 src/engine/guandan/selection.ts，可被 Vitest 直接调用；
 * - 本文件只做 refs + React 绑定（useRef / useCallback / onSelect）。
 */
import { useCallback, useRef } from 'react';
import { type GCard } from '../../engine/guandan/core.ts';
import {
  GD_HINT_INITIAL_CYCLE, nextHintSelection, smallestLegalHintIds,
  type GdHintCycleState, type GdLastPlayLike,
} from '../../engine/guandan/selection.ts';

export interface UseGdHintOptions {
  /** 当前玩家手牌 */
  hand: GCard[];
  level: number;
  lastPlay: GdLastPlayLike | null;
  lastPlayBy: number;
  /** 轮次门禁：非本人回合不响应（两端 UI 按钮另有 disabled 兜底） */
  enabled?: boolean;
  /** 把提示结果写回选中态 */
  onSelect: (ids: number[]) => void;
}

export interface GdHintApi {
  /** 单个最小合法出牌（无上家 → 最小单张；有上家 → 最小能压） */
  hint: () => number[];
  /** 连续点击：在同一手牌/同一 lastPlay 下循环切换所有可压方案 */
  applyHint: () => void;
}

export function useGdHint({
  hand, level, lastPlay, lastPlayBy, enabled = true, onSelect,
}: UseGdHintOptions): GdHintApi {
  const cycleRef = useRef<GdHintCycleState>({ ...GD_HINT_INITIAL_CYCLE });

  const hint = useCallback(
    () => smallestLegalHintIds(hand, level, lastPlay),
    [hand, level, lastPlay],
  );

  const applyHint = useCallback(() => {
    const result = nextHintSelection({
      hand, level, lastPlay, lastPlayBy, cycle: cycleRef.current, enabled,
    });
    cycleRef.current = result.cycle;
    if (result.selection) onSelect(result.selection);
  }, [hand, level, lastPlay, lastPlayBy, enabled, onSelect]);

  return { hint, applyHint };
}
