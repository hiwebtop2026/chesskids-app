import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { writeFileSync, mkdirSync } from 'node:fs';

// 构建标识：每次生产构建生成一个唯一 id，写入 dist/version.json 并注入前端常量；
// 已打开页面定时拉取 version.json，发现部署了新构建即可提示用户刷新（解决 GitHub Pages
// index.html 缓存 max-age=600 导致旧页面继续跑旧规则的问题）。
const BUILD_ID = Date.now().toString(36);

const versionManifestPlugin = () => ({
  name: 'version-manifest',
  apply: 'build' as const,
  writeBundle(options: { dir?: string }) {
    const outDir = options.dir || path.resolve(__dirname, isDesktopTarget ? 'dist-desktop' : 'dist');
    try {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        path.join(outDir, 'version.json'),
        JSON.stringify({ id: BUILD_ID, builtAt: new Date().toISOString() }) + '\n',
      );
    } catch {
      // version.json 仅用于更新提示，写入失败不影响构建产物
    }
  },
});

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
  define: {
    __APP_BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: isDesktopTarget
    ? [react(), desktopOfflineHtmlPlugin(), versionManifestPlugin()]
    : [react(), cdnPlugin(), versionManifestPlugin()],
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
