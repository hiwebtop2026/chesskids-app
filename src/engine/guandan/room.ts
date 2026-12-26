/**
 * 掼蛋四人房间状态机（同构模块）
 * - 纯函数：发牌、进贡/还贡、出牌推进、接风、结算升级、视角遮罩
 * - 浏览器（单机/联机）与 Node 服务端共用，避免两套规则分叉
 */
import {
  type GCard,
  SUIT_SYMBOL, rankName, cardVal, isWild,
  buildDeck, shuffle,
} from './core.ts';
// ================================================================
// 座位与队伍：0=房主(南) 2=队友(北) 1/3=对手
// ================================================================
export const SEAT_NAMES = ['房主', '对手A', '队友', '对手B'];
export function teamOf(seat: number): number { return seat === 0 || seat === 2 ? 0 : 1; }

/** 单路进贡/还贡明细（given/back 为实际交换的牌；back 为 null 表示无可还牌） */
export interface GDTributeExchange {
  from: number;
  to: number;
  given: GCard;
  back: GCard | null;
}

/** 新一局开局的进贡环节明细：抗贡时 exchanges 为空、payers 为抗贡方；leadSeat 为本局先手座位 */
export interface GDTributeInfo {
  anti: boolean;
  payers: number[];
  exchanges: GDTributeExchange[];
  leadSeat: number;
}

// ================================================================
// 联机状态（与 GuandanGame 的 GameState 同构，lastPlay 只保留 cards）
// ================================================================
export interface GDGameState {
  hands: GCard[][];
  level: number;
  current: number;
  lastPlay: { player: number; cards: GCard[] } | null;
  lastPlayBy: number;
  turnStart: number;
  finished: number[];
  roundPass: number[];
  /** 本轮各方位已出的牌（一轮出完才清理），用于方位展示 */
  roundPlays: { player: number; cards: GCard[]; roundId: number }[];
  /** 一圈全过后标记为 true：保留出牌信息显示，直到下一次出牌才清除 */
  roundEnded: boolean;
  /** 当前轮次号：出牌区显示层只认当前轮，上一轮记录即使残留也不显示 */
  roundId: number;
  phase: 'playing' | 'over';
  winnerTeam: number | null;
  resultText: string;
  playerNames: string[];
  /** 打 A 连续未过局数（连续 3 把不过退回 2 重新打） */
  aStrikes: number;
  /** 进贡计划（结算时设置：每局末游→头游；双下时另加三游→二游，下一局发牌后自动进贡/还贡/抗贡） */
  tributePlan: { from: number; to: number }[] | null;
  /** 进贡/还贡提示（新一局开始时展示一次） */
  gongMessage: string;
  /** 进贡/还贡结构化明细（仅在有进贡计划的下一局开局时非空；供「完成进贡与还贡后才能出牌」门控） */
  tributeInfo?: GDTributeInfo | null;
  /** 各家剩余手牌数：服务端视角遮罩时用它代替被隐藏的 hands */
  handCounts?: number[];
}

/** 兼容旧命名（联机组件此前使用的类型名） */
export type GDOnlineState = GDGameState;

// ================================================================
// 纯函数状态机（房主侧）：applyTurn(state, player, playCards|null)
// ================================================================
// 找到下一个未出完（未 finished）的玩家：头游后跳过，避免轮到空手玩家
/** 任一方两人均已出完（头游+二游、头游+三游或二游+三游）→ 本局名次已定，立即结算 */
export function gdHasTeamFinished(finished: number[]): boolean {
  for (let i = 0; i < finished.length; i++) {
    for (let j = i + 1; j < finished.length; j++) {
      if (teamOf(finished[i]) === teamOf(finished[j])) return true;
    }
  }
  return false;
}

export function nextAliveSeat(from: number, finished: number[]): number {
  let s = ((from % 4) + 4) % 4;
  for (let i = 0; i < 4; i++) {
    const p = (s + i) % 4;
    if (!finished.includes(p)) return p;
  }
  return s;
}

/** 状态一致性校验：确保 current 永远指向有牌、未出完的活人；手牌为空者强制加入 finished */
export function validateGDState(st: GDGameState): GDGameState {
  if (st.phase !== 'playing') return st;
  let changed = false;
  const finished = [...st.finished];
  // 1. 手牌为空但不在 finished 中 → 强制加入（防御：极端情况下漏登记）
  for (let p = 0; p < 4; p++) {
    if (st.hands[p].length === 0 && !finished.includes(p)) {
      finished.push(p);
      changed = true;
    }
  }
  // 2. 手牌不为空但在 finished 中 → 移除（防御：状态回退异常）
  const cleanedFinished = finished.filter((p) => st.hands[p].length === 0);
  if (cleanedFinished.length !== finished.length) changed = true;
  // 3. current 指向已出完玩家 → 推进到下一位活人
  let current = st.current;
  if (cleanedFinished.includes(current) || st.hands[current]?.length === 0) {
    current = nextAliveSeat(current + 1, cleanedFinished);
    changed = true;
  }
  // 4. 只剩一个活人 → 游戏结束（防御：死循环）
  // 仅当该最后活人「已无牌」才提前结束；若其仍持有手牌，必须让其出完最后一手，
  // 由 gdApplyTurn 的「四人出完」结算块正常结算（升级/打A/进贡/名次）。
  // 否则会拦截最后一手出牌，导致非 duo 的结算与打A分支不可达。
  const alive = [0, 1, 2, 3].filter((p) => !cleanedFinished.includes(p));
  if (alive.length <= 1 && cleanedFinished.length >= 3 && st.hands[alive[0]]?.length === 0) {
    // 把最后一个活人也加入 finished，按顺序排名
    if (alive.length === 1 && !cleanedFinished.includes(alive[0])) {
      const finalFinished = [...cleanedFinished, alive[0]];
      return { ...st, finished: finalFinished, phase: 'over' as const, current: finalFinished[0], lastPlay: null, lastPlayBy: -1 };
    }
  }
  if (!changed) return st;
  return { ...st, finished: cleanedFinished, current, turnStart: current };
}

export function gdApplyTurn(prev: GDGameState, player: number, play: GCard[] | null): GDGameState {
  // ========== 入口前置校验：确保 prev 状态本身一致 ==========
  // 防御：如果传入状态已经不一致（如 current 指向已出完玩家），先修正再处理
  const st = validateGDState(prev);
  // 校验后发现游戏已结束 → 直接返回，不再处理任何出牌
  if (st.phase !== 'playing') return st;

  const hands = st.hands.map((h) => [...h]);
  const roundPass = [...st.roundPass];
  const finished = [...st.finished];
  // 出牌时：若上一轮已结束（roundEnded），清除旧 roundPlays 重新开始；否则追加
  // 记录一律带 roundId：显示层只显示当前轮，双保险杜绝上轮残留
  const roundPlays = play
    ? (st.roundEnded ? [{ player, cards: play, roundId: st.roundId }] : [...st.roundPlays, { player, cards: play, roundId: st.roundId }])
    : st.roundPlays;

  // 安全修正：如果传入的 player 已经出完，直接推进到下一位活人，避免死循环
  if (finished.includes(player)) {
    const next = nextAliveSeat(player + 1, finished);
    return { ...st, current: next, turnStart: next, tributeInfo: null };
  }

  if (play) {
    hands[player] = hands[player].filter((c) => !play.some((p) => p.id === c.id));
    if (hands[player].length === 0) {
      finished.push(player);
      // 任一方两人出完即结算（含头游+二游双下/双上，以及头游+三游、二游+三游）；
      // 对手不得在己方两人出完后再继续出牌。
      const teamDone = gdHasTeamFinished(finished);
      if (finished.length === 4 || teamDone) {
        const order = [...finished];
        if (finished.length < 4) {
          const opps = [0, 1, 2, 3].filter((s) => !finished.includes(s));
          if (opps.length === 2) {
            // 同队前两名出完：按剩余手牌数推定 3、4 游（多者末游进贡、少者三游）
            const ranked = [...opps].sort((a, b) => hands[b].length - hands[a].length);
            order.push(ranked[1], ranked[0]); // 少者=三游(order[2])、多者=末游(order[3])
          } else if (opps.length === 1) {
            // 仅剩一人未出完：直接为末游，无需再让其出牌
            order.push(opps[0]);
          }
        }
        const myTeamWon = teamOf(order[0]) === 0;
        // 进贡计划（标准掼蛋）：每局末游向头游进贡最大牌；双下时三游另向二游进贡最大牌
        const doubleDown = teamOf(order[1]) === teamOf(order[0]);
        const tributePlan: { from: number; to: number }[] = doubleDown
          ? [{ from: order[3], to: order[0] }, { from: order[2], to: order[1] }]
          : [{ from: order[3], to: order[0] }];
        let up: number; let txt: string;
        if (myTeamWon) {
          if (teamOf(order[1]) === 0) { up = 3; txt = '双下！升 3 级'; }
          else if (teamOf(order[2]) === 0) { up = 2; txt = '升 2 级'; }
          else { up = 1; txt = '升 1 级'; }
        } else {
          if (teamOf(order[1]) === 1) { up = 3; txt = '对手方双下，升 3 级'; }
          else if (teamOf(order[2]) === 1) { up = 2; txt = '对手方升 2 级'; }
          else { up = 1; txt = '对手方升 1 级'; }
        }
        let newLevel = st.level + up;
        let resultText = txt;
        let winnerTeam: number | null = null;
        let aStrikes = st.aStrikes || 0;
        if (st.level === 14) {
          // 打 A 中：必须双上（己方 1、2 名）才算过 A 获胜
          if (myTeamWon && up >= 3) {
            winnerTeam = 0; newLevel = 14; aStrikes = 0;
            resultText = '🏆 双上打过 A！头游方获胜！';
          } else if (!myTeamWon && up >= 3) {
            // 对方双上打过 A：退回 2 重新打
            newLevel = 2; aStrikes = 0;
            resultText = '对手方双上打过 A，退回 2 重新打';
          } else {
            aStrikes += 1;
            if (aStrikes >= 3) {
              newLevel = 2; aStrikes = 0;
              resultText = '连续 3 把未过 A，退回 2 重新打';
            } else {
              newLevel = 14;
              resultText = `打 A 未过（第 ${aStrikes} 把，连 3 把不过退回 2）`;
            }
          }
        } else if (newLevel > 14) {
          // 升超 A：一律停在 14（A）继续打 A 局，不直接判胜（打 A 须双上才赢）
          newLevel = 14;
          resultText = myTeamWon ? '🚀 打到 A！下一局双上即获胜！' : '对手方打到 A，须双上才能赢';
        } else if (newLevel === 14) {
          resultText = myTeamWon ? '🚀 打到 A！下一局双上即获胜！' : '对手方打到 A，须双上才能赢';
        }
        return {
          ...st, hands, roundPass: [], roundPlays, roundEnded: false, finished, phase: 'over', winnerTeam, resultText,
          level: newLevel, aStrikes, tributePlan, current: order[0], lastPlay: null, lastPlayBy: -1, tributeInfo: null,
        };
      }
    }
    // 出牌后推进轮次：跳过头游等已出完玩家
    const nextSeat = nextAliveSeat(player + 1, finished);
    return {
      ...st, hands, finished,
      lastPlay: { player, cards: play }, lastPlayBy: player, roundPass: [], roundPlays, roundEnded: false,
      current: nextSeat, turnStart: nextSeat, tributeInfo: null,
    };
  }
  // 不出
  roundPass.push(player);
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
      freer = finished.includes(partner) ? nextAliveSeat(st.lastPlayBy + 1, finished) : partner;
    } else {
      freer = st.lastPlayBy;
    }
    // 双重保险：freer 必须是活人
    if (finished.includes(freer)) freer = nextAliveSeat(freer + 1, finished);
    return { ...st, hands, roundPass: [], roundPlays: [], roundEnded: true, roundId: st.roundId + 1, current: freer, lastPlay: null, lastPlayBy: freer, tributeInfo: null };
  }
  const nextSeat = nextAliveSeat(player + 1, finished);
  return { ...st, hands, roundPass, roundPlays, current: nextSeat, tributeInfo: null };
}

/** 下一局进贡预告文案（结算面板展示用；实际进贡/抗贡结果在下一局发牌后由 gongMessage 给出） */
export function gdTributePreview(
  tributePlan: { from: number; to: number }[] | null | undefined,
  names: string[],
): string {
  if (!tributePlan || tributePlan.length === 0) return '';
  const nameOf = (s: number) => names[s] || SEAT_NAMES[s];
  if (tributePlan.length >= 2) {
    const pairs = tributePlan.map((t) => `${nameOf(t.from)} → ${nameOf(t.to)}`).join('、');
    return `📮 下一局进贡：${pairs} 各进贡一张最大牌（红桃级牌除外）；受贡方各还贡一张 ≤10 的牌（可自行选择非变牌），两路进贡方合计持两张大王可抗贡。`;
  }
  const t = tributePlan[0];
  return `📮 下一局进贡：${nameOf(t.from)} 向 ${nameOf(t.to)} 进贡一张最大牌（红桃级牌除外），${nameOf(t.to)} 还贡一张 ≤10 的牌（可自行选择非变牌）；进贡方持两张大王可抗贡。`;
}

/** 牌面文案：大小王不带点数，避免 rankName(0) 生成「0小王 / 0大王」 */
export function gdCardText(c: GCard): string {
  if (c.k !== undefined) return c.k === 1 ? '大王' : '小王';
  return `${rankName(c.r)}${SUIT_SYMBOL[c.s] ?? ''}`;
}

/** 进贡环节稳定键：联机状态反复同步时用于判断「是否同一局的新进贡环节」，避免弹层重复弹出 */
export function gdTributeKey(info: GDTributeInfo | null | undefined): string {
  if (!info) return '';
  if (info.anti) return `anti:${info.payers.join(',')}@${info.leadSeat}`;
  return `${info.exchanges.map((e) => `${e.from}>${e.to}:${e.given.id}/${e.back ? e.back.id : '-'}`).join('|')}@${info.leadSeat}`;
}

/** 进贡环节身份键（不含会变化的还贡牌 id）：改选还贡牌不算新开一局，联机不重复弹层/不重置全员确认 */
export function gdTributeRoundKey(info: GDTributeInfo | null | undefined): string {
  if (!info) return '';
  if (info.anti) return `anti:${info.payers.join(',')}@${info.leadSeat}`;
  return `${info.exchanges.map((e) => `${e.from}>${e.to}:${e.given.id}`).join('|')}@${info.leadSeat}`;
}

/** 还贡牌合法性：≤10 的非变牌（大小王、J/Q/K/A、级牌、红桃级牌均不可） */
export function gdCanReturnCard(c: GCard, level: number): boolean {
  return c.k === undefined && !isWild(c, level) && cardVal(c, level) <= 10;
}

/**
 * 还贡候选牌：所有 ≤10 非变牌（按点数升序）；若一手牌中一张都没有，则回退到最小非变牌，
 * 与 gdNewGame 发牌期默认还贡口径保持一致；连非变牌都没有时返回空数组。
 * excludeIds 用于排除「刚收到的进贡牌」（它已在受贡方手中且可能 ≤10，不能原样还回）。
 */
export function gdReturnableCards(hand: GCard[], level: number, excludeIds?: readonly number[]): GCard[] {
  const excluded = excludeIds ? new Set(excludeIds) : null;
  const available = excluded ? hand.filter((c) => !excluded.has(c.id)) : hand;
  // 稳定排序：同点数时保留手牌原顺序，与 gdNewGame 原默认还贡遍历口径完全一致
  const legal = available.filter((c) => gdCanReturnCard(c, level))
    .sort((a, b) => cardVal(a, level) - cardVal(b, level));
  if (legal.length > 0) return legal;
  let minIdx = -1;
  for (let i = 0; i < available.length; i++) {
    if (isWild(available[i], level)) continue;
    if (minIdx < 0 || cardVal(available[i], level) < cardVal(available[minIdx], level)) minIdx = i;
  }
  return minIdx >= 0 ? [available[minIdx]] : [];
}

/** 进贡/还贡提示文案：发牌期与还贡改选共用，保证 gongMessage 与 exchanges 始终同步 */
export function gdTributeGongText(info: GDTributeInfo, names: string[]): string {
  const nameOf = (s: number) => names[s] || SEAT_NAMES[s];
  if (info.anti) {
    const payers = [...info.payers];
    return `🔄 ${payers.map(nameOf).join('、')} ${payers.length > 1 ? '共' : ''}持有两张大王，抗贡！；`;
  }
  let gong = '';
  for (const e of info.exchanges) {
    gong += e.back
      ? `${nameOf(e.from)} 进贡 ${gdCardText(e.given)}，${nameOf(e.to)} 还贡 ${gdCardText(e.back)}；`
      : `${nameOf(e.from)} 进贡 ${gdCardText(e.given)}；`;
  }
  return `🔄 ${gong}`;
}

/**
 * 受贡方在确认环节自行改选还贡牌（纯函数增量，不改先手/轮次/门控标记）：
 * - 仅 playing 且存在未抗贡的 tributeInfo、且 seat 是该路受贡方时允许
 * - 新牌须属于 seat 手牌、符合 gdCanReturnCard、且不是刚收到的进贡牌
 * - 双贡时两路受贡方各自按 seat 匹配；同一座位两路时默认取首个匹配，
 *   也可传 exchangeIndex 明确指定某一路
 * - 诚实交换旧 back 与新牌，保持 27×4 / 108 唯一 id，并同步重写 gongMessage / handCounts
 */
export function gdSetTributeReturn(
  st: GDGameState,
  seat: number,
  cardId: number,
  exchangeIndex?: number,
): { ok: true; state: GDGameState } | { ok: false; reason: string } {
  if (st.phase !== 'playing') return { ok: false, reason: '当前不在对局中，无法改选还贡牌' };
  const info = st.tributeInfo;
  if (!info) return { ok: false, reason: '当前无进贡 / 还贡环节' };
  if (info.anti) return { ok: false, reason: '抗贡环节无需还贡' };
  const idx = exchangeIndex !== undefined
    ? (Number.isInteger(exchangeIndex) && exchangeIndex >= 0 && exchangeIndex < info.exchanges.length
        && info.exchanges[exchangeIndex].to === seat ? exchangeIndex : -1)
    : info.exchanges.findIndex((e) => e.to === seat);
  if (idx < 0) return { ok: false, reason: '你不是本路受贡方，无法改选还贡牌' };
  const ex = info.exchanges[idx];
  // 当前已还出的牌（已在进贡方手中）再次被点选 → 幂等成功，便于弹层高亮当前选择
  if (ex.back && ex.back.id === cardId) return { ok: true, state: st };
  const card = st.hands[seat]?.find((c) => c.id === cardId);
  if (!card) return { ok: false, reason: '所选牌不在你的手牌中' };
  if (card.id === ex.given.id) return { ok: false, reason: '不能把刚收到的进贡牌原样还回去' };
  if (!gdReturnableCards(st.hands[seat], st.level, [ex.given.id]).some((c) => c.id === cardId)) {
    return { ok: false, reason: '还贡牌须为 ≤10 的非变牌' };
  }

  const hands = st.hands.map((h) => [...h]);
  // 先把旧还贡牌移回进贡方，再把新牌从受贡方转给进贡方（牌数不变、牌 id 守恒）
  if (ex.back) {
    hands[ex.from] = hands[ex.from].filter((c) => c.id !== ex.back!.id);
    hands[seat] = hands[seat].filter((c) => c.id !== card.id);
    hands[seat].push({ ...ex.back });
  } else {
    hands[seat] = hands[seat].filter((c) => c.id !== card.id);
  }
  hands[ex.from].push({ ...card });

  const nextInfo: GDTributeInfo = {
    ...info,
    exchanges: info.exchanges.map((e, i) => (i === idx ? { ...e, back: { ...card } } : e)),
  };
  const next: GDGameState = {
    ...st,
    hands,
    tributeInfo: nextInfo,
    gongMessage: gdTributeGongText(nextInfo, st.playerNames),
  };
  if (st.handCounts) next.handCounts = hands.map((h) => h.length);
  return { ok: true, state: next };
}

export function gdNewGame(
  level: number,
  names: string[],
  firstSeat: number,
  keepStrikes = 0,
  tributePlan: { from: number; to: number }[] | null = null,
  rng: () => number = Math.random,
): GDGameState {
  const deck = shuffle(buildDeck(), rng);
  const hands: GCard[][] = [[], [], [], []];
  deck.forEach((c, i) => hands[i % 4].push(c));
  // 进贡/还贡（标准掼蛋）：
  // - 每局末游向头游进贡一张手中最大的牌（红桃级牌/逢人配除外）；双下时三游另向二游进贡最大牌
  // - 受贡方还一张 ≤10 的牌（不含王与红桃级牌）；若受贡方全手牌均 >10，则还手中最小的非变牌
  // - 抗贡：进贡方合计持有两张大王（单贡=末游一人；双下=下游两家合计）→ 免进贡、不还贡
  // - 先手：首局/无进贡用调用方传入的 firstSeat；抗贡由上盘头游先出；
  //   单贡由进贡者（末游）先出；双贡由进贡牌点数大者先出，同点由向头游进贡者先出
  let gong = '';
  let leadSeat = firstSeat;
  let tributeInfo: GDTributeInfo | null = null;
  if (tributePlan && tributePlan.length > 0) {
    tributeInfo = { anti: false, payers: [], exchanges: [], leadSeat: firstSeat };
    const payers = [...new Set(tributePlan.map((t) => t.from))];
    const bigJokerCount = payers.reduce((n, s) => n + hands[s].filter((c) => c.k === 1).length, 0);
    if (bigJokerCount >= 2) {
      // 抗贡后由上盘头游（tributePlan[0].to）先出
      leadSeat = tributePlan[0].to;
      tributeInfo.anti = true;
      tributeInfo.payers = payers;
      // 抗贡文案由 gdTributeGongText 统一生成
    } else {
      let bestFrom = tributePlan[0].from;
      let bestVal = -1;
      for (const t of tributePlan) {
        const from = hands[t.from];
        const to = hands[t.to];
        if (from.length === 0 || to.length === 0) continue;
        let maxIdx = -1;
        for (let i = 0; i < from.length; i++) {
          if (isWild(from[i], level)) continue; // 红桃级牌不进贡
          if (maxIdx < 0 || cardVal(from[i], level) > cardVal(from[maxIdx], level)) maxIdx = i;
        }
        if (maxIdx < 0) continue;
        const given = from.splice(maxIdx, 1)[0];
        // 双贡先手：进贡牌点数大者先出；同点保留先出现的向头游进贡者（tributePlan[0]）
        const givenVal = cardVal(given, level);
        if (givenVal > bestVal) { bestVal = givenVal; bestFrom = t.from; }
        // 默认还贡：最小 ≤10 非变牌；兜底为最小非变牌（与 gdReturnableCards 同口径）
        const candidates = gdReturnableCards(to, level);
        if (candidates.length > 0) {
          const backIdx = to.findIndex((c) => c.id === candidates[0].id);
          const back = to.splice(backIdx, 1)[0];
          to.push(given);
          from.push(back);
          tributeInfo.exchanges.push({ from: t.from, to: t.to, given, back });
        } else {
          to.push(given);
          tributeInfo.exchanges.push({ from: t.from, to: t.to, given, back: null });
        }
      }
      // 未抗贡：由进贡方先出（单贡=末游；双贡=进贡牌点数大者，同点取 tributePlan[0].from）
      if (bestVal >= 0) leadSeat = bestFrom;
    }
    tributeInfo.leadSeat = leadSeat;
    gong = gdTributeGongText(tributeInfo, names);
  }
  const firstSeat2 = leadSeat;
  return {
    hands, level, current: firstSeat2, lastPlay: null, lastPlayBy: -1, turnStart: firstSeat2,
    finished: [], roundPass: [], roundPlays: [], roundEnded: false, roundId: 0, phase: 'playing', winnerTeam: null, resultText: '', playerNames: names,
    aStrikes: keepStrikes, tributePlan: null, gongMessage: gong, tributeInfo,
    handCounts: hands.map((h) => h.length),
  };
}

// ================================================================
// 服务端视角遮罩
// - 自己：完整手牌
// - 队友：仅在本方头游（明牌规则）时可见完整手牌
// - 对手：只给剩余张数，不下发牌面（防作弊 + 减小消息体积）
// ================================================================
export function shouldRevealPartner(st: GDGameState, viewer: number): boolean {
  if (st.finished.length === 0) return false;
  const head = st.finished[0];
  const partner = viewer ^ 2;
  return teamOf(head) === teamOf(viewer)
    && head !== partner
    && !st.finished.includes(partner);
}

export function maskStateFor(st: GDGameState, viewer: number): GDGameState {
  const seat = ((viewer % 4) + 4) % 4;
  const revealPartner = shouldRevealPartner(st, seat);
  const partner = seat ^ 2;
  return {
    ...st,
    hands: st.hands.map((h, i) => (i === seat || (revealPartner && i === partner) ? h : [])),
    handCounts: st.hands.map((h) => h.length),
  };
}
