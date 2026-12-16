/**
 * ChessKids - 联网对战状态管理
 * 基于 PeerJS (WebRTC P2P)，无需后端服务器，通过房间号/分享链接连接好友
 */

import { create } from 'zustand';
import type {
  Board,
  Turn,
  GameStatus,
  Move,
  MoveHistoryEntry,
  PieceColor,
} from '../types/chess';
import {
  INITIAL_BOARD,
  cloneBoard,
  applyMove,
  getAllLegalMoves,
  getGameStatus,
  isMoveLegal,
  moveToNotation,
} from '../engine';
import { loadPeerJS, reloadPeerJS } from '../utils/peerjsLoader';
import { getWsUrl, isP2PFallbackEnabled, toWireRoomCode, withRoomPrefix } from '../utils/netConfig';

// 使用统一的多 CDN 回退加载器（src/utils/peerjsLoader.ts）
// 支持 jsdelivr / unpkg / cdnjs / npmmirror / esm.sh 多源自动降级
export { reloadPeerJS };

/** 连接状态 */
type ConnectionStatus = 'disconnected' | 'connecting' | 'connected';

/** 聊天消息 */
interface ChatMessage {
  from: PieceColor | 'system';
  message: string;
  timestamp: number;
  isVoice?: boolean;
  audioData?: string;
  duration?: number;
}

/** 选中状态 */
interface Selection {
  from: [number, number];
  legalTargets: [number, number][];
}

/** 对手信息 */
interface OpponentInfo {
  name: string;
  color: PieceColor;
}

/** 联网对战 Store 接口 */
interface MultiplayerState {
  connectionStatus: ConnectionStatus;
  roomCode: string | null;
  color: PieceColor | null;
  opponent: OpponentInfo | null;
  inGame: boolean;
  peerId: string | null;

  board: Board;
  turn: Turn;
  status: GameStatus;
  history: MoveHistoryEntry[];
  moves: Move[];
  lastMove: { from: [number, number]; to: [number, number] } | null;

  selection: Selection | null;
  chatMessages: ChatMessage[];
  notification: string | null;

  createRoom: () => void;
  joinRoom: (roomCode: string) => void;
  sendMove: (from: [number, number], to: [number, number]) => void;
  leaveRoom: () => void;
  sendChat: (message: string) => void;
  sendVoiceMessage: (audioData: string, duration: number) => void;
  selectSquare: (row: number, col: number) => void;
  requestReset: () => void;
  clearNotification: () => void;
  clearSelection: () => void;
}

// ===== 模块级变量 =====

/** PeerJS 实例 */
let peer: any = null;

/** 与对手的连接 */
let conn: any = null;

/** 连接超时计时器 */
let connectTimeout: ReturnType<typeof setTimeout> | null = null;

/** 标记是否正在重试（防止 destroy 触发 handleDisconnect 清空重试状态） */
let isRetrying = false;

/** 服务端中继连接（方案 A：默认通道） */
let wsRelay: WebSocket | null = null;
/** 当前是否走服务端中继 */
let useRelay = false;
/** 中继模式房间号（服务器生成，无 C- 前缀） */
let relayRoomCode: string | null = null;
/** 中继建房/加入的等待超时 */
let relayWaitTimer: ReturnType<typeof setTimeout> | null = null;
/** 中继失败时的 P2P 兜底回调（仅服务端不可达/房间不存在时触发） */
let p2pFallback: (() => void) | null = null;
/** 房主等待对手的 30s 提示计时器 */
let hostWaitTimer: ReturnType<typeof setTimeout> | null = null;

// ===== 辅助函数 =====

/** 判断棋子是否属于指定颜色 */
function isOwnPiece(piece: string, color: PieceColor): boolean {
  if (!piece) return false;
  const isWhitePiece = piece === piece.toUpperCase();
  return (color === 'w' && isWhitePiece) || (color === 'b' && !isWhitePiece);
}

/** 生成带前缀的房间号（C-XXXXXX，C 代表 Chess 国际象棋） */
function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return 'C-' + code;
}

/** 获取初始棋盘状态 */
function getInitialBoardState() {
  return {
    board: cloneBoard(INITIAL_BOARD),
    turn: 'w' as Turn,
    status: 'playing' as GameStatus,
    history: [] as MoveHistoryEntry[],
    moves: [] as Move[],
    lastMove: null as { from: [number, number]; to: [number, number] } | null,
    selection: null as Selection | null,
  };
}

// ===== Store 创建 =====

export const useMultiplayerStore = create<MultiplayerState>((set, get) => {
  /** 在当前棋盘上应用一步走法 */
  function applyMoveToState(from: [number, number], to: [number, number]) {
    const state = get();
    const piece = state.board[from[0]][from[1]];
    const notation = moveToNotation(state.board, from, to);
    const newBoard = applyMove(state.board, from, to);
    const move: Move = { from, to, piece, captured: state.board[to[0]][to[1]] || undefined, notation };
    const newMoves = [...state.moves, move];
    const newTurn: Turn = state.turn === 'w' ? 'b' : 'w';
    const newStatus = getGameStatus(newBoard, newTurn);

    const moveNum = Math.ceil(newMoves.length / 2);
    const newHistory = [...state.history];
    if (state.turn === 'w') {
      newHistory.push({ moveNumber: moveNum, white: notation, black: '' });
    } else {
      if (newHistory.length > 0) {
        newHistory[newHistory.length - 1].black = notation;
      }
    }

    set({ board: newBoard, turn: newTurn, status: newStatus, moves: newMoves, history: newHistory, lastMove: { from, to }, selection: null });
  }

  /** 添加聊天消息 */
  function addChatMessage(from: PieceColor | 'system', message: string) {
    set((state) => ({ chatMessages: [...state.chatMessages, { from, message, timestamp: Date.now() }] }));
  }

  /** 发送消息给对手 */
  function sendMessage(data: Record<string, unknown>): boolean {
    // 中继模式：走服务端转发（方案 A 默认通道）
    if (useRelay) {
      const ok = relaySend(data);
      if (!ok) set({ notification: '连接不稳定，消息发送失败，请检查网络' });
      return ok;
    }

    // 双重校验：conn.open + DataChannel.readyState === 'open'
    // 移动网络下通道可能已进入 closing/closed 但 conn.open 仍为 true
    if (!conn || !conn.open) {
      console.warn(`[multiplayer] sendMessage failed: conn not open, type=${data.type}`);
      return false;
    }
    // 检查底层 RTCDataChannel 实际状态
    const channel = conn.dataChannel || conn.channel || conn._dc;
    if (channel && channel.readyState !== 'open') {
      console.warn(`[multiplayer] sendMessage failed: channel readyState=${channel.readyState}, type=${data.type}`);
      set({ notification: '连接不稳定，消息发送失败，请检查网络' });
      return false;
    }
    try {
      const dataSize = JSON.stringify(data).length;
      console.log(`[multiplayer] Sending ${data.type} message, ~${dataSize} bytes`);
      conn.send(data);
      return true;
    } catch (err) {
      console.error(`[multiplayer] sendMessage error:`, err);
      set({ notification: '消息发送失败，网络连接不稳定' });
      return false;
    }
  }

  /** 处理对手发来的消息 */
  function handleMessage(data: any) {
    if (!data || !data.type) return;

    switch (data.type) {
      case 'HELLO': {
        const senderColor = data.color as PieceColor;
        set({ opponent: { name: data.name || '对手', color: senderColor } });
        addChatMessage('system', `对手 ${data.name || '对手'} 已加入，对局开始！`);
        break;
      }

      case 'MOVE': {
        const from = data.from as [number, number];
        const to = data.to as [number, number];
        applyMoveToState(from, to);
        break;
      }

      case 'GAME_RESET': {
        set({ ...getInitialBoardState(), notification: '对手发起了重开，游戏已重置' });
        addChatMessage('system', '游戏已重置');
        break;
      }

      case 'CHAT': {
        const opponentColor = get().opponent?.color;
        if (opponentColor) {
          addChatMessage(opponentColor, data.message);
        }
        break;
      }

      case 'VOICE': {
        console.log(`[multiplayer] Received voice message, size: ~${data.audioData?.length || 0} chars`);
        const opponentColor = get().opponent?.color;
        if (opponentColor) {
          set((state) => ({
            chatMessages: [...state.chatMessages, {
              from: opponentColor,
              message: '语音消息',
              timestamp: Date.now(),
              isVoice: true,
              audioData: data.audioData,
              duration: data.duration,
            }],
          }));
        }
        break;
      }

      default:
        break;
    }
  }

  /** 初始化 Peer 实例 */
  function initPeer(peerId: string, roomCode: string, isHost: boolean, relayOnly: boolean = false): Promise<void> {
    return new Promise(async (resolve, reject) => {
      if (peer) {
        try { peer.destroy(); } catch {}
        peer = null;
      }

      set({ connectionStatus: 'connecting' });

      try {
        const Peer = await loadPeerJS();

        peer = new Peer(peerId, {
          host: '0.peerjs.com',
          port: 443,
          path: '/',
          secure: true,
          debug: 2,
          config: {
            // 校园网/企业网优化：TLS TURN on 443 最优先（伪装为 HTTPS 流量），
            // 其次 TCP TURN on 443，最后才是 UDP TURN 和 STUN
            iceServers: [
              // TLS TURN on 443 — 校园网防火墙最可能放行的路径
              { urls: 'turns:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
              // TCP TURN on 443 — 备选 HTTPS 端口
              { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
              { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
              // PeerJS TURN on 443（新增 443 端口）
              { urls: 'turn:eu-0.turn.peerjs.com:443?transport=tcp', username: 'peerjs', credential: 'peerjsp' },
              { urls: 'turn:eu-0.turn.peerjs.com:443', username: 'peerjs', credential: 'peerjsp' },
              // OpenRelay on port 80 TCP
              { urls: 'turn:openrelay.metered.ca:80?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
              { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
              // PeerJS public TURN on 3478（校园网可能封禁）
              { urls: 'turn:eu-0.turn.peerjs.com:3478?transport=tcp', username: 'peerjs', credential: 'peerjsp' },
              { urls: 'turn:eu-0.turn.peerjs.com:3478', username: 'peerjs', credential: 'peerjsp' },
              // STUN（对称 NAT 下无效，但用于非受限网络环境）
              { urls: 'stun:stun.l.google.com:19302' },
              { urls: 'stun:stun1.l.google.com:19302' },
              { urls: 'stun:stun2.l.google.com:19302' },
              { urls: 'stun:openrelay.metered.ca:80' },
            ],
            iceTransportPolicy: relayOnly ? 'relay' : 'all',
            iceCandidatePoolSize: 10,
            bundlePolicy: 'max-bundle',
          },
        });
        console.log(`[multiplayer] Peer created, relayOnly=${relayOnly}, isHost=${isHost}`);

        peer.on('open', (id: string) => {
          set({ peerId: id, roomCode, connectionStatus: 'connected' });
          resolve();
        });

        peer.on('error', (err: any) => {
          console.warn('[multiplayer] Peer error:', err);
          if (err.type === 'unavailable-id' && isHost) {
            const newCode = generateRoomCode();
            peer.destroy();
            peer = null;
            initPeer(newCode, newCode, true).then(resolve).catch(reject);
          } else if (err.type === 'peer-unavailable') {
            set({ notification: '房间不存在或对方已离开，请确认房间号是否正确', connectionStatus: 'disconnected' });
            reject(err);
          } else if (err.type === 'negotiation-failed' || err.type === 'ice-connection-failed') {
            // 连接级 error handler 已处理重试和通知，peer 级仅 reject
            reject(err);
          } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
            set({
              notification: '无法连接到信令服务器，请检查网络连接后重试',
              connectionStatus: 'disconnected',
            });
            reject(err);
          } else {
            set({ notification: `连接失败：${err.message || err.type}`, connectionStatus: 'disconnected' });
            reject(err);
          }
        });

        peer.on('close', () => {
          if (isRetrying) return;
          handleDisconnect();
        });

        peer.on('disconnected', () => {
          // Try reconnecting to signaling server; only disconnect on failure
          if (peer && !peer.destroyed) {
            try {
              peer.reconnect();
            } catch {
              handleDisconnect();
            }
          }
        });

        if (isHost) {
          peer.on('connection', (connection: any) => {
            console.log('[multiplayer] Incoming connection from peer');
            if (conn && conn.open) {
              connection.close();
              return;
            }
            setupConnection(connection);
          });
        }
      } catch (err: any) {
        set({
          notification: `PeerJS 加载失败：${err.message || '网络错误'}`,
          connectionStatus: 'disconnected',
        });
        reject(err);
      }
    });
  }

  /** 设置数据连接 */
  function setupConnection(connection: any) {
    conn = connection;

    // === 先注册所有事件监听器，再处理 open 状态 ===
    // 这样可以确保：即使连接已经 open，对方发来的消息也不会丢失

    // 接收消息
    conn.on('data', (data: any) => {
      handleMessage(data);
    });

    // 连接关闭
    conn.on('close', () => {
      handleOpponentLeft('left');
    });

    // 连接错误
    conn.on('error', (err: any) => {
      const errType = err?.type || '';
      console.error('[multiplayer] Connection error:', errType, err);
      if (errType === 'negotiation-failed' || errType === 'ice-connection-failed') {
        handleOpponentLeft('error');
      } else {
        handleOpponentLeft('network');
      }
    });

    const onConnOpen = () => {
      const state = get();
      const myColor = state.color;
      if (!myColor) return;

      // 二次确认 DataChannel 实际就绪
      const channel = conn.dataChannel || conn.channel || conn._dc;
      if (channel && channel.readyState !== 'open') {
        const checkReady = setInterval(() => {
          const ch = conn?.dataChannel || conn?.channel || conn?._dc;
          if (ch && ch.readyState === 'open') {
            clearInterval(checkReady);
            finishConnOpen(myColor);
          }
        }, 200);
        setTimeout(() => clearInterval(checkReady), 5000);
        return;
      }

      finishConnOpen(myColor);
    };

    function finishConnOpen(myColor: PieceColor) {
      const opponentColor: PieceColor = myColor === 'w' ? 'b' : 'w';

      set({
        inGame: true,
        connectionStatus: 'connected',
        opponent: { name: '对手', color: opponentColor },
        ...getInitialBoardState(),
        chatMessages: [],
        notification: '对手已连接，对局开始！',
      });
      addChatMessage('system', '对手已连接，对局开始！');

      sendMessage({ type: 'HELLO', name: myColor === 'w' ? '房主' : '玩家', color: myColor });
    }

    if (conn.open) {
      onConnOpen();
    } else {
      conn.on('open', onConnOpen);
    }
  }

  /** 对手离开 / 连接断开 */
  function handleOpponentLeft(reason: 'left' | 'error' | 'network' = 'left') {
    // 清理连接引用，防止后续发送继续使用已关闭连接
    if (connectTimeout) {
      clearTimeout(connectTimeout);
      connectTimeout = null;
    }
    conn = null;
    const messages: Record<string, string> = {
      left: '对手已断开连接',
      error: '连接中断，对方可能正在尝试重连',
      network: '网络不稳定，连接已断开',
    };
    set({
      opponent: null,
      notification: messages[reason],
      connectionStatus: 'disconnected',
    });
    addChatMessage('system', messages[reason]);
  }

  /** 断开连接处理 */
  function handleDisconnect() {
    if (connectTimeout) {
      clearTimeout(connectTimeout);
      connectTimeout = null;
    }
    isRetrying = false;
    p2pFallback = null;
    closeRelay();
    set({
      connectionStatus: 'disconnected',
      inGame: false,
      roomCode: null,
      color: null,
      opponent: null,
      peerId: null,
      ...getInitialBoardState(),
      chatMessages: [],
    });
    conn = null;
    peer = null;
  }

  // ================================================================
  // 服务端中继通道（方案 A：默认通道，经同源 wss / 443 反代）
  // ================================================================

  function clearRelayWait() {
    if (relayWaitTimer) {
      clearTimeout(relayWaitTimer);
      relayWaitTimer = null;
    }
  }

  /** 主动关闭中继连接（不触发断线提示） */
  function closeRelay() {
    clearRelayWait();
    const ws = wsRelay;
    wsRelay = null;
    useRelay = false;
    relayRoomCode = null;
    if (ws) {
      try {
        ws.onclose = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.close();
      } catch { /* 忽略 */ }
    }
  }

  /** 建立中继连接 */
  function connectRelay(timeoutMs = 6000): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      if (wsRelay && wsRelay.readyState === WebSocket.OPEN) {
        resolve(wsRelay);
        return;
      }
      try {
        if (wsRelay) {
          wsRelay.onclose = null;
          wsRelay.onmessage = null;
          wsRelay.onerror = null;
          wsRelay.close();
        }
      } catch { /* 忽略 */ }

      let ws: WebSocket;
      try {
        ws = new WebSocket(getWsUrl());
      } catch (err) {
        reject(err);
        return;
      }
      wsRelay = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch { /* 忽略 */ }
        reject(new Error('relay-timeout'));
      }, timeoutMs);

      ws.onopen = () => {
        clearTimeout(timer);
        useRelay = true;
        setupRelay(ws);
        resolve(ws);
      };
      ws.onerror = () => {
        clearTimeout(timer);
        useRelay = false;
        wsRelay = null;
        reject(new Error('relay-unreachable'));
      };
    });
  }

  /** 中继模式下发送（前端内部消息 → 服务端协议，见 server/index.js） */
  function relaySend(data: Record<string, unknown>): boolean {
    if (!wsRelay || wsRelay.readyState !== WebSocket.OPEN) return false;
    let out: Record<string, unknown> | null = null;
    switch (data.type) {
      case 'MOVE': out = { type: 'MAKE_MOVE', from: data.from, to: data.to }; break;
      case 'CHAT': out = { type: 'CHAT', message: data.message }; break;
      case 'VOICE': out = { type: 'VOICE', audioData: data.audioData, duration: data.duration }; break;
      case 'GAME_RESET': out = { type: 'RESET_GAME' }; break;
      case 'LEAVE': out = { type: 'LEAVE_ROOM' }; break;
      // 中继模式由服务端自动通知对手加入，无需 HELLO
      case 'HELLO': out = null; break;
      default: out = null;
    }
    if (!out) return true;
    try {
      wsRelay.send(JSON.stringify(out));
      return true;
    } catch {
      return false;
    }
  }

  /** 注册中继消息处理（服务端协议 → store 内部语义） */
  function setupRelay(ws: WebSocket) {
    ws.onmessage = (ev: MessageEvent) => {
      let msg: any;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'ROOM_CREATED': {
          clearRelayWait();
          relayRoomCode = String(msg.roomCode || '');
          const code = withRoomPrefix(relayRoomCode, 'C');
          set({
            color: 'w',
            roomCode: code,
            peerId: null,
            inGame: true,
            connectionStatus: 'connected',
            ...getInitialBoardState(),
            chatMessages: [],
            notification: `房间已创建，房间号：${relayRoomCode}，等待对手加入...`,
          });
          addChatMessage('system', `房间已创建：${relayRoomCode}`);
          startHostWaitNotice(code);
          break;
        }
        case 'JOIN_SUCCESS': {
          clearRelayWait();
          relayRoomCode = String(msg.roomCode || '');
          const color: PieceColor = msg.color === 'w' ? 'w' : 'b';
          set({
            color,
            roomCode: withRoomPrefix(relayRoomCode, 'C'),
            peerId: null,
            inGame: true,
            connectionStatus: 'connected',
            ...getInitialBoardState(),
            chatMessages: [],
            notification: `已加入房间 ${relayRoomCode}`,
          });
          addChatMessage('system', `已加入房间 ${relayRoomCode}`);
          break;
        }
        case 'OPPONENT_JOINED': {
          clearRelayWait();
          const op = msg.opponent || {};
          const myColor = get().color;
          const opponentColor: PieceColor =
            op.color === 'w' || op.color === 'b'
              ? op.color
              : (myColor === 'w' ? 'b' : 'w');
          set({
            opponent: { name: op.name || '对手', color: opponentColor },
            inGame: true,
            connectionStatus: 'connected',
            ...getInitialBoardState(),
            notification: '对手已连接，对局开始！',
          });
          addChatMessage('system', '对手已连接，对局开始！');
          break;
        }
        case 'MOVE': {
          handleMessage({ type: 'MOVE', from: msg.from, to: msg.to, by: msg.by });
          break;
        }
        case 'GAME_RESET': {
          handleMessage({ type: 'GAME_RESET' });
          break;
        }
        case 'CHAT': {
          handleMessage({ type: 'CHAT', message: msg.message, from: msg.from });
          break;
        }
        case 'VOICE': {
          handleMessage({ type: 'VOICE', audioData: msg.audioData, duration: msg.duration });
          break;
        }
        case 'OPPONENT_LEFT': {
          handleOpponentLeft('left');
          break;
        }
        case 'JOIN_ERROR': {
          handleRelayError(msg);
          break;
        }
        case 'ERROR': {
          clearRelayWait();
          set({ notification: msg.message || '服务器错误', connectionStatus: 'disconnected' });
          break;
        }
        case 'PONG':
        default:
          break;
      }
    };

    ws.onclose = () => {
      const wasRelay = useRelay;
      wsRelay = null;
      useRelay = false;
      clearRelayWait();
      if (wasRelay && get().inGame) {
        set({
          connectionStatus: 'disconnected',
          notification: '与服务器的连接已断开，请重新进入房间',
        });
        addChatMessage('system', '与服务器的连接已断开');
      }
    };
  }

  /** 中继建房/加入失败分类处理：仅"房间不存在"降级 P2P，其余明确告知 */
  function handleRelayError(msg: any) {
    clearRelayWait();
    const code = String(msg?.code || '');
    const message = String(msg?.message || '服务器错误');

    if (code === 'ROOM_NOT_FOUND') {
      // 可能是旧版 PeerJS 房间（服务端无记录）→ 兜底直连
      closeRelay();
      set({ notification: '服务器上未找到该房间，正在尝试直连…' });
      p2pFallback?.();
      return;
    }
    if (code === 'GAME_MISMATCH') {
      set({ notification: '该房间不属于国际象棋，请确认房间号', connectionStatus: 'disconnected' });
      closeRelay();
      p2pFallback = null;
      return;
    }
    if (code === 'ROOM_FULL') {
      set({ notification: '房间已满', connectionStatus: 'disconnected' });
      closeRelay();
      p2pFallback = null;
      return;
    }
    set({ notification: message, connectionStatus: 'disconnected' });
    closeRelay();
    p2pFallback = null;
  }

  /** 房主等待对手的 30s 提示（中继/P2P 共用） */
  function startHostWaitNotice(displayCode: string) {
    if (hostWaitTimer) clearTimeout(hostWaitTimer);
    hostWaitTimer = setTimeout(() => {
      hostWaitTimer = null;
      if (!get().opponent && get().roomCode === displayCode) {
        set({ notification: '等待时间较长，如对方连不上可尝试：1) 切换手机热点 2) 让对方点加入房间重试 3) 双方都关闭VPN' });
      }
    }, 30000);
  }

  return {
    connectionStatus: 'disconnected',
    roomCode: null,
    color: null,
    opponent: null,
    inGame: false,
    peerId: null,
    ...getInitialBoardState(),
    chatMessages: [],
    notification: null,

    // ===== 房间管理 =====

    /** 创建房间（房主）—— 方案 A：服务端中继优先，P2P 仅兜底 */
    createRoom: () => {
      const roomCode = generateRoomCode(); // 仅 P2P 兜底使用（中继房间号由服务端生成）

      const createWithP2P = () => {
        if (!isP2PFallbackEnabled()) {
          set({ notification: '无法连接对局服务器，请检查网络后重试', connectionStatus: 'disconnected' });
          return;
        }
        initPeer(roomCode, roomCode, true)
          .then(() => {
            set({
              color: 'w',
              inGame: true,
              ...getInitialBoardState(),
              chatMessages: [],
              notification: `房间已创建，房间号：${roomCode.replace('C-', '')}，等待对手加入...`,
            });
            startHostWaitNotice(roomCode);
          })
          .catch(() => {});
      };

      p2pFallback = createWithP2P;

      set({ connectionStatus: 'connecting', notification: '正在连接对局服务器…' });
      connectRelay()
        .then((ws) => {
          ws.send(JSON.stringify({ type: 'CREATE_ROOM', name: '房主', game: 'chess' }));
          clearRelayWait();
          relayWaitTimer = setTimeout(() => {
            relayWaitTimer = null;
            closeRelay();
            set({ notification: '服务器无响应，正在尝试直连…' });
            p2pFallback?.();
          }, 8000);
        })
        .catch(() => {
          set({ notification: '对局服务器不可达，正在尝试直连…' });
          p2pFallback?.();
        });
    },

    /** 加入房间 */
    joinRoom: (roomCode) => {
      const input = roomCode.trim().toUpperCase();
      // 兼容带前缀(C-)和不带前缀的输入，统一为 C-XXXXXX 格式
      let code = input;
      if (code.length === 6) {
        code = 'C-' + code;
      }
      if (!code || code.length !== 8 || !code.startsWith('C-')) {
        set({ notification: '请输入6位房间号' });
        return;
      }

      let retryAttempted = false;

      function attemptConnection(relayOnly: boolean) {
        isRetrying = false;
        const myPeerId = 'ck_' + Math.random().toString(36).substring(2, 10);

        initPeer(myPeerId, code, false, relayOnly)
          .then(() => {
            set({ color: 'b' });

            const connection = peer.connect(code, { reliable: true });
            console.log(`[multiplayer] Connecting to room ${code}, relayOnly=${relayOnly}`);

            if (connectTimeout) clearTimeout(connectTimeout);
            // 校园网延迟高，延长超时：直连 20s，中继 35s
            const timeoutMs = relayOnly ? 35000 : 20000;
            connectTimeout = setTimeout(() => {
              if (!conn || !conn.open) {
                if (!retryAttempted) {
                  retryAttempted = true;
                  set({ notification: '直连较慢，正在切换中继模式（校园网推荐）...' });
                  isRetrying = true;
                  if (peer) { try { peer.destroy(); } catch {} peer = null; }
                  setTimeout(() => attemptConnection(true), 600);
                  return;
                }
                set({
                  notification: '连接失败：对方可能在校园网内。建议：1) 双方都用手机热点重试 2) 关闭VPN/代理 3) 确保双方网络正常',
                  connectionStatus: 'disconnected',
                });
              }
            }, timeoutMs);

            connection.on('open', () => {
              console.log(`[multiplayer] Connection opened to ${code}`);
              if (connectTimeout) {
                clearTimeout(connectTimeout);
                connectTimeout = null;
              }
              set({
                inGame: true,
                roomCode: code,
                ...getInitialBoardState(),
                chatMessages: [],
                notification: `已加入房间 ${code}`,
              });
              addChatMessage('system', `已加入房间 ${code}`);
              setupConnection(connection);
            });

            connection.on('error', (err: any) => {
              console.warn('[multiplayer] Connection error:', err);
              if (connectTimeout) {
                clearTimeout(connectTimeout);
                connectTimeout = null;
              }
              const errType = err.type || '';

              // If already in game, let setupConnection's handler deal with it
              if (get().inGame) return;

              // Retry with relay-only on negotiation failure
              if ((errType === 'negotiation-failed' || errType === 'ice-connection-failed') && !retryAttempted) {
                retryAttempted = true;
                set({ notification: '直连失败，正在尝试中继连接...' });
                isRetrying = true;
                if (peer) { try { peer.destroy(); } catch {} peer = null; }
                setTimeout(() => attemptConnection(true), 800);
                return;
              }

              if (errType === 'negotiation-failed' || errType === 'ice-connection-failed') {
                set({
                  notification: '中继连接也失败了，对方可能在限制严格的校园网内。建议：1）让对方切换手机热点重试 2）双方都关闭VPN/代理 3）换一个网络环境',
                  connectionStatus: 'disconnected',
                });
              } else if (errType === 'peer-unavailable') {
                set({
                  notification: '房间不存在或对方已离开，请确认房间号是否正确',
                  connectionStatus: 'disconnected',
                });
              } else {
                set({
                  notification: '加入房间失败：' + (err.message || '未知错误'),
                  connectionStatus: 'disconnected',
                });
              }
            });
          })
          .catch(() => {});
      }

      // 方案 A：先服务端中继；服务端不可达/房间不存在时才兜底 P2P
      let p2pStarted = false;
      const startP2P = () => {
        if (p2pStarted) return;
        p2pStarted = true;
        if (!isP2PFallbackEnabled()) {
          set({ notification: '无法连接对局服务器，请稍后重试', connectionStatus: 'disconnected' });
          return;
        }
        attemptConnection(false);
      };

      p2pFallback = startP2P;
      set({ connectionStatus: 'connecting', roomCode: code, notification: '正在连接对局服务器…' });
      connectRelay()
        .then((ws) => {
          ws.send(JSON.stringify({
            type: 'JOIN_ROOM',
            roomCode: toWireRoomCode(code),
            name: '玩家',
            game: 'chess',
          }));
          clearRelayWait();
          relayWaitTimer = setTimeout(() => {
            relayWaitTimer = null;
            closeRelay();
            set({ notification: '服务器无响应，正在尝试直连…' });
            startP2P();
          }, 8000);
        })
        .catch(() => {
          set({ notification: '对局服务器不可达，正在尝试直连…' });
          startP2P();
        });
    },

    /** 离开房间 */
    leaveRoom: () => {
      if (connectTimeout) {
        clearTimeout(connectTimeout);
        connectTimeout = null;
      }
      isRetrying = false;
      p2pFallback = null;
      if (useRelay) {
        try { relaySend({ type: 'LEAVE' }); } catch {}
        closeRelay();
      }
      if (conn) {
        try { conn.close(); } catch {}
        conn = null;
      }
      if (peer) {
        try { peer.destroy(); } catch {}
        peer = null;
      }
      set({
        connectionStatus: 'disconnected',
        inGame: false,
        roomCode: null,
        color: null,
        opponent: null,
        peerId: null,
        ...getInitialBoardState(),
        chatMessages: [],
        notification: null,
      });
    },

    // ===== 走棋 =====

    sendMove: (from, to) => {
      const state = get();
      if (!state.color) return;
      if (state.turn !== state.color) return;
      if (
        state.status === 'checkmate' ||
        state.status === 'stalemate' ||
        state.status === 'draw'
      ) return;
      if (!isMoveLegal(state.board, from, to, state.color === 'w')) return;

      applyMoveToState(from, to);
      sendMessage({ type: 'MOVE', from, to, by: state.color });
    },

    selectSquare: (row, col) => {
      const state = get();
      if (!state.color || !state.opponent) return;
      if (state.turn !== state.color) return;
      if (
        state.status === 'checkmate' ||
        state.status === 'stalemate' ||
        state.status === 'draw'
      ) return;

      const piece = state.board[row][col];

      if (state.selection) {
        const isTarget = state.selection.legalTargets.some(
          ([r, c]) => r === row && c === col
        );
        if (isTarget) {
          get().sendMove(state.selection.from, [row, col]);
          return;
        }
      }

      if (piece && isOwnPiece(piece, state.color)) {
        const allLegal = getAllLegalMoves(state.board, state.color === 'w');
        const legalTargets = allLegal
          .filter((m) => m.from[0] === row && m.from[1] === col)
          .map((m) => m.to as [number, number]);
        set({ selection: { from: [row, col], legalTargets } });
      } else {
        set({ selection: null });
      }
    },

    // ===== 重开游戏 =====

    requestReset: () => {
      set({ ...getInitialBoardState(), notification: '已发起重开' });
      addChatMessage('system', '已重开游戏');
      sendMessage({ type: 'GAME_RESET' });
    },

    // ===== 聊天 =====

    sendChat: (message) => {
      const state = get();
      if (!state.color) return;
      const text = message.trim();
      if (!text) return;
      sendMessage({ type: 'CHAT', message: text });
      addChatMessage(state.color, text);
    },

    sendVoiceMessage: (audioData, duration) => {
      const state = get();
      if (!state.color) return;
      // 语音消息大小限制：最大 64KB，防止移动网络下 DataChannel 拥塞
      const MAX_VOICE_SIZE = 64 * 1024;
      if (audioData.length > MAX_VOICE_SIZE) {
        set({ notification: '语音消息过长，发送失败（请缩短录音时间）' });
        return;
      }
      const sent = sendMessage({ type: 'VOICE', audioData, duration });
      if (!sent) return;
      set((s) => ({
        chatMessages: [...s.chatMessages, {
          from: state.color!,
          message: '语音消息',
          timestamp: Date.now(),
          isVoice: true,
          audioData,
          duration,
        }],
      }));
    },

    // ===== 辅助方法 =====
    clearNotification: () => set({ notification: null }),
    clearSelection: () => set({ selection: null }),
  };
});
