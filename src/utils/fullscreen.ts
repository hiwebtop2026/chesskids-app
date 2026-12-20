// 全屏工具：进入/退出浏览器全屏（隐藏窗口与地址栏），兼容不支持的环境静默降级

/** iOS 检测：iPhone/iPad/iPod，或 iPadOS 桌面模式（MacIntel + 触屏） */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

/** 当前是否处于沉浸模式（iOS Safari / Android WebView 等不支持 document 全屏时的兜底方案） */
export function isImmersive(): boolean {
  return typeof document !== 'undefined' && document.body.classList.contains('ios-immersive');
}

/** 进入"沉浸模式"（全终端通用）：隐藏页面非棋盘 UI、收起浏览器工具栏，
 *  配合 .ios-immersive 让浮动棋盘占满可视区，实现浏览器内最佳全屏效果 */
export function enterImmersive(): void {
  document.body.classList.add('ios-immersive');
  try {
    window.scrollTo(0, 0);
    // 触发 Safari 地址栏滚动收起（iOS 15+ 有效，无效时静默）
    const se = document.scrollingElement;
    if (se) {
      se.scrollTop = 1;
      setTimeout(() => { se.scrollTop = 0; }, 80);
    }
  } catch { /* 忽略 */ }
}

export function enterFullscreen(): void {
  if (isIOS()) {
    // iPhone Safari 不支持 Fullscreen API，只能靠沉浸模式隐藏站点外壳并收起地址栏。
    // 但 iPadOS Safari 等提供 webkitRequestFullscreen：在沉浸模式之上再叠加真全屏，
    // 能进一步隐藏浏览器工具栏；不支持或被调用策略拒绝时静默保留沉浸兜底。
    enterImmersive();
    try {
      const docEl = document.documentElement as any;
      const active = document.fullscreenElement || (document as any).webkitFullscreenElement;
      if (!active && typeof docEl.webkitRequestFullscreen === 'function') {
        const p = docEl.webkitRequestFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
    } catch { /* 忽略：沉浸兜底已生效 */ }
    return;
  }
  try {
    const el = document.documentElement as any;
    if (!document.fullscreenElement && !(document as any).webkitFullscreenElement) {
      if (el.requestFullscreen) {
        const p = el.requestFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => { enterImmersive(); }); // 被拒（手势外/权限）→ 沉浸兜底
      } else if (el.webkitRequestFullscreen) {
        const p = el.webkitRequestFullscreen();
        if (p && typeof p.catch === 'function') p.catch(() => { enterImmersive(); });
      } else {
        // Android WebView/微信内置浏览器等：无 Fullscreen API → 直接沉浸兜底
        enterImmersive();
      }
    }
  } catch { enterImmersive(); }
}

/** 幂等退出：无论当前处于沉浸、真全屏还是两者叠加，一次调用都成对清零。
 *  退出路径（goHome / exitPopup / 组件卸载）统一复用本函数，避免状态跨界面残留。 */
export function exitFullscreen(): void {
  document.body.classList.remove('ios-immersive');
  try {
    const doc = document as any;
    if (document.fullscreenElement) {
      const p = doc.exitFullscreen?.();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } else if (doc.webkitFullscreenElement && doc.webkitExitFullscreen) {
      const p = doc.webkitExitFullscreen();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
  } catch { /* 忽略 */ }
}
