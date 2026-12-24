/**
 * 跨棋种沉浸 / 浮动态 body class 统一兜底。
 *
 * 历史问题：各棋种模块各自向 document.body 打标（gd-float-active /
 * gomoku-float-active / app-immersive / ios-immersive），依赖组件卸载 cleanup
 * 清理；一旦某个退出路径绕开 cleanup，回首页后 .app-header / .app-nav 会被
 * global.css 的 `display: none !important` 规则继续隐藏（D-02 同型缺陷）。
 *
 * 统一退出入口（goHome / exitPopup）调用 clearAllImmersive() 做兜底；
 * 真全屏的退出仍由 fullscreen.ts 的 exitFullscreen() 幂等负责，两者配合成对清零。
 */

export const IMMERSIVE_BODY_CLASSES = [
  'gd-float-active',
  'gomoku-float-active',
  'app-immersive',
  'ios-immersive',
] as const;

/** 幂等清除所有跨棋种沉浸/浮动态 class，不影响业务状态。 */
export function clearAllImmersive(): void {
  if (typeof document === 'undefined') return;
  for (const cls of IMMERSIVE_BODY_CLASSES) {
    document.body.classList.remove(cls);
  }
}
