import { GuandanCardFace } from './GuandanCardFace';
import { gdCardText, type GDTributeInfo } from '../engine/guandan/room';

interface Props {
  info: GDTributeInfo;
  names: string[];
  level: number;
  onConfirm: () => void;
  /** 联机等待其他玩家确认时禁用按钮 */
  disabled?: boolean;
  confirmLabel?: string;
}

/**
 * 进贡 / 还贡环节确认弹层（单机、联机共用）
 * - 新一局带进贡计划时，必须先确认本局进贡/还贡明细（或抗贡结果）才允许出牌
 * - 进贡/还贡在发牌时已由 gdNewGame 完成交换，这里只做「明细展示 + 确认放行」
 */
export function GuandanTributeGate({ info, names, level, onConfirm, disabled = false, confirmLabel = '确认，开始出牌' }: Props) {
  const nameOf = (s: number) => names[s] || `座位${s + 1}`;
  const lead = typeof info.leadSeat === 'number' ? info.leadSeat : 0;
  const title = info.anti ? '🔄 抗贡环节' : '📮 进贡 / 还贡环节';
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
            <p className="gd-tribute-summary">本局进贡 / 还贡已完成，请确认明细：</p>
            <div className="gd-tribute-list">
              {info.exchanges.map((ex, i) => (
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
                  </div>
                </div>
              ))}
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
