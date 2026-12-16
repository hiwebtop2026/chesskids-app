/**
 * ChessKids 桌面壳 —— preload
 * 仅暴露只读的桌面标识与窗口控制能力，不向页面注入 Node API。
 */

const { contextBridge, ipcRenderer } = require('electron');

const platform = process.platform || 'unknown';

contextBridge.exposeInMainWorld('chesskidsDesktop', {
  isDesktop: true,
  platform,
  versions: {
    electron: process.versions.electron || '',
    chrome: process.versions.chrome || '',
    node: process.versions.node || '',
  },
  /** 切换全屏，返回切换后的状态 */
  toggleFullscreen: () => ipcRenderer.invoke('desktop:toggle-fullscreen'),
  /** 查询当前是否全屏 */
  isFullscreen: () => ipcRenderer.invoke('desktop:is-fullscreen'),
  /** 订阅全屏状态变化，返回取消订阅函数 */
  onFullscreenChange: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, value) => callback(Boolean(value));
    ipcRenderer.on('desktop:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('desktop:fullscreen-changed', listener);
  },
});

// 供样式层按需适配桌面壳（不影响现有移动端/浏览器布局）
window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.classList.add('desktop-shell');
  if (platform === 'darwin') document.documentElement.classList.add('desktop-shell-mac');
});
