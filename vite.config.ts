import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Vite plugin: 将 three 等大体积库映射到 CDN URL，减少打包体积
// peerjs 由 src/utils/peerjsLoader.ts 统一管理（多 CDN 回退 + 智能重试）
const cdnPlugin = () => ({
  name: 'cdn-modules',
  resolveId(source: string) {
    if (source === 'three') return '\0three-cdn';
    return null;
  },
  load(id: string) {
    if (id === '\0three-cdn') {
      return `export * from 'https://registry.npmmirror.com/three/0.160.0/files/build/three.module.js';`;
    }
    return null;
  },
});

// 桌面壳（Electron）目标：three 走本地 npm 依赖并打进产物，保证离线可运行；
// 同时移除 index.html 中的 CDN 预连接与 importmap，避免桌面端访问外网。
// Web 构建仍保持原有 CDN 策略不变。
const isDesktopTarget = process.env.CHESSKIDS_TARGET === 'desktop';

const desktopOfflineHtmlPlugin = () => ({
  name: 'desktop-offline-html',
  transformIndexHtml(html: string) {
    // 整段移除 Web 专用的 CDN 预连接与 importmap（含说明注释）
    return html.replace(/[ \t]*<!-- CHESSKIDS_DESKTOP_STRIP_START[\s\S]*?CHESSKIDS_DESKTOP_STRIP_END -->\s*\n/g, '');
  },
});

export default defineConfig({
  base: './',
  plugins: isDesktopTarget ? [react(), desktopOfflineHtmlPlugin()] : [react(), cdnPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@engine': path.resolve(__dirname, './src/engine'),
      '@data': path.resolve(__dirname, './src/data'),
      '@types': path.resolve(__dirname, './src/types'),
      '@store': path.resolve(__dirname, './src/store'),
      '@components': path.resolve(__dirname, './src/components'),
      '@modules': path.resolve(__dirname, './src/modules'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 3000,
    open: false,
  },
  optimizeDeps: {
    exclude: isDesktopTarget ? [] : ['three'],
  },
  build: {
    outDir: isDesktopTarget ? 'dist-desktop' : 'dist',
    rollupOptions: {
      external: isDesktopTarget ? [] : ['three'],
    },
  },
});
