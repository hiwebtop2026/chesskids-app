import { GuandanCardFace } from './GuandanCardFace';
import { gdCardText, gdReturnableCards, type GDTributeInfo } from '../engine/guandan/room';
import { cardVal, type GCard } from '../engine/guandan/core';

interface Props {
  info: GDTributeInfo;
  names: string[];
  level: number;
  onConfirm: () => void;
  /** 联机等待其他玩家确认时禁用按钮 */
  disabled?: boolean;
  confirmLabel?: string;
  /** 本端手牌：提供后，本端作为某路受贡方可在弹层内自行点选还贡牌 */
  hand?: GCard[];
  /** 本端座位：用于判断是否为某路受贡方 */
  returnSeat?: number | null;
  /** 改选还贡牌回调（cardId 为本端手牌中的牌 id） */
  onReturnChoice?: (cardId: number) => void;
  /** 候选牌区域提示/兜底说明 */
  returnHint?: string;
}

/**
 * 进贡 / 还贡环节确认弹层（单机、联机共用）
 * - 新一局带进贡计划时，必须先确认本局进贡/还贡明细（或抗贡结果）才允许出牌
 * - 进贡/还贡在发牌时已由 gdNewGame 完成默认交换；真人受贡方可在此自行改选 ≤10 非变牌
 * - AI 受贡方仍使用发牌期默认还贡（最小 ≤10 非变牌，兜底最小非变牌）
 */
export function GuandanTributeGate({
  info, names, level, onConfirm, disabled = false, confirmLabel = '确认，开始出牌',
  hand, returnSeat = null, onReturnChoice, returnHint,
}: Props) {
  const nameOf = (s: number) => names[s] || `座位${s + 1}`;
  const lead = typeof info.leadSeat === 'number' ? info.leadSeat : 0;
  const title = info.anti ? '🔄 抗贡环节' : '📮 进贡 / 还贡环节';
  const canChoose = !info.anti && hand !== undefined && returnSeat !== null && !!onReturnChoice;
  return (
    <div className="gd-overlay gd-tribute-overlay">
      <div className="gd-overlay-card gd-tribute-card" role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {info.anti ? (
          <p className="gd-tribute-summary">
            {info.payers.map(nameOf).join('、') || '进贡方'} 共持有两张大王，<b>抗贡成功</b>！本局免进贡、免还贡。
          </p>
        ) : (
          <>
            <p className="gd-tribute-summary">请确认进贡 / 还贡明细，受贡方可改选 ≤10 的非变牌：</p>
            <div className="gd-tribute-list">
              {info.exchanges.map((ex, i) => {
                // 本端是该路受贡方时列出全部合法还贡牌；刚收到的进贡牌不能原样还回，故不列为候选。
                // 当前已还出的 ex.back 不在受贡方手牌中，单独并入候选以便高亮并保持可回选（引擎幂等）。
                const choices = canChoose && ex.to === returnSeat
                  ? [
                      ...(ex.back ? [ex.back] : []),
                      ...gdReturnableCards(hand!, level, [ex.given.id]).filter((c) => c.id !== ex.back?.id),
                    ].sort((a, b) => cardVal(a, level) - cardVal(b, level))
                  : [];
                const interactive = canChoose && ex.to === returnSeat;
                return (
                  <div className="gd-tribute-row" key={`${ex.from}-${ex.to}-${i}`}>
                    <div className="gd-tribute-side">
                      <span className="gd-tribute-role"><b>{nameOf(ex.from)}</b> 进贡</span>
                      <span className="gd-tribute-cards">
                        <GuandanCardFace card={ex.given} level={level} size="mini" />
                        <span className="gd-tribute-card-name">{gdCardText(ex.given)}</span>
                      </span>
                    </div>
                    <span className="gd-tribute-arrow" aria-hidden="true">⇄</span>
                    <div className="gd-tribute-side">
                      <span className="gd-tribute-role"><b>{nameOf(ex.to)}</b> 还贡</span>
                      {ex.back ? (
                        <span className="gd-tribute-cards">
                          <GuandanCardFace card={ex.back} level={level} size="mini" />
                          <span className="gd-tribute-card-name">{gdCardText(ex.back)}</span>
                        </span>
                      ) : (
                        <span className="gd-tribute-noback">无需还贡</span>
                      )}
                      {interactive && (
                        <div className="gd-tribute-choices-wrap">
                          <span className="gd-tribute-choice-hint">
                            {returnHint ?? '点击牌面自行改选还贡牌（≤10 且非变牌）'}
                          </span>
                          {choices.length > 0 ? (
                            <div className="gd-tribute-choices" role="group" aria-label="还贡牌候选">
                              {choices.map((c) => {
                                const active = !!ex.back && ex.back.id === c.id;
                                return (
                                  <button
                                    type="button"
                                    key={c.id}
                                    className={`gd-tribute-choice ${active ? 'gd-tribute-choice-active' : ''}`}
                                    onClick={() => onReturnChoice!(c.id)}
                                    disabled={disabled}
                                    aria-label={`改选还贡 ${gdCardText(c)}`}
                                    aria-pressed={active}
                                    title={`改选还贡 ${gdCardText(c)}`}
                                  >
                                    <GuandanCardFace card={c} level={level} size="mini" />
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <span className="gd-tribute-choice-empty">无可改选的 ≤10 非变牌，沿用默认还贡</span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
        <p className="gd-tribute-lead">✅ 本局由 <b>{nameOf(lead)}</b> 先出牌</p>
        <div className="gd-overlay-btns">
          <button type="button" className="gd-btn gd-btn-primary gd-tribute-confirm" onClick={onConfirm} disabled={disabled}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default GuandanTributeGate;
