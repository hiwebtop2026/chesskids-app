# 桌面版（Electron）说明

把 ChessKids 从浏览器标签页搬到独立桌面窗口。桌面版复用同一套 React + Vite 代码，仅新增 `desktop/` 目录与少量构建配置，不改动 `src/` 业务逻辑、`renders/`、`scripts/` 与 `CHANGELOG-xiangqi.md`。

## 1. 路线评估与结论

| 路线 | 优点 | 成本 / 风险 | 结论 |
| --- | --- | --- | --- |
| **Electron** | 自带 Chromium 与 WebGL，Three.js 表现与浏览器一致；Vite/React 零适配；electron-builder 可产出 Windows/macOS/Linux 安装包 | 安装体积大（解包约 267 MB，AppImage 约 148 MB）；需随 Electron 升级维护 | **采用** |
| Tauri | 包体小，复用系统 WebView | 需要 Rust 工具链与 webkit2gtk/WebView2；不同系统 WebView 版本差异会影响 Three.js/视频/音频；本沙箱无 Rust 与 webkit2gtk | 不采用 |
| 系统 WebView / 浏览器 `--app` 包装 | 实现最轻，无需新运行时 | 依赖用户机器已装 Chrome/Edge/WebView；窗口框架与安装包不统一；离线分发与版本一致性差 | 不采用 |
| Neutralino 等轻量壳 | 体积小 | 同样依赖系统 WebView，Three.js/WebGL 与 iPad Safari 适配经验无法直接复用 | 不采用 |

结论：对“少儿 3D 棋盘 + Vite 现有工程 + 校园网离线 + 三平台交付”的组合，Electron 是维护成本最低、行为最可预测的方案。

## 2. 目录与实现

```
desktop/
├── main.cjs              # 主进程：窗口、菜单、快捷键、安全策略、冒烟自检
├── preload.cjs           # 仅暴露 window.chesskidsDesktop（只读标识 + 全屏控制）
├── dev.mjs               # 启动 Vite dev server 后拉起 Electron
├── build.mjs             # tsc 类型检查 + 桌面目标构建
├── electron-builder.yml  # 三平台打包配置
└── README.md
```

窗口行为：

- 默认尺寸 `1440×900`，最小尺寸 `1024×700`，背景色 `#0b3a29`，启动时 `ready-to-show` 后再显示，避免白屏闪烁。
- `F11` 切换全屏，`Esc` 退出全屏；菜单「视图」也提供全屏、重载、缩放、开发者工具。
- 默认使用系统原生窗口框架；`--frameless` 或 `CHESSKIDS_FRAMELESS=1` 可切换无边框模式：
  - Windows/Linux 使用 `titleBarOverlay` 保留原生最小化/最大化/关闭按钮；
  - macOS 使用 `titleBarStyle: 'hiddenInset'`。
- 菜单栏默认自动隐藏（Windows/Linux 按 `Alt` 呼出）。
- 单实例运行；重复启动聚焦已有窗口。
- 安全策略：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`；拦截窗口内导航与新开窗口，`http(s)` 外链交给系统浏览器。
- 允许桌面端音频自动播放（背景音乐不依赖用户手势）。

## 3. 离线与 CDN 处理

### 构建目标

`vite.config.ts` 新增 `CHESSKIDS_TARGET=desktop` 分支（由 `desktop/dev.mjs`、`desktop/build.mjs` 自动设置）：

| 行为 | Web 构建（默认） | 桌面构建 |
| --- | --- | --- |
| `three` 解析 | `cdnPlugin` 重写到 npmmirror CDN，Rollup `external` | 关闭 CDN 插件，从 `node_modules/three@0.160.0` 打包 |
| 产物目录 | `dist/` | `dist-desktop/` |
| `index.html` importmap / preconnect | 保留 | 整段移除（`CHESSKIDS_DESKTOP_STRIP_START/END` 标记） |
| 首屏是否依赖外网 | 是（three 与 peerjs） | three、音频、图标、样式全部本地；无外部请求 |

`index.html` 中 CDN 相关片段被包在标记注释内，**不要删除标记**；Web 构建保持原样，桌面构建由 `desktop-offline-html` 插件整段剔除。

### 实测影响

- Web 产物 `dist/assets/ThreeJSChessBoard-*.js` 仍是 `import * as e from "three"`，由 importmap 指向 CDN；`dist/` 中没有 three chunk。
- 桌面产物 `dist-desktop/assets/ThreeJSChessBoard-*.js` 改为 `from "./three.module-*.js"`；three 单独成块 **666.65 kB（gzip 172.42 kB）**，四个 3D 棋盘共享同一 chunk。
- 桌面生产运行期间 `session.webRequest` 记录到的外部请求为 **0**。

### 仍然依赖 CDN 的部分

联机模块（`src/utils/peerjsLoader.ts`）仍按原逻辑从 jsdelivr/unpkg/npmmirror 等 CDN 加载 PeerJS。这只影响“联机对战”，不影响人机、双人、学习、战术等离线功能。为避免与并行进行的掼蛋/联机改造冲突，本次未改动该文件；后续可把 `peerjs.min.js` 放入 `public/vendor/` 并作为 loader 的首选源，实现联机也完全离线。

## 4. npm scripts

```bash
npm run desktop:dev       # 开发：Vite dev server（three 本地解析）+ Electron 窗口
npm run desktop:build     # 生产构建：tsc --noEmit + vite build → dist-desktop/
npm run desktop:start     # 运行已构建的桌面版（需先 desktop:build）
npm run desktop:smoke     # 无头冒烟自检：加载、截图、写入报告
npm run desktop:package   # 当前平台安装包 → release/
npm run desktop:package:win
npm run desktop:package:mac
npm run desktop:package:linux
```

首次安装依赖时 Electron 会下载对应平台二进制；国内网络可设置：

```bash
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npm ci
```

### 无头 / CI 环境

容器内若没有用户命名空间权限，需要追加 `--no-sandbox`（仅用于验证，正常桌面运行不要加）：

```bash
npm run desktop:smoke -- --no-sandbox
# 或开发模式
CHESSKIDS_ELECTRON_ARGS=--no-sandbox npm run desktop:dev
```

若 `npm ci` 时 Electron 二进制下载失败（沙箱内 Node fetch 不走系统代理是常见原因），可手动把对应平台的 zip 放入 `~/.cache/electron/`，再解压到 `node_modules/electron/dist/` 并写入 `path.txt`：

```bash
curl -L -o ~/.cache/electron/electron-v45.7.0-linux-x64.zip \
  https://npmmirror.com/mirrors/electron/45.7.0/electron-v45.7.0-linux-x64.zip
mkdir -p node_modules/electron/dist
unzip -q -o ~/.cache/electron/electron-v45.7.0-linux-x64.zip -d node_modules/electron/dist
printf electron > node_modules/electron/path.txt
```

冒烟参数：

- `--smoke-test`：加载完成后输出诊断 JSON + `screenshot.png`，退出码 0/1。
- `--smoke-3d`：额外自动走“棋类 → 国际象棋 → 人机对局 → 开始对局”，验证本地 three 真正渲染出 WebGL canvas。
- `CHESSKIDS_SMOKE_OUT`：自定义报告输出目录（打包后默认写到系统临时目录）。

## 5. 打包说明

`desktop/electron-builder.yml` 已配置：

- `appId: com.chesskids.app`，`productName: ChessKids`，可执行文件名 `chesskids`；
- 仅打包 `dist-desktop/`、`desktop/main.cjs`、`desktop/preload.cjs`、`package.json`，不携带 `node_modules`（业务依赖已由 Vite 打进产物）；
- Windows：NSIS 安装包 + portable；
- macOS：dmg + zip，分类为教育；
- Linux：AppImage + deb，分类为 Education；
- 图标复用 `public/icons/icon-512.png`（512×512）。

各平台命令与产物：

| 平台 | 命令 | 产物（`release/`） | 说明 |
| --- | --- | --- | --- |
| Windows | `npm run desktop:package:win` | `ChessKids-1.0.0-win-x64.exe`（NSIS）、portable exe | 建议在 Windows 上执行；Linux 交叉构建需要 wine |
| macOS | `npm run desktop:package:mac` | `ChessKids-1.0.0.dmg`、`.zip` | 必须在 macOS 上执行（dmg 依赖 hdiutil）；正式分发需签名与公证，图标建议 1024×1024 |
| Linux | `npm run desktop:package:linux` | `ChessKids-1.0.0.AppImage`、`.deb` | 已在沙箱内成功产出 AppImage |

只生成解包目录（快速验证）：

```bash
npx electron-builder --config desktop/electron-builder.yml --linux dir --publish never
```

## 6. 验证结果（本沙箱）

环境：Debian 13、Node 22、Xvfb `:99`、Electron 45.7.0、软件渲染（SwiftShader）。

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `npm run lint` | 通过 |
| Web 构建 | `npm run build` | 通过，importmap 保留，three 仍外链 |
| 桌面构建 | `npm run desktop:build` | 通过，产出 `dist-desktop/` 与 `three.module-*.js` |
| 开发模式 | `npm run desktop:dev` | Vite 3000 + Electron 窗口正常启动 |
| 生产冒烟 | `electron desktop/main.cjs --smoke-test --no-sandbox` | `ok: true`，无外部请求、无 console error |
| 3D 冒烟 | `electron desktop/main.cjs --smoke-3d --no-sandbox` | 3D 棋盘 canvas 640×640，WebGL 可用 |
| 无边框冒烟 | `electron desktop/main.cjs --smoke-test --frameless --no-sandbox` | `ok: true` |
| 打包后冒烟 | `release/linux-unpacked/chesskids --smoke-3d --no-sandbox` | `ok: true`、`packaged: true`、无外部请求 |
| Linux 安装包 | `npx electron-builder --config desktop/electron-builder.yml --linux AppImage --publish never` | 产出 `release/ChessKids-1.0.0.AppImage`（约 148 MB） |

证据文件（已被 `.gitignore` 忽略，但保留在工作区）：

- `desktop/.smoke/report.json`、`desktop/.smoke/screenshot.png`（生产 + 3D）
- `desktop/.smoke/packaged/report.json`、`packaged/screenshot.png`（解包安装包首屏）
- `desktop/.smoke/packaged-3d/report.json`、`packaged-3d/screenshot.png`（解包安装包 3D）

## 7. 已知限制

1. **联机仍依赖 CDN 与浏览器同源假设**：PeerJS 从 CDN 加载；且 WS 地址由 `location.hostname + :3001` 推导，桌面生产环境是 `file://`，`hostname` 为空。人机/双人/学习等离线功能不受影响；桌面联机需后续两项改造：本地 vendor PeerJS + 可配置的服务器地址（或改用本地 HTTP 承载页面）。
2. **未验证 Windows/macOS 产物**：当前为 Linux 沙箱，只产出并运行了 Linux 解包目录与 AppImage；`deb` 目标因需额外打包工具未在沙箱验证。Windows/macOS 需在对应系统（或配 wine 的 Linux）执行。
3. **无边框外观未做视觉验证**：Xvfb 无窗口管理器，`titleBarOverlay` 的原生按钮无法在 `capturePage` 截图中体现；已验证无边框模式能正常启动与加载。
4. **GPU 渲染未验证**：冒烟使用 SwiftShader 软件 WebGL；真实机器会走硬件加速，帧率需在目标设备复测。
5. **首页在宽窗口下仍为窄栏**：`.app` 在 `#root` 的 flex 列布局中因 `margin: 0 auto` 收缩为约 490 px（这是现有 Web 布局行为，不是桌面壳引入）；对局页会正常铺满。建议作为独立前端任务修复，不在本次壳改动中修改全局 CSS。
6. **未包含**：自动更新、代码签名/公证、窗口位置记忆、崩溃上报、CSP 强化。
7. `.gitignore` 已新增 `dist-desktop/`、`release/`、`desktop/.smoke/`。
