/**
 * ChessKids 桌面壳 —— Electron 主进程
 *
 * 开发模式：加载 CHESSKIDS_DEV_URL 指向的 Vite dev server（three 本地解析）
 * 生产模式：加载 dist-desktop/index.html，three 已随构建产物本地打包，可完全离线运行
 *
 * 常用参数：
 *   --smoke-test   无头冒烟验证：加载完成后输出诊断 JSON + 截图，然后退出
 *   --smoke-3d     在冒烟基础上自动进入人机对局，验证本地 three 的 WebGL 渲染
 *   --frameless    无边框窗口（Windows/Linux 保留原生窗口按钮悬浮层，macOS 隐藏标题栏）
 */

const { app, BrowserWindow, Menu, ipcMain, shell, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const DEV_URL = process.env.CHESSKIDS_DEV_URL || '';
const IS_DEV = Boolean(DEV_URL);
const IS_SMOKE_3D = process.argv.includes('--smoke-3d');
const IS_SMOKE = process.argv.includes('--smoke-test') || IS_SMOKE_3D;
const IS_FRAMELESS = process.env.CHESSKIDS_FRAMELESS === '1' || process.argv.includes('--frameless');
const APP_TITLE = '棋牌乐 - 少儿棋牌学堂';
const BG_COLOR = '#0b3a29';

let mainWindow = null;

// 冒烟验证收集的运行时信息
const smoke = {
  externalRequests: [],
  failedRequests: [],
  consoleErrors: [],
  loadFailed: [],
};

app.setName('ChessKids');
app.setAppUserModelId('com.chesskids.app');

// 无 GPU 的容器/Xvfb 环境下用 SwiftShader 软件渲染，保证 WebGL（Three.js）可用
if (IS_SMOKE) {
  app.commandLine.appendSwitch('use-gl', 'angle');
  app.commandLine.appendSwitch('use-angle', 'swiftshader');
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}

// 桌面端允许音频自动播放（棋类背景音乐不再依赖用户手势）
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function isLocalUrl(url) {
  return /^(file|devtools):/i.test(url) || /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(url);
}

function recordRequest(url, failed) {
  if (!/^https?:\/\//i.test(url) || isLocalUrl(url)) return;
  const list = failed ? smoke.failedRequests : smoke.externalRequests;
  if (!list.includes(url)) list.push(url);
}

function attachDiagnostics(win) {
  // 仅冒烟模式收集请求/控制台信息，正常运行时不做额外开销
  if (IS_SMOKE) {
    const ses = session.defaultSession;
    ses.webRequest.onCompleted({ urls: ['http://*/*', 'https://*/*'] }, (details) => {
      recordRequest(details.url, false);
    });
    ses.webRequest.onErrorOccurred({ urls: ['http://*/*', 'https://*/*'] }, (details) => {
      recordRequest(details.url, true);
    });

    win.webContents.on('console-message', (...args) => {
      let level;
      let message;
      // Electron 新版为 (event, details)，旧版为 (event, level, message, ...)
      if (args[1] && typeof args[1] === 'object' && 'message' in args[1]) {
        level = args[1].level;
        message = args[1].message;
      } else {
        level = args[1];
        message = args[2];
      }
      if ((level === 'error' || level === 3) && message) {
        smoke.consoleErrors.push(String(message).slice(0, 500));
      }
    });

    win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame) smoke.loadFailed.push({ code, description, url });
    });
  }

  // 外链交给系统浏览器，主窗口只承载应用自身页面
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (url === win.webContents.getURL()) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });
}

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'public', 'icons', 'icon-512.png');

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    title: APP_TITLE,
    backgroundColor: BG_COLOR,
    autoHideMenuBar: true,
    frame: IS_FRAMELESS ? false : true,
    ...(IS_FRAMELESS && process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {}),
    ...(IS_FRAMELESS && process.platform !== 'darwin'
      ? { titleBarOverlay: { color: BG_COLOR, symbolColor: '#ffffff', height: 40 } }
      : {}),
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });

  mainWindow = win;
  attachDiagnostics(win);

  win.once('ready-to-show', () => win.show());

  // F11 切换全屏，Esc 退出全屏；其余快捷键交给菜单/系统
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      event.preventDefault();
      win.setFullScreen(false);
    }
  });

  win.on('enter-full-screen', () => win.webContents.send('desktop:fullscreen-changed', true));
  win.on('leave-full-screen', () => win.webContents.send('desktop:fullscreen-changed', false));
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  if (IS_DEV) {
    win.loadURL(DEV_URL).catch((err) => {
      console.error('[desktop] dev server 加载失败:', err);
    });
  } else {
    const indexPath = path.join(__dirname, '..', 'dist-desktop', 'index.html');
    if (!fs.existsSync(indexPath)) {
      console.error(`[desktop] 未找到构建产物：${indexPath}，请先运行 npm run desktop:build`);
      if (!IS_SMOKE) {
        const { dialog } = require('electron');
        dialog.showErrorBox('缺少构建产物', `未找到 ${indexPath}\n请先运行 npm run desktop:build`);
      }
    }
    win.loadFile(indexPath).catch((err) => {
      console.error('[desktop] 构建产物加载失败:', err);
    });
  }

  if (IS_SMOKE) runSmokeTest(win);
  return win;
}

async function runSmokeTest(win) {
  const outDir =
    process.env.CHESSKIDS_SMOKE_OUT ||
    (app.isPackaged ? path.join(app.getPath('temp'), 'chesskids-smoke') : path.join(__dirname, '.smoke'));
  const started = Date.now();
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const finish = async (ok, extra = {}) => {
    try {
      const diag = await win.webContents.executeJavaScript(`(() => {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        return {
          title: document.title,
          url: location.href,
          rootChildren: document.getElementById('root') ? document.getElementById('root').childElementCount : -1,
          bodyText: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 160),
          canvases: document.querySelectorAll('canvas').length,
          hasImportMap: !!document.querySelector('script[type="importmap"]'),
          desktopBridge: !!(window.chesskidsDesktop && window.chesskidsDesktop.isDesktop),
          webgl: !!gl,
          storage: (() => {
            try {
              localStorage.setItem('__chesskids_smoke__', '1');
              const ok = localStorage.getItem('__chesskids_smoke__') === '1';
              localStorage.removeItem('__chesskids_smoke__');
              return ok;
            } catch {
              return false;
            }
          })(),
          viewport: {
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio,
            appWidth: document.querySelector('.app')
              ? Math.round(document.querySelector('.app').getBoundingClientRect().width)
              : -1,
          },
        };
      })()`);
      fs.mkdirSync(outDir, { recursive: true });
      const image = await win.webContents.capturePage();
      fs.writeFileSync(path.join(outDir, 'screenshot.png'), image.toPNG());

      // 键盘验证：F11 进入全屏，Esc 退出全屏
      const fullscreenBefore = win.isFullScreen();
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F11' });
      await wait(500);
      const afterF11 = win.isFullScreen();
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      await wait(500);
      const afterEsc = win.isFullScreen();

      const report = {
        ok,
        mode: IS_DEV ? 'dev-server' : 'local-build',
        packaged: app.isPackaged,
        elapsedMs: Date.now() - started,
        ...diag,
        fullscreenShortcuts: { before: fullscreenBefore, afterF11, afterEsc },
        externalRequests: smoke.externalRequests,
        failedRequests: smoke.failedRequests,
        consoleErrors: smoke.consoleErrors,
        loadFailed: smoke.loadFailed,
        ...extra,
      };
      fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
      console.log('[smoke] ' + JSON.stringify(report));
      app.exit(ok ? 0 : 1);
    } catch (err) {
      console.error('[smoke] 诊断失败:', err);
      app.exit(1);
    }
  };

  const timer = setTimeout(() => {
    finish(false, { error: '加载超时（30s）' });
  }, 30000);

  win.webContents.once('did-finish-load', async () => {
    clearTimeout(timer);
    // 等待 React 首屏渲染与懒加载稳定
    await new Promise((resolve) => setTimeout(resolve, 2500));

    let threeD;
    if (IS_SMOKE_3D) {
      // 走进首页 → 国际象棋 → 人机对局，实际拉起本地打包的 Three.js 棋盘
      const clickText = (text) =>
        win.webContents.executeJavaScript(`(() => {
          const el = [...document.querySelectorAll('button')].find((b) => (b.innerText || '').includes(${JSON.stringify(text)}));
          if (!el) return false;
          el.click();
          return true;
        })()`);

      threeD = { enterChessList: await clickText('棋类游戏') };
      await wait(600);
      threeD.openChess = await clickText('国际象棋');
      await wait(900);
      threeD.openAiTab = await clickText('人机对局');
      await wait(900);
      threeD.startGame = await clickText('开始对局');
      await wait(5000);
      threeD.canvas = await win.webContents.executeJavaScript(`(() => {
        const c = document.querySelector('canvas');
        if (!c) return { found: false };
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        return {
          found: true,
          width: c.width,
          height: c.height,
          gl: !!gl,
          renderer: gl ? String(gl.getParameter(gl.RENDERER)) : '',
        };
      })()`);
    }

    const ok = smoke.loadFailed.length === 0 && (!IS_SMOKE_3D || Boolean(threeD?.canvas?.found));
    finish(ok, threeD ? { threeD } : {});
  });
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '文件',
      submenu: [isMac ? { role: 'close', label: '关闭窗口' } : { role: 'quit', label: '退出' }],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        {
          label: '切换全屏（F11）',
          click: () => {
            const win = BrowserWindow.getFocusedWindow();
            if (win) win.setFullScreen(!win.isFullScreen());
          },
        },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'close', label: '关闭' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        {
          label: '项目主页',
          click: () => shell.openExternal('https://github.com/hiwebtop2026/chesskids-app'),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle('desktop:toggle-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  win.setFullScreen(!win.isFullScreen());
  return win.isFullScreen();
});

ipcMain.handle('desktop:is-fullscreen', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  return win ? win.isFullScreen() : false;
});

// 单实例：重复启动时聚焦已有窗口（冒烟模式除外，便于并行验证）
if (!IS_SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    buildMenu();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
