/**
 * ChessKids - 联网对战 WebSocket 服务器
 * 基于 Node.js + ws 库，端口 3001
 *
 * 支持的消息类型：
 *   客户端 -> 服务器: CREATE_ROOM / JOIN_ROOM / MAKE_MOVE / RESET_GAME / LEAVE_ROOM / CHAT / PING
 *   服务器 -> 客户端: ROOM_CREATED / JOIN_SUCCESS / JOIN_ERROR / OPPONENT_JOINED /
 *                     MOVE / GAME_RESET / OPPONENT_LEFT / CHAT / PONG / ERROR
 *
 * 每个房间最多 2 人，自动分配白/黑方。
 * 使用 6 位随机字母数字作为房间码。
 * 支持心跳检测（ping/pong）。
 */

import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { attachGuandan, broadcastServerClosing, rooms as guandanRooms } from './guandan.js';

// 防止单个消息处理异常 / Promise 拒绝导致整个服务器崩溃（否则所有在线玩家同时闪退掉线）
process.on('uncaughtException', (err) => {
  console.error('[ChessKids] 未捕获异常（服务器继续运行）:', err);
});
process.on('unhandledRejection', (reason) => {
  console.error('[ChessKids] 未处理的 Promise 拒绝（服务器继续运行）:', reason);
});

const PORT = Number(process.env.PORT) || 3001;
// 默认只监听本机（仅反代可达）；需要局域网联调时显式 HOST=0.0.0.0
const HOST = process.env.HOST || '127.0.0.1';

// Origin 白名单：默认允许同源、无 Origin 的非浏览器客户端及本地开发端口；
// 生产部署可通过 WS_ALLOWED_ORIGINS 逗号分隔配置（支持完整 origin 或裸 host）。
const ALLOWED_ORIGINS = new Set(
  String(process.env.WS_ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const LOCAL_DEV_PORTS = new Set(['3000', '3001', '4173', '5173']);

function isOriginAllowed(origin, req) {
  if (!origin) return true; // 非浏览器客户端无 Origin，由 IP 速率限制约束
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const u = new URL(origin);
    if (ALLOWED_ORIGINS.has(u.host)) return true;
    if (u.host === req.headers.host) return true; // 同源（含 443 反代）
    if (LOCAL_HOSTS.has(u.hostname) && LOCAL_DEV_PORTS.has(u.port)) return true;
  } catch {
    return false;
  }
  return false;
}

// 每 IP 连接数与消息速率限制（防止单客户端刷爆房间/内存）
const MAX_CONNECTIONS_PER_IP = 20;
const MAX_MESSAGES_PER_SEC_PER_IP = 60;
const connectionsByIp = new Map();
const messageRateByIp = new Map();

// 掼蛋测试专用确定性开关：由 server/guandan.js 读取 GD_TEST_SEED / GD_TEST_FIRST_SEAT；
// 未设置时服务端保持 crypto.randomInt + Math.random 默认行为不变。
if (process.env.GD_TEST_SEED) {
  console.log(`[ChessKids] 掼蛋确定性测试模式已启用: GD_TEST_SEED=${process.env.GD_TEST_SEED}`);
}

/** 等待中（不足 2 人）房间的空闲回收时间 */
const RELAY_ROOM_TTL_MS = 30 * 60 * 1000;
/** 房间回收扫描间隔 */
const ROOM_SWEEP_INTERVAL = 60 * 1000;

/** 当前中继协议支持的棋种 */
const GAME_KINDS = new Set(['chess', 'xiangqi']);

/**
 * 规范化棋种：显式 game 优先，其次按房间码前缀推断，
 * 缺省 xiangqi 以兼容旧客户端（历史上中继只服务中国象棋）。
 */
function normalizeGame(game, roomCode) {
  if (typeof game === 'string' && GAME_KINDS.has(game)) return game;
  const upper = String(roomCode || '').toUpperCase();
  if (upper.startsWith('C-')) return 'chess';
  return 'xiangqi';
}

// ===== 房间管理 =====

/** 生成 6 位随机字母数字房间码 */
function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

/**
 * 房间数据结构
 * @property {string} code       - 房间码
 * @property {string} game       - 棋种 'chess' | 'xiangqi'
 * @property {Map} players       - WebSocket -> { color, name } 映射
 * @property {string} turn       - 当前回合 'w' | 'b'
 * @property {number} createdAt  - 创建时间（用于等待中房间的空闲回收）
 */
function createRoom(code, game) {
  return {
    code,
    game,
    players: new Map(),
    turn: 'w',
    createdAt: Date.now(),
  };
}

/** 所有活跃房间：roomCode -> room */
const rooms = new Map();

/** WebSocket -> roomCode 反向映射，便于通过连接查找房间 */
const socketRoom = new Map();

/** 获取房间内所有已连接的玩家 WebSocket 列表 */
function getRoomPlayers(room) {
  return Array.from(room.players.keys());
}

/** 向房间内所有玩家广播消息（可排除某个 socket）；单客户端异常不影响其他玩家 */
function broadcast(room, message, exclude = null) {
  const data = JSON.stringify(message);
  for (const client of room.players.keys()) {
    if (client === exclude || client.readyState !== WebSocket.OPEN) continue;
    try {
      client.send(data);
    } catch (err) {
      console.error('[ChessKids] 广播单客户端失败（已隔离）:', err.message);
    }
  }
}

/** 向单个客户端发送消息 */
function sendTo(client, message) {
  if (client.readyState === WebSocket.OPEN) {
    try {
      client.send(JSON.stringify(message));
    } catch (err) {
      console.error('[ChessKids] 发送失败（已隔离）:', err.message);
    }
  }
}

// ===== WebSocket 服务器 =====

// 显式 HTTP server：承载 /healthz 探活，同时供 ws 挂载 Upgrade
const httpServer = http.createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/healthz' || req.url === '/health')) {
    const roomsByGame = {};
    let waiting = 0;
    for (const room of rooms.values()) {
      roomsByGame[room.game] = (roomsByGame[room.game] || 0) + 1;
      if (room.players.size < 2) waiting += 1;
    }
    const body = JSON.stringify({
      ok: true,
      uptimeSec: Math.round(process.uptime()),
      sockets: wss.clients.size,
      rooms: { total: rooms.size, waiting, byGame: roomsByGame },
      guandanRooms: guandanRooms.size,
      heartbeatIntervalMs: HEARTBEAT_INTERVAL,
      roomTtlMs: RELAY_ROOM_TTL_MS,
    });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }
  res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('WebSocket endpoint only. Use ws(s)://<host>/ws');
});

// maxPayload：限制单条消息大小（语音 base64 上限 96KB + 余量），防止恶意超大消息撑爆内存
// verifyClient：拒绝跨域 WebSocket 握手（CSWSH）
const wss = new WebSocketServer({
  server: httpServer,
  maxPayload: 128 * 1024,
  verifyClient: (info, done) => done(isOriginAllowed(info.origin, info.req), 403, 'Forbidden origin'),
});

httpServer.listen(PORT, HOST, () => {
  console.log(`[ChessKids] 联网对战服务器已启动: ws://${HOST}:${PORT} ，探活 http://${HOST}:${PORT}/healthz`);
});

wss.on('connection', (ws, req) => {
  const clientIp = req?.socket?.remoteAddress || 'unknown';
  const ipConns = (connectionsByIp.get(clientIp) || 0) + 1;
  if (ipConns > MAX_CONNECTIONS_PER_IP) {
    try { ws.close(1008, 'too many connections'); } catch { /* 忽略 */ }
    return;
  }
  connectionsByIp.set(clientIp, ipConns);
  let released = false;
  const releaseConn = () => {
    if (released) return;
    released = true;
    const left = (connectionsByIp.get(clientIp) || 1) - 1;
    if (left > 0) connectionsByIp.set(clientIp, left);
    else connectionsByIp.delete(clientIp);
  };
  console.log('[ChessKids] 新客户端连接');

  // 掼蛋服务端权威会话（与下方的国际象棋中继共用同一端口，按消息前缀 GD_ 分发）
  const guandan = attachGuandan(ws, clientIp);

  // 为每个连接初始化心跳状态
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    const now = Date.now();
    const bucket = messageRateByIp.get(clientIp) || { window: now, count: 0 };
    if (now - bucket.window > 1000) { bucket.window = now; bucket.count = 0; }
    bucket.count += 1;
    messageRateByIp.set(clientIp, bucket);
    if (bucket.count > MAX_MESSAGES_PER_SEC_PER_IP) {
      sendTo(ws, { type: 'ERROR', code: 'RATE_LIMITED', message: '消息过于频繁' });
      return;
    }
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      sendTo(ws, { type: 'ERROR', message: '无效的消息格式' });
      return;
    }

    // 掼蛋协议优先分发（GD_ 前缀），未命中再走国际象棋协议
    if (guandan.handleMessage(msg)) return;

    switch (msg.type) {
      // ===== 创建房间 =====
      case 'CREATE_ROOM': {
        // 生成唯一房间码
        let code;
        do {
          code = generateRoomCode();
        } while (rooms.has(code));

        const game = normalizeGame(msg.game, msg.roomCode);
        const room = createRoom(code, game);
        room.players.set(ws, { color: 'w', name: msg.name || '玩家1' });
        rooms.set(code, room);
        socketRoom.set(ws, code);

        console.log(`[ChessKids] 房间已创建: ${code} (${game})`);
        sendTo(ws, {
          type: 'ROOM_CREATED',
          roomCode: code,
          color: 'w',
          game,
        });
        break;
      }

      // ===== 加入房间 =====
      case 'JOIN_ROOM': {
        // 兼容带前缀的房间码（C-XXXXXX / X-XXXXXX），服务端统一使用 6 位码
        const code = String(msg.roomCode || '').trim().toUpperCase().replace(/^[A-Z]-/, '');
        const room = rooms.get(code);

        if (!room) {
          sendTo(ws, { type: 'JOIN_ERROR', code: 'ROOM_NOT_FOUND', message: '房间不存在' });
          break;
        }
        // 棋种校验：避免国际象棋/中国象棋房间码空间重叠导致串房
        const reqGame = typeof msg.game === 'string' ? msg.game : null;
        if (reqGame && GAME_KINDS.has(reqGame) && room.game !== reqGame) {
          sendTo(ws, {
            type: 'JOIN_ERROR',
            code: 'GAME_MISMATCH',
            message: '房间不存在（棋种不匹配）',
          });
          break;
        }
        if (room.players.size >= 2) {
          sendTo(ws, { type: 'JOIN_ERROR', code: 'ROOM_FULL', message: '房间已满' });
          break;
        }

        // 分配黑方
        const color = 'b';
        const playerName = msg.name || '玩家2';
        room.players.set(ws, { color, name: playerName });
        socketRoom.set(ws, code);

        sendTo(ws, {
          type: 'JOIN_SUCCESS',
          roomCode: code,
          color,
          game: room.game,
        });

        // 通知房间内已有玩家：对手已加入
        const joinerInfo = { name: playerName, color };
        broadcast(room, {
          type: 'OPPONENT_JOINED',
          opponent: joinerInfo,
        }, ws);

        // 向新加入者告知已有对手信息
        for (const [client, info] of room.players.entries()) {
          if (client !== ws) {
            sendTo(ws, {
              type: 'OPPONENT_JOINED',
              opponent: { name: info.name, color: info.color },
            });
            break;
          }
        }

        console.log(`[ChessKids] 玩家加入房间: ${code}`);
        break;
      }

      // ===== 走棋同步 =====
      case 'MAKE_MOVE': {
        const code = socketRoom.get(ws);
        if (!code) break;
        const room = rooms.get(code);
        if (!room) break;

        const player = room.players.get(ws);
        if (!player) break;

        // 校验是否轮到该玩家
        if (player.color !== room.turn) {
          sendTo(ws, { type: 'ERROR', message: '还没有轮到你走棋' });
          break;
        }

        const { from, to } = msg;
        if (!from || !to) break;

        // 切换回合
        room.turn = room.turn === 'w' ? 'b' : 'w';

        // 广播给房间内其他玩家（走棋者客户端已本地应用，排除自身回声）
        broadcast(room, {
          type: 'MOVE',
          from,
          to,
          by: player.color,
        }, ws);

        console.log(`[ChessKids] 房间 ${code} 走棋: ${JSON.stringify(from)} -> ${JSON.stringify(to)}`);
        break;
      }

      // ===== 重开游戏 =====
      case 'RESET_GAME': {
        const code = socketRoom.get(ws);
        if (!code) break;
        const room = rooms.get(code);
        if (!room) break;

        room.turn = 'w';
        broadcast(room, { type: 'GAME_RESET' }, ws); // 排除发起者（发起者已本地重置）

        console.log(`[ChessKids] 房间 ${code} 游戏重置`);
        break;
      }

      // ===== 离开房间 =====
      case 'LEAVE_ROOM': {
        handleLeave(ws);
        break;
      }

      // ===== 房间聊天 =====
      case 'CHAT': {
        const code = socketRoom.get(ws);
        if (!code) break;
        const room = rooms.get(code);
        if (!room) break;

        const player = room.players.get(ws);
        if (!player) break;

        // 文本长度限制（防止刷屏/内存膨胀），超长自动截断
        const text = typeof msg.message === 'string' ? msg.message.slice(0, 500) : '';
        if (!text) break;

        broadcast(room, {
          type: 'CHAT',
          from: player.color,
          message: text,
          timestamp: Date.now(),
        }, ws); // 排除发起者（发起者已本地渲染）
        break;
      }

      // ===== 语音消息 =====
      case 'VOICE': {
        const code = socketRoom.get(ws);
        if (!code) break;
        const room = rooms.get(code);
        if (!room) break;

        const player = room.players.get(ws);
        if (!player) break;

        // 语音消息大小限制：base64 最大 96KB（约 72KB 原始音频）
        if (typeof msg.audioData !== 'string' || msg.audioData.length > 96 * 1024) {
          sendTo(ws, { type: 'ERROR', message: '语音消息过大' });
          break;
        }

        broadcast(room, {
          type: 'VOICE',
          from: player.color,
          audioData: msg.audioData,
          duration: typeof msg.duration === 'number' ? msg.duration : 0,
        }, ws); // 排除发起者（发起者已本地渲染）
        console.log(`[ChessKids] 房间 ${code} 语音消息 ${msg.audioData.length} chars`);
        break;
      }

      // ===== 心跳 =====
      case 'PING': {
        sendTo(ws, { type: 'PONG', timestamp: Date.now() });
        break;
      }

      default:
        sendTo(ws, { type: 'ERROR', message: `未知消息类型: ${msg.type}` });
    }
  });

  ws.on('close', () => {
    releaseConn();
    guandan.handleClose();
    handleLeave(ws);
    console.log('[ChessKids] 客户端断开连接');
  });

  ws.on('error', (err) => {
    console.error('[ChessKids] 连接错误:', err.message);
    releaseConn();
    guandan.handleClose();
    handleLeave(ws);
  });
});

// ===== 离开房间处理 =====

function handleLeave(ws) {
  const code = socketRoom.get(ws);
  if (!code) return;

  const room = rooms.get(code);
  if (!room) {
    socketRoom.delete(ws);
    return;
  }

  const player = room.players.get(ws);
  room.players.delete(ws);
  socketRoom.delete(ws);

  if (room.players.size === 0) {
    // 房间空了，删除房间
    rooms.delete(code);
    console.log(`[ChessKids] 房间 ${code} 已销毁（无人）`);
  } else {
    // 通知剩余玩家对手已离开
    broadcast(room, { type: 'OPPONENT_LEFT', leftColor: player?.color || null });
    console.log(`[ChessKids] 房间 ${code} 一名玩家离开`);
  }
}

// ===== 心跳检测 =====
// 每 30 秒向所有客户端发送 ping，如果客户端未响应 pong 则判定为断开

const HEARTBEAT_INTERVAL = 30000;

const heartbeatTimer = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      // 未响应上一次 ping，终止连接
      handleLeave(ws);
      ws.terminate();
      return;
    }
    ws.isAlive = false;
    ws.ping();
  });
}, HEARTBEAT_INTERVAL);
// 不要为心跳定时器单独保活进程，否则 SIGTERM 后进程无法自然退出
heartbeatTimer.unref?.();

// ===== 房间回收 =====
// 空房立即销毁（handleLeave 已处理）；等待中（<2 人）房间超过 TTL 回收，
// 避免长时间无人加入的房间常驻内存（对齐 guandan.js 的回收策略）

const roomSweepTimer = setInterval(() => {
  const now = Date.now();
  for (const [ip, bucket] of messageRateByIp) {
    if (now - bucket.window > 5000) messageRateByIp.delete(ip);
  }
  for (const [code, room] of rooms) {
    if (room.players.size === 0) {
      rooms.delete(code);
      continue;
    }
    if (room.players.size < 2 && now - room.createdAt > RELAY_ROOM_TTL_MS) {
      for (const client of room.players.keys()) {
        socketRoom.delete(client);
        sendTo(client, { type: 'ERROR', code: 'ROOM_EXPIRED', message: '房间等待超时，已关闭' });
      }
      rooms.delete(code);
      console.log(`[ChessKids] 房间 ${code} 等待超时已回收`);
    }
  }
}, ROOM_SWEEP_INTERVAL);
roomSweepTimer.unref?.();

// ===== 优雅关闭 =====

let shuttingDown = false;

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[ChessKids] 收到 ${signal}，服务器正在关闭...`);

  clearInterval(heartbeatTimer);
  clearInterval(roomSweepTimer);

  // 先通知掼蛋客户端（复用 GD_ERROR 结构），避免其误判为网络中断而反复重连
  broadcastServerClosing();

  for (const client of wss.clients) {
    sendTo(client, { type: 'ERROR', code: 'SERVER_CLOSING', message: '服务器已关闭' });
    try { client.close(1001, 'server shutdown'); } catch { /* 忽略 */ }
  }

  wss.close(() => {
    httpServer.close(() => process.exit(0));
  });
  // 兜底：3 秒内未能关闭则强制退出
  setTimeout(() => process.exit(0), 3000).unref?.();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
