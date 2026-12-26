/**
 * 掼蛋服务端权威房间（Node + ws）
 *
 * 设计要点：
 * - 服务端是唯一权威：发牌、洗牌、回合推进、结算升级、AI 出牌全部在服务端完成
 * - 每个客户端只收到「自己视角」的状态：对手手牌不下发，仅给剩余张数
 * - 断线重连：玩家令牌（token）绑定座位，对局中掉线保留 90 秒，超时由 AI 托管
 * - 回合兜底：真人 25 秒未操作自动代打，保证牌局不会卡死
 *
 * 复用 src/engine/guandan 下的同构引擎（Node 原生 TS type stripping 直接加载）
 */
import crypto from 'node:crypto';
import {
  gdNewGame, gdApplyTurn, maskStateFor, gdSetTributeReturn, gdHasTeamFinished,
} from '../src/engine/guandan/room.ts';
import { analyzePlay, canBeat, cardVal } from '../src/engine/guandan/core.ts';
import { aiDecide, generateAINames } from '../src/engine/guandanAI.ts';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_MS = 30 * 60 * 1000;      // 等待中房间无活动 30 分钟回收
const ROOM_PLAYING_MS = 3 * 60 * 60 * 1000; // 对局中房间无活动 3 小时回收（兜底）
const ROOM_SWEEP_INTERVAL = 60 * 1000;    // 僵尸房间扫描间隔
const DISCONNECT_GRACE_MS = 90 * 1000;     // 对局中掉线保留座位 90 秒
const HUMAN_TURN_MS = 25 * 1000;           // 真人回合超时
const TRIBUTE_ACK_MS = 20 * 1000;          // 进贡/还贡环节等待真人确认上限（超时自动放行，防卡房）
const OFFLINE_TURN_MS = 2500;              // 掉线玩家由 AI 快速接管
const AI_THINK_MS = 700;
const MAX_ROOMS = 200;                    // 全局房间硬上限
const MAX_ROOMS_PER_IP = 5;               // 单 IP 同时持有房间上限
const DIFFICULTIES = new Set(['easy', 'medium', 'hard', 'master']);

// ===== 测试专用确定性注入（仅显式开启且非 production 时生效） =====
// 默认行为保持 crypto.randomInt + Math.random 不变；测试实例由 harness 单独拉起，
// 使用与客户端 ?test=1 完全相同的 LCG，保证双端牌堆/首手一致。
// 兼容既有 harness 仅设置 GD_TEST_SEED 的启动方式；亦支持 GD_TEST_MODE=1/0 显式开关。
const TEST_MODE_ALLOWED = process.env.NODE_ENV !== 'production'
  && process.env.GD_TEST_MODE !== '0'
  && process.env.GD_TEST_MODE !== 'false';
const TEST_SEED = TEST_MODE_ALLOWED && typeof process.env.GD_TEST_SEED === 'string' && process.env.GD_TEST_SEED.trim() !== ''
  ? Number(process.env.GD_TEST_SEED)
  : null;
const TEST_FIRST_SEAT = TEST_MODE_ALLOWED && Number.isInteger(Number(process.env.GD_TEST_FIRST_SEAT))
  ? Number(process.env.GD_TEST_FIRST_SEAT)
  : 0;
const TEST_NAMES = ['你', '对手A', '队友', '对手B'];

function isTestMode() {
  return TEST_MODE_ALLOWED && TEST_SEED !== null && Number.isFinite(TEST_SEED);
}

function makeTestRng() {
  let s = (TEST_SEED >>> 0);
  return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32; };
}

function defaultRng() {
  return () => crypto.randomInt(0, 2 ** 30) / 2 ** 30;
}

/** roomCode -> room */
const rooms = new Map();
/** 所有活动 WS 连接（含尚未入房的连接），用于优雅关闭通知 */
const sockets = new Set();
/** clientIp -> 该 IP 持有的房间数 */
const roomsByIp = new Map();

function send(ws, msg) {
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(JSON.stringify(msg)); } catch { /* 单客户端异常不影响房间 */ }
}

function generateRoomCode() {
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 6; i++) code += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  } while (rooms.has(code));
  return code;
}

function createRoom(hostSeat, hostName, hostToken, clientIp = 'unknown') {
  const now = Date.now();
  const room = {
    code: generateRoomCode(),
    hostSeat,
    clientIp,
    seats: [null, null, null, null],
    state: null,
    status: 'waiting', // waiting | playing | over
    difficulty: 'medium',
    aiTimer: null,
    turnTimer: null,
    tributeTimer: null,
    tributePending: null,
    tributeReturnPending: null,
    disconnectTimers: [null, null, null, null],
    createdAt: now,
    lastActivityAt: now,
    lastHumanOnlineAt: now,
  };
  room.seats[hostSeat] = {
    seat: hostSeat, name: isTestMode() ? TEST_NAMES[hostSeat] : hostName, token: hostToken, ws: null,
    isAI: false, online: false, difficulty: 'medium',
  };
  rooms.set(room.code, room);
  roomsByIp.set(clientIp, (roomsByIp.get(clientIp) || 0) + 1);
  return room;
}

function playersPayload(room) {
  return room.seats.map((p) => (p ? {
    seat: p.seat, name: p.name, isAI: p.isAI, online: p.online,
  } : null));
}

function roomPayload(room) {
  return {
    type: 'GD_ROOM',
    roomCode: room.code,
    hostSeat: room.hostSeat,
    status: room.status,
    players: playersPayload(room),
  };
}

function broadcastRoom(room) {
  for (const p of room.seats) {
    if (p && !p.isAI && p.ws) send(p.ws, roomPayload(room));
  }
}

function broadcastState(room) {
  if (!room.state) return;
  for (const p of room.seats) {
    if (p && !p.isAI && p.ws) {
      send(p.ws, { type: 'GD_STATE', seat: p.seat, state: maskStateFor(room.state, p.seat) });
    }
  }
}

function clearTimers(room) {
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  if (room.tributeTimer) { clearTimeout(room.tributeTimer); room.tributeTimer = null; }
  room.tributePending = null;
  room.tributeReturnPending = null;
  for (let i = 0; i < 4; i++) {
    if (room.disconnectTimers[i]) { clearTimeout(room.disconnectTimers[i]); room.disconnectTimers[i] = null; }
  }
}

// ===== 进贡 / 还贡确认门控 =====
// 新一局带进贡/还贡（或抗贡）时，所有在线真人必须确认、且真人受贡方须完成还贡选牌后，
// 才开始 AI / 回合超时计时；未确认期间拒绝任何出牌/过牌，避免「进贡环节还没走完就直接出牌」。
// 超时策略：已提交的 GD_TRIBUTE_RETURN 均已生效；尚未选牌的真人受贡方视为「接受默认还贡」并放行。
function clearTributeWait(room) {
  if (room.tributeTimer) { clearTimeout(room.tributeTimer); room.tributeTimer = null; }
  room.tributePending = null;
  room.tributeReturnPending = null;
}

/** 进贡/还贡环节完成：清掉状态中的待确认标记 → 广播（重连/其他端不再重复弹确认）→ 开始回合计时 */
function finishTributeWait(room) {
  if (room.tributeTimer) { clearTimeout(room.tributeTimer); room.tributeTimer = null; }
  room.tributePending = null;
  room.tributeReturnPending = null;
  if (room.state && room.state.tributeInfo) {
    room.state = { ...room.state, tributeInfo: null };
    broadcastState(room);
  }
  scheduleTurn(room);
}

function maybeFinishTributeWait(room) {
  if (room.tributePending && room.tributePending.size === 0
    && (!room.tributeReturnPending || room.tributeReturnPending.size === 0)) {
    finishTributeWait(room);
  }
}

function beginTributeWait(room) {
  clearTributeWait(room);
  const st = room.state;
  if (!st || st.phase !== 'playing' || !st.tributeInfo) { scheduleTurn(room); return; }
  const pending = new Set();
  const returnPending = new Set();
  for (const p of room.seats) {
    if (p && !p.isAI && p.online) {
      pending.add(p.seat);
      // AI 受贡方在 gdNewGame 发牌期自动选默认牌；真人受贡方须通过选牌或确认接受当前牌
      if (!st.tributeInfo.anti && st.tributeInfo.exchanges.some((e) => e.to === p.seat)) {
        returnPending.add(p.seat);
      }
    }
  }
  if (pending.size === 0 && returnPending.size === 0) { finishTributeWait(room); return; }
  room.tributePending = pending;
  room.tributeReturnPending = returnPending;
  room.tributeTimer = setTimeout(() => {
    room.tributeTimer = null;
    // 超时：已生效的改选保留；未选牌者接受默认还贡 → 门控放行
    if (room.tributePending || room.tributeReturnPending) finishTributeWait(room);
  }, TRIBUTE_ACK_MS);
}

function ackTribute(room, seat) {
  if (!room.tributePending || !room.tributePending.has(seat)) return;
  room.tributePending.delete(seat);
  // 确认即视为接受当前还贡牌（默认或已改选）
  room.tributeReturnPending?.delete(seat);
  maybeFinishTributeWait(room);
}

/** 进贡等待期间该座位掉线/托管 → 不再等待它确认与选牌 */
function releaseTributeSeat(room, seat) {
  const ackChanged = !!room.tributePending && room.tributePending.delete(seat);
  const returnChanged = !!room.tributeReturnPending && room.tributeReturnPending.delete(seat);
  if (ackChanged || returnChanged) maybeFinishTributeWait(room);
}

function roomAlive(room) {
  const humans = room.seats.filter((p) => p && !p.isAI);
  return humans.length > 0;
}

/** 对局中/结算态房间是否仍有真人在线（用于僵尸房回收） */
function hasOnlineHuman(room) {
  return room.seats.some((p) => p && !p.isAI && p.online && p.ws);
}

function destroyRoom(room) {
  clearTimers(room);
  rooms.delete(room.code);
  const left = (roomsByIp.get(room.clientIp) || 1) - 1;
  if (left > 0) roomsByIp.set(room.clientIp, left);
  else roomsByIp.delete(room.clientIp);
}

/** 房主掉线/托管后迁移到下一个未托管真人座位；无真人则销毁房间 */
function migrateHostIfNeeded(room, departedSeat) {
  if (room.hostSeat !== departedSeat) return false;
  const next = room.seats.findIndex((p) => p && !p.isAI && p.online && p.ws);
  if (next < 0) return false;
  room.hostSeat = next;
  return true;
}

/** 校验一手牌是否合法，并把客户端牌对象归一为服务端权威手牌对象 */
function validatePlay(st, seat, cards) {
  if (!st || st.phase !== 'playing') return { ok: false, reason: '对局未进行' };
  if (st.current !== seat) return { ok: false, reason: '还没轮到你' };
  if (st.finished.includes(seat)) return { ok: false, reason: '你已出完' };
  const hand = st.hands[seat];
  if (!hand || hand.length === 0) return { ok: false, reason: '手牌为空' };
  if (cards === null) {
    if (!st.lastPlay) return { ok: false, reason: '自由出牌不能过' };
    return { ok: true };
  }
  if (!Array.isArray(cards) || cards.length === 0 || cards.length > 27) {
    return { ok: false, reason: '牌数不合法' };
  }
  const handIds = new Set(hand.map((c) => c.id));
  const seen = new Set();
  const canonical = [];
  for (const c of cards) {
    if (!c || typeof c !== 'object' || Array.isArray(c)
      || typeof c.id !== 'number' || !Number.isInteger(c.id)
      || !handIds.has(c.id) || seen.has(c.id)) {
      return { ok: false, reason: '牌不属于你的手牌' };
    }
    // 拒绝额外字段，并校验若客户端随带牌面必须与权威手牌一致
    for (const key of Object.keys(c)) {
      if (key !== 'id' && key !== 's' && key !== 'r' && key !== 'k') {
        return { ok: false, reason: '牌数据不合法' };
      }
    }
    const authoritative = hand.find((h) => h.id === c.id);
    if ((c.s !== undefined && c.s !== authoritative.s)
      || (c.r !== undefined && c.r !== authoritative.r)
      || (c.k !== undefined && c.k !== authoritative.k)) {
      return { ok: false, reason: '牌面与手牌不一致' };
    }
    seen.add(c.id);
    canonical.push(authoritative);
  }
  const info = analyzePlay(canonical, st.level);
  if (!info) return { ok: false, reason: '牌型不合法' };
  if (st.lastPlay) {
    const prevInfo = analyzePlay(st.lastPlay.cards, st.level);
    if (!prevInfo || !canBeat(prevInfo, info)) return { ok: false, reason: '压不过上一手' };
  }
  return { ok: true, cards: canonical };
}

/** 兜底出牌：最小能压 / 最小单张 / 过 */
function fallbackPlay(st, seat) {
  const hand = st.hands[seat] || [];
  if (hand.length === 0) return null;
  if (st.lastPlay) {
    const prevInfo = analyzePlay(st.lastPlay.cards, st.level);
    if (!prevInfo) return null;
    const sorted = [...hand].sort((a, b) => cardVal(a, st.level) - cardVal(b, st.level));
    for (const c of sorted) {
      const info = analyzePlay([c], st.level);
      if (info && canBeat(prevInfo, info)) return [c];
    }
    return null; // 过
  }
  const sorted = [...hand].sort((a, b) => cardVal(a, st.level) - cardVal(b, st.level));
  return [sorted[0]];
}

/** 应用一手牌并广播新状态 */
function applyAndAdvance(room, seat, cards) {
  if ((room.tributePending && room.tributePending.size > 0)
    || (room.tributeReturnPending && room.tributeReturnPending.size > 0)
    || (room.state && room.state.tributeInfo)) return '请先确认进贡/还贡环节，确认后才能出牌';
  const st = room.state;
  const check = validatePlay(st, seat, cards);
  if (!check.ok) return check.reason || '非法出牌';
  room.lastActivityAt = Date.now();
  room.state = gdApplyTurn(st, seat, check.ok && check.cards ? check.cards : cards);
  if (room.state.phase === 'over') {
    room.status = 'over';
    clearTimers(room);
  }
  broadcastState(room);
  if (room.state.phase === 'playing') scheduleTurn(room);
  return null;
}

/** AI / 超时代打 */
function autoMove(room, seat, difficulty) {
  const st = room.state;
  if (!st || st.phase !== 'playing' || st.current !== seat) return;
  const hand = st.hands[seat] || [];
  if (hand.length === 0) return;
  let play = null;
  try {
    const res = aiDecide({
      hand,
      level: st.level,
      mySeat: seat,
      lastPlay: st.lastPlay,
      lastPlayBy: st.lastPlayBy,
      handCounts: st.hands.map((h) => h.length),
      finished: st.finished,
      roundPass: st.roundPass,
      difficulty: difficulty || room.difficulty,
    });
    play = Array.isArray(res.play) && res.play.length > 0 ? res.play : null;
  } catch {
    play = null;
  }
  // AI 给出的牌必须合法，否则退回兜底策略
  if (play && !validatePlay(st, seat, play).ok) play = fallbackPlay(st, seat);
  if (!play) play = st.lastPlay ? null : fallbackPlay(st, seat);
  applyAndAdvance(room, seat, play);
}

/** 为当前回合安排定时器：AI 自动出牌 / 掉线托管 / 真人超时兜底 */
function scheduleTurn(room) {
  if ((room.tributePending && room.tributePending.size > 0)
    || (room.tributeReturnPending && room.tributeReturnPending.size > 0)
    || (room.state && room.state.tributeInfo)) return; // 进贡/还贡确认与选牌未完成：先不启动任何出牌计时
  if (room.state && gdHasTeamFinished(room.state.finished)) return; // 任一方两人已出完：兜底禁止继续调度
  if (room.aiTimer) { clearTimeout(room.aiTimer); room.aiTimer = null; }
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  const st = room.state;
  if (!st || st.phase !== 'playing') return;
  const seat = st.current;
  const p = room.seats[seat];
  if (!p) return;
  if (p.isAI) {
    room.aiTimer = setTimeout(() => {
      room.aiTimer = null;
      autoMove(room, seat, p.difficulty || room.difficulty);
    }, AI_THINK_MS + Math.floor(Math.random() * 350));
  } else if (!p.online) {
    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      autoMove(room, seat, 'medium');
    }, OFFLINE_TURN_MS);
  } else {
    room.turnTimer = setTimeout(() => {
      room.turnTimer = null;
      autoMove(room, seat, 'medium');
    }, HUMAN_TURN_MS);
  }
}

function fillAI(room, aiCount, difficulty) {
  if (aiCount <= 0) return;
  const names = isTestMode() ? TEST_NAMES : generateAINames(Math.max(aiCount, 3)).map((n) => `🤖 ${n}`);
  const order = [1, 3, 2];
  let idx = 0;
  let placed = 0;
  for (const seat of order) {
    if (placed >= aiCount) break;
    if (!room.seats[seat]) {
      room.seats[seat] = {
        seat, name: isTestMode() ? names[seat] : (names[idx] || `AI${idx + 1}`), token: null, ws: null,
        isAI: true, online: true, difficulty,
      };
      idx++;
      placed++;
    }
  }
}

function startGame(room, aiCount, difficulty) {
  if (room.status !== 'waiting') return '对局已开始';
  room.difficulty = difficulty || room.difficulty;
  room.lastActivityAt = Date.now();
  fillAI(room, Math.max(0, Math.min(3, Math.floor(Number(aiCount) || 0))), room.difficulty);
  const filled = room.seats.filter(Boolean).length;
  if (filled < 4) return `还差 ${4 - filled} 人（或增加 AI 数量）`;
  const names = room.seats.map((p, i) => p?.name || `玩家${i + 1}`);
  const firstSeat = isTestMode() ? TEST_FIRST_SEAT : Math.floor(Math.random() * 4);
  const rng = isTestMode() ? makeTestRng() : defaultRng();
  room.state = gdNewGame(2, names, firstSeat, 0, null, rng);
  room.status = 'playing';
  broadcastRoom(room);
  broadcastState(room);
  scheduleTurn(room);
  return null;
}

function nextRound(room) {
  if (!room.state || room.state.phase !== 'over') return '当前不能开下一局';
  room.lastActivityAt = Date.now();
  const names = room.seats.map((p, i) => p?.name || `玩家${i + 1}`);
  const st = room.state;
  room.state = gdNewGame(
    st.level, names, st.finished[0] ?? 0, st.aStrikes || 0, st.tributePlan,
    isTestMode() ? makeTestRng() : defaultRng(),
  );
  room.status = 'playing';
  broadcastRoom(room);
  broadcastState(room);
  beginTributeWait(room);
  return null;
}

function seatOf(room, token) {
  if (!token) return -1;
  return room.seats.findIndex((p) => p && p.token && p.token === token);
}

/**
 * 为每个 WebSocket 连接创建掼蛋会话。
 * 返回的 handleMessage 返回 true 表示该消息已被掼蛋协议消费。
 */
export function attachGuandan(ws, clientIp = 'unknown') {
  // token 懒初始化：仅真正建房时才生成 UUID
  const ctx = { roomCode: null, seat: -1, token: '' };
  ws.__gdCtx = ctx;
  sockets.add(ws);

  function currentRoom() {
    return ctx.roomCode ? rooms.get(ctx.roomCode) : null;
  }

  /** 动作入口必须确认当前 ws 是该座位唯一在线绑定 */
  function isActiveSeat(room) {
    const p = room ? room.seats[ctx.seat] : null;
    return !!(p && p.ws === ws && p.online && !p.isAI);
  }

  function bind(room, seat, token) {
    const now = Date.now();
    const p = room.seats[seat];
    if (!p) return;
    // 令牌重连抢占同座位时，注销并关闭旧 ws，杜绝同座位双连接并发动作
    const previous = p.ws;
    if (previous && previous !== ws) {
      const oldCtx = previous.__gdCtx;
      if (oldCtx) { oldCtx.roomCode = null; oldCtx.seat = -1; }
      try { previous.close(4001, 'seat taken over'); } catch { /* 忽略 */ }
    }
    ctx.roomCode = room.code;
    ctx.seat = seat;
    ctx.token = token;
    p.ws = ws;
    p.online = true;
    // 重连恢复真人身份：清除托管标记与托管后缀
    if (p.isAI) p.isAI = false;
    if (p.name && p.name.endsWith('(托管)')) p.name = p.name.slice(0, -4);
    room.lastActivityAt = now;
    room.lastHumanOnlineAt = now;
    if (room.disconnectTimers[seat]) {
      clearTimeout(room.disconnectTimers[seat]);
      room.disconnectTimers[seat] = null;
    }
    // 若该座位原本由 AI 定时器托管，重连后立即重排为真人超时节律
    if (room.state && room.state.phase === 'playing' && room.state.current === seat) scheduleTurn(room);
  }

  function welcome(room) {
    room.lastActivityAt = Date.now();
    send(ws, {
      type: 'GD_WELCOME',
      roomCode: room.code,
      seat: ctx.seat,
      token: ctx.token,
      hostSeat: room.hostSeat,
      status: room.status,
      players: playersPayload(room),
    });
    send(ws, roomPayload(room));
    if (room.state) {
      send(ws, { type: 'GD_STATE', seat: ctx.seat, state: maskStateFor(room.state, ctx.seat) });
    }
  }

  function detach({ graceful }) {
    const room = currentRoom();
    if (!room) return;
    const seat = ctx.seat;
    const p = room.seats[seat];
    ctx.roomCode = null;
    ctx.seat = -1;
    if (!p) return;
    room.lastActivityAt = Date.now();

    if (room.status === 'waiting') {
      room.seats[seat] = null;
      if (migrateHostIfNeeded(room, seat)) {
        // waiting 房内可能尚未 online（创建后未 bind 场景），用通用迁移兜底
      } else if (room.hostSeat === seat) {
        const nextHost = room.seats.findIndex((x) => x && !x.isAI);
        if (nextHost >= 0) room.hostSeat = nextHost;
      }
      if (!roomAlive(room)) { destroyRoom(room); return; }
      broadcastRoom(room);
      return;
    }

    // 对局中：保留座位等待重连；超时或主动离开则交给 AI 托管
    p.online = false;
    p.ws = null;
    releaseTributeSeat(room, seat); // 进贡/还贡确认等待期间掉线不再阻塞全桌
    broadcastRoom(room);
    if (graceful) {
      p.isAI = true;
      p.name = `${p.name}(托管)`;
      p.difficulty = p.difficulty || room.difficulty;
      if (migrateHostIfNeeded(room, seat)) room.lastActivityAt = Date.now();
      if (!roomAlive(room)) { destroyRoom(room); return; }
      broadcastRoom(room);
      if (room.state && room.state.current === seat) scheduleTurn(room);
      return;
    }
    room.disconnectTimers[seat] = setTimeout(() => {
      room.disconnectTimers[seat] = null;
      if (!p.online && !p.isAI) {
        p.isAI = true;
        p.name = `${p.name}(托管)`;
        p.difficulty = p.difficulty || room.difficulty;
        if (migrateHostIfNeeded(room, seat)) room.lastActivityAt = Date.now();
        if (!roomAlive(room)) { destroyRoom(room); return; }
        broadcastRoom(room);
        if (room.state && room.state.current === seat) scheduleTurn(room);
      }
    }, DISCONNECT_GRACE_MS);
    if (room.state && room.state.current === seat) scheduleTurn(room);
  }

  function handleMessage(msg) {
    if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('GD_')) return false;
    const room = currentRoom();
    if (room) room.lastActivityAt = Date.now();

    switch (msg.type) {
      case 'GD_CREATE': {
        const name = String(msg.name || '房主').slice(0, 12);
        if (room) return true;
        // 若客户端携带旧 token，尝试恢复原房间
        const oldCode = String(msg.roomCode || '').toUpperCase();
        if (oldCode) {
          const old = rooms.get(oldCode);
          const seat = old ? seatOf(old, msg.token) : -1;
          if (old && seat >= 0) {
            bind(old, seat, msg.token);
            welcome(old);
            return true;
          }
        }
        const ipCount = roomsByIp.get(clientIp) || 0;
        if (rooms.size >= MAX_ROOMS || ipCount >= MAX_ROOMS_PER_IP) {
          send(ws, { type: 'GD_ERROR', code: 'ROOM_LIMIT', message: '服务器房间已满，请稍后重试' });
          return true;
        }
        if (!ctx.token) ctx.token = crypto.randomUUID();
        const created = createRoom(0, name, ctx.token, clientIp);
        bind(created, 0, ctx.token);
        welcome(created);
        return true;
      }

      case 'GD_JOIN': {
        const code = String(msg.roomCode || '').trim().toUpperCase();
        const target = rooms.get(code);
        if (!target) {
          send(ws, { type: 'GD_ERROR', code: 'ROOM_NOT_FOUND', message: '房间不存在或已解散' });
          return true;
        }
        // 令牌重连：恢复原座位（含托管后重连恢复真人身份）
        const token = String(msg.token || '');
        const oldSeat = seatOf(target, token);
        if (oldSeat >= 0) {
          bind(target, oldSeat, token);
          welcome(target);
          return true;
        }
        if (target.status !== 'waiting') {
          send(ws, { type: 'GD_ERROR', code: 'ROOM_PLAYING', message: '对局已开始，无法加入' });
          return true;
        }
        const seat = [1, 2, 3].find((s) => !target.seats[s]);
        if (seat === undefined) {
          send(ws, { type: 'GD_ERROR', code: 'ROOM_FULL', message: '房间已满' });
          return true;
        }
        const name = String(msg.name || '玩家').slice(0, 12);
        const newToken = crypto.randomUUID();
        target.seats[seat] = {
          seat, name, token: newToken, ws, isAI: false, online: true, difficulty: 'medium',
        };
        bind(target, seat, newToken);
        welcome(target);
        broadcastRoom(target);
        return true;
      }

      case 'GD_SEAT': {
        if (!room || room.status !== 'waiting' || !isActiveSeat(room)) return true;
        const want = Number(msg.seat);
        if (!Number.isInteger(want) || want < 0 || want > 3 || want === ctx.seat) return true;
        if (room.seats[want]) {
          send(ws, { type: 'GD_ERROR', code: 'SEAT_TAKEN', message: '该座位已被占用' });
          return true;
        }
        const p = room.seats[ctx.seat];
        if (!p) return true;
        room.seats[ctx.seat] = null;
        p.seat = want;
        room.seats[want] = p;
        if (room.hostSeat === ctx.seat) room.hostSeat = want;
        ctx.seat = want;
        welcome(room);
        broadcastRoom(room);
        return true;
      }

      case 'GD_START': {
        if (!room || !isActiveSeat(room)) return true;
        if (ctx.seat !== room.hostSeat) {
          send(ws, { type: 'GD_ERROR', code: 'NOT_HOST', message: '只有房主可以开始对局' });
          return true;
        }
        const difficulty = DIFFICULTIES.has(String(msg.difficulty)) ? String(msg.difficulty) : 'medium';
        const err = startGame(room, Number(msg.aiCount) || 0, difficulty);
        if (err) send(ws, { type: 'GD_ERROR', code: 'START_FAILED', message: err });
        return true;
      }

      case 'GD_PLAY': {
        if (!room || !isActiveSeat(room)) return true;
        const err = applyAndAdvance(room, ctx.seat, msg.cards);
        if (err) send(ws, { type: 'GD_ERROR', code: 'PLAY_REJECTED', message: err });
        return true;
      }

      case 'GD_PASS': {
        if (!room || !isActiveSeat(room)) return true;
        const err = applyAndAdvance(room, ctx.seat, null);
        if (err) send(ws, { type: 'GD_ERROR', code: 'PASS_REJECTED', message: err });
        return true;
      }

      case 'GD_TRIBUTE_ACK': {
        // 客户端确认已阅读本局进贡/还贡（或抗贡）环节；全员确认后服务端才开始回合计时
        if (!room || !isActiveSeat(room)) return true;
        if (room.state && room.state.phase === 'playing') ackTribute(room, ctx.seat);
        return true;
      }

      case 'GD_TRIBUTE_RETURN': {
        // 真人受贡方自行改选还贡牌（≤10 非变牌）；仅更新状态并广播，不解除全员确认门控
        if (!room || !isActiveSeat(room)) return true;
        if (!room.state || room.state.phase !== 'playing' || !room.state.tributeInfo) {
          send(ws, { type: 'GD_ERROR', code: 'TRIBUTE_RETURN_REJECTED', message: '当前无进贡 / 还贡环节' });
          return true;
        }
        const res = gdSetTributeReturn(room.state, ctx.seat, Number(msg.cardId));
        if (!res.ok) {
          send(ws, { type: 'GD_ERROR', code: 'TRIBUTE_RETURN_REJECTED', message: res.reason });
          return true;
        }
        room.state = res.state;
        room.lastActivityAt = Date.now();
        room.tributeReturnPending?.delete(ctx.seat);
        broadcastState(room);
        // 仅在全员 ACK 与选牌都完成时收尾；绝不直接调用 scheduleTurn
        maybeFinishTributeWait(room);
        return true;
      }

      case 'GD_NEXT': {
        if (!room || !isActiveSeat(room)) return true;
        if (ctx.seat !== room.hostSeat) {
          send(ws, { type: 'GD_ERROR', code: 'NOT_HOST', message: '只有房主可以开下一局' });
          return true;
        }
        const err = nextRound(room);
        if (err) send(ws, { type: 'GD_ERROR', code: 'NEXT_FAILED', message: err });
        return true;
      }

      case 'GD_LEAVE': {
        // 主动离开弃座：清空令牌，防止后续凭旧令牌重连已被托管的座位
        const p = room ? room.seats[ctx.seat] : null;
        if (p) p.token = null;
        detach({ graceful: true });
        send(ws, { type: 'GD_LEFT' });
        return true;
      }

      case 'GD_PING': {
        send(ws, { type: 'GD_PONG', timestamp: Date.now() });
        return true;
      }

      default:
        send(ws, { type: 'GD_ERROR', code: 'UNKNOWN_GD_MESSAGE', message: `未知消息类型: ${msg.type}` });
        return true;
    }
  }

  function handleClose() {
    sockets.delete(ws);
    try { delete ws.__gdCtx; } catch { /* 忽略 */ }
    detach({ graceful: false });
  }

  return { handleMessage, handleClose };
}

/** 定期回收僵尸房间：waiting 按空闲 TTL，playing/over 按全员离线宽限期 */
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    const idle = now - room.lastActivityAt;
    if (hasOnlineHuman(room)) room.lastHumanOnlineAt = now;
    const offlineAll = now - room.lastHumanOnlineAt > DISCONNECT_GRACE_MS + ROOM_SWEEP_INTERVAL;
    if (room.status === 'waiting' && (idle > ROOM_IDLE_MS || !roomAlive(room))) {
      destroyRoom(room);
    } else if (room.status !== 'waiting' && (offlineAll || idle > ROOM_PLAYING_MS || !roomAlive(room))) {
      destroyRoom(room);
    }
  }
}, ROOM_SWEEP_INTERVAL).unref?.();

/** 优雅关闭时通知所有活动掼蛋连接（复用既有 GD_ERROR 消息结构） */
export function broadcastServerClosing() {
  const msg = { type: 'GD_ERROR', code: 'SERVER_CLOSING', message: '服务器已关闭' };
  for (const ws of sockets) send(ws, msg);
}

export { rooms };
