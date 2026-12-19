/**
 * PWA / iOS 全屏态检测
 *
 * 背景：iPhone Safari 在「网页态」下不允许页面用 JS 隐藏自身地址栏与底部工具栏，
 * Fullscreen API 在 iPhone Safari 也不可用。唯一能彻底隐藏浏览器窗的方式是
 * 「分享 → 添加到主屏幕」，之后以 standalone（apple-mobile-web-app-capable）启动。
 * 该模块负责识别当前是否已经是全屏态、是否需要给出引导。
 */

/** 是否已以 PWA / 主屏图标方式启动（含 Android standalone 与 iOS navigator.standalone） */
export function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches
    );
  } catch {
    return false;
  }
}

/** iOS 设备（iPhone / iPad / iPod，含 iPadOS 桌面 UA） */
export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** iOS Safari（排除 iOS 上的 Chrome/Firefox/Edge/微信等第三方 WebView 内核） */
export function isIosSafari(): boolean {
  if (!isIOSDevice()) return false;
  const ua = navigator.userAgent;
  return /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger|QQBrowser|WeChat/i.test(ua);
}

/** 是否需要提示「添加到主屏幕」 */
export function needsStandaloneGuide(): boolean {
  return isIosSafari() && !isStandaloneMode();
}

const GUIDE_DISMISS_KEY = 'gd-standalone-guide-dismissed';
const GUIDE_EVENT = 'gd:standalone-guide';

/** 用户是否已选择「不再提示」 */
export function isStandaloneGuideDismissed(): boolean {
  try {
    return localStorage.getItem(GUIDE_DISMISS_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissStandaloneGuide(): void {
  try { localStorage.setItem(GUIDE_DISMISS_KEY, '1'); } catch { /* 忽略隐私模式 */ }
}

/** 由牌桌菜单「📱 全屏游玩」主动唤起引导（不受「不再提示」限制） */
export function requestStandaloneGuide(): void {
  try {
    window.dispatchEvent(new CustomEvent(GUIDE_EVENT));
  } catch { /* 忽略 */ }
}

/** 订阅主动唤起事件，返回取消订阅函数 */
export function onStandaloneGuideRequest(cb: () => void): () => void {
  window.addEventListener(GUIDE_EVENT, cb);
  return () => window.removeEventListener(GUIDE_EVENT, cb);
}
