# chesskids-app 代码架构分析与优化路线

> 分析对象：`hiwebtop2026/chesskids-app`（main，提交 `56c60c8`）
> 分析方式：静态阅读 + 本地实测（`npm ci` / `npm run lint` / `vite build` / `node server/index.js`）
> 结论性质：只分析与方案，未修改任何业务代码。
> 严重度定义：**S0 阻断**（功能在目标环境不可用）/ **S1 高**（核心链路可用性、稳定性或性能显著受损）/ **S2 中**（可维护性与体验成本累积）/ **S3 低**（卫生问题）。

---

## 0. 结论摘要

1. **业务重点（校园网无法联机）在当前部署形态下是结构性不可用，而非偶发网络问题**：产物部署在 GitHub Pages（纯静态 HTTPS），而掼蛋权威服务与象棋中继都硬编码为 `ws(s)://<当前页面主机名>:3001`。在 Pages 上没有 3001 服务；在 HTTPS 页面上连 `ws://` 还会被混合内容策略拦截。因此生产环境的掼蛋「服务端权威」必然降级到 P2P，象棋「本地中继兜底」是死代码，剩下唯一通路是公共 PeerJS 信令 + 公共免费 TURN。
2. **五款联机游戏各自实现了一套传输层**（国际象棋、象棋、五子棋、围棋、掼蛋），信令节点、ICE 列表、超时、重试、降级策略全部不同（`src/store/*MultiplayerStore.ts` + `src/modules/GuandanOnlineGame.tsx`）。任何针对校园网的优化都必须先收敛成一层，否则要改五遍且行为不可预期。
3. **AI 只有象棋在 Worker 里**（`src/utils/xiangqiAIAsync.ts`）。五子棋「大师」深度 6 + VCF、围棋 19 路全盘评分都在主线程跑，是低端校园平板的主要卡顿源。
4. **构建与部署配置存在一处「写了但没生效」**：`vite.config.ts` 的 `cdnPlugin` 被 `build.rollupOptions.external: ['three']` 覆盖，实测产物里仍是裸 `from"three"`，运行时依赖 `index.html` 的 importmap 指向单一 npmmirror；peerjs 甚至不在 `package.json` 里，完全靠运行时 CDN。
5. **服务端启动方式与团队 Node 20 基线冲突**：`server/guandan.js` 直接 `import ... from '../src/engine/guandan/room.ts'`。本机 Node 22.23 实测可启动；Node 20 不支持 `.ts` 直接导入，`npm run server` 会在 Node 20 上失败。

**优先级结论**：先把「可部署的 wss 中继 + 传输层统一 + 可观测性」作为 P0（直接对应校园网联机），再做 AI Worker 化与断线续局，最后才是目录/组件结构治理。

---

## 1. 实测基线

| 项目 | 结果 |
| --- | --- |
| `npm ci` | 成功，75 个包（lockfileVersion 3） |
| `npm run lint`（tsc --noEmit，strict） | 通过，0 错误 |
| `vite build` | 成功，138 modules，2.77s |
| 首屏 JS | `index-*.js` **220.91 kB / gzip 73.75 kB** |
| 首屏 CSS | `index-*.css` **203.48 kB / gzip 36.74 kB**（单文件，`global.css` 8,935 行 + `guandan-stage.css` 963 行） |
| 最大按需 chunk | `GuandanGame` 54.23 kB、`GuandanOnlineGame` 52.39 kB、`XiangqiAIGame` 43.01 kB、`ThreeJSChessBoard` 37.43 kB |
| `dist` 总大小 | **28 MB**，其中 `public/audio` 四个 mp3 占 **27 MB**（9.1+6.0+3.7+8.2） |
| three.js | 产物中保留 `import * as e from"three"`，运行时由 importmap 从 `registry.npmmirror.com` 拉取（未打进包，也无 SRI/回退） |
| `node server/index.js` | Node 22.23 下正常监听 3001（Node 20 不可用，见 N-10） |
| 测试 | 仓库无测试脚本；`scripts/` 内为一次性补丁与自测脚本，未接入 npm scripts |

代码体量分布（有效源码，不含 `renders/`、`scripts/`）：

| 目录 | 文件数 | 行数 | 说明 |
| --- | --- | --- | --- |
| `src/engine` | 21 | 6,821 | 规则/AI 为主，但混入音效、学习内容、对局历史 |
| `src/modules` | 24 | 11,226 | 23 个功能模块，5 个 Online 模块合计 4,894 行 |
| `src/components` | 20 | 7,909 | 8 套棋盘（4×2D + 4×3D）合计 6,074 行 |
| `src/store` | 8 | 3,340 | 7 个 store，其中 4 个联机 store 合计 2,448 行 |
| `src/data` | 7 | 1,930 | 课程/题库/徽章 |
| `src/utils` | 9 | 1,371 | CDN 加载、音效、微信、全屏、WebGL 探测 |
| `src/styles` | 2 | 9,898 | 单文件全局样式 |
| `server` | 3(+2 脚本) | 900 | Node + ws，兼作掼蛋权威服务 |

---

## 2. 模块边界与依赖关系

### 2.1 实际分层（自顶向下）

```
App.tsx（壳：页签状态 + 皮肤 + URL 参数 + 弹窗模式 + 微信引导）
  │  lazy() 23 个 module，ErrorBoundary + Suspense
  ▼
src/modules/*.tsx（页面级：布局 + 交互 + 语音录制 + 联机状态文案）
  │           ↘ 直接 setState 写 store（GoOnlineGame）
  ▼
src/store/*.ts（会话状态 + 规则调用 + 传输层 + 重试/降级 + 通知文案）
  │                    ↘ src/utils/peerjsLoader.ts（运行时 CDN）
  ▼
src/engine/*（规则、走法、AI；guandan 子目录同时被服务端复用）
  │
  ▼
src/types/*（棋子/棋盘/消息类型）
```

旁路：`src/components/*`（棋盘/特效/资料卡）既被 modules 使用，也直接消费 engine 的棋盘类型；4 个 `ThreeJS*Board` 直接 `import * as THREE from 'three'`。

### 2.2 边界问题（按影响排序）

| 编号 | 问题 | 证据 | 严重度 |
| --- | --- | --- | --- |
| B-1 | **前后端边界倒置**：服务端直接 import 前端目录下的 TS 引擎，Node 运行时与前端构建产物强耦合 | [server/guandan.js](file:///workspace/chesskids-app-03q3gnx9/server/guandan.js#L13-L17) | S2 |
| B-2 | **store 承担四类职责**：会话状态 + 规则裁决 + 传输（PeerJS/WS）+ 重试降级策略 + 面向用户的文案，导致同一 bug 要改 4~5 处 | [multiplayerStore.ts](file:///workspace/chesskids-app-03q3gnx9/src/store/multiplayerStore.ts#L248-L435)、[xiangqiMultiplayerStore.ts](file:///workspace/chesskids-app-03q3gnx9/src/store/xiangqiMultiplayerStore.ts#L197-L389) | S1 |
| B-3 | **engine 边界被稀释**：音效（`gomokuSound.ts`、`goSound.ts`）、学习内容（`xiangqiLearning.ts`、`gomokuLearn.ts`、`guandanLearning.ts`）、对局历史持久化（`gomokuMatchHistory.ts`、`xiangqiMatchHistory.ts`）都在 `engine/` 下 | [src/engine](file:///workspace/chesskids-app-03q3gnx9/src/engine) 目录清单 | S2 |
| B-4 | **module 越层直接改 store 内部**：围棋联机模块用 `useGoMultiplayerStore.setState(...)` 写通知与录音状态，绕过 action | [GoOnlineGame.tsx](file:///workspace/chesskids-app-03q3gnx9/src/modules/GoOnlineGame.tsx#L162-L218) | S3 |
| B-5 | **App.tsx 是上帝组件**：4 组页签类型 + 5 份页签表 + URL 解析 + 皮肤体系 + 弹窗模式 + 微信引导 + 24 分支 switch 渲染 | [App.tsx](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L58-L156)、[App.tsx](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L325-L394) | S2 |

### 2.3 重复实现清单（同一能力多份拷贝）

| 能力 | 份数 | 位置 |
| --- | --- | --- |
| 房间码生成（6 位 + 各游戏前缀） | 5 | `multiplayerStore.ts:111`、`xiangqiMultiplayerStore.ts:122`、`gomokuMultiplayerStore.ts`、`goMultiplayerStore.ts:81`、`GuandanOnlineGame.tsx:68`、`server/guandan.js:39` |
| ICE/TURN 配置 | 5 | `multiplayerStore.ts:270-290`（14 条）、`xiangqiMultiplayerStore.ts:472+`、`gomokuMultiplayerStore.ts:153-159`（仅 5 条）、`goMultiplayerStore.ts:71-79`、`GuandanOnlineGame.tsx:54-56` |
| PeerJS 初始化/重试/降级 | 4 | 各 `*MultiplayerStore.ts` + `GuandanOnlineGame.tsx` |
| 语音录制（getUserMedia + AudioContext） | 4 | `OnlineGame.tsx:301+`、`XiangqiOnlineGame.tsx:358+`、`GoOnlineGame.tsx:182+`、`GomokuOnlineGame.tsx:210+` |
| 音效合成 | 3 | `utils/sound.ts`、`engine/gomokuSound.ts`、`engine/goSound.ts` |
| `isOwnPiece` | 3 | `multiplayerStore.ts:104`、`localGameStore.ts:196`、`xiangqiMultiplayerStore.ts:115` |
| `applyMoveToState` | 2 | `multiplayerStore.ts:137`、`xiangqiMultiplayerStore.ts:155` |
| 棋盘渲染实现 | 8 | `ChessBoard`/`GoBoard`/`GomokuBoard`/`XiangqiBoard2D` + 4×`ThreeJS*Board` |

---

## 3. 分层与状态管理

### 3.1 store 结构

| store | 行数 | 职责 | 持久化 |
| --- | --- | --- | --- |
| `gameStore` | 427 | 国际象棋人机（含 AI 编排） | 无 |
| `localGameStore` | 200 | 国际象棋双人 | 无 |
| `multiplayerStore` | 749 | 象棋联机（PeerJS） | 无 |
| `xiangqiMultiplayerStore` | 995 | 中国象棋联机（PeerJS + 3001 中继） | 无 |
| `gomokuMultiplayerStore` | 303 | 五子棋联机（PeerJS） | 无 |
| `goMultiplayerStore` | 401 | 围棋联机（PeerJS，多信令节点） | 无 |
| `progressStore` | 257 | 学习进度/徽章 | `persist` |

### 3.2 结论

- **每款游戏一套 store，没有统一的「对局会话」模型**：同一套语义（连接、座位、走子、重开、聊天、语音、离开）被复制 4~5 次，字段命名也不统一（`board/turn` vs `game` vs `roomCode/peerId`），后续要做「断线续局」「统一诊断」必须先抽象，否则改动面 ×5。
- **导航状态不可恢复**：页签只存在 `App.tsx` 的 `useState`（[App.tsx:208-209](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L208-L209)），刷新回到首页、浏览器返回直接退出应用；仅房间参数会被 `replaceState` 清除（[App.tsx:250-263](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L250-L263)）。这对「老师发链接 → 学生进房」的校园场景是明显体验缺口。
- **模块级单例**：`peer`/`conn`/`connectTimeout` 都是模块级变量（[multiplayerStore.ts:90-99](file:///workspace/chesskids-app-03q3gnx9/src/store/multiplayerStore.ts#L90-L99)），同一时刻只能存在一条连接；掼蛋「独立游戏窗口」（[App.tsx:325-341](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L325-L341)）之所以成立，是因为它整体换掉了渲染树，而不是因为状态层支持多会话。
- **持久化碎片化**：`progressStore` 走 zustand persist；皮肤手写 `localStorage`（[App.tsx:216-233](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L216-L233)）；对局历史各自读写 `localStorage`（`engine/*MatchHistory.ts`）；全仓 28 处 `localStorage`、5 处 `sessionStorage`（房间令牌）。
- **订阅粒度粗**：`useProgressStore()` 解构整体（[App.tsx:235](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L235)），任意进度变化都会重渲染壳层；当前体量下影响有限，属 S3。

---

## 4. 构建与部署配置

### 4.1 事实

| 项 | 现状 | 证据 |
| --- | --- | --- |
| 构建 | `tsc && vite build` | [package.json:9](file:///workspace/chesskids-app-03q3gnx9/package.json#L9) |
| 校验 | `lint` 仅为 `tsc --noEmit`，无 ESLint/Prettier/测试 | [package.json:11](file:///workspace/chesskids-app-03q3gnx9/package.json#L11) |
| base | `'./'`（相对路径） | [vite.config.ts:22](file:///workspace/chesskids-app-03q3gnx9/vite.config.ts#L22) |
| dev 服务 | 固定 `127.0.0.1:3000` | [vite.config.ts:35-39](file:///workspace/chesskids-app-03q3gnx9/vite.config.ts#L35-L39) |
| three | `external` + 自定义 `cdnPlugin` + `index.html` importmap 三套并存 | [vite.config.ts:7-19](file:///workspace/chesskids-app-03q3gnx9/vite.config.ts#L7-L19)、[vite.config.ts:43-46](file:///workspace/chesskids-app-03q3gnx9/vite.config.ts#L43-L46)、[index.html:28-34](file:///workspace/chesskids-app-03q3gnx9/index.html#L28-L34) |
| peerjs | 不在依赖列表，运行时从 6 个 CDN 依次尝试 | [package.json:14-27](file:///workspace/chesskids-app-03q3gnx9/package.json#L14-L27)、[peerjsLoader.ts:26-33](file:///workspace/chesskids-app-03q3gnx9/src/utils/peerjsLoader.ts#L26-L33) |
| CI/CD | 仅 GitHub Pages 静态部署，Node 20，无 lint/test 门禁，不部署 3001 服务 | [deploy.yml:23-40](file:///workspace/chesskids-app-03q3gnx9/.github/workflows/deploy.yml#L23-L40) |
| 服务端 | `PORT = 3001` 硬编码，`ws` 明文，无 Origin 校验 | [server/index.js:26](file:///workspace/chesskids-app-03q3gnx9/server/index.js#L26)、[server/index.js:92](file:///workspace/chesskids-app-03q3gnx9/server/index.js#L92) |
| PWA | 有 manifest，无任何 Service Worker 注册 | [manifest.webmanifest:1-18](file:///workspace/chesskids-app-03q3gnx9/public/manifest.webmanifest#L1-L18) |

### 4.2 配置层问题

| 编号 | 问题 | 判定依据 | 严重度 |
| --- | --- | --- | --- |
| D-1 | `cdnPlugin` 实际未生效：`build.rollupOptions.external: ['three']` 优先，产物里是裸 `from"three"`，运行时靠 importmap | 实测 `dist/assets/ThreeJSChessBoard-*.js` 首行 `import*as e from"three"`；`dist` 内无 npmmirror URL | S3（误导后续维护，以为有 CDN 内联） |
| D-2 | importmap 只有**一个** CDN（npmmirror），与 index.html 注释「多源降级」不符；且 importmap 需 Safari 16.4+/Chrome 89+，老旧 Android WebView 会直接失败 | [index.html:28-34](file:///workspace/chesskids-app-03q3gnx9/index.html#L28-L34) | S2 |
| D-3 | peerjs 完全运行时加载：6 个源顺序尝试、每源 8s 超时（`peerjsLoader.ts:39, 84`），全失败时用户最长等待可达数十秒，且**所有联机玩法同时不可用** | [peerjsLoader.ts:39-50](file:///workspace/chesskids-app-03q3gnx9/src/utils/peerjsLoader.ts#L39-L50)、[peerjsLoader.ts:125-152](file:///workspace/chesskids-app-03q3gnx9/src/utils/peerjsLoader.ts#L125-L152) | S1 |
| D-4 | PWA 实际不可用：manifest `start_url`/`scope` 为绝对 `/`，图标也是绝对 `/icons/...`，而站点以子路径（GitHub Pages 项目页）发布；且无 SW，无离线缓存 | [manifest.webmanifest:5-6](file:///workspace/chesskids-app-03q3gnx9/public/manifest.webmanifest#L5-L6)、[manifest.webmanifest:12-17](file:///workspace/chesskids-app-03q3gnx9/public/manifest.webmanifest#L12-L17) | S2 |
| D-5 | dev 服务绑定 `127.0.0.1`，容器/远程预览不可达；CI 无 ws 服务启动步骤，联机玩法在预览环境默认不可验证 | [vite.config.ts:36](file:///workspace/chesskids-app-03q3gnx9/vite.config.ts#L36) | S2 |
| D-6 | alias 在 `vite.config.ts` 与 `tsconfig.json` 双份维护，易漂移 | [vite.config.ts:25-33](file:///workspace/chesskids-app-03q3gnx9/vite.config.ts#L25-L33) / tsconfig paths | S3 |
| D-7 | 死/冗余资产：`src/vendor/three.module.js` 为 0 字节；`react-router-dom` 在依赖中但全仓无引用 | `src/vendor/`；`package.json:17` | S3 |

---

## 5. 技术债与风险清单（含联机专项）

### 5.1 联机链路（业务重点）

**现状矩阵**

| 游戏 | 传输 | 信令 | TURN/中继 | 失败降级 | 断线续局 |
| --- | --- | --- | --- | --- | --- |
| 国际象棋 | PeerJS P2P | 固定 `0.peerjs.com:443`（`multiplayerStore.ts:261-266`） | 公共 openrelay + peerjs TURN（`270-290`） | `iceTransportPolicy: relay` 二次尝试（`532-561`） | 无 |
| 中国象棋 | PeerJS，失败转 3001 中继 | 同国际象棋 | 同国际象棋 | 信令不可达 → `ws(s)://host:3001`（`xiangqiMultiplayerStore.ts:209-245, 729-745`） | 无 |
| 五子棋 | PeerJS P2P | 默认 PeerJS 云 | 仅 5 条 ICE，无 relayOnly 重试（`gomokuMultiplayerStore.ts:153-160`） | 仅超时提示（15s） | 无 |
| 围棋 | PeerJS P2P | 0~3 四个子域探测，节点号编码进房间码（`goMultiplayerStore.ts:63-99`） | 7 条 ICE | 多信令轮换 | 无 |
| 掼蛋 | 3001 权威优先，失败转 P2P | 同围棋 | 同围棋（`GuandanOnlineGame.tsx:54-56`） | 2.5s 连不上 → P2P（`440-469`） | 有（令牌 + 90s 座位保留） |

**风险项**

| 编号 | 问题 | 证据 | 严重度 | 影响 |
| --- | --- | --- | --- | --- |
| N-01 | 生产无可用中继：静态 Pages + 硬编码 `ws(s)://<当前主机>:3001`；HTTPS 下 `ws://` 被混合内容拦截，Pages 也无该端口服务 | [guandanServerClient.ts:65-69](file:///workspace/chesskids-app-03q3gnx9/src/utils/guandanServerClient.ts#L65-L69)、[xiangqiMultiplayerStore.ts:201-206](file:///workspace/chesskids-app-03q3gnx9/src/store/xiangqiMultiplayerStore.ts#L201-L206)、[deploy.yml:42-51](file:///workspace/chesskids-app-03q3gnx9/.github/workflows/deploy.yml#L42-L51) | **S0** | 掼蛋权威模式永久降级；象棋中继兜底为死代码；只剩公共 P2P 一条路 |
| N-02 | 五套传输实现分叉：信令/ICE/超时/重试/降级各不相同 | 见上表；`multiplayerStore.ts:249-362` vs `gomokuMultiplayerStore.ts:143-210` vs `goMultiplayerStore.ts:195-230` | S1 | 校园网优化需改 5 处；五子棋明显弱于其他四款 |
| N-03 | 唯一连通路径依赖海外公共设施：PeerJS 云信令 + 公共免费 TURN，凭证硬编码、无 SLA、无自建 | `multiplayerStore.ts:270-289`、`goMultiplayerStore.ts:71-79`、`peerjsLoader.ts:26-33` | S1 | 校园出口一封锁即全域不可用，且无法自行修复 |
| N-04 | 失败路径过长且无诊断：CDN 加载 6×8s + 加入超时 20s→35s + 等待提示 30s | `peerjsLoader.ts:39-50`、`multiplayerStore.ts:544-561`、`multiplayerStore.ts:507-512` | S1 | 学生只看到「连不上」，无法自助，也无法反馈有效信息 |
| N-05 | 无断线续局（除掼蛋）：P2P 断开即结束整局 | `multiplayerStore.ts:377-390, 438-456` | S1 | 校园网抖动导致对局中断，体验破坏性最强的一类 |
| N-06 | 房间码与深链不统一：`C-/X-/W-/G-` + 掼蛋 6 位/7 位双格式；`?room=` 未带 `game` 时默认国际象棋 | [App.tsx:117-155](file:///workspace/chesskids-app-03q3gnx9/src/App.tsx#L117-L155)、`GuandanOnlineGame.tsx:64-85` | S2 | 分享链接进错玩法；掼蛋分享缺 `game` 参数会落到象棋联机 |
| N-07 | 服务端无 Origin 校验、无鉴权、无连接/建房限流 | `server/index.js:92-100`、`server/guandan.js:381-410` | S2 | 任意站点可连、可批量建房占用内存（仅 30min 回收） |
| N-08 | 客户端信任对端走法：国际象棋收到 `MOVE` 直接 `applyMove`，无合法性/边界校验 | [multiplayerStore.ts:204-209](file:///workspace/chesskids-app-03q3gnx9/src/store/multiplayerStore.ts#L204-L209) | S2 | 恶意/脏数据可破坏棋盘状态（象棋已校验，可作参照 `xiangqiMultiplayerStore.ts:155-166`） |
| N-09 | 服务端明文 ws、端口硬编码、无 TLS 终止方案 | [server/index.js:26](file:///workspace/chesskids-app-03q3gnx9/server/index.js#L26)、[server/index.js:92](file:///workspace/chesskids-app-03q3gnx9/server/index.js#L92) | S1 | 无法在 HTTPS 站点下直连；只能同域反代或改 wss |
| N-10 | `npm run server` 与 Node 20 基线冲突：服务端直接 import `.ts` | [server/guandan.js:13-17](file:///workspace/chesskids-app-03q3gnx9/server/guandan.js#L13-L17)、[deploy.yml:23-25](file:///workspace/chesskids-app-03q3gnx9/.github/workflows/deploy.yml#L23-L25) | S1 | Node 20 上启动失败（本机 Node 22.23 实测成功）；限制部署机选择 |
| N-11 | 无联机可观测性：失败阶段、信令/中继可达性、ICE 候选类型、当前 transport 均无记录 | `main.tsx:12-70` 仅做 UI 兜底提示 | S1 | 无法度量「校园网连接成功率」，修复无法验收 |
| N-12 | PWA 名不副实（见 D-4），且刷新丢房（`replaceState` 清除 room 参数） | D-4、`App.tsx:250-263` | S2 | 网络差时无法离线回看课程；刷新后需重新输入房间号 |
| N-13 | 微信内打开只做引导页，不做降级（微信内置浏览器可用 WebSocket，但 P2P 常失败） | `App.tsx:244-253`、`WechatGuide` | S3 | 校园分享主要通过微信，转化路径被截断 |

> 说明：以上 N-01/N-03/N-04 是**架构与部署层**结论；具体抓包、DNS、出口策略、ICE 候选排查由实时联机工程师深入，本文只给定位依据与改造落点。

### 5.2 代码与工程质量

| 编号 | 问题 | 证据 | 严重度 |
| --- | --- | --- | --- |
| C-01 | 上帝组件与巨型文件：`GuandanOnlineGame.tsx` 1,679 行、`GuandanGame.tsx` 1,647、`ThreeJSChessBoard.tsx` 1,662、`ThreeJSXiangqiBoard.tsx` 1,519、`XiangqiOnlineGame.tsx` 1,182、`OnlineGame.tsx` 1,102 | `wc -l` 实测 | S2 |
| C-02 | 联机 store 重复 2,448 行；状态字段与 action 命名不统一 | 第 3.1、2.3 节 | S1（与 N-02 同源） |
| C-03 | 语音录制 4 份、WebAudio 音效 3 份、棋盘渲染 8 份，无共享抽象 | 2.3 节 | S2 |
| C-04 | 3D renderer 生命周期不统一：围棋/五子棋用全局 `activeRenderers` 互斥销毁兜底，象棋/国际象棋没有 | `ThreeJSGoBoard.tsx:17,260-262`、`ThreeJSGomokuBoard.tsx:16,287-289` | S2 |
| C-05 | 类型松散：203 处 `any`/`as any`/`@ts-ignore`（store 内 35 处，`xiangqiMultiplayerStore` 12、`multiplayerStore` 10） | grep 统计 | S2 |
| C-06 | 无自动化测试与静态检查：`lint` = `tsc`；引擎规则（最高风险区）零回归覆盖 | `package.json:11` | S2 |
| C-07 | 无错误上报/日志分级：`console.log/warn/error` 散落 14 处 log + 大量 warn，生产环境无采集 | grep | S3 |
| C-08 | 持久化与配置键分散：28 处 `localStorage`、5 处 `sessionStorage`，键名无集中管理 | grep | S3 |

### 5.3 性能

| 编号 | 问题 | 证据 | 严重度 |
| --- | --- | --- | --- |
| P-01 | **AI 阻塞主线程**：五子棋「大师」深度 6 + VCF + 置换表；围棋 19×19 每格试点评分；国际象棋 `aiMove` 也在 `setTimeout` 内同步执行（`setTimeout` 只推迟开始，不解除阻塞）。仅象棋走 Worker | [gomokuAI.ts:28-33](file:///workspace/chesskids-app-03q3gnx9/src/engine/gomokuAI.ts#L28-L33)、[GomokuGame.tsx:139](file:///workspace/chesskids-app-03q3gnx9/src/modules/GomokuGame.tsx#L139)、[GoGame.tsx:94-136](file:///workspace/chesskids-app-03q3gnx9/src/modules/GoGame.tsx#L94-L136)、[gameStore.ts:166-215](file:///workspace/chesskids-app-03q3gnx9/src/store/gameStore.ts#L166-L215)、[xiangqiAIAsync.ts:86-100](file:///workspace/chesskids-app-03q3gnx9/src/utils/xiangqiAIAsync.ts#L86-L100) | S1 |
| P-02 | 首屏 CSS 单文件 203 kB（gzip 36.7），含全部五款游戏样式，随功能只增不减 | 实测 dist；`src/styles/global.css` 8,935 行 | S2 |
| P-03 | three 首次进入 3D 需额外从单一 CDN 拉取（约数百 KB），无本地兜底与 SRI | `index.html:28-34` | S2 |
| P-04 | 部署包 27 MB 音频，BGM 播一首即下载整首 9 MB | `public/audio/*`、`src/utils/sound.ts:15-19` | S2 |
| P-05 | 3D 持续 `requestAnimationFrame`、无 `visibilitychange` 暂停、`devicePixelRatio` 上限 2 + 软阴影 | `ThreeJSChessBoard.tsx:1086-1088, 1431`；4 个 Board 均无 `visibilitychange` | S2 |
| P-06 | 无 chunk 分析/预算；`manualChunks` 未配置，入口 220 kB 中 React 之外仍有壳层与 store | `vite.config.ts:43-46` | S3 |

---

## 6. 优化路线（收益 / 成本 / 依赖）

成本口径：**S** 单点改动（一个模块级抽象/配置）、**M** 跨 2~3 个目录且需回归 5 款玩法、**L** 涉及传输或状态模型重构。收益只标注对业务/体验的直接贡献。

### 阶段 0：联机可用性（对应校园网业务重点）

| 序号 | 事项 | 解决 | 收益 | 成本 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| 0-1 | **让中继服务可部署**：`server` 支持 `PORT`/`WS_PATH` 环境变量；对外暴露 `wss://<domain>/ws`（由反向代理终止 TLS，或进程内 TLS）；前端 relay URL 改为「同源 `/ws` 优先 + 可配置绝对地址」 | N-01、N-09 | 高（唯一能让校园网稳定连通的服务端路径） | M | 0-2 |
| 0-2 | **服务端运行方式收敛**：用 esbuild 预编译 `server/*.js` 及其引用的 `src/engine/guandan/*.ts`（产物为纯 JS），或明确锁定 Node ≥22.18 并写入 `engines` + 部署文档 | N-10 | 高（解除部署阻塞） | S | 无 |
| 0-3 | **传输层抽象**：新增 `src/net/`，定义 `Transport`（`connect/createRoom/joinRoom/send/onMessage/onState/close`）与两个实现 `RelayTransport`（wss）、`P2PTransport`（PeerJS），按「中继优先 / P2P 兜底」编排；先接国际象棋与象棋 | N-02、C-02 | 高（一处优化覆盖多款） | L | 0-1 |
| 0-4 | **自建 TURN**：coturn 监听 `turns:443` + `turn:443?transport=tcp`，凭证走 HMAC 时效方案；移除失效/公共免费 TURN 与硬编码公共凭证 | N-03 | 高（对称 NAT/严格出口下唯一可通） | M | 0-1（同机部署） |
| 0-5 | **联机诊断面板 + 轻量埋点**：展示信令可达性、relay 可达性、ICE 候选类型（host/srflx/relay）、当前 transport、失败阶段码（`signal-*`/`relay-*`/`ice-*`），并提供「复制诊断信息」 | N-04、N-11 | 高（把「连不上」变成可定位、可验收） | M | 0-1、0-3 |
| 0-6 | **房间码与分享链路统一**：单一生成器（游戏前缀 + 校验位），`?room=&game=` 强制成对，缺 `game` 时按前缀判定并给出明确提示；刷新保留房间参数 | N-06、N-12 | 中 | S | 无 |
| 0-7 | 服务端加固：Origin 白名单、连接数与建房速率限制、心跳已有则保留 | N-07 | 中 | S | 0-1 |

**阶段 0 验收**：在「仅放行 443/TCP、封锁 UDP」的模拟网络下，五款玩法均可完成一局；诊断面板能给出当前 transport 与失败阶段；掼蛋在无外网 P2P 时仍可开局。

### 阶段 1：稳定性与性能

| 序号 | 事项 | 解决 | 收益 | 成本 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| 1-1 | **断线续局**：房间侧保存最近局面快照 + 序号；重连后按序号补齐或整局同步（掼蛋的令牌/座位保留机制可复用为模板） | N-05 | 高 | L | 0-3 |
| 1-2 | **对局消息校验**：复用引擎 `isMoveLegal`/`gomokuPlayMove` 结果校验对端走法，非法则丢弃并提示；所有 `MOVE` 带序号防重放/乱序 | N-08 | 中 | S | 无 |
| 1-3 | **AI 移出主线程**：为五子棋、围棋、国际象棋各加 worker（入口沿用 `xiangqiAIAsync.ts` 的封装模式），并支持「思考中可取消」 | P-01 | 高（低端校园平板最直观的流畅度提升） | M | 无 |
| 1-4 | **PWA 与缓存**：manifest 改相对路径、补 Service Worker（App Shell 预缓存 + 版本化失效），并修正 `start_url`/`scope` 与子路径部署一致 | D-4、N-12 | 中 | M | 0-6（房间参数策略先定） |
| 1-5 | **音频治理**：BGM 降码率/转 OGG（目标单曲 <1.5 MB）、按需加载、可移出主包；`public/audio` 从部署包瘦身 | P-04 | 中 | S | 无 |
| 1-6 | **3D 生命周期统一**：抽公共 renderer 管理（单例/引用计数 + 销毁），`visibilitychange` 暂停 rAF，低端设备降级阴影与像素比 | C-04、P-05 | 中 | M | 无 |
| 1-7 | **PeerJS 加载策略**：超时从 8s 降到 3~4s、并发探测首个可用源、失败即提示「联机组件未就绪」并提供重试；长期看随 0-3 收敛后仅作兜底 | D-3 | 中 | S | 0-3 |

### 阶段 2：结构与可维护性

| 序号 | 事项 | 解决 | 收益 | 成本 | 依赖 |
| --- | --- | --- | --- | --- | --- |
| 2-1 | **对局会话抽象**：`GameSession` + `useGameSession`，把「棋盘状态/回合/座位/聊天/重开」从 4 个 store 中提炼，游戏差异用适配器注入 | C-02 | 高（长期改动成本线性下降） | L | 0-3、1-1 |
| 2-2 | **渲染抽象**：`BoardView` 接口（2D/3D 同构 props），4 个 3D 板共享 renderer/相机/拾取逻辑 | C-03、C-04 | 中 | L | 1-6 |
| 2-3 | **拆分巨型模块**：`GuandanOnlineGame`/`GuandanGame`/`ThreeJSChessBoard` 按「视图 / 交互 / 特效 / 传输」拆分，控制在 400 行内 | C-01 | 中 | L | 2-1（避免边拆边改逻辑） |
| 2-4 | **导航状态外置**：页签与棋类进入 URL（hash 即可，不引入 react-router），支持刷新恢复与返回上一级 | C-05（状态层）、N-12 | 中 | M | 无 |
| 2-5 | **持久化与配置集中**：`storage.ts` 统一键名/版本/迁移；皮肤、进度、对局历史共用一套封装 | C-08 | 低 | S | 无 |
| 2-6 | **类型收敛**：`any` 逐文件替换为具体类型/`unknown` + 收窄；优先 `store`、`utils/peerjsLoader`、3D 拾取回调 | C-05 | 中 | M | 2-1 |
| 2-7 | **构建卫生**：删除 `cdnPlugin` 与 0 字节 `vendor/three.module.js`、移除未用 `react-router-dom`；alias 从单一来源生成；加 ESLint（flat config）+ 引擎单测（vitest，纯逻辑零 DOM）；CI 增加 `lint` + `test` 门禁 | D-1、D-6、D-7、C-06 | 中 | M | 无（可与 0-2 并行） |
| 2-8 | **前后端边界**：把 `src/engine/guandan/*` 中对局权威逻辑抽为 `shared/`（或包），服务端只依赖 shared，避免直接 import 前端 TS | B-1 | 中 | M | 0-2 |

### 阶段 3（可选，按需）

- 引擎目录再分层：`engine/{rules,ai,audio,content}`，把音效/学习内容/历史移出 `engine`（B-3）。
- 组件渲染性能：棋盘点位渲染用 memo/虚拟化（当前 19 路 361 点，收益有限，先量测再决定）。
- 首屏预算：拆分 `global.css` 为「壳层 / 各游戏」并按路由注入（P-02）。

---

## 7. 路线优先级总览

| 优先级 | 事项 | 业务收益 | 成本 | 关键依赖 | 建议归属 |
| --- | --- | --- | --- | --- | --- |
| P0 | 0-1 可部署 wss 中继 | 校园网可连通的唯一服务端通路 | M | 0-2 | 实时联机 + 架构 |
| P0 | 0-2 服务端可运行（去 `.ts` 直接导入 / 锁 Node 版本） | 解除部署阻塞 | S | — | 架构 |
| P0 | 0-3 传输层抽象（先象棋/国际象棋） | 一处优化覆盖多款 | L | 0-1 | 架构 + 前端 |
| P0 | 0-4 自建 TURN（turns:443） | 严格出口下可通 | M | 0-1 | 实时联机 |
| P0 | 0-5 诊断面板 + 埋点 | 可定位、可验收 | M | 0-1、0-3 | 实时联机 + 前端 |
| P1 | 1-1 断线续局 | 抖动不再毁局 | L | 0-3 | 引擎 + 前端 |
| P1 | 1-3 AI Worker 化 | 卡顿最直观的改善 | M | — | 引擎 |
| P1 | 0-6 房间码/分享统一 | 减少「进错房/进错玩法」 | S | — | 前端 |
| P1 | 1-4 PWA 修复 | 弱网可回看 | M | 0-6 | 前端 |
| P1 | 1-2 走法校验 | 状态不被脏数据破坏 | S | — | 引擎 |
| P2 | 1-5 音频瘦身、1-6 3D 生命周期、1-7 PeerJS 策略 | 包体/耗电/等待 | S~M | — | 前端 |
| P2 | 2-1 会话抽象、2-2 渲染抽象、2-3 拆大文件 | 长期维护成本 | L | 0-3、1-1 | 架构 + 前端 |
| P2 | 2-7 构建卫生与测试门禁 | 防回归 | M | — | 架构 |
| P3 | B-3 engine 目录再分层、P-02 CSS 拆分、P-06 chunk 预算 | 结构性收益 | M | — | 架构 |

**依赖链（关键路径）**：`0-2 → 0-1 → {0-3, 0-4} → 0-5 → 1-1 → 2-1 → 2-2/2-3`。
其中 `0-1/0-3/0-5` 是校园网问题的闭环三件套：**有服务端 → 有统一通道 → 有数据证明修好了**。

---

## 8. 验收指标与回归点

### 8.1 可量化指标（建议在 0-5 埋点后建立基线）

| 指标 | 口径 | 目标方向 |
| --- | --- | --- |
| 联机开局成功率 | 进入联机页 → `inGame=true` 的比例 | 校园网样本显著提升，目标 >90% |
| 首连耗时 P50/P90 | 点击创建/加入 → 连接就绪 | P90 显著下降（去掉 6×8s 顺序等待） |
| 传输构成 | relay / p2p 占比与失败阶段分布 | relay 可用即应占多数 |
| 对局中断率 | 开局后 5 分钟内断线占比 | 下降；续局上线后「恢复成功率」>80% |
| AI 单步阻塞 | 主线程长任务（>200ms）次数 | 五子棋大师/围棋 19 路归零 |
| 首屏 | JS/CSS gzip、LCP | CSS 拆分后下降；音频移出部署包 |

### 8.2 每次改动必回归的路径

1. 五款玩法 × 三种模式：人机、双人、联机（联机需覆盖 relay 与 p2p 两条通道）。
2. 3D/2D 兜底：WebGL 不可用（`src/utils/webgl.ts`）时进入各棋盘 2D 版本。
3. 分享链路：`?room=&game=` 五种取值 + 微信内置浏览器引导页（`WechatGuide`）。
4. 独立窗口：`?popup=gd-ai` / `?popup=gd-online`（`App.tsx:325-341`）。
5. 构建产物：GitHub Pages 子路径下 manifest / 图标 / 资源可访问；`npm run lint` 与 `npm run build` 均通过。
6. 掼蛋服务端：`npm run server` 在目标 Node 版本下可启动，`GD_*` 协议与 `src/engine/guandan` 变更同步。

---

## 9. 边界与未做事项

- 未修改任何业务代码；仅生成构建产物（`dist/`）与依赖目录（`node_modules/`，均被 `.gitignore` 忽略）。
- `renders/`、`scripts/`、`CHANGELOG-xiangqi.md` 视为历史素材，未纳入评估范围、未改动。
- `react-router-dom` 虽在依赖中但未启用；本报告的导航建议（2-4）使用 hash 状态，**不引入路由框架改造**。
- 具体校园网出口策略、DNS/证书、ICE 候选抓包、TURN 部署参数等，交由实时联机工程师按阶段 0 的落点深入。
