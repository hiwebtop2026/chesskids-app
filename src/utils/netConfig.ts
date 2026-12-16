/**
 * 联机地址统一来源
 *
 * 背景：客户端多处手工拼 `ws://<location.hostname>:3001`，在生产（HTTPS 页面 + 443 反代）
 * 和校园网（通常只放行 80/443）环境下必然不可达，导致"服务端兜底"形同虚设。
 *
 * 解析优先级：
 *   1. 构建时注入的 VITE_WS_URL —— 自托管/多环境显式指定；
 *   2. 本地开发直连 ws://127.0.0.1:3001 —— dev 且页面就在本机；
 *   3. 同源 `<wss|ws>://<location.host>/ws` —— 生产环境经 443 反代到内部 3001。
 *
 * 通道策略（方案 A）：服务端权威/中继为默认通道，WebRTC/PeerJS 仅作兜底，
 * 可用 VITE_DISABLE_P2P=1 完全关闭 P2P 兜底。
 */

export type GameKind = 'chess' | 'xiangqi' | 'guandan';

export type WsEndpointSource = 'env' | 'dev' | 'same-origin';

export interface WsEndpoint {
  /** 完整 ws/wss 地址 */
  url: string;
  /** 地址来源，便于诊断面板展示 */
  source: WsEndpointSource;
  /** 是否走 TLS（wss），用于提示 mixed content 风险 */
  secure: boolean;
  /** 同源路径（仅 same-origin 有值），便于反代排障 */
  path: string | null;
}

/** 本地开发时后端 ws 服务默认端口（与 server/index.js 保持一致） */
const DEV_WS_PORT = 3001;

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]'];

function normalizeEnvString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.includes(hostname);
}

/** 解析当前环境应使用的联机端点 */
export function getWsEndpoint(): WsEndpoint {
  const override = normalizeEnvString(import.meta.env.VITE_WS_URL);
  if (override) {
    return {
      url: override,
      source: 'env',
      secure: override.startsWith('wss:'),
      path: null,
    };
  }

  const hasLocation = typeof location !== 'undefined';
  const hostname = hasLocation ? location.hostname : '127.0.0.1';

  // 本地开发：直连后端 ws 服务，避免依赖 Vite 代理是否配置正确
  if (import.meta.env.DEV === true && isLocalHost(hostname)) {
    return {
      url: `ws://127.0.0.1:${DEV_WS_PORT}`,
      source: 'dev',
      secure: false,
      path: null,
    };
  }

  // 生产/局域网：同源 wss，经 443 反代到内部端口
  const proto = hasLocation && location.protocol === 'https:' ? 'wss:' : 'ws:';
  const host = hasLocation ? location.host : `127.0.0.1:${DEV_WS_PORT}`;
  return {
    url: `${proto}//${host}/ws`,
    source: 'same-origin',
    secure: proto === 'wss:',
    path: '/ws',
  };
}

/** 便捷方法：只要地址字符串 */
export function getWsUrl(): string {
  return getWsEndpoint().url;
}

/** 是否允许在服务端不可达时兜底到 PeerJS P2P（方案 A 下 P2P 仅作兜底） */
export function isP2PFallbackEnabled(): boolean {
  const flag = normalizeEnvString(import.meta.env.VITE_DISABLE_P2P);
  return !(flag === '1' || flag === 'true');
}

/** 去掉客户端展示前缀：'C-ABC123' / 'X-ABC123' → 'ABC123' */
export function toWireRoomCode(code: string): string {
  return String(code || '').trim().toUpperCase().replace(/^[A-Z]-/, '');
}

/** 加上客户端展示前缀：'ABC123' + 'C' → 'C-ABC123' */
export function withRoomPrefix(code: string, prefix: string): string {
  const wire = toWireRoomCode(code);
  return wire ? `${prefix}-${wire}` : '';
}

/** 从房间号前缀推断棋种（无前缀返回 null） */
export function gameFromRoomCode(code: string): GameKind | null {
  const raw = String(code || '').trim().toUpperCase();
  if (raw.startsWith('C-')) return 'chess';
  if (raw.startsWith('X-')) return 'xiangqi';
  return null;
}
