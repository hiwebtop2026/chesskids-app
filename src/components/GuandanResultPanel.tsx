import { useMemo } from 'react';
import { rankName } from '../engine/guandan/core';
import { GD_TYPE_LABEL } from './GuandanCardFace';

/**
 * 掼蛋结算面板（独立组件，人机 / 联机共用）
 * - 名次榜（头游→末游，本方高亮）
 * - 升级信息（级别变化 + 升几级徽章）
 * - 战绩（ELO / 当前连胜 / 最高连胜，仅人机有学习档案）
 * - 复盘（本局最近几手：谁、出了什么牌型、剩几张）
 */

export interface GDRankEntry {
  name: string;
  mine: boolean;
}

export interface GDMoveLite {
  round: number;
  player: number;
  action: 'play' | 'pass';
  type?: string;
  cards?: string[];
  countAfter: number;
  /** AI 决策理由与职业口诀标签 */
  reason?: string;
  tactics?: string[];
}

interface Props {
  resultText: string;
  /** 结算后的级别 */
  level: number;
  /** 本局开始时的级别 */
  levelBefore: number;
  win: boolean;
  order: GDRankEntry[];
  moves: GDMoveLite[];
  seatNames: string[];
  profile?: { playerElo: number; winStreak: number; bestStreak: number } | null;
  /** 实际 AI 档位与段位（可玩性可见化） */
  aiDifficultyLabel?: string;
  rankLabel?: string;
  onNext?: () => void;
  nextDisabled?: boolean;
  nextLabel?: string;
  /** 无「下一局」按钮时的提示（联机房主才可开下一局） */
  hint?: string;
  /** 下一局进贡预告（由 gdTributePreview 生成） */
  tributePreview?: string;
}

const RANK_TITLES = ['🏆 头游', '二游', '三游', '末游'];

export function GuandanResultPanel({
  resultText, level, levelBefore, win, order, moves, seatNames, profile,
  aiDifficultyLabel, rankLabel,
  onNext, nextDisabled, nextLabel = '开始下一局', hint, tributePreview,
}: Props) {
  // 升级级数：打 A 时可能回落（负数），单独标注
  const delta = level - levelBefore;
  const recent = useMemo(() => moves.slice(-6), [moves]);

  return (
    <>
      <h2 className={win ? 'gd-result-win-title' : 'gd-result-lose-title'}>{resultText}</h2>

      <div className="gd-result-level">
        <span>当前级别</span>
        <b>过 {rankName(level)}</b>
        {delta > 0 && <span className="gd-up-badge">升 {delta} 级</span>}
        {delta < 0 && levelBefore >= 14 && <span className="gd-down-badge">打 A 未过 · 退回 {rankName(level)} 重打</span>}
        {delta < 0 && levelBefore < 14 && <span className="gd-down-badge">回落 {Math.abs(delta)} 级</span>}
        {delta === 0 && win && levelBefore >= 14 && <span className="gd-up-badge">过 A · 获胜</span>}
        {delta === 0 && win && levelBefore < 14 && <span className="gd-up-badge">保级</span>}
      </div>

      {tributePreview && (
        <div className="gd-result-tribute">{tributePreview}</div>
      )}

      {(profile || aiDifficultyLabel || rankLabel) && (
        <div className="gd-result-stats">
          {aiDifficultyLabel && <span>AI 档位 <b>{aiDifficultyLabel}</b></span>}
          {rankLabel && <span>段位 <b>{rankLabel}</b></span>}
          {profile && <span>ELO <b>{profile.playerElo}</b></span>}
          {profile && <span>当前连胜 <b>{profile.winStreak}</b></span>}
          {profile && <span>最高连胜 <b>{profile.bestStreak}</b></span>}
        </div>
      )}

      <div className="gd-rank-list">
        {order.map((it, i) => (
          <div
            key={`${it.name}-${i}`}
            className={`gd-rank-item ${it.mine ? 'gd-rank-mine' : ''}`}
            style={{ animationDelay: `${i * 70}ms` }}
          >
            <span className="gd-rank-no">{i + 1}</span>
            <span>{it.name}</span>
            <span className="gd-rank-title">{RANK_TITLES[i]}</span>
          </div>
        ))}
      </div>

      {recent.length > 0 && (
        <div className="gd-review">
          <div className="gd-review-head">🔍 本局复盘（最近 {recent.length} 手）</div>
          <div className="gd-review-list">
            {recent.map((m, i) => (
              <span key={i} className="gd-review-item">
                <em>{seatNames[m.player]}</em>
                {m.action === 'pass'
                  ? ' 不出'
                  : ` ${m.type ? (GD_TYPE_LABEL[m.type as keyof typeof GD_TYPE_LABEL] ?? m.type) : ''}${m.cards && m.cards.length ? `[${m.cards.join(' ')}]` : ''} → 剩 ${m.countAfter} 张`}
                {(m.reason || (m.tactics && m.tactics.length > 0)) && (
                  <span className="gd-review-ai-meta">
                    {m.reason && <span className="gd-review-reason">{m.reason}</span>}
                    {(m.tactics ?? []).map((t) => <span key={t} className="gd-tactic-tag">{t}</span>)}
                  </span>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="gd-overlay-btns">
        {onNext && (
          <button className="gd-btn gd-btn-primary" onClick={onNext} disabled={nextDisabled}>{nextLabel}</button>
        )}
        {hint && <p className="gd-online-tip">{hint}</p>}
      </div>
    </>
  );
}
