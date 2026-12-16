# chesskids-app `src/engine` 引擎层审计报告

> 范围：`src/engine`（五套棋牌规则 / 走法生成与校验 / AI / 记谱 / 学习模块）+ 与 AI 调度相关的主线程调用点。
> 性质：**只做分析与方案，未修改任何业务代码**。
> 边界：`renders/`、`scripts/`、`CHANGELOG-xiangqi.md` 未改动；路由未改动。
> 基准环境：Xeon 8582C / Node 22，`--experimental-strip-types` 直接跑引擎源码（脚本放在仓库外 `/tmp/bench`，未入库）。
> 低端设备折算按 iPad 类设备约为本文实测值的 3–5×（后文凡引用"设备折算"均按此系数，属估算而非实测）。

---

## 0. 结论摘要（先看这 8 条）

| # | 结论 | 严重程度 | 位置 |
|---|---|---|---|
| 1 | **围棋 9 路 / 13 路终局永远判"白胜"**：胜负有 19 路专用阈值 `184.5` 硬编码 | 🔴 严重 | `go.ts:214` |
| 2 | **只有中国象棋有 Worker**；国际象棋 / 五子棋 / 围棋 AI 全在主线程同步跑 | 🔴 严重 | `gameStore.ts:166`、`GomokuGame.tsx:120`、`GoGame.tsx:78` |
| 3 | 中国象棋 `master` 单步实测 **8.0 秒**（28.9 万节点），对 6–12 岁用户是不可接受的等待 | 🔴 严重 | `xiangqiAI.ts:1266` |
| 4 | 五子棋 negamax 叶子评估**没按走方视角取符号**，`depth=1` 实测会选中"静态评估最低"的着法 | 🟠 高 | `gomokuAI.ts:441,452` |
| 5 | 国际象棋规则缺**王车易位、吃过路兵、升变选子**（升变恒为后），但 `data/rules.ts` 在教"可升变为后/车/象/马" | 🟠 高 | `moves.ts:91`、`board.ts:80` |
| 6 | 掼蛋"5 张同点"被当成 5 炸，但只返回 4 张牌 → 跟牌会被判非法 | 🟠 高 | `guandan/core.ts:661,715` |
| 7 | 五子棋 `evaluateGomoku` 单次 **0.49 ms**、`gomokuCandidates` 单次 **107 µs**，且搜索每节点重复调用 | 🟠 高 | `gomokuAI.ts:314,92,451` |
| 8 | `xiangqiLearning` 的 `BOOK_BRANCHES` 分支因 `=== undefined` 判断**永久失效**（死代码） | 🟡 中 | `xiangqiLearning.ts:537,464` |

---

## 1. 实测性能基线（可直接复现）

| 项目 | 实测值 | 说明 |
|---|---|---|
| 国际象棋 `getAllLegalMoves` | **0.171 ms/次** | 含 `cloneBoard` + 全盘 `isInCheck` |
| 国际象棋搜索单节点成本 | **17–31 µs** | L5 中途局面，1.3–3.8 万节点/步 |
| 国际象棋 L5 单步耗时 | 309–644 ms | 深度 5 在服务器上跑得完 |
| 国际象棋超时检查粒度 | 1024 节点 ≈ **17–31 ms** | `checkTimeout` 每 1024 节点才看表 |
| 中国象棋 `getAllXiangqiLegalMoves` | **0.410 ms/次** | 每个伪着法克隆整盘 |
| 中国象棋 `isXiangqiMoveLegal`（每次点选） | **0.308 ms/次** | 内部全量生成合法着法 |
| 中国象棋搜索单节点成本 | **27.6–62.8 µs** | 是国际象棋的 2–3× |
| 中国象棋 `medium` / `hard` / `master` 单步 | **229 ms / 603 ms / 8013 ms** | master = 28.9 万节点 |
| 中国象棋 `getXiangqiGameStatusAdvanced`（80 步局面） | **0.75 ms/次** | 全量重放 + 三次合法着法生成，且在 `useMemo` 里 |
| 中国象棋 `computeXiangqiHistoryHashes` | 0.33 ms/次 | 每步 AI 决策调用 2 次 |
| `new Array(524288)`（象棋置换表） | 2 ms/次 + GC 压力 | 每次 AI 决策都重建 |
| 五子棋 `evaluateGomoku` | **0.49 ms/叶子** | 内含 2×`lineSum` + 361 次 `pointScore` + 候选点 2×`pointScore` |
| 五子棋 `gomokuCandidates`（40 子局面，211 候选） | **107.5 µs/次** | `Set<string>` + 模板字符串键 |
| 五子棋原始 alpha-beta（16 根分支） | depth1=16ms / depth2=57ms / depth3=158ms / depth4=**328ms** | depth6 估算 1.5–3 s |
| 围棋 `goBestMove` 19 路 | 3–5 ms | 密度不高时不是热点 |

---

## 2. P0 — 正确性缺陷（会直接教错 / 判错）

### P0-1 围棋 9 路、13 路终局永远判白胜 🔴

- **位置**：`src/engine/go.ts:212-214`
  ```ts
  const white = whiteStones + whiteTerritory + 7.5;      // 贴目按 19 路
  return { black, white, blackWins: black >= 184.5 && black > white };
  ```
- **问题**：`184.5` 是 19 路（361 点）数子法阈值。9 路全盘仅 81 点、13 路 169 点，`black >= 184.5` **恒为 false**。
- **实测**（`/tmp/bench/bench_go3.ts`，左右各半的均势棋盘）：
  - 9 路：black=45.0 / white=43.5 → `blackWins=false`（黑明明领先）
  - 13 路：black=91.0 / white=85.5 → `blackWins=false`
  - 19 路：black=190.0 / white=178.5 → `blackWins=true`
- **影响范围**：围棋模块 9 路 / 13 路对局结算。黑方（先手）在 9 路/13 路**不可能赢**，只能被判和或输给白。这是少儿教学产品里最伤的一类 bug。
- **验证方式**：`goCountScore(createGoBoard(9))` 左右半分棋盘应返回 `blackWins` 随子数变化；或直接跑上方脚本。
- **建议做法**：阈值改为按路数推导——`总点数/2 + 贴目`，如 `blackWins = black > totalPoints/2 + komi/2`；`komi` 也应按路数分档（9 路 6.5、13 路 7.5 或按产品设定），并单独返回 `komi` 字段供 UI 展示。

### P0-2 五子棋 negamax 叶子评估符号错误 🟠

- **位置**：`src/engine/gomokuAI.ts:441`、`452`
  ```ts
  if (performance.now() > deadline) return evaluateGomoku(b, rootColor);
  if (depth === 0 || cands.length === 0) return evaluateGomoku(b, rootColor);
  ```
- **问题**：negamax 约定"节点值 = **当前走方**视角"，但叶子恒用 `rootColor` 视角。剩余深度为奇数时，叶子到根之间被 `-` 翻转奇数次，符号整体反号。
- **实测**（`/tmp/bench/bench_gomoku5.ts`，白方三连局面）：
  - `depth=1` 选中 `[7,7]`，其静态评估 **481 700 = 全部候选中的最低值**（最高为 5 032 600）
  - 即：**depth=1 时 AI 主动选"对自己最差"的着法**
- **影响范围**：`hard`（`depth=3`，`GOMOKU_DIFFICULTIES[2]`）最终一层迭代；`gomokuHintMove`（走 hard）；`master` 的 1/3/5 层迭代（结论被覆盖，只浪费算力）。
  **注意**：由于 `gomokuBestMove` 前面有十几条快速启发路径（`gomokuAI.ts:652-824`）会提前返回，这个符号错误在多数战术局面被掩盖——这解释了为什么它没被发现。真正暴露它的是**局面平静、无 ≥700k 威胁**的中盘，此时 AI 会走出自毁着法。
- **验证方式**：`bench_gomoku5.ts` 中 `depth=1` 分支必须选中静态评估最高（或接近最高）的候选；把叶子改成 `evaluateGomoku(b, color)` 后该断言成立。
- **建议做法**：叶子统一 `evaluateGomoku(b, color)`（走方视角），并顺带把 `search` 里的 TT 值语义注释清楚；补一条回归用例锁定"depth=1 选最高静态评估"。

### P0-3 国际象棋规则缺失：王车易位 / 吃过路兵 / 升变选子 🟠

- **位置**：
  - `moves.ts:91-105` `kingMoves` 只生成 ±1 格 → **无王车易位**
  - `moves.ts:26-52` `pawnMoves` 只处理"斜前方有子才吃" → **无吃过路兵**
  - `board.ts:80-89` `applyMove` 中 `if (p === 'P' && to[0] === 0) nb[to[0]][to[1]] = 'Q'` → **升变恒为后，无选子**
  - `notation.ts:28-30` 相应只能写 `=Q`
- **与产品文案冲突**：`src/data/rules.ts:158-159`、`src/data/pieces.ts:59` 明确教"可以升变为后、车、象或马"。**教学内容和引擎实现不一致**。
- **影响范围**：国际象棋全部对局（人机 / 双人 / 联机）、规则教学模块。孩子学到"可以升变马"但实战做不到；残局课本里的"王车易位"完全不可用。
- **验证方式**：perft 对照——起始局面 perft(1..4) 应为 20 / 400 / 8902 / 197281。当前实现因缺易位/吃过路兵，perft(3) 起必然对不上（这是最经济的回归基线）。
- **建议做法**：
  1. `Board` 类型扩展"易位权 / 吃过路兵目标格 / 半回合计数"（或引入 `GameState` 包装），`moves.ts` 增补 castling、en-passant 生成；
  2. `LegalMove` 增加 `promotion?: PieceType` 与 `special?: 'castle-k' | 'castle-q' | 'ep'`；
  3. `applyMove` 接受 `promotion` 参数，UI 弹升变选择（4 选 1）；不传时默认 `Q` 保持兼容；
  4. `ai.ts:222-227` 的搜索内 `applyMove` 必须同步支持升变与易位，否则搜索与真实棋盘不一致（见 P0-4）。

### P0-4 国际象棋搜索内 `applyMove` 不做升变 → 搜索与真实棋盘分叉 🟠

- **位置**：`src/engine/ai.ts:222-227`
  ```ts
  function applyMove(board: Board, m: LegalMove): string { ... }  // 无升变、无易位
  ```
  而 UI 侧用的是 `board.ts:80` 的 `applyMove`（会升变）。
- **问题**：搜索树里兵走到最后一排仍是兵（价值 100 而不是 900），评估严重低估升变；且 6 层的 PV 与真实落子后的局面不同。
- **验证方式**：构造"兵在 7 线可升变"局面，`aiMove` 应显著偏好升变着法；或断言搜索内 `applyMove` 后再 `evaluate` 能识别出后。
- **建议做法**：搜索与 UI 共用**同一个** `applyMove` 实现（消除双份实现的根因，见 P2-5）。

### P0-5 掼蛋"5 张同点"炸弹只返回 4 张牌 🟠

- **位置**：`src/engine/guandan/core.ts:661`（`findBombBeat`）与 `:715`（`bombCandidates`）
  ```ts
  if (g.length >= 4) cands.push({ cards: g.slice(0, 4), kind: 0, n: g.length, key: ... });
  ```
- **问题**：`cards` 只取 4 张、`n` 却记成 `g.length`。手里有 5 张同点时，`findBombBeat` 声称"这是 5 炸"，但真实拿到的是 4 张 → `analyzePlay` 判定为 4 炸 → `canBeat` 对 5 炸返回 false → **AI/提示给出的着法非法**。`bombCandidates` 被 `allBeats`、`decideBomb`、`evaluateHandStrength` 共用，影响面扩散到跟牌提示、炸弹决策、手牌强度评估。
- **验证方式**：构造 `hand` 含 5 张同点 + `prev = 5 炸`，`findSmallestBeat` 返回长度必须为 5，且 `analyzePlay(返回).size === 5 && canBeat(prev, info) === true`。
- **建议做法**：`cards: g.slice(0, 4)` 改为按目标张数取（或干脆 `cards: [...g]`），`n` 与 `cards.length` 强一致；补一条不变量断言 `analyzePlay(cards).size === n`。

### P0-6 `getXiangqiGameStatusAdvanced` 的重放逻辑依赖"历史上完整"这一前提，且开销落在渲染路径 🟡→🟠

- **位置**：`xiangqi.ts:434-488`（全量重放 + `boardKey` 字符串指纹），调用点 `XiangqiAIGame.tsx:164`（`useMemo`）
- **问题**：
  1. 每步都从初始棋盘克隆重放整局（80 步局面实测 **0.75 ms**），`useMemo` 依赖 `board/turn/moves` → 每次落子/悔棋都跑；
  2. `getXiangqiGameStatus` 内部会调用 `getAllXiangqiLegalMoves` 最多 3 次（`isCheckmate` + `isStalemate`），叠加成本；
  3. 重放与当前棋盘不一致时只 `console.warn` 并**静默跳过**和棋判定（`xiangqi.ts:470-475`）——教学场景下"该判和却没判"很难被发现。
- **验证方式**：在 100 步局面里插入一次"相同局面第 3 次出现"，断言返回 `'draw'`；并用 performance measure 打点确认该函数不在每帧/每次点击路径上。
- **建议做法**：维护**增量**的局面指纹栈（落子时 push、悔棋时 pop），状态判定 O(1)；`getXiangqiGameStatus` 先查 `isInCheck` 再按需生成合法着法，避免"将死判定"和"困毙判定"各跑一遍全量生成。

### P0-7 中国象棋开局库 `BOOK_BRANCHES` 永久失效 🟡

- **位置**：`xiangqiLearning.ts:537`
  ```ts
  if (board[fr] && board[fr][fc] && board[tr] && board[tr][tc] === undefined) {
  ```
- **问题**：棋盘格永远是 `''` 或棋子字符，**不会是 `undefined`**（`cloneXiangqiBoard` 用 `Array.fill('')`）。条件恒 false → 整个 `BOOK_BRANCHES`（第 459-466 行，4 条"黑方变着后红方规范续着"）**一次也不会命中**。第 464 行 `b[3][7] === undefined` 是同一个错误。
- **验证方式**：单测断言 `getOpeningMove(2, 'r', 飞象后局面)` 命中 `BOOK_BRANCHES[0]` 的 `from/to`；当前必失败。
- **建议做法**：把 `=== undefined` 改为 `!board[tr][tc]`（空格判断），并区分"目标必须为空"还是"目标可在界内"。同批把 `getOpeningMove` 里 `:525` 的 `!== undefined` 一并清理。

### P0-8 中国象棋黑方记谱镜像方向需与标准记法核对 🟡

- **位置**：`xiangqi.ts:534-540`
  ```ts
  const blackCol = COLS - 1 - from[1];   // col 7 → 黑方"2"路
  ```
- **问题（内部不一致，证据明确）**：
  - 记谱函数把 `col 7` 解释为黑方 **2 路**；
  - `xiangqiLearning.ts:434,453` 把 `from: [2,7]` 的炮标注为 **"顺炮：黑炮2平5"**；
  - 但标准记法中"顺手炮"指双方炮在**同一侧**，而红方 `炮二平五` 的炮在 `col 7`。若黑方 `炮2` 也在 `col 7`，则"黑炮2 / 红炮二"共列，与"各从右手边数"的镜像约定相反。按镜像约定应为 **`炮８平５`**。
- **影响范围**：全站中国象棋走棋记录、棋谱复制、历史对局回放、开局库提示文案——**黑方每一步的路数都可能写反**，这对"教孩子读棋谱"的核心诉求是硬伤。
- **验证方式**：取任意公开对局记录（如"中炮对顺炮"），逐着与 `getXiangqiMoveNotation` 输出比对；或断言 `红炮二平五(col7→col4)` 与 `黑炮８平５(col7→col4)` 同列。
- **建议做法**：先定约定，再改一处：若采用"各从右手边数"，`blackCol` 应为 `from[1]`（即 `col+1` 语义），同时修正 `xiangqiLearning.ts:434,453,464` 的文案与 `scripts/xiangqi_learning_test.ts:74-79` 的期望值（该脚本当前把现有行为固化成"正确"，修 bug 必须同步改断言）。

---

## 3. P1 — 性能与体验（低端设备会明显卡）

### P1-1 只有中国象棋用了 Worker，其余三套 AI 在主线程同步跑 🔴

- **位置**：
  - `src/store/gameStore.ts:166-215`（国际象棋人机）——注释写"使用 setTimeout 避免阻塞UI"
  - `src/modules/GomokuGame.tsx:120-129`（先 `setTimeout(...,400)` 再同步算）
  - `src/modules/GoGame.tsx:78-88`
  - 对照：`src/utils/xiangqiAIAsync.ts` + `src/engine/xiangqiAI.worker.ts` 是唯一正确范例
- **问题**：`setTimeout` 只是**推迟**计算开始，计算一旦开始仍全程占用主线程。当前各法定预算：
  | 玩法 | 单步预算 | 是否阻塞主线程 |
  |---|---|---|
  | 国际象棋 L5 | 2 500 ms | 是 |
  | 五子棋 master | 3 200 ms | 是 |
  | 围棋 master | 实测 3–5 ms | 是（量级小） |
  | 中国象棋 master | 8 000 ms | 否（Worker） |
- **影响范围**：AI 思考期间 3D 棋盘（Three.js）、按钮、滚动全部无响应；低端 iPad 上五子棋 master 可达 10 s 级卡死。这是本次审计里**体感收益最大**的一项。
- **验证方式**：DevTools Performance 录制 —— 人机对局点"弱"以上难度，观察是否出现 >500 ms 的 long task 且期间无 rAF 帧。
- **建议做法**：抽一个通用 `useEngineWorker`（或 `engineTask.ts`）：
  - 统一消息协议 `{ requestId, type, payload }`，复用 `xiangqiAIAsync.ts:39-105` 已经验证过的 pending 表 + 超时兜底 + 回退策略；
  - Worker 内**按玩法懒加载**（动态 `import()`）避免一次打包 5 套引擎；
  - 主线程只保留"轻量难度"（如国际象棋 L1–L3）同步执行，重难度一律走 Worker；
  - 围棋/五子棋可共用一个 `board-ai.worker.ts`。

### P1-2 中国象棋 `master` 8 秒、`hard` 0.6 秒：难度与等待时长不匹配 🔴

- **位置**：`xiangqiAI.ts:1260-1267`
  ```ts
  easy:   { depth: 2, timeMs: 400 }
  medium: { depth: 4, timeMs: 1200 }
  hard:   { depth: 6, timeMs: 4000 }
  master: { depth: 9, timeMs: 8000 }
  ```
- **实测**：`medium` 229 ms / `hard` 603 ms / **`master` 8013 ms（28.9 万节点）**。即 master 真的会跑满 8 秒。
- **影响范围**：`XiangqiAIGame` / 联机 AI 补位。8 秒等待 + 20 秒级设备的组合，孩子会以为"卡死了"。
- **注意（更正一个直觉判断）**：因为 `deadline` 用的是墙钟（`Date.now()`），慢设备上 Worker **不会**突破 8 秒上限，`xiangqiAIAsync.ts:131` 的 15 s 兜底一般不会触发；所以这里的核心问题不是"超时回退"，而是**预算本身过长**。
- **验证方式**：按难度打点 `Date.now()` 前后差；对比 `XIANGQI_AI_DIFFICULTIES` 的 elo 标注（`xiangqiAI.ts:1253-1258`）与实测棋力。
- **建议做法**：`master` 降到 `timeMs: 3000 / depth: 7`，`hard` 降到 `1800`；并配合 P1-3 的评估瘦身，让同样时间搜更深。若要保留"大师"强度，做成**可选开关**而不是默认等待。

### P1-3 中国象棋 `evaluate()` 单次成本过高（8 个热点在一个函数里）🟠

- **位置**：`xiangqiAI.ts:568-872`，一次调用含：
  | 行号 | 热点 | 量级 |
  |---|---|---|
  | 577-591 | 每次 evaluate 新建 `zCross`/`zHome` 两个对象并遍历全部 `learnedBias` 键 | 分配 + 键扫描 |
  | 596-624 | 全盘 90 格扫描（material + PST + 学习偏置） | 90 |
  | 639-649 | 再扫一遍找炮、检查四邻 | 90 |
  | 651-688 | 再扫一遍，对**每个己方子**调 `pseudoMoves`，并对每个吃子目标做四邻检查 | ~16×movegen |
  | 692-712 | 再扫一遍，对**每个己方子**调 `isAttacked` | ~16×isAttacked |
  | 717-739 | 将帅 4 邻 × 全盘 90 格 × `pseudoMoves`，**最高 360 次 movegen** | 4×90×movegen |
  | 742-756 / 759-792 / 795-809 / 812-825 / 828-839 | 又 5 次全盘扫描 | 5×90 |
  | 842-852 | 将帅 4 邻 `isAttacked` | 4×isAttacked |
  | 858-870 | `isDrawish` 再全盘扫一遍 | 90 |
- **影响**：单节点 27.6–62.8 µs（国际象棋 17–31 µs）。这是 master 8 秒的根因。
- **验证方式**：把 `evaluate` 抽成可测函数后打点 `ms/1000 次`；或临时把 717-739 的 `kingThreat` 段注释掉，观察 master 节点数是否显著上升（同时间更深）。
- **建议做法**（按收益排序，均为纯局部改动）：
  1. **删/降级 717-739 的 kingThreat**：它的信息量远小于代价。改为"复用 651 段已经生成的 `pseudoMoves` 结果做一次哈希索引"，或直接只统计将帅 4 邻被覆盖数（用 `isAttacked`，4 次而非 360 次 movegen）；
  2. `learnedBias` 在 `setLearnedBias` 时**预解析**成 `zCross/zHome` 常量数组（键集合固定为 7 种棋子 × 2 区）；
  3. 把 596-624 的 material/PST 做成**增量维护**（配合 P1-5 的增量走子），其余"全盘再扫"合并成单次 90 格循环收集桶；
  4. 651-688 的机动性只需 `moves.length`，可换成"伪着法计数器"（不分配数组）。

### P1-4 `search` 内多处重复计算（中国象棋）🟠

| 行号 | 问题 | 建议 |
|---|---|---|
| 1074-1086 | `hasNullPotential` 用**IIFE**，每节点新建闭包 + 全盘 90 格扫描 | 提到节点开头一次，或改为"上次已知的主力子数"增量维护；也可直接用 `depth>=3` 时只在根附近启用 |
| 1087 / 1115 / 1125 | 同一节点 `isInCheck(b,c)` 被调用 1–3 次，其中 1125 在**每个非吃子着法的循环体内** | 节点开头算一次 `const inCheckNow = isInCheck(b,c)` 复用；循环内删掉 |
| 904-907 | 每个吃子着法都跑完整 `seeExchange`（4 方向扫描 + 马/象/士/兵 + 排序），只为了 `score += 5000` 这个二值加成 | 先按 MVV-LVA 排序，只对前 N 个吃子做 SEE；或改为"静态交换净值的廉价估算（只比 victim/attacker 价值）" |
| 1042,1091,1169,1189 | `rep` 数组每节点 `push/pop` | 改为固定长度环形缓冲 |
| 876 | `mvvLvaScore` 非吃子分支取 `historyTable[historyIndex(0,0)]`，**恒为 0**（死代码，且注释宣称"按历史排序"） | 删掉该分支（history 已在 902 行单独加） |
| 185 | `computeHash` 用 `ZOBRIST_SIDE[1]`，搜索里异或 `ZOBRIST_SIDE[0]`；两者靠"初始化成同值"勉强一致 | 统一为单一常量，删掉 `[0]/[1]` 双元素数组 |
| 1294 | 每步 `transTable = new Array(524288)`（实测 2 ms/次 + 大对象 GC） | 改为"原地清空"（维护 used 索引列表只清脏槽），或降到 1<<17 + 老化策略；并把 `new Array` 改为按需 `Map`/`Int32Array` 池 |
| 1272-1301 | `xiangqiBestMove` 每次把 `historyTable`（8100 项）与 `killerMoves`（64 项）全量重扫 | 750 ms 级收益，但可用"脏槽列表"摊掉 |

### P1-5 五子棋评估/候选生成本身就是主瓶颈 🟠

- **位置**：`gomokuAI.ts:314-354`（`evaluateGomoku`）、`:92-122`（`gomokuCandidates`）、`:431-507`（`search`）
- **实测**：`evaluateGomoku` **0.49 ms/次**；其中 `gomokuCandidates` **107.5 µs/次**（40 子局面、211 候选），`lineSum` 两次各 ~1444 次 `scanPattern`（每次分配 9 元素数组），交叉组合段 361 次 `pointScore`。
- **重复调用点**：
  - `evaluateGomoku:329` 自己调一次 `gomokuCandidates`
  - `search:451` 调一次，`:487` 的 `orderedCandidates` 内**又调一次**（同一节点同一棋盘）
  - `search:455-485` 在排序展开前先跑 **5 个全候选循环**（2×`makesFive` + 3×`pointScore`）
  - `gomokuBestMove:652-824` 快速路径里对全部候选反复 `pointScore` **十几遍**
- **影响**：`depth4` 原始搜索 328 ms；`gomokuBestMove` 单步光"快速路径"就要 10–40 ms。低端设备上 master 3 200 ms 预算会被吃满。
- **验证方式**：在 `evaluateGomoku` / `gomokuCandidates` 里加计数器统计每步调用次数；或对比"只改 `gomokuCandidates` 为位集实现"前后的 `depth4` 耗时。
- **建议做法**：
  1. `gomokuCandidates` 改用 `Uint8Array(361)` 标记 + 整数下标（`r*19+c`），**消除所有 `Set<string>` 与模板字符串**——预计 107 µs → 10 µs 量级；
  2. `scanPattern` 去掉 `cells: string[]` 分配，改为 9 次内联读取或复用模块级定长数组；
  3. `evaluateGomoku` 里"潜力点"循环复用上游已经算好的 `pointScore` 缓存（同一棋盘内 `Map<index, [mv,ov]>`）；
  4. `search` 内 `cands` 与 `orderedCandidates` 的候选列表**只算一次**并下传；
  5. 5 个"快速判定"循环合并为**单次遍历**（每个候选只算一次 `pointScore(color)` 与 `pointScore(opp)`，再分档判定）。

### P1-6 五子棋置换表用 `Map` + 40 万条上限，内存与 GC 风险 🟡

- **位置**：`gomokuAI.ts:84-87`
  ```ts
  let tt = new Map<number, TTEntry>();
  const TT_MAX = 400_000;
  ```
- **问题**：`Map` 存 40 万个小对象 ≈ 30–50 MB 量级；每次决策 `ttClear()` 重新分配。低端 iPad 的 JS 堆余量有限，容易触发 GC 抖动甚至 OOM。另外 `tt.set` 的 key 是 `boardHash`，但值来自 `rootColor` 视角，`ttClear` 的注释也承认了这个耦合。
- **建议做法**：换成定长数组置换表（`Int32Array` × 4 字段，2 的幂取模 + 深度替换），容量 1<<16–1<<17 足够；走子方固定为根方，无需存 side。

### P1-7 五子棋快速启发路径吞掉了深搜（行为与配置不符）🟡

- **实测现象**：8 个不同开局局面下，`hard(depth3)` / `master(depth6)` 的 `gomokuBestMove` **1–4 ms 就返回**，说明 `gomokuAI.ts:652-824` 的多级阈值快速路径几乎总能命中，深度搜索很少真正执行。
- **影响**：
  - 配置表宣称"大师六步深算 + VCF"，实际很少发生 → 难度描述与实际棋力不符；
  - 让"master 3 200 ms 预算"形同虚设，也让"接 Worker"的紧迫性看起来不高——但一旦局面进入平静中盘、快速路径不命中，就会**突然**吃满 3 200 ms 并卡住主线程。
- **建议做法**：把快速路径改成**只做"必胜/必防"两类硬判定**（一步成五、一步组合杀），其余全部交给搜索；搜索深度与时间预算才是有意义的难度旋钮。

### P1-8 每次点选的规则校验成本（中国象棋 / 国际象棋）🟡

- **位置**：`validation.ts:41-66`（国际象棋，每次点选 `getAllLegalMoves`）、`xiangqi.ts:369-394` + `xiangqi.ts:500-511`（`isXiangqiMoveLegal` 内部全量生成）
- **实测**：国际象棋 0.171 ms / 中国象棋 0.308 ms（每次点选）。
- **影响**：单次尚可，但它与 React 重渲染叠加（`XiangqiAIGame.tsx:342`、`XiangqiLocalGame.tsx:102` 每次选中都全量生成），低端设备上会出现"点了没反应"的观感延迟。
- **建议做法**：选中棋子时**只生成该子的走法**（`getMoves` / `getXiangqiPieceMoves`）再用 `isInCheck` 过滤，而不是全盘生成；结果按"位置 + 走子方"做一次 memo。

### P1-9 围棋：`scoreMove` 中"逃子"分支与棋盘无关却被每候选重算 🟡

- **位置**：`goAI.ts:77-83`
  ```ts
  for (const [dr, dc] of DIRS) { ... const pre = goGroupInfo(board, nr, nc); if (pre.liberties.size === 1) score += 140; ... }
  ```
- **问题**：`pre` 只依赖**原棋盘**，与候选点无关，却对每个空点重算（19 路最多 361 次 × 4 邻 BFS）。当前规模下总耗时 3–5 ms 尚可，但这是最廉价的 3–5× 提速点。
- **建议做法**：在 `goBestMove` 入口预计算"每个己方棋子的气数"一张表（一次全盘 BFS），`scoreMove` 内查表。

---

## 4. P2 — 结构与可维护性

### P2-1 模块级可变全局状态，引擎不可重入、不可并行

- **位置**：
  - `ai.ts:263-264`（`deadline`/`nodeCount`）、`:158`（`transTable`）、`:175`（`historyTable`）
  - `xiangqiAI.ts:1022-1023`、`:204`、`:222`、`:231`、`:35`（`learnedBias`）
  - `gomokuAI.ts:84`（`tt`）
- **问题**：任何"同时跑两个思考"（如联机模式下补位 AI 与提示并发、或未来做后台思考）都会互相污染；也无法把引擎放进多个 Worker 实例共享代码。
- **建议做法**：抽出 `SearchContext`（deadline / TT / history / killers / nodeCount / rng），作为参数贯穿 `negamax`。这是 P1-4、P1-6 的前置重构，改动面大但机械。

### P2-2 `xiangqiAI.ts` 1441 行单文件混合 8 类职责

- 现状：规则常量 + 位置表 + Zobrist + 置换表 + 杀手/历史 + SEE + 着法生成 + 评估 + 静态搜索 + negamax + 难度配置 + 开局库调用 + 走法多样化，全在一个文件。
- **建议拆分为**（不改行为，纯搬移）：`xiangqi/eval.ts`、`xiangqi/movegen.ts`、`xiangqi/search.ts`、`xiangqi/see.ts`、`xiangqi/tables.ts`、`xiangqi/config.ts`。同样的模式适用于 `gomokuAI.ts`（861 行）。

### P2-3 五套玩法 API 形状不一致，`engine/index.ts` 只覆盖国际象棋

- `src/engine/index.ts` 只导出国际象棋（`getMoves` / `aiMove` / `evaluate` / `moveToNotation`），其余四套由各模块**深层相对路径**直接 import（如 `XiangqiAIGame.tsx:25` 直接 import `../engine/xiangqi`）。
- **影响**：无法对"玩法"做统一抽象（如统一的 Worker 协议、统一的难度接口、统一的棋谱格式）；新人改一处极易漏改其他玩法。
- **建议做法**：为四套玩法各建一个 `src/engine/<game>/index.ts` 桶文件导出稳定 API；`engine/index.ts` 只做"共享类型 + 各玩法桶"的汇总。**注意**：这是纯 import 路径调整，不需要动 `renders/`、`scripts/`、路由。

### P2-4 引擎层直接依赖浏览器（`localStorage` / `window`）

- **位置**：`xiangqiLearning.ts:99`、`gomokuLearn.ts:112`、`gomokuMatchHistory.ts:57,66`、`guandanLearning.ts:146,162`
- **影响**：这些文件无法在 Worker / Node（`server/`）里复用；把 AI 搬进 Worker 时会连带 import 失败（`xiangqiAI.ts:12` → `xiangqiLearning.ts` 就是这条链路）。当前 `xiangqiAI.worker.ts` 能跑，是因为这些模块都写了 `typeof localStorage === 'undefined'` 的降级。
- **建议做法**：定义 `StorageAdapter`（`get/set/remove`）接口，浏览器侧注入 `localStorage` 实现；Worker 侧注入内存实现。这样引擎层可纯函数化。

### P2-5 四份 `clone*Board` 与两次 `applyMove` 的重复实现

- `board.ts:26` / `xiangqi.ts:55` / `go.ts:25` / `gomoku.ts:23` 各一份克隆；
- `applyMove` 更是**语义不一致的两份**：`board.ts:80`（会升变）与 `ai.ts:222`（不会）——见 P0-4。
- **建议做法**：克隆逻辑按玩法收敛为一份并在注释里标明"棋盘是不可变值，只允许通过本函数产生新盘"；`applyMove` 必须单一实现。

### P2-6 异常处理吞掉了真实错误

- **位置**：`ai.ts:340-343`、`ai.ts:439-444`、`ai.ts:508-513`、`xiangqiAI.ts:1188-1192`、`xiangqiAI.ts:1365-1369`
- **问题**：`checkTimeout` 抛的是**普通对象** `{ timeout: true }`（`ai.ts:269`、`xiangqiAI.ts:1028`），而调用侧用 `catch {}` / `catch { timedOut = true }` 兜底 —— **任何真实异常（包括 TypeError）都会被当成"超时"静默降级**，线上问题会变成"AI 突然变笨"而无任何日志。
- **建议做法**：定义 `class SearchTimeout extends Error`，`catch (e) { if (!(e instanceof SearchTimeout)) throw e; }`；超时走独立分支。

### P2-7 难度配置与"教学放水"策略耦合在搜索代码里

- 位置：`ai.ts:466-472`（`noise` 从**启发排序**前 N 个里随机 → 会走出明显烂棋）、`xiangqiAI.ts:1412-1434`（`variety` 从**搜索分数**里加权随机 → 相对合理）。
- **建议做法**：统一成中国象棋那套"按搜索分数在窗口内加权随机"，国际象棋的低难度也应改成"分数窗口"而不是"启发排序前 N 随机"。`ai.ts:376-382` 的 `DIFF_CONFIG` 里 `depth/timeMs/noise/useEnhanced` 四个字段与实际生效路径已经对不上（`useEnhanced` 只控制空着裁剪），需要重新对齐。

### P2-8 无自动化测试，回归全靠人工

- 现状：`package.json` 无 `test` script；`scripts/` 下有 `xiangqi_test.ts`、`xiangqi_learning_test.ts`、`selftest*.ts`、`validate_xiangqi_puzzles.ts` 等自测脚本，**未接入 npm scripts**，且部分是 `tsx` 运行（`tsx` 不在 devDependencies）。
- **建议做法（按性价比排序）**：
  1. 引入 `vitest` + `npm run test`；
  2. **perft 基线**：国际象棋 perft(1..4) = 20/400/8902/197281（补上易位/ep 后作为"目标值"），中国象棋 perft(1..3)、五子棋/围棋的"落子-提子-打劫"不变量；
  3. 把现有 `scripts/*_test.ts` 平移成 `*.test.ts`（**不改 scripts/ 目录本身**，只新增用例文件）；
  4. 三条本次发现的回归用例：围棋 9 路胜负、五子棋 depth=1 选最高静态评估、掼蛋 5 炸返回 5 张。

---

## 5. 建议的落地顺序（按"风险/收益比"）

| 阶段 | 内容 | 涉及条目 | 回归面 |
|---|---|---|---|
| **第 1 批（1 人日级，纯正确性）** | 围棋胜负阈值按路数推导；掼蛋炸弹张数一致；`BOOK_BRANCHES` 的 `undefined` 判断；五子棋叶子符号 | P0-1、P0-5、P0-7、P0-2 | 围棋结算、掼蛋 AI 出牌、象棋开局库、五子棋 hard |
| **第 2 批（体验，跨模块）** | 抽 `engineTask` 统一 Worker；国际象棋/五子棋/围棋接入；象棋 master/hard 预算下调 | P1-1、P1-2 | 四套玩法的人机对局；需与前端工程师对齐 loading 状态 |
| **第 3 批（性能，单文件局部）** | 象棋 `evaluate` 瘦身 + `search` 去重；五子棋 `gomokuCandidates` 位集化 + `evaluateGomoku` 缓存 + 快速路径收敛 | P1-3、P1-4、P1-5、P1-6、P1-7 | 象棋/五子棋 AI 棋力（需棋力对照，建议先建 perft + 自对弈胜率基线） |
| **第 4 批（规则补齐）** | 国际象棋易位/吃过路兵/升变选子 + 搜索内 `applyMove` 统一 + 记谱消歧 | P0-3、P0-4 | 国际象棋全模块 + 教学页文案；建议先落 perft |
| **第 5 批（结构重构）** | `SearchContext`、文件拆分、`engine/<game>/index.ts`、StorageAdapter | P2-1…P2-5 | 全引擎，纯搬移为主 |
| **持续** | vitest + perft 基线接入 CI | P2-8 | — |

---

## 6. 需要与其他角色确认的点

1. **记谱方向（P0-8）**：需产品/教研确认采用哪套记法约定（"各从右手边"或"同列同号"）。这条会同时影响 `xiangqiLearning.ts` 的开局文案、`scripts/xiangqi_learning_test.ts` 的断言、以及历史对局的存档文案，**改动前必须先对齐**，否则老存档的记谱会与新记谱混在一起。
2. **Worker 化（P1-1）**：需要前端工程师配合改 `GomokuGame.tsx` / `GoGame.tsx` / `gameStore.ts` 的 `aiThinking` 状态机；建议接口由我提供、状态机由前端接。
3. **国际象棋易位/升变（P0-3）**：升变需要 UI 交互（4 选 1 弹窗）与 3D/2D 棋盘的动画配合，需前端参与；类型变更（`LegalMove.promotion`）会波及 `gameStore` / `localGameStore` / `server`（联机中继的走法载荷）。
4. **perft 基线**：接入核对象棋 ref 值建议从开源引擎（如 ElephantEye/象棋巫师）取，避免自己造错标准。

---

## 附：本次实测脚本（仓库外，未入库）

位于 `/tmp/bench/`：`bench_chess.ts`、`bench_chess2.ts`、`bench_xiangqi.ts`、`bench_xq2.ts`、`bench_gomoku.ts`、`bench_gomoku2/3/4/5.ts`、`bench_go.ts`、`bench_go3.ts`、`bench_misc.ts`。
运行方式：`node --experimental-strip-types <file>.ts`（Node 22，脚本内已把 `@/types/*` 类型导入替换为本地桩，并把相对 import 补 `.ts` 后缀）。
如需长期保留，建议在第 1 批落地时把这些脚本**改造为 `vitest` 用例**放进仓库（而不是新增 `scripts/` 文件）。
