/**
 * iOS Safari 全屏游玩引导
 *
 * iPhone Safari 网页态下地址栏/底部工具栏无法由网页隐藏（Fullscreen API 在 iPhone 不可用）。
 * 这里给出官方可行的路径：分享 → 添加到主屏幕 → 以 standalone 启动；
 * 同时提供「尝试全屏」按钮走 Fullscreen API / 沉浸模式兜底。
 * 提示条默认数秒后自动收起，用户也可选择「不再提示」，不会长期遮挡牌桌。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { enterFullscreen } from '../utils/fullscreen';
import {
  needsStandaloneGuide,
  isStandaloneGuideDismissed,
  dismissStandaloneGuide,
  onStandaloneGuideRequest,
} from '../utils/standalone';

const SESSION_SEEN_KEY = 'gd-standalone-guide-seen';

function seenThisSession(): boolean {
  try { return sessionStorage.getItem(SESSION_SEEN_KEY) === '1'; } catch { return false; }
}
function markSeenThisSession(): void {
  try { sessionStorage.setItem(SESSION_SEEN_KEY, '1'); } catch { /* 忽略 */ }
}

export const StandaloneGuide: React.FC = () => {
  const [visible, setVisible] = useState(() => needsStandaloneGuide() && !isStandaloneGuideDismissed() && !seenThisSession());
  const [expanded, setExpanded] = useState(false);
  const [manual, setManual] = useState(false);

  const hide = useCallback(() => {
    setVisible(false);
    setExpanded(false);
    markSeenThisSession();
  }, []);

  // 菜单「📱 全屏游玩」主动唤起：即使已「不再提示」也允许再次查看步骤
  useEffect(() => onStandaloneGuideRequest(() => {
    setManual(true);
    setExpanded(true);
    setVisible(true);
  }), []);

  // 自动出现的提示条 9s 后收起；主动唤起的常驻直到用户关闭
  useEffect(() => {
    if (!visible || manual) return;
    const t = window.setTimeout(hide, 9000);
    return () => window.clearTimeout(t);
  }, [visible, manual, hide]);

  if (!needsStandaloneGuide() || !visible) return null;

  const tryFullscreen = () => {
    try { enterFullscreen(); } catch { /* 忽略 */ }
    // 若设备确实不支持全屏，把安装步骤展开给用户
    setExpanded(true);
  };

  return (
    <div className="gd-standalone-guide" role="status" aria-live="polite">
      <button
        className="gd-standalone-main"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        title="全屏游玩说明"
      >
        <span className="gd-standalone-icon">📱</span>
        <span className="gd-standalone-text">隐藏浏览器窗：分享 → 添加到主屏幕</span>
      </button>
      <button className="gd-standalone-act" onClick={tryFullscreen} title="尝试全屏" aria-label="尝试全屏">⛶</button>
      <button
        className="gd-standalone-act"
        onClick={() => { dismissStandaloneGuide(); hide(); }}
        title="不再提示"
        aria-label="不再提示"
      >×</button>
      {expanded && (
        <div className="gd-standalone-steps">
          <p>在 Safari 中点击底部「分享」→ 选择「添加到主屏幕」→ 从主屏图标打开，即可全屏无浏览器窗。</p>
          <p className="gd-standalone-note">iPhone Safari 网页态无法隐藏地址栏；「⛶」可尝试浏览器全屏（支持时生效）。</p>
        </div>
      )}
    </div>
  );
};
