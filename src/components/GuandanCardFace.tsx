import { memo } from 'react';
import type { CSSProperties } from 'react';
import { GuandanJoker } from './GuandanJoker';
import {
  type GCard, type PlayInfo, type PlayType,
  SUIT_SYMBOL, rankName, levelRank, isWild,
} from '../engine/guandan/core';

/**
 * 掼蛋统一牌面组件
 * - hand：手牌（大牌面，只渲染左上角点数 + 中央花色，省掉被压叠遮住的右下角）
 * - mini：出牌区 / 对家明牌（小牌面）
 * - 两个掼蛋模块（人机 / 联机）共用，避免出牌区出现两套牌面
 */

export const GD_TYPE_LABEL: Record<PlayType, string> = {
  SINGLE: '单张',
  PAIR: '对子',
  TRIPLE: '三张',
  TRIPLE_PAIR: '三带二',
  STRAIGHT: '顺子',
  PAIR_SEQ: '连对',
  PLANE: '钢板',
  BOMB: '炸弹',
  STRAIGHT_FLUSH: '同花顺',
  ROCKET: '天王炸',
};

/** 牌型中文名 + 张数（炸弹/同花顺/王炸带倍数） */
export function describePlay(info: PlayInfo | null | undefined): string {
  if (!info) return '';
  const n = info.cards.length;
  const base = GD_TYPE_LABEL[info.type] ?? info.type;
  if (info.type === 'BOMB' || info.type === 'STRAIGHT_FLUSH' || info.type === 'ROCKET') {
    return `${base} ×${n}`;
  }
  return `${base} ${n} 张`;
}

function cardLabel(card: GCard, level: number): string {
  if (card.k !== undefined) return card.k === 1 ? '大王' : '小王';
  const suit = SUIT_SYMBOL[card.s] ?? '';
  const tags: string[] = [];
  if (isWild(card, level)) tags.push('万能牌');
  else if (card.r === levelRank(level)) tags.push('级牌');
  return `${suit}${rankName(card.r)}${tags.length ? '，' + tags.join('，') : ''}`;
}

interface Props {
  card: GCard;
  level: number;
  size?: 'hand' | 'mini';
  selected?: boolean;
  /** 发牌错峰序号 */
  dealIndex?: number;
  /** 选中留缝：向右偏移（px） */
  shift?: number;
  /** 扇形角度（deg） */
  rotate?: number;
  /** 弧线抬升（px） */
  arc?: number;
  onToggle?: (id: number) => void;
}

export const GuandanCardFace = memo(function GuandanCardFace({
  card, level, size = 'hand', selected = false, dealIndex = 0, shift = 0, rotate = 0, arc = 0, onToggle,
}: Props) {
  const wild = isWild(card, level);
  const isLevel = card.k === undefined && card.r === levelRank(level);
  const red = card.s === 'H' || card.s === 'D';
  const hand = size === 'hand';

  const cls = [
    hand ? 'gd-card' : 'gd-mini-card',
    selected ? 'gd-selected' : '',
    card.k !== undefined
      ? (card.k === 1 ? (hand ? 'gd-card-joker' : 'gd-mini-joker') : (hand ? 'gd-card-small-joker' : 'gd-mini-small-joker'))
      : '',
    hand && isLevel ? 'gd-card-level' : '',
    red ? 'gd-red' : 'gd-black',
    wild ? 'gd-wild' : '',
  ].filter(Boolean).join(' ');

  const style = {
    '--gd-i': dealIndex,
    '--gd-shift-x': `${shift}px`,
    '--gd-rot': `${rotate}deg`,
    '--gd-arc': `${arc}px`,
    zIndex: dealIndex + 1,
  } as CSSProperties;

  const rankText = card.k !== undefined ? (card.k === 1 ? 'JOKER' : 'joker') : rankName(card.r);

  if (!hand) {
    return (
      <span className={cls} style={style} role="img" aria-label={cardLabel(card, level)}>
        <span className="gd-mini-rank">{card.k !== undefined ? (card.k === 1 ? '大王' : '小王') : rankName(card.r)}</span>
        {card.k === undefined && <span className="gd-mini-suit">{SUIT_SYMBOL[card.s]}</span>}
        {isLevel && <span className="gd-mini-level">级</span>}
        {wild && <span className="gd-wild-tag">变</span>}
      </span>
    );
  }

  return (
    <button
      type="button"
      className={cls}
      style={style}
      onClick={() => onToggle?.(card.id)}
      aria-pressed={selected}
      aria-label={`${cardLabel(card, level)}${selected ? '，已选中' : ''}`}
    >
      <span className="gd-card-corner gd-corner-tl">
        <span className="gd-card-rank">{rankText}</span>
        {card.k === undefined && <span className="gd-card-suit">{SUIT_SYMBOL[card.s]}</span>}
      </span>
      <span className="gd-card-center">
        {card.k !== undefined ? <GuandanJoker big={card.k === 1} /> : SUIT_SYMBOL[card.s]}
      </span>
      {isLevel && <span className="gd-card-level-tag">级</span>}
      {wild && <span className="gd-wild-tag">变</span>}
    </button>
  );
});
