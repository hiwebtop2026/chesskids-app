# PR #5 合并前独立 Review — 联机中继与网络配置统一

| 项 | 内容 |
|---|---|
| 仓库 | `chesskids-app`（hiwebtop2026/chesskids-app） |
| PR | #5 `trae/agent-668d8b4703a79fdf` → `main` |
| 审查对象 | `26729e8`（`feat: update workspace`，1 个提交） |
| PR 基线 | merge-base `56c60c8`；审查时 `main` 为 `b664547`（领先 7 个提交） |
| 变更规模 | 5 文件，+700 / −96（`server/index.js`、`multiplayerStore.ts`、`xiangqiMultiplayerStore.ts`、`guandanServerClient.ts`、新增 `netConfig.ts`） |
| 审查方式 | 只读 diff + 静态审查 + 本地 `npm ci / lint / build` + Node 22 WebSocket 协议冒烟 + Node 20 启动兼容性实测 |
| 结论 | **修改后合并**（当前 head 不建议直接合并） |

> 下文行号基于 PR head `26729e8`。PR 分支落后 `main` 7 个提交（含 Electron/three 变更），rebase 后行号可能偏移，但文件无重叠、`git merge-tree` 未发现冲突。

---

## 一、结论摘要

核心协议改造方向正确：统一 `netConfig`、国际象棋接入中继、服务端补齐 `game` 字段/错误码/探活/优雅关闭，实际协议冒烟全部通过。但当前存在 4 个合并前必须处理的问题：

| 编号 | 问题 | 严重度 | 影响 |
|---|---|---|---|
| P0-1 | `HOST` 默认 `0.0.0.0`，配合无鉴权/无速率限制/无 Origin 校验 | 高（安全） | 中继可直接暴露公网，被滥用建房、打断对局、消耗内存 |
| P0-2 | 国际象棋中继在“握手阶段”断线会永久卡在 `connecting` | 高（功能） | 建房/加入时服务器重启或网络闪断，客户端既不提示也不降级 P2P |
| P0-3 | 房间成员生命周期缺陷：同 socket 可进多房、房主离开后补位重复颜色、幽灵房 | 高（功能/资源） | 房间卡死、补位玩家无法走棋、满员幽灵房永不回收 |
| P0-4 | Node 20 无法启动 `server/index.js`（导入 `.ts`），而本 PR 把中继变成默认通道 | 高（部署阻断，既有问题） | 按团队/CI 的 Node 20 运行时自托管，联机功能整体不可用 |

另有 7 项 P1（配置文档、GitHub Pages 部署模型、断线清理、TTL、房间码安全等）和 12 项 P2，详见下文。

---

## 二、问题清单（按严重程度排序）

### P0-1 `HOST` 默认 `0.0.0.0`，公网暴露面缺少鉴权与限流

**位置**
- `server/index.js:27-29`：`HOST = process.env.HOST || '0.0.0.0'`
- `server/index.js:118-143`：同端口 HTTP `/healthz`，无鉴权
- `server/index.js:53-60`：房间码使用 `Math.random()`，约 30 bit
- `server/index.js:179-232`：`CREATE_ROOM` / `JOIN_ROOM` 无 Origin 校验、无速率限制、无房间/连接上限

**现状与影响**
- 本机实测 `PORT=13002 node server/index.js` 后 `ss -ltnp` 为 `0.0.0.0:13002`，任何能访问该端口的主机都可直接建连。
- 原 base `56c60c8` 使用 `new WebSocketServer({ port: PORT })`，实际也默认监听所有网卡，因此**不是本 PR 新引入的暴露面**；但本 PR 新增了 `HOST` 配置，注释写“生产环境建议保持 127.0.0.1”，代码却把不安全值设为默认，等于把风险固化并误导部署者。
- 中继没有认证，房间码就是唯一凭据；`JOIN_ROOM` 会明确返回 `ROOM_NOT_FOUND` / `JOIN_SUCCESS`，可被枚举。攻击者可占满房间、打断对局、读取房间内聊天/语音，或大量建房消耗内存（30 分钟 TTL 不足以挡住持续请求）。

**建议**
```js
// 安全默认：仅本机/反代可达；容器或需要局域网直连时显式 HOST=0.0.0.0
const HOST = process.env.HOST || '127.0.0.1';
```
- README 明确：裸机默认 `127.0.0.1`；容器/局域网调试才用 `HOST=0.0.0.0`，并配合防火墙/安全组。
- 增加生产防护：`Origin` 白名单、每 IP 连接/建房速率限制、全局房间与 socket 上限、单 socket 只允许一个房间。
- 建议房间码改用 `crypto.randomInt`，并考虑 8 位码或加入 token；`/healthz` 若对公网开放，至少限制来源或只暴露最小信息。

---

### P0-2 国际象棋中继握手阶段断线，永久卡在 `connecting`

**位置**
- `src/store/multiplayerStore.ts:531-571`：`connectRelay` / `onerror`
- `src/store/multiplayerStore.ts:693-705`：`setupRelay` 的 `onclose`
- 对照：`src/store/multiplayerStore.ts:762-803`（建房）、`910-943`（加入）

**成因**
- `connectRelay` 在 socket `open` 时就 `resolve`，此时尚未收到 `ROOM_CREATED` / `JOIN_SUCCESS`，`inGame` 仍为 `false`。
- 建房/加入随后设置 8 秒 `relayWaitTimer`。若服务器在响应前关闭连接（重启、反代断链、网络抖动）：
  - `onclose` 先 `clearRelayWait()`（第 697 行），把唯一的降级定时器清掉；
  - 随后只在 `wasRelay && get().inGame` 时提示（第 698 行），握手阶段 `inGame=false`，于是**既不提示、也不调用 `p2pFallback`**；
  - 浏览器异常断开通常先触发 `error` 再 `close`；`onerror`（565-570 行）已把 `useRelay=false`、`wsRelay=null`，`onclose` 里 `wasRelay=false`，同样静默。
- 结果：`connectionStatus` 停留在 `connecting`，UI 一直显示“正在连接对局服务器…”。

**影响**
- 建房/加入遇到服务器重启或弱网时，用户只能刷新页面；本 PR 把中继设为默认通道，触发概率显著高于改造前。
- 同类状态残留还见 P1-4。

**建议**
- 把中继拆成显式阶段：`connecting → joining → in-game`；握手阶段 `onclose` 必须调用 `p2pFallback`（若允许）或明确置 `disconnected` 并提示重试。
- 不要在 `onclose` 里无条件清掉降级定时器；清理前先决定“降级/报错”。
- 握手阶段和稳定阶段使用不同的 `onerror/onclose`，避免 `onerror` 先清状态导致 `onclose` 无法识别“曾经是 relay”。

---

### P0-3 房间成员生命周期缺陷：多房、重复颜色、幽灵房

**位置**
- `server/index.js:179-200`：`CREATE_ROOM` 不检查当前 socket 是否已在房间
- `server/index.js:203-232`：`JOIN_ROOM` 同样不检查；第 227-230 行固定分配 `color = 'b'`
- `server/index.js:391-414`：`handleLeave` 在剩 1 人时保留房间
- `server/index.js:440-457`：TTL 只回收 `<2` 人的房间

**实测复现 1：房主离开后补位，双方同为黑方**
```
A CREATE_ROOM(chess) -> color w
B JOIN_ROOM           -> color b
A LEAVE_ROOM          -> 房间剩 B（b）
C JOIN_ROOM           -> color b（与 B 重复），room.turn 仍为 w
C MAKE_MOVE           -> ERROR "还没有轮到你走棋"
health                -> { rooms: { total: 1, waiting: 0 } }（满员但无人能走）
```
实测输出：`host color w, guest B color: b, replacement C color: b => duplicate b: true`。

**实测复现 2：同一 socket 创建两个房间，旧房变幽灵房**
```
A CREATE_ROOM -> r1
A CREATE_ROOM -> r2（服务端接受，socketRoom 改为 r2，但 r1.players 仍含 A）
B JOIN_ROOM(r1) -> JOIN_SUCCESS
A（已在 r2）仍收到来自 r1 的 OPPONENT_JOINED
A 的 MAKE_MOVE 被路由到 r2，B 在 r1 永远等不到走棋
```
实测输出：`same socket accepted twice: true`；`A (now in r2) received OPPONENT_JOINED from stale r1`。

**影响**
- 1v1 房间一旦发生“房主掉线/离开 → 新人补位”，颜色冲突且回合可能永久卡死。
- 幽灵房可能满员（2 人），而 TTL 只处理 `<2` 人，因此**永远不会被回收**；同时会向已在新房间的旧成员广播旧房事件，造成棋盘被重置。
- 客户端 `OPPONENT_LEFT` 后仍保留 `inGame` 和旧 socket（见 P1-3），为该风险提供了客户端状态基础；当前 UI 把建房按钮限制在 `!inGame`，但服务端不能依赖客户端 UI，异常/调试/二次触发路径仍可能发生。

**建议（优先级高）**
1. `CREATE_ROOM` / `JOIN_ROOM` 入口先 `if (socketRoom.has(ws)) handleLeave(ws)`，或直接拒绝 `ALREADY_IN_ROOM`。
2. 1v1 中继最简单可靠的策略：**任一玩家离开即销毁房间**，向剩余玩家发送 `ROOM_CLOSED`，客户端清空 `inGame/roomCode` 回大厅；或者实现与掼蛋类似的 token 座位恢复。
3. 若保留“剩 1 人等待重连”，必须按已占颜色分配空位，不能固定 `b`；成员变化时重置 `turn`，并让客户端在开局时重置棋盘。
4. TTL 改为基于 `lastActivityAt`（join/leave/move 刷新），并始终清理包含已关闭 socket 的房间；增加房间总数上限。
5. 增加对应回归用例：房主离开后补位、同 socket 二次建房、第三人加入已离开房主的房间。

---

### P0-4 Node 20 无法启动服务端，而中继已成为默认联机通道

**位置**
- `server/guandan.js:13-17`：直接 `import ... from '../src/engine/guandan/room.ts'` / `core.ts` / `guandanAI.ts`
- `package.json`：无 `engines.node` 约束
- `README.md:40-48`：只写“服务器运行在端口 3001”，未写 Node 版本

**实测**
```bash
# Node 22.23.4（本机）：启动成功，32 项协议冒烟全部 PASS
node server/index.js

# Node 20.19.5（CI/团队约定版本）：
HOST=127.0.0.1 PORT=13005 npx -y node@20.19.5 server/index.js
# TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts"
#   for .../src/engine/guandan/room.ts
```

**定性**
- 这是**既有问题**（`server/guandan.js` 在 base 中已直接导入 `.ts`），不是本 PR 引入；但本 PR 把国际象棋/中国象棋也切到中继优先，自托管服务端从“掼蛋可选”变成“所有联机玩法必需”，因此合并前必须把运行时要求写清楚。
- 前端 GitHub Pages 构建在 Node 20 不受影响；受影响的是 `npm run server` 自托管与任何服务端 CI。

**建议**
- 明确要求 Node `>=22.18`（默认类型剥离），或 Node `22.6+ --experimental-strip-types`；更稳妥的是用 `tsx`/`esbuild` 预编译服务端，避免线上依赖实验特性。
- `package.json` 增加 `engines.node`，README/部署文档写明；CI 增加一个“启动 server + 协议冒烟”的 job（Node 22.18+）。
- 若短期必须支持 Node 20，需把服务端依赖的引擎代码预编译为 `.js`，或改为按需动态加载掼蛋模块。

---

### P1-1 `VITE_WS_URL` / `VITE_DISABLE_P2P` / `HOST` / `PORT` 缺少文档与 `.env.example`

**位置**
- `src/utils/netConfig.ts:1-14`：变量只存在于注释
- `README.md:40-48`：只有“端口 3001”
- 仓库无 `.env.example`

**影响**
- 生产/容器部署者不知道要设置 `VITE_WS_URL`，也不知道 `VITE_DISABLE_P2P` 的含义；默认会落到同源 `/ws`，没有反代就必然失败。
- 容易误以为 `.env` 能配置服务端：`server/index.js` 没有加载 dotenv，`HOST`/`PORT` 只认 shell 环境变量；Vite 只会注入 `VITE_*`。

**建议**
- 新增 `.env.example`（Vite 侧）并注明构建期生效：
```dotenv
# 构建期注入；留空则 dev 本机走 127.0.0.1:3001，生产走同源 /ws
VITE_WS_URL=
# 1/true = 服务端不可达时不再降级 PeerJS
VITE_DISABLE_P2P=0
```
- README 增加“在线对战部署”章节：
  - `HOST`（默认建议 `127.0.0.1`）、`PORT`（默认 3001）为**服务端 shell 环境变量**，不是 `.env`；
  - `VITE_WS_URL` 是**构建期**变量，修改后需重新 build；
  - Nginx/Caddy 反代 `/ws` 的示例，`proxy_read_timeout` 需大于心跳 30s（建议 65s）；
  - HTTPS 页面必须用 `wss://`，不能把 `VITE_WS_URL` 配成 `ws://`；
  - Node 版本要求（见 P0-4）。
- GitHub Pages workflow 若继续作为默认部署，需说明“静态站点没有中继，联机走 P2P 兜底”；如果要在 Pages 上启用中继，需在 workflow 中注入可访问的 `VITE_WS_URL`。

---

### P1-2 relay-first 与项目默认的 GitHub Pages 静态部署模型冲突

**位置**
- `src/utils/netConfig.ts:56-78`：生产默认 `wss://<host>/ws`
- `vite.config.ts:35-39`：dev 服务 `127.0.0.1:3000`，**没有任何 `/ws` 代理**
- `.github/workflows/deploy.yml:23-32`：Node 20 只做前端 build，没有 ws 服务，也没有 `VITE_WS_URL`

**影响**
- GitHub Pages 上 `getWsEndpoint()` 会得到 `wss://<user>.github.io/ws`，实际不存在；每次建房/加入都先失败一次，再走 P2P。弱网下 `connectRelay` 最长等 6 秒（`multiplayerStore.ts:531`），明显拖慢开局。
- `npm run preview`（生产构建，`import.meta.env.DEV=false`）在 `localhost:4173` 会走同源 `/ws`，但 preview 没有代理，旧版 `host:3001` 反而可用，这是可感知的回归。
- 局域网/容器远程预览：`DEV=true` 但 hostname 不是 localhost，会走 `<preview-host>/ws`，Vite 同样没有代理；旧版 `ws://<LAN-IP>:3001` 在服务端 `HOST=0.0.0.0` 时是可用的。README 的 iPad/LAN 场景会受影响。

**建议**
- 先做产品决策：**A. 正式部署 ws 服务**（则补 `VITE_WS_URL`、反代与安全配置）；或 **B. 静态站点保持 P2P 优先**，仅当配置了 `VITE_WS_URL`/探测到中继时才 relay-first。不要把“中继优先”无条件写死给所有构建。
- 开发/预览统一加代理，减少 dev 特判：
```ts
server:  { proxy: { '/ws': { target: 'ws://127.0.0.1:3001', ws: true } } },
preview: { proxy: { '/ws': { target: 'ws://127.0.0.1:3001', ws: true } } },
```
  这样同源 `/ws` 在 dev/preview 都可用，局域网/容器预览也只需把 ws 端口暴露或反代。
- 如果保留 relay-first，建议缓存“中继不可用”结果（本次会话内不再反复探测），避免每次操作都等超时。

---

### P1-3 断线/重连/离开清理不完整

**位置**
- `src/store/multiplayerStore.ts:459-477`：`handleOpponentLeft` 只清 `opponent`，不清 `inGame/roomCode`，也不关 relay
- `src/store/multiplayerStore.ts:693-705`：relay `onclose` 只置 `disconnected`，不重置 `inGame/roomCode`
- `src/store/xiangqiMultiplayerStore.ts:682-700`、`268-270`：同样
- `server/index.js:391-414`：socket 关闭后只把玩家移出房间，房间保留

**影响**
- 对手离开后，UI 仍停留在棋盘，`useRelay`/`wsRelay` 仍可用；若通过异常/调试/二次触发路径再次建房，就会进入 P0-3 的幽灵房路径。即使不重建，旧 socket 与 `inGame=true` 也会让用户停在一个“看似在局、实际无法继续”的界面。
- 国际象棋/中国象棋**没有 relay 重连或 token 恢复**（掼蛋有 token），socket 断开后服务端已移除该玩家；重连后固定拿 `b`，与残留玩家冲突。
- 服务端房间保留但没有“等待重连”状态，30 分钟后才可能回收，用户体验与资源都不理想。

**建议**
- 1v1 中继采用“离开即销毁房间 + `ROOM_CLOSED`”策略，客户端收到后关闭 relay、清空 `inGame/roomCode/color` 并回大厅；这是成本最低且最不易卡死的方案。
- 或者参考 `GuandanServerClient` 的 token 机制实现座位恢复，并区分“暂时断线/主动离开”。
- `OPPONENT_LEFT` / relay `onclose` 至少调用 `closeRelay()`、重置 `inGame`，不要只改 `connectionStatus`。

---

### P1-4 稳定期 `error/close` 静默，湘棋还残留 `useRelay/wsRelay`

**位置**
- `src/store/multiplayerStore.ts:565-570`：`onerror` 置 `useRelay=false; wsRelay=null`
- `src/store/multiplayerStore.ts:693-705`：`onclose` 用 `wasRelay` 判断，已被 `onerror` 清零 → 不提示
- `src/store/xiangqiMultiplayerStore.ts:263-270`：`onerror` 置 `useRelay=false` 但不清 `wsRelay`；`onclose` 只在 `useRelay && inGame` 时处理

**影响**
- 浏览器异常断线通常先 `error` 后 `close`，两个 store 都可能**不显示断开提示**；棋盘还在，但 `sendMessage` 已静默失败（P2P `conn` 为空，直接 return false）。
- 湘棋 `wsRelay` 指向已关闭 socket，后续 `relaySend` 反复返回 false 并提示“连接不稳定”，状态不一致。

**建议**
- 稳定期 `onerror/onclose` 统一：`wsRelay=null; useRelay=false; closeRelay()`，并提示/重置；不要依赖 `wasRelay` 捕获值。
- 在 `sendMessage` 失败时区分“未连接”和“发送失败”，避免静默。
- 增加浏览器层断线测试：建立房间后关闭 ws 服务端，确认 UI 有提示且可退出/重建。

---

### P1-5 TTL 与 `ROOM_EXPIRED` 清理不完整

**位置**
- `server/index.js:31-34`、`70-77`：`createdAt` 只在建房时写入
- `server/index.js:440-457`：仅回收 `players.size < 2` 且超过 30 分钟的房间
- `server/index.js:448-451`：只发 `ERROR`，不关闭 socket、不清理客户端 `inGame`
- `src/store/multiplayerStore.ts:682-686`、`xiangqiMultiplayerStore.ts:330-333`：所有 `ERROR` 都按通用错误处理

**影响**
- 房间创建 2 小时后对手才离开，剩 1 人时 `createdAt` 已过期，会在下一轮扫描（≤60 秒）被误回收，而不是“再等 30 分钟”。
- 满员但包含死 socket 的幽灵房永远不会被 TTL 回收（见 P0-3）。
- `ROOM_EXPIRED` 后客户端仍保留 `inGame` 和已打开的 socket，继续走棋会被服务端静默忽略。

**建议**
- 增加 `lastActivityAt`（create/join/leave/move 刷新），等待回收使用 `waitingSince`；扫描时校验 socket `readyState`。
- 过期时向客户端发送带 `code` 的终止消息，并 `client.close()`；客户端识别 `ROOM_EXPIRED` 后 `closeRelay()`、清空 `inGame/roomCode`、回大厅。
- 将 TTL/扫描间隔做成可配置项（至少便于测试）。

---

### P1-6 房间码可枚举、随机性不足、无加入限流

**位置**
- `server/index.js:53-60`：`Math.random()` + 32 字符集 6 位（约 30 bit）
- `server/index.js:203-232`：无失败次数限制/退避
- `server/index.js:209`：`ROOM_NOT_FOUND` 与成功响应可用于枚举

**影响**
- 在公网中继场景，房间码是唯一访问凭据；无速率限制时可被批量猜测，造成房间占位、对局打断、聊天/语音泄露风险。
- `Math.random()` 不是密码学安全随机源；房间码承担安全边界时不合适。

**建议**
- `crypto.randomInt`/`crypto.randomBytes` 生成，长度至少 8 位；或加入一次性 join token。
- 每 IP 限制 JOIN 频率与失败次数（滑动窗口 + 指数退避），并记录异常。
- 若中继只服务可信内网/反代，至少在文档中声明“房间码不是安全凭据”。

---

### P1-7 `VITE_WS_URL` 缺少协议校验与 mixed content 防护

**位置**
- `src/utils/netConfig.ts:44-54`：原样返回 `VITE_WS_URL`
- `src/utils/netConfig.ts:20-29`：`secure`/`path` 字段只生成不使用
- `src/utils/netConfig.ts:85-89`：`VITE_DISABLE_P2P` 只识别小写 `1`/`true`

**影响**
- 在 HTTPS 页面把 `VITE_WS_URL` 配成 `ws://...`，浏览器会直接以 mixed content 拦截；当前没有任何告警，只表现为“服务器不可达”。
- 配成 `https://...` 或带空格的 URL，`new WebSocket()` 会抛异常，随后静默降级 P2P，排障困难。
- `VITE_DISABLE_P2P=TRUE`/`yes` 不生效，容易误以为已关闭 P2P。

**建议**
- 启动时校验/规范化：允许 `ws/wss`，`http→ws`、`https→wss`；HTTPS 页面遇到 `ws://` 直接给出明确配置错误。
- `VITE_DISABLE_P2P` 用大小写不敏感的 `true/1/yes/on` 解析。
- 在 `src/vite-env.d.ts` 补充 `ImportMetaEnv` 类型；把 `secure/source/path` 用于诊断提示或删除未用 API。

---

### P2 级问题（可后续）

| 编号 | 位置 | 问题 | 建议 |
|---|---|---|---|
| P2-1 | `server/index.js:118-143`；`server/guandan.js:27-28` | `/healthz` 只统计中转 `rooms`，不含掼蛋房间；`/healthz?x=1` 因严格 `req.url ===` 返回 426 | 用 `new URL(req.url, ...)` 取 pathname；health 增加 `guandanRooms` 或明确字段命名 |
| P2-2 | `server/index.js:188,228`；`xiangqiMultiplayerStore.ts:296-307,334-345` | 服务端对所有棋种都用 `w/b`，湘棋客户端靠“非 r/b 就回退”映射红黑；补位固定 b | 协议层增加 `seat/color` 明确语义，湘棋用 `r/b` 或 seat 索引；客户端不要依赖回退 |
| P2-3 | `server/index.js:43-48,213-221` | 非法 `game`（如 `guandan`）被静默归为 `xiangqi`；`JOIN_ROOM` 不带 game 时跳过棋种校验 | 非法 game 返回 `BAD_GAME`；JOIN 缺省时按房间码前缀推断并校验 |
| P2-4 | `server/index.js:274,351,372,450,472`；两个 store 的 `ERROR` 分支 | 服务端 `ERROR` 缺 `code`；客户端把“没轮到你/未知消息/语音过大”都置为 `disconnected` | 统一错误码；客户端仅对连接级错误改状态，业务错误只提示 |
| P2-5 | `multiplayerStore.ts:349-352,487,605-639`；`xiangqi...:571-574,710` | 中继成功后未销毁旧 `peer`，旧 peer 的 close 可能触发 `handleDisconnect` 并 `closeRelay` | 进入 relay 成功态时 `peer.destroy()`/置空，或 `handleDisconnect` 按当前通道判断 |
| P2-6 | `multiplayerStore.ts:531,792,933`；`xiangqi...:236,786,922`；`netConfig.ts:85-89` | relay 不可达固定等 6 秒，且无法“强制 P2P”；静态站点每次都探测 | 缓存探测结果；提供 `VITE_FORCE_P2P` 或仅配置了 `VITE_WS_URL` 才 relay-first |
| P2-7 | `xiangqi...:282-309,782-796` | 湘棋 relay `roomCode` 不带 `X-` 前缀，P2P 带；relay 建房没有 30 秒等待提示 | 统一展示/存储格式；复用 `startHostWaitNotice` |
| P2-8 | `netConfig.ts:20-29,102-108` | `gameFromRoomCode`、`WsEndpoint.secure/path/source` 未被使用 | 删除或接入诊断/分享逻辑，避免死 API |
| P2-9 | `server/index.js:278-290`；`multiplayerStore.ts:225-229` | 服务端不校验 `from/to` 形状；国际象棋客户端收到 MOVE 不做合法性校验（湘棋有） | 服务端校验数组/范围；国际象棋 `handleMessage` 增加 `isMoveLegal` 校验后再 apply |
| P2-10 | `server/index.js:3,149`；`README.md:48` | 文件头/README 仍写死 3001；日志打印 `ws://0.0.0.0:3001` 不可直接复制 | 改为 `PORT` 说明；日志打印 `127.0.0.1`/真实可达地址 |
| P2-11 | `multiplayerStore.ts:113,739-747,946-977`；`xiangqi...:107-109` | `hostWaitTimer` 在 `leaveRoom` 未清理（30 秒内触发时因 roomCode 已空而无害，但仍是悬挂定时器） | leave 时 `clearTimeout(hostWaitTimer)` |
| P2-12 | `.github/workflows/deploy.yml` | CI 只 build 前端，不跑 `lint`/server 启动/协议冒烟，P0-4 这类问题无法在 CI 暴露 | 增加 Node 22.18 的 server smoke job；前端保留 Node 20 build |

---

## 三、五个重点项逐项结论

| 任务点 | 结论 | 对应问题 |
|---|---|---|
| 1. 安全：`HOST` 是否变 `0.0.0.0`、是否暴露公网 | **是**。代码显式默认 `0.0.0.0`；base 用 `WebSocketServer({port})` 实际也监听所有网卡，但本 PR 新增配置却未采用安全默认。建议默认 `127.0.0.1`，容器显式 `HOST=0.0.0.0`；同时补 Origin/限流/房间上限 | P0-1、P1-6 |
| 2. 配置：`.env.example`/README、优先级、`:3001` 硬编码 | 无 `.env.example`、无 README 说明；实现优先级是 **env → 本机 dev 127.0.0.1:3001 → 同源 `/ws`**，与“env → 同源 `/ws` → dev”描述不同但代码自洽；客户端已无散落 `:3001`，仅 `netConfig.ts:32` 的 dev 常量与服务端默认端口。问题是 preview/LAN/容器场景没有代理，同源 `/ws` 不可达 | P1-1、P1-2、P1-7、P2-8 |
| 3. 服务端：healthz、TTL、game/前缀、错误码、心跳/SIGTERM/unref、颜色 | `/healthz`、`C-/X-` 前缀、`GAME_MISMATCH/ROOM_NOT_FOUND/ROOM_FULL`、心跳、`SIGTERM`、定时器 `unref` 实测通过；TTL 与成员生命周期有缺陷；颜色语义对湘棋不严谨，补位固定 `b` | P0-3、P1-5、P2-1、P2-2、P2-4 |
| 4. 客户端：relay 优先/P2P 降级、前缀、断线/重连/leave、mixed content、代理超时、掼蛋 | relay 优先与 P2P 兜底已接入，前缀归一化正确，`LEAVE` 会清 relay；但握手断线会卡死、稳定期断线静默、无重连/token、`inGame` 不重置；mixed content 无防护；6s/8s 超时在静态站点会拖慢；掼蛋协议未被破坏，但 URL 改动影响 LAN/preview | P0-2、P1-2、P1-3、P1-4、P1-7、P2-6 |
| 5. 回归：lint/build、三玩法冒烟 | `npm ci`、`npm run lint`、`npm run build` 全部通过；Node 22 下 chess/xiangqi/guandan 原始 WS 协议 32 项全部通过；Node 20 服务端启动失败（见 P0-4）；浏览器/P2P/30 分钟 TTL 未覆盖 | 见第四节 |

---

## 四、回归检查清单

### 4.1 已执行

| 检查 | 命令/方法 | 结果 |
|---|---|---|
| 依赖安装 | `npm ci --no-audit --no-fund` | PASS（75 packages） |
| 类型检查 | `npm run lint`（`tsc --noEmit`，strict/noUnusedLocals） | PASS，0 error |
| 生产构建 | `npm run build`（`tsc && vite build`） | PASS，构建成功 |
| 服务端启动（Node 22.23.4） | `HOST=127.0.0.1 PORT=13001 node server/index.js` | PASS |
| 服务端启动（Node 20.19.5） | `npx -y node@20.19.5 server/index.js` | **FAIL**：`ERR_UNKNOWN_FILE_EXTENSION .ts`（P0-4） |
| `/healthz` | `curl http://127.0.0.1:13001/healthz` | PASS，200 JSON |
| 非 WS HTTP 路径 | `curl http://127.0.0.1:13001/` | PASS，426 + 提示 |
| `HOST` 默认监听地址 | `PORT=13002 node server/index.js` + `ss -ltnp` | **0.0.0.0:13002**（P0-1） |
| 国际象棋中继 | 原始 ws 客户端：建房/加入/带 `C-` 前缀/第三方满员/棋种不匹配/不存在/走棋/越权回合/CHAT/VOICE/RESET/health | 全部 PASS（19 项） |
| 中国象棋中继 | 建房/加入/带 `X-` 前缀/走棋/事件颜色/health | 全部 PASS |
| 掼蛋路由 | `GD_CREATE` → `GD_WELCOME/GD_ROOM`；`GD_JOIN` → seat 1；`GD_LEAVE` → `GD_LEFT` | 全部 PASS |
| 旧客户端兼容 | `CREATE_ROOM`/`JOIN_ROOM` 不带 `game` | PASS，默认 `xiangqi` |
| SIGTERM | `kill -TERM` 后检查进程/端口 | PASS，约 200ms 退出，端口释放 |
| 同一 socket 多次建房 | 见 P0-3 复现 | **FAIL**：旧房变幽灵房 |
| 房主离开后补位 | 见 P0-3 复现 | **FAIL**：双方同为 `b`、无法走棋 |
| 合并基线 | `git merge-base` / `git merge-tree` | merge-base `56c60c8`；与 `main` 无文件重叠、未发现冲突 |

第一套服务端协议冒烟共 32 项，输出 `ALL PASS`；另有 2 项房间生命周期反例（同 socket 多房、房主离开后补位）为 FAIL，见 P0-3。协议冒烟覆盖的是**服务端协议**，不等同于浏览器 UI/E2E。

### 4.2 未覆盖/局限

- **未做浏览器双端 E2E**：relay 选择、P2P 降级、PeerJS 信令/TURN、真实棋盘交互未在浏览器中跑；客户端问题为静态审查（高置信），不是运行时复现。
- **未等待 30 分钟 TTL**：TTL 逻辑为静态审查；未验证定时器到点行为。
- **未验证 TLS/反代/mixed content**：没有真实 Nginx/Caddy + HTTPS 环境。
- **未跑 Node 20 的前端 build**：仅验证 Node 20 服务端启动失败；前端 CI 的 Node 20 build 仍需在合并后跑一次。
- **未做压力/限流/房间枚举测试**：P1-6 为代码审查结论。
- **未验证 Electron 桌面端**：PR 基线落后 `main`，合并 Electron 后 `file://` 下 `location.host` 为空，`netConfig` 会回退 `ws://127.0.0.1:3001/ws`；需在合并基线后复测。

---

## 五、合并建议

### 结论：修改后合并

当前 head `26729e8` **不建议直接合并**。核心协议可用，但 4 个 P0 中任何一项都会在真实部署/弱网/多端场景造成安全或可用性问题。

### 合并前必须完成（Blocking）

1. **P0-1**：`HOST` 默认改为 `127.0.0.1`；README 写明容器用 `HOST=0.0.0.0`；补 Origin/限流/房间上限（至少限制单 socket 一房）。
2. **P0-2**：修复国际象棋中继握手阶段断线不降级/不提示的问题。
3. **P0-3**：修复房间成员生命周期：入口先离旧房；任一玩家离开即销毁房间（或实现 token 恢复）；颜色按空位分配；TTL 基于活动时间。
4. **P0-4**：明确 Node `>=22.18`（或预编译服务端），更新 README/`engines`/CI。
5. **P1-1**：新增 `.env.example` 与 README 部署章节（`VITE_WS_URL`、`VITE_DISABLE_P2P`、`PORT`、`HOST`、反代超时、Node 版本）。
6. **P1-2**：明确 GitHub Pages 的联机策略（部署 ws + `VITE_WS_URL`，或静态构建保持 P2P 优先）；开发/预览补 `/ws` 代理。

### 建议同期完成（不阻塞但强烈建议）

- P1-3/P1-4/P1-5：断线、异常关闭、TTL 过期时统一清理 `inGame/roomCode/useRelay`，并给客户端终止码。
- P1-6/P1-7：房间码随机性/限流、`VITE_WS_URL` 协议校验与 mixed content 提示。
- P2-1/P2-4/P2-9：health 统计、错误码、MOVE 校验。
- CI 增加 Node 22.18 的 server 启动 + 双客户端协议冒烟。

### 合并前操作建议

```bash
# 1) 把 PR 分支更新到当前 main（b664547）后重跑
git checkout trae/agent-668d8b4703a79fdf
git merge origin/main          # 或 rebase
npm ci
npm run lint
npm run build

# 2) Node 22.18+ 启动服务端，跑双客户端 chess/xiangqi/guandan 冒烟
HOST=127.0.0.1 PORT=3001 npm run server
```

若 P0-1～P0-4 未修复，建议判定为**不可合并**；修复后按上述回归清单复测，可转为**可合并**。
