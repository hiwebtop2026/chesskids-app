# M2C「三项归一」逐项可测验收清单（QA-GD-M2C-PLAN）

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M2C-PLAN（严守真 / qa-m2c 质量负责人） |
| 日期 | 2026-12-19 |
| 文档性质 | **前置定义版**：ENG-GD-M2C 并行实现中，本清单只定义验收标准与测试设计，判定列均为「待验」，须在 ENG 落地后实跑填写 |
| 适用改动 | M2 剩余三项归一：① AI 统一（删本地 `evaluateHandStrength`/`aiPlay`，改 `guandanAI.ts:673 aiDecide`）；② 提示去重（删 `GuandanOnlineGame.tsx:1109` 本地 `allBeats`，抽共享 hook）；③ 统一 `canPlay`/`lastPlay`（抽共享纯函数，建议 `src/engine/guandan/selection.ts`） |
| 基线 | `main = 7d0b631`（= `origin/main`，PR #11/#12 已合并）；Vitest 40 / Playwright 41；`npm run lint` 0 error（本轮实跑见 §7） |
| 输入 | `m2-acceptance-checklist.md`（结构/阈值风格基准）、`m2b-delivery-report.md`、`m1-acceptance-checklist.md`、`guandan-qa-plan.md`（`git show archive/pre-merge-main:` 读取）、`docs/restructure/README.md`（同）、存档分支源码快照只读检索、现有 5 个 spec 全文、`vitest.config.ts` |
| 强度 | Full；质量门为**建议性门控（advisory）**，最终放行由用户拍板 |
| 范围约束 | 本轮 QA **不写测试代码**、不碰 `src/`、不改现有 spec、不改 `vitest.config.ts`、不 git add/commit/push、不启长期占端口服务 |

**编号约定**：C1–C16 为本轮验收项（与 M2B 的 A1–A12 互不覆盖）；「层」列取 静态 / 引擎（Vitest 纯函数）/ 组件 / 浏览器 / 双端 harness。

---

## 0. PASS / CONCERNS / FAIL 判定阈值

沿用 `m2-acceptance-checklist.md` §0 与《QA 方案》§4.1，按三项归一场景细化：

| 判定 | 阈值 |
|---|---|
| **PASS** | ① `npx vitest run` 全绿（**既有 40 条零回归** + 本清单 §4 新增用例）、0 failed suite；② `npx playwright test tests/guandan/m1-layout.spec.ts` **41/41**；③ `npm run lint` / `npm run build` 0 error；④ §2 四组不回归红线全部有实测证据；⑤ §1 中 C2–C7、C12–C15（可自动化项）全部 PASS，C1/C8 静态项完成 `git diff`+`rg` 取证；⑥ AI 规则一致性检查（C7）100% 通过；⑦ 无 Blocker/Critical 未闭环；⑧ 若 ENG 顺手统一 `isMyTurn` 口径或改动 6 处结算文案，须用户显式拍板并留痕。 |
| **CONCERNS** | 无 Blocker；①–⑤ 全绿，但 C9–C11（提示循环 hook 的组件层）、C16（按钮/守卫交互矩阵）、AI 思考延迟与炸弹统计的运行时证据，或单机/联机同局面 UI 级一致性缺实测；或存在 ≥1 Critical 未闭环。**可继续开发、不阻塞放行，但不得对外宣称「M2 核心归一完成」。** |
| **FAIL** | 任一 Blocker；或 vitest / Playwright 任一失败（除已定位的配置/夹具问题并修复后重跑全绿）；或 lint/build 失败；或 §2 任一红线回归；或 C7 规则一致性失败（AI 出非法牌 / 出非手牌子集的牌）；或 C14 两端 `canPlay` 语义被**静默**改动；或 C9 提示循环顺序错乱 / key 失效后不重置；或双下→进贡、头游后接风、打 A 退回 2 任一关键路径卡死。 |

**取证规则**：静态代码证据不得单独作为通过依据；每条验收标准必须落到「命令 + 退出码 + 通过数」或「可复现的手工/浏览器步骤」。几何断言以 `requestAnimationFrame` 后采样为准（《QA 方案》§5 flaky 控制）。涉及随机数的断言必须先固定 rng，否则判 INVALID 而非 PASS。

---

## 1. 三项归一的逐项可测验收标准（C1–C16）

### 1.1 AI 统一（C1–C7）— 重点：决策等价性

| 编号 | 验收项 | 验收方法与通过阈值 | 层 | 自动化落点 | 判定 |
|---|---|---|---|---|---|
| **C1** | 唯一 AI 决策入口 | `GuandanGame.tsx:92` 本地 `evaluateHandStrength` 与 `:486 aiPlay` 定义无残留（仅允许注释提及）；单机 AI effect 的调用点改为 `aiDecide`；联机侧原有 `aiDecide` 调用点不变；`guandanAI.ts` 为唯一 `evaluateHandStrength`/`aiDecide` 定义处。阈值：`rg -n "function aiPlay\|const aiPlay\|function evaluateHandStrength" src/` 在 `GuandanGame.tsx` 命中 0 行 | 静态 | `git diff` 全文 + `rg` 取证；§4 的 `m2c-ai-decision-equivalence.spec.ts` 只 import `guandanAI.ts`，可间接固化「无第二套实现」 | **待验** |
| **C2** | 四档 difficulty 真生效 | `getAIConfig` 四档 `easy/medium/hard/master`（`guandanLearning.ts:19-27`，ELO 600/1000/1500/2000）均由 `AIDecisionContext.difficulty` 传入 `aiDecide`，并参与 `evaluateHandStrength` / `determineAIRole` / `aiFollow` 的 config。阈值：`mistakeChance` = **0.25 / 0.08 / 0.02 / 0**，其余 14 个参数与存档快照一致（`bombWeight 8/10/12/14`、`aggressiveThreshold 75/65/58/52`、`thinkDelay 1200/900/700/500` 等）；四档在同一 `hand+level+ctx` 且固定 `Math.random` 下**至少 easy 与 master 的决策或 reason 出现可解释差异**（否则「四档是标签而非能力」的旧债未清） | 引擎 / Vitest | `m2c-ai-decision-equivalence.spec.ts`「四档配置与分层」组；期望值用**硬编码 golden 常量**（取自存档 `DIFFICULTY_CONFIG`），不得调用 `getAIConfig()` 生成期望 | **待验** |
| **C3** | `mistakeChance` 可确定性复现 | `aiDecide` 用 `Math.random()` 判定失误，测试须 `vi.spyOn(Math, 'random')`。阈值：① `mockReturnValue(0.99)` 时四档均**不失误**（`reason` 不含 `失误`）；② `mockReturnValue(0)` 时 easy/medium/hard **必失误**、master（`mistakeChance=0`）**永不失误**；③ 自由出牌失误返回 `[最小单张]`、`pass=false`、`reason='失误(随机)'`；④ 跟牌失误返回 `play=null`、`pass=true`、`reason='失误(让牌)'`；⑤ 失误分支返回的牌仍须是手牌子集且 `analyzePlay` 合法（并入 C7） | 引擎 / Vitest | 同上「失误概率」组；每用例 `afterEach` 必须 `vi.restoreAllMocks()`，防 rng stub 泄漏污染其他用例 | **待验** |
| **C4** | `configOverride` 覆盖 `learningProfile.evalParams` | `AIDecisionContext` 新增可选 `configOverride`，单机把 `learningProfile?.evalParams`（`GDEvalParams` 13 字段：`bombWeight`/`rocketWeight`/`straightFlushWeight`/`kingWeight`/`bigCardWeight`/`straightWeight`/`singlePenalty`/`wildValue`/`aggressiveThreshold`/`supportThreshold`/`mustBombThreshold`/`partnerSaveThreshold` 等）注入。阈值：① 不传 `configOverride` 时，`aiDecide` 行为与四档原生配置**逐字段一致**（联机侧零回归）；② 传入覆盖值时 13 个字段**全部**生效（构造「仅改 `aggressiveThreshold` 即从辅助切主攻」的可判别局面）；③ 覆盖**不得**篡改 `difficulty` / `mistakeChance` / `thinkDelay`（保留四档与失误率）；④ `configOverride` 为 `Partial`，缺省字段回落原生档位，不产生 `undefined` 权重 | 引擎 / Vitest | 同上「configOverride 注入」组；覆盖前后对比同一局面，期望值由独立推演的 `cardVal`/阈值表给出 | **待验** |
| **C5** | 单机注入链完整 | `actualDifficulty`（`GuandanGame.tsx:683-684`）由 `learningProfile` 经 `resolveAutoAiDifficulty(playerElo, streak)` 得出（`adjustedElo = playerElo + streak*20`），与 `learningProfile?.evalParams` 一并注入 `aiDecide`；联机侧**不注入**（保持原调用）。阈值：`resolveAutoAiDifficulty` 边界用例（ELO 600/1000/1500/2000 与 streak 0/3/5）至少 5 组断言；单机 AI effect 只保留 1 个 `aiDecide` 调用点；`difficulty` 不再只用于 ELO 结算记录 | 静态 + 引擎 | `git diff` + 同上「自适应难度映射」组（`guandanLearning.ts` 纯函数可直接 Vitest 测） | **待验** |
| **C6** | 单机/联机同局面决策一致性 | 归一后两端共用 `aiDecide`：构造同一 `AIDecisionContext`（`hand`/`level`/`mySeat`/`lastPlay`/`lastPlayBy`/`handCounts`/`finished`/`roundPass`/`difficulty`/`configOverride` 全同、固定 rng），调用两次并逐字段比较 `play`（按 `id` 序列）/`pass`/`reason`。阈值：**≥20 组局面**（自由出牌、跟单张、跟对子、只有炸弹可压、队友最后出牌、已出完座位、一圈全过前夕、四档 × 有无 `configOverride` 交叉）**100% 逐字段相同**；再以「单机注入 difficulty+evalParams / 联机原生」两组 ctx 做**有解释的差异**对照，确认差异只来自注入而非实现分叉 | 引擎 / Vitest | 同上「双端决策等价」组；本项是 A12「双端状态快照比对」在 AI 层的**可自动化替代**，不要求联机 harness | **待验** |
| **C7** | 规则一致性检查与副作用不回归 | 对每个 `aiDecide` 结果复验：① `play` 非 null 时每张牌 `id` 必属于 `ctx.hand`、无重复、`analyzePlay(play, level)` 非 null；② 跟牌时 `canBeat(analyzePlay(lastPlay.cards, level), analyzePlay(play, level)) === true`；③ `finished.includes(mySeat)` 时返回 `play=null, pass=true, reason='已出完'`；④ 炸弹统计口径保留（`res.play.length >= 4` 且 `new Set(res.play.map(c => c.k !== undefined ? 99 : c.r)).size === 1` 才 `bombsUsedRef++`）；⑤ AI 思考延迟仍 `520 + Math.floor(Math.random()*380)` = **520–899ms**（约 520~900ms），`clearTimeout` 清理不变。阈值：规则一致性 **100% 通过**，任一非法动作直接 **FAIL**（见 §0） | 引擎（①–③）/ 组件·浏览器（④⑤） | ①–③ 由 §4 spec「AI 动作合法性复验」组覆盖（对标《QA 方案》§3.4 第 9 项）；④⑤ 需组件层/Playwright 计时与 ref 观测，属 §3 缺口 | **待验** |

> **C6 与 A12 的关系**：A12（`m2-acceptance-checklist.md` §1）要求双端 UI 状态快照逐字段 diff，仍需联机 harness；C6 只在引擎层证明「同 ctx → 同决策」，是低成本前置护栏，**不得据此宣称 A12 已闭环**。

### 1.2 提示去重（C8–C11）— 重点：循环等价性

| 编号 | 验收项 | 验收方法与通过阈值 | 层 | 自动化落点 | 判定 |
|---|---|---|---|---|---|
| **C8** | 唯一 `allBeats` | 删 `GuandanOnlineGame.tsx:1109` 本地重定义的 `allBeats`，改用 `core.ts:742` 导出版。**golden 基线以 `core.ts` 的 `allBeats` 实现为准，不得以联机旧本地副本为基线**——主理人诊断「两份完全相同」经 ENG 实装核实不成立。阈值拆两段：① **与 core 一致性**：`rg -n "function allBeats" src/modules/` 命中 0 行；联机 `applyHint` 与 `:984` 的 `allBeats(myHand, prev, game.level)` 调用均解析到 core 导出；对 ≥6 组小手牌 `(hand, prev, level)`，输出的候选数、顺序、每组 `id` 与**按 core 口径（`min≤14` 步长 1 + 按 id 去重）独立手写推演**的 golden 一致（顺序：同型从小到大 → 4 炸/5 炸 → 同花顺 → 王炸），且每个候选 `canBeat(prev, analyzePlay(cand)) === true`；② **PAIR_SEQ 行为变化显式登记**：ENG 一次性 `/tmp` 脚本 5 组对照（不入库）显示 `SINGLE`/`PAIR`/`STRAIGHT`/`PLANE` 候选数与顺序一致，**`PAIR_SEQ` 旧本地 8 项 vs core 13 项且前缀不一致**（旧副本 `STRAIGHT min≤10`、`PAIR_SEQ` 步长 2、`PLANE` 步长 3 且均无去重；core 为 `min≤14` 步长 1 + 按 id 去重）。联机改用 core 后连对局面多出去重后的候选，属**有解释的增强**（core 早已是单机提示与 `guandanAI` 的唯一来源），**不判回归、不进 §2 红线**；须补 1 组 `PAIR_SEQ` 专项 golden 锁定 13 项新契约（§3.2 G3 / §4.4） | 静态 + 引擎 / Vitest | `m2c-hint-cycle.spec.ts`「core.allBeats 一致性」组 +「PAIR_SEQ 专项 golden」组；golden 由**独立手写枚举**给出，不得用 `allBeats` 自己的输出、也不得用存档联机本地副本的输出当期望 | **待验** |
| **C9** | 连续点击循环切换（共享 hook） | `hintBeatsRef` / `hintKeyRef` / `hintIdxRef` 3 refs + key 抽成共享 hook 供单机/联机复用；两端 `applyHint` 均调用它。阈值：连续点击 N 次，`setSelected` 依次收到 `beats[0], beats[1], …, beats[N-1]`，第 `beats.length` 次回到 `beats[0]`（即 `(idx+1) % beats.length`）；点击过程**不重算** `hintBeatsRef`（可用计数/spy 断言）；`beats` 为空时不改 `selected`；两端同 `(hand, prev, level)` 的循环序列一致 | 纯函数（`selection.ts`）+ 组件（hook 仅 refs+绑定） | ENG 已把循环核心抽到 `selection.ts` 纯函数 → Vitest 覆盖循环序列；hook 的 refs+绑定部分仍须 RTL/Playwright 点击序列。**Vitest 环境无 jsdom/RTL（见 §3）**，不可硬造「模拟 hook」的假测试 | **待验** |
| **C10** | key 失效重置 | key 格式 `${lastPlayBy}:${lastPlay.cards.map(c => c.id).join(',')}`。阈值：① key 变化 → `hintIdxRef=-1` 且 `hintBeatsRef` 按新上家牌重算（下一次点击给 `beats[0]`）；② key 不变 → 复用缓存、idx 继续递增；③ `lastPlayBy` 相同但 `lastPlay.cards` 的 id 序列变化也算失效（防止「同一人换牌型」串台）；④ 从「有上家」回到「自由出牌」再回「有上家」时 key 正确重建 | 纯函数（`selection.ts`）+ 组件（hook 绑定） | 同上「key 失效」组（ENG 已抽纯核，Vitest 可覆盖）；至少覆盖 ③ 这一边缘情况 | **待验** |
| **C11** | 自由出牌最小单张分支保留 | 单机 `applyHint` 的「无上家牌」分支不得在抽 hook 时丢失：仍调用 `hint()`（`groupByR(hands[0])` 后按 `cardVal` 取最小组 `slice(0,1)`）；联机同分支内联 `groupByR(myHand)` 同式。阈值：① `lastPlay === null` 时返回**恰好 1 张**、其 `id` 属于自己手牌、且 `cardVal` 为全手牌最小；② 手牌为空时返回 `[]` 且 `selected` 不变；③ 该分支不触发 `allBeats`、不占用循环 idx；④ 有上家牌时才走 C9/C10 循环 | 纯函数（`selection.ts`）+ 组件 | §4 `m2c-hint-cycle.spec.ts`「自由出牌分支」组（ENG 已把最小单张判定放进 `selection.ts` 纯函数）；另需 Playwright 点击「提示」复核 | **待验** |

> **观察项 — `bombCandidates` 属被动去重（已闭环登记）**：联机本地 `bombCandidates`（存档 `GuandanOnlineGame.tsx:1081` 附近）的**唯一调用者就是本地 `allBeats`**；删本地 `allBeats` 后 `tsc --noUnusedLocals` 必然报错，故 ENG **必须一并删除，不是主动扩范围**。ENG 已逐行文本比对：与 `core.ts:709` 导出实现 **26 条语句逐字一致，仅差 `export` 关键字**，等价证据已由 ENG 提供；QA 在 `m2c-hint-cycle.spec.ts` 补 **1 组**「core 导出版与存档联机本地版候选集等价」断言即可闭环（见 §4.4）。原「M3 遗留 / 不静默扩范围」提示作废。

### 1.3 统一 `canPlay` / `lastPlay`（C12–C16）— 重点：口径与 `isMyTurn` 语义

| 编号 | 验收项 | 验收方法与通过阈值 | 层 | 自动化落点 | 判定 |
|---|---|---|---|---|---|
| **C12** | `deriveLastPlayInfo` 纯函数 | 共享纯函数：`lastPlay === null` → `null`；否则 `analyzePlay(lastPlay.cards, level)`。阈值：① 与 M2B 的 `lastPlayInfo = useMemo(analyzePlay(lastPlay.cards, level))` 派生结果逐字段一致，`lastPlay` 状态对象**不含 `info`**、不写回状态（守住 M2B 红线）；② 入参不可变（`Object.freeze` 后调用不抛错、不新增字段）；③ 单机 4 个消费点（hint / applyHint / selBeats / AI effect）与联机 `prevInfo` 全部改为调用它，`rg -n "lastPlay\.info\|analyzePlay\(game\.lastPlay\.cards" src/modules/` 命中 0 行 | 引擎 / Vitest + 静态 | `m2c-selection-unification.spec.ts`「deriveLastPlayInfo」组 + `git diff` | **待验** |
| **C13** | `evaluateSelection` 与 `selectionText` | 共享纯函数返回 `selInfo` / `selBeats` / `selText`（`selText` 也可独立为 `selectionText`）。阈值（`level` 与 `lastPlayInfo` 为入参）：① `selectedCards=[]` → `selInfo=null`、`selBeats=false`、`selText=''`；② 合法选牌、`lastPlayInfo=null` → `selBeats=true`、`selText = describePlay(selInfo)`；③ 合法选牌、`canBeat(lastPlayInfo, selInfo)=true` → `selBeats=true`、文案**不带**「压不过上家」；④ `canBeat=false` → `selBeats=false`、文案 `${describePlay(selInfo)} · 压不过上家`；⑤ 不成牌型 → `selInfo=null`、文案 `${n} 张 · 不成牌型`；⑥ `selBeats` **不含** `isMyTurn`（与 `canPlay` 解耦）；⑦ 入参不可变 | 引擎 / Vitest | 同上「evaluateSelection 三态」「selectionText 文案 golden」组；文案期望逐字硬编码 | **待验** |
| **C14** | `isMyTurn` 语义差异不回归 | **单机** `canPlay = !!selInfo && selBeats`（不含 `isMyTurn`），**联机** `canPlay = !!selInfo && selBeats && isMyTurn`；`isMyTurn` 判定本身（`phase==='playing'` && `current===座位` && 未 `finished` && 手牌非空）两端不变。阈值：① 两端均调用 `evaluateSelection`，差异只允许出现在 `canPlay` 组装处；② `canPass = isMyTurn && !!game?.lastPlay`（联机）/`doPass` 的 `!isMyTurn || !game?.lastPlay` 守卫（单机）不变；③ **若 ENG 顺手统一单机也含 `isMyTurn`，属对 BUG-GD-CRIT-005 的行为修复，须作为显式差异登记并用户拍板**，不得静默改口径（否则 §0 FAIL） | 静态 + 组件 | `git diff` + `m2c-selection-unification.spec.ts`「canPlay 组装矩阵」组（纯函数层面把 `isMyTurn` 作为显式布尔入参做 6 组合对照） | **待验** |
| **C15** | 两端判定收敛与等价矩阵 | 对同一 `(selectedCards, lastPlay, level, isMyTurn)` 组合，两端 `selInfo`/`selBeats`/`selText` **逐字段相同**，仅 `canPlay` 按 C14 差异。阈值：覆盖 6 种组合（空选 / 不成牌型 / 合法且无上家 / 合法可压 / 合法压不过 / 合法可压但非自己回合），逐项给出期望表；`rg` 确认两端不再各写一份 `selBeats`/`selText` 三元表达式 | 引擎 / Vitest + 静态 | 同上「两端等价矩阵」组；期望表手写，不由被测函数生成 | **待验** |
| **C16** | 按钮 `disabled` / `doPlay` 守卫行为不回归 | 组件交互矩阵：① 未轮到自己 + 有合法选牌：单机 `.gd-btn-play` 仍为**启用**（既有语义），点击后 `doPlay` 首行 `if (!isMyTurn) return` 静默返回、**不推进 `current` / 不产生新回合记录**；联机按钮为 `disabled`；② 轮到自己 + 合法选牌 → 可出、牌进入出牌区、`selected` 清空；③ 轮到自己 + 不成牌型/压不过 → `disabled` 或点击后 `setInvalidAt(Date.now())` + `playGdSfx('pass')` + **保留选中** + 不推进；④ 「提示」按钮 `disabled={!isMyTurn}` 两端不变；⑤ `.gd-sel-chip` 的 `gd-sel-bad` 类随 `selBeats` 变化 | 组件 / 浏览器 | Playwright 交互 spec（见 §4）；无 dev server 常驻授权时退化为人工对局 + 截图，**判 INCOMPLETE 不判 PASS** | **待验** |

---

## 2. 必须守住的不回归红线（四组，任一回归即 FAIL）

### 2.1 M1 七项体验修复

| # | 红线 | 护栏 | 本轮复测落点 |
|---|---|---|---|
| M1-1 | P0 南出牌区 100% 遮挡：`--gd-actions-h` 的 `setActionsEl` + ResizeObserver **实测写入** + CSS `.gd-table` 预留带 | `m1-layout.spec.ts` 9 视口 ×（重叠 ≤1px、中心不命中 `.gd-hand`、变量与实测高度差 ≤2px） | 41/41 全绿；M2C 未触碰 CSS 亦须复跑 |
| M1-2 | P1-1 ≤640px 左右席位名 0 宽（席位名 flex） | 4 档窄视口 `width > 0` 且文本非空 | 同上 |
| M1-3 | P1-2 张数环折行（`nowrap`） | 9 视口 `height < 24px` 且 `getClientRects().length === 1` | 同上 |
| M1-4 | P2-1 打 A 胜利语义：`winnerTeam` + `levelBeforeRef.current !== 14` 守卫 | `room-a-strike.spec.ts` / `room-finished.spec.ts` 引擎层；组件守卫**仍无自动化** | 引擎 9 条全绿；组件守卫为 M1 遗留人工项 |
| M1-5 | P2-2 复盘条目英文枚举上屏（中文牌型映射） | `GuandanResultPanel.tsx` `GD_TYPE_LABEL` 中文映射 | 人工 / 组件项，M1 遗留缺口 |
| M1-6 | P2-3 ≤360px 按钮换行 / 右侧席位贴边 | 按钮高度极差 ≤6px、单行、`.gd-seat-right` 右边界 ≤320px | 41/41 |
| M1-7 | P2-5 无障碍降级：`.gd-turn-hint` 的 `aria-live="polite"` | 9 视口 `.gd-turn-hint[aria-live=polite]` + 文本非空 | 41/41；reduce 动效/振动去重仍为人工项 |

### 2.2 M2a 两处引擎修复

| # | 红线 | 位置 | 本轮复测落点 |
|---|---|---|---|
| M2a-1 | `validateGDState` 收紧：仅最后活人**也已无牌**才提前结束，否则让其出完最后一手进结算块 | `room.ts:91` | `room-finished.spec.ts` + `m2b-state-unification.spec.ts`「M2a 红线复测」4 条 |
| M2a-2 | 非结算分支写回局部 `finished`，玩家出完牌即时自洽 | `room.ts:189` | 同上「finished 立即写回」「轨迹同一步登记头游」 |

> 本轮 AI 统一会改 `GuandanGame.tsx` 的 AI effect → `dispatchTurn` 链路，**`room.ts` 应保持零改动**。若 ENG 触碰引擎，必须先跑本节 2 条 + 18 条既有用例，全绿再动。

### 2.3 M2B 状态机归一

| # | 红线 | 本轮复测落点 |
|---|---|---|
| M2B-1 | `gdApplyTurn` 为唯一回合引擎；3 个调用点（手动出牌 / 过牌 / AI 回合）全部走 `dispatchTurn`；`dispatchTurn` 仍是只管 `recordRef` 的薄适配 + `setGame(prev => gdApplyTurn(...))` 函数式写法 | `m2b-state-unification.spec.ts` 22 条 + `git diff`（AI effect 改 `aiDecide` 时**不得**把回合逻辑重新内联） |
| M2B-2 | `lastPlayInfo` 由 `analyzePlay(lastPlay.cards, level)` **派生、不写回状态**；`lastPlay` 只存 `{player, cards}` | 同上 A1/A6 + 本轮 C12 |
| M2B-3 | `gdNewGame` / `nextAliveSeat` 共用，无单机复制版 | 同上 A8/A9 + `rg` 取证 |

### 2.4 用户已拍板：6 处结算文案向联机口径靠拢

`m2-acceptance-checklist.md` §1.1 的 6 处差异（「对方↔对手方」「我方获胜↔头游方获胜」等）已由用户拍板**接受**并写入 `m2b-delivery-report.md` §3，`m2b-state-unification.spec.ts` 有「文案归一 golden」基线锁定。本轮：

- **不得回退**到旧 `commitTurn` 措辞、**不得再改口径**（若改须改 `room.ts` 统一口径并重新拍板）；
- 复跑 22 条专项用例时该 golden 用例必须全绿；
- 不另立文案策略参数项、不退回单机内联引擎。

> **有解释差异登记（不属 §2 红线回归）**：联机删本地 `allBeats` 改用 `core.ts:742` 导出版后，**`PAIR_SEQ`（连对）局面候选由旧本地 8 项变为 core 13 项且前缀不一致**（core 为 `min≤14` 步长 1 + 按 id 去重；旧副本步长 2/3 且无去重）。`SINGLE`/`PAIR`/`STRAIGHT`/`PLANE` 候选数与顺序一致。core 早已是单机提示与 `guandanAI` 的唯一来源，故属**有解释的增强**，不判回归、不进 FAIL 条件、不得据此回退改动；但须在 §3.2 G3 与 §4.4 登记并补 **1 组 `PAIR_SEQ` 专项 golden** 锁定 13 项新契约，未补则 C8 判 INCOMPLETE（不判 FAIL）。

---

## 3. 现有回归资产盘点与覆盖缺口

### 3.1 资产盘点（本轮只读，零改动）

| 文件 | 框架 | 用例数 | `expect` 数 | 覆盖 |
|---|---|---|---|---|
| `tests/guandan/core-smoke.spec.ts` | Vitest | 9 | 17 | `analyzePlay` 牌型 / `canBeat` 比牌基础烟测 |
| `tests/guandan/room-a-strike.spec.ts` | Vitest | 5 | 22 | `teamOf`、打 A 分支、M2a 演进后断言 |
| `tests/guandan/room-finished.spec.ts` | Vitest | 4 | 18 | M2a「finished 写回」「分支可达」「核心结算不受损」 |
| `tests/guandan/m2b-state-unification.spec.ts` | Vitest | 22 | 174 | M2B A1/A3–A9 引擎检查点 + M2a 红线复测 + 文案 golden |
| **Vitest 小计** | — | **40** | **231** | 4 文件 |
| `tests/guandan/m1-layout.spec.ts` | Playwright | **41**（9 视口 × 4 基础 + 4 档 P1-1 + 1 档 P2-3） | 28 处断言模板 | 9 视口 × P0/P1-1/P1-2/P2-3/P2-5 几何与 DOM 回归 |
| `vitest.config.ts` | 配置 | — | — | `include: tests/guandan/*.spec.ts`；`exclude: m1-layout.spec.ts` / `**/._*` / node_modules / dist |

**现有资产对三项归一的覆盖：0**。40 条 Vitest 全部集中在 `core` / `room` / M2B 状态机；41 条 Playwright 全部集中在 M1 几何与 DOM。没有任何用例触及 `guandanAI.ts`、`allBeats` 候选顺序、提示循环 hook、`selBeats`/`canPlay`/`selText`。

### 3.2 覆盖缺口分类（明确落点）

| # | 缺口 | 最小可测层 | 可用手段 | 是否需新授权 / harness |
|---|---|---|---|---|
| G1 | 四档 difficulty / `mistakeChance` / `configOverride` / `aiDecide` 合法性复验 / 双端决策一致性（C2–C7 主体） | **引擎纯函数** | **Vitest 可全覆盖**（`guandanAI.ts` 不依赖 DOM/React）；`Math.random` 用 `vi.spyOn` 固定 | 否 — 本轮最高 ROI |
| G2 | `deriveLastPlayInfo` / `evaluateSelection` / `selectionText` / `canPlay` 组装矩阵 / 两端判定等价（C12–C15） | **引擎纯函数**（ENG 已落到 `selection.ts`） | **Vitest 可全覆盖**，含入参不可变、文案 golden | 否 — 次高 ROI；**纯函数前提已满足**，无需降级 |
| G3 | `core.ts:742 allBeats` **一致性**（以 core 实现为 golden 基线，**非**联机旧本地副本）、候选顺序（C8①）；**`PAIR_SEQ` 专项 golden 需 1 组**（C8②，8 项→13 项有解释增强）；`core.ts:709 bombCandidates` 与存档联机本地版候选集等价（被动去重，ENG 已给逐行等价证据，QA 补 1 组断言即闭环） | **引擎纯函数** | **Vitest 可覆盖**（手写金色候选序列；`PAIR_SEQ` 组按 core 的 `min≤14` 步长 1 + 按 id 去重口径独立推演） | 否 |
| G4 | 提示循环 3 refs + key 失效重置、自由出牌最小单张（C9–C11） | **纯函数（`selection.ts`）+ hook 的 refs 绑定** | ENG 已把循环核心/最小单张抽为纯函数 → **Vitest 覆盖**；当前 `vitest.config.ts` 无 `jsdom`、未装 `@testing-library/react`，hook 的 refs+绑定部分仍需 Playwright 点击序列或引入 RTL，不可硬造「模拟 hook」的假测试 | 若走 RTL 需**新授权**（新依赖 + 配置改动） |
| G5 | `canPlay` 语义差异 / 按钮 `disabled` / `doPlay` 首行守卫 / 非法出牌抖动与保留选中（C14/C16） | **组件 / 浏览器** | Playwright 交互 spec（可用 DOM 注入选牌 + 观察按钮与文案）；或人工对局 + 截图（判 INCOMPLETE） | 需 dev server 常驻授权（本轮不启服务） |
| G6 | AI 思考延迟 520–899ms、`bombsUsedRef` 炸弹统计、`recordRef` 副作用（C7④⑤、M2B-1） | **组件 / 浏览器** | Playwright `page.clock`/计时 + 长时对局；`bombsUsedRef` 需暴露观测钩子或经学习档案间接断言 | 若需 `src/` 测试钩子属**新授权**（沿用 A10/A11 挂账） |
| G7 | 单机/联机**同局面 UI 级**一致性、双端状态快照逐字段 diff（A12） | **双端 harness** | 需联机房间 harness + 确定性牌堆注入（`gdNewGame` 第 6 参 `rng` 已支持）+ 组件暴露测试钩子 | **M3 前立项**，本轮以 C6 引擎层等价作前置护栏，不宣称闭环 |
| G8 | 四档 AI 两两对战胜率梯度、easy 会犯孩子可识别的错（GDD §⑧ 验收标准） | Playtest / 长时对局 | 结构化 Playtest 报告 + 长时 AI 观察 | 属 M2 收口 Playtest 签收挂账，非本轮门控项 |
| G9 | Playwright 连跑 3 轮 flaky 稳定性 | CI / 多轮实跑 | M2B 已 2 轮 EXIT=0，尚差 1 轮 | CI 前补，不并入本轮 |
| G10 | `vitest` coverage provider / 阈值（引擎层 80% 目标，**事实更新：已闭环**） | 配置 | `vitest.config.ts:21-36` 已配 `@vitest/coverage-v8` + 四维 80% 阈值，实测 94.26 / 94.02 / 93.24 / 94.26（见 `m2-closeout-gate-review.md` §4.3 C-5） | 原「属新授权，长期挂账」已闭环；分母仍限掼蛋引擎 5 文件 |

**配置约束（事实更新）**：`vitest.config.ts` 的 `include` 是 `tests/guandan/*.spec.ts`，`exclude` 为 `m1-layout.spec.ts` / `**/._*` / `**/node_modules/**` / `**/dist/**`；`playwright.config.ts` 已落地，`testMatch` 收 `**/e2e/*.spec.ts` 与 `**/guandan/m1-layout.spec.ts`，`retries: 0`、`workers: 1`。新增 Playwright spec 仍应放 `tests/e2e/`（若放 `tests/guandan/` 须同步更新两处配置），否则会被 Vitest 误收集并报 `You have two different versions of @playwright/test`。

---

## 4. 测试设计（只给设计，不写实现；供 ENG 完成后派发补测）

### 4.1 建议新增 spec 文件

| 文件 | 框架 | 覆盖 | 预计用例 | 优先级 |
|---|---|---|---|---|
| `tests/guandan/m2c-ai-decision-equivalence.spec.ts` | Vitest | C2–C7 | 12–16 | **P0** |
| `tests/guandan/m2c-selection-unification.spec.ts` | Vitest | C12–C15 | 10–14 | **P0** |
| `tests/guandan/m2c-hint-cycle.spec.ts` | Vitest（ENG 已把循环/最小单张/选牌逻辑抽到 `selection.ts` 纯函数） | C8（含 `PAIR_SEQ` 专项 golden + `bombCandidates` 等价）、C9–C11 的纯函数部分 | 8–10 | **P1** |
| `tests/e2e/m2c-interaction.spec.ts`（目录示意，**勿放 `tests/guandan/`**） | Playwright | C9–C11 点击序列、C16 交互矩阵、C7④⑤ | 6–10 | **P1**（需服务授权） |
| `tests/e2e/m2c-parity-harness.spec.ts` | Playwright + harness | A12 / G7 | — | **P2，M3 前** |

> 不新增「红线复测」spec：§2 四组红线由既有 40 条 + 41 条**原样复跑**取证即可，重复造用例只会稀释信号。

### 4.2 `m2c-ai-decision-equivalence.spec.ts` 用例分组与断言要点

| 组 | 断言要点 |
|---|---|
| 四档配置与分层 | `getAIConfig` 四档 `mistakeChance`/`thinkDelay`/权重与硬编码 golden 一致；同一局面下 easy 与 master 的 `reason`/`play` 出现可解释差异；`difficulty` 字段透传到结果链路 |
| 失误概率 | `Math.random` stub 0 / 0.99 四档交叉；自由出牌失误最小单张、跟牌失误让牌、`reason` 精确匹配；master 永不失误；失误牌仍合法 |
| `configOverride` 注入 | 不传 → 与原生档位逐字段一致；传 13 字段全覆盖 / 部分覆盖回落；覆盖不改 `mistakeChance`/`difficulty`/`thinkDelay`；构造「阈值翻转角色」的可判别局面 |
| 自适应难度映射 | `resolveAutoAiDifficulty(playerElo, streak)` 边界（600/1000/1500/2000 × streak 0/3/5），期望值按 `adjustedElo = ELO + streak*20` 独立推演 |
| 双端决策等价（C6） | ≥20 组 ctx 调两次，逐字段比较 `play.id` 序列 / `pass` / `reason`；含「单机注入 vs 联机原生」的有解释差异对照 |
| AI 动作合法性复验（C7） | 每个结果：`play ⊆ ctx.hand`（按 id）、无重复、`analyzePlay` 非 null、跟牌 `canBeat` 为真；`finished.includes(mySeat)` 早退分支 |

### 4.3 `m2c-selection-unification.spec.ts` 用例分组与断言要点

| 组 | 断言要点 |
|---|---|
| `deriveLastPlayInfo` | `null` → `null`；`{player,cards}` → `analyzePlay(cards,level)` 逐字段相等；`lastPlay` 不含 `info`；`Object.freeze` 入参不抛错、不被改写 |
| `evaluateSelection` 三态 | 空选 / 不成牌型 / 合法无上家 / 合法可压 / 合法压不过 → `selInfo`·`selBeats` 期望表逐项断言；`selBeats` 不受 `isMyTurn` 影响 |
| `selectionText` golden | 5 种文案逐字硬编码（含 ` · 压不过上家`、`${n} 张 · 不成牌型`、空串）；中文牌型映射不回退英文枚举 |
| `canPlay` 组装矩阵（C14/C15） | 6 组合 × `{单机: selInfo&&selBeats, 联机: selInfo&&selBeats&&isMyTurn}`；`canPass` 判定；两端 `selInfo`/`selBeats`/`selText` 逐字段相同 |

### 4.4 `m2c-hint-cycle.spec.ts` 用例分组与断言要点

| 组 | 断言要点 |
|---|---|
| `core.allBeats` 一致性（C8①） | ≥6 组 `(hand, prev, level)` 与**按 core 口径独立手写**的金色候选序列比对（数量 + 顺序 + 每组 id）；每个候选 `canBeat` 为真；顺序口径「同型升序 → 炸弹/同花顺/王炸」；`rg` 取证联机调用解析到 core 导出。**不得以存档联机本地副本输出为基线** |
| `PAIR_SEQ` 专项 golden（C8②） | **1 组**连对局面：锁定 `core.ts:742` 导出版 **13 项**候选（数量 + 顺序 + 每组 id 序列），按 `min≤14` 步长 1 + 按 id 去重独立推演；断言候选集无重复 `id` 组合、`canBeat` 全为真；登记旧副本 8 项 → 13 项、前缀不一致的**有解释增强**（旧副本步长 2 且无去重），不判回归 |
| `core.bombCandidates` 等价（被动去重闭环） | **1 组**：把存档 `GuandanOnlineGame.tsx` 本地 `bombCandidates` 的 26 条语句逐字等价实现作为 golden 期望（或手写候选集），与 `core.ts:709` 导出版比对候选集的 `cards.id` / `kind` / `n` / `key` 全字段与升序顺序（4 炸→5 炸→同花顺→王炸）；ENG 已提供逐行文本等价证据，本组把静态证据固化为可执行断言，补完即闭环 |
| 循环序列 | `(idx+1) % beats.length`；第 `beats.length` 次回到首项；空候选不改选中；循环中不重算候选（spy 计数） |
| key 失效 | key 变化重置 idx 与候选缓存；key 不变复用；**同 `lastPlayBy` 换牌面**必须失效；三态往返（有上家→自由→有上家） |
| 自由出牌最小单张 | 恰好 1 张、`cardVal` 全手牌最小、id 属于手牌；空手牌返回 `[]`；不触发 `allBeats`、不占循环 idx |

### 4.5 夹具策略（确定性 / 不复用被测函数输出）

1. **确定性 rng**：`aiDecide` 的失误判定用 `Math.random()` → 每用例 `vi.spyOn(Math, 'random').mockReturnValue(v)`，`afterEach(() => vi.restoreAllMocks())`；涉及思考延迟的组件级断言用 `vi.useFakeTimers()` 或 Playwright `page.clock`，**不得 `waitForTimeout(900)` 硬等**（flaky）。需要牌堆随机时沿用 `m2b-state-unification.spec.ts` 的 `rng=()=>0` 与 LCG(66) 两种夹具。
2. **期望值独立推演**：四档配置常量、6 处/5 种文案 golden、`allBeats` 候选序列、最小单张、`resolveAutoAiDifficulty` 的 ELO 边界，一律**硬编码或由独立 `cardVal`/排序/牌组推演**得出；禁止用 `getAIConfig()`、`allBeats()`、`aiDecide()` 自身输出生成期望值再自比。
3. **牌夹具**：`seq` 全局自增保证 `GCard.id` 唯一；`level=2 → levelRank=15`、`r=9` 普通牌、王牌带 `k` 字段；沿用既有 spec 的 `card()/sameRank()/baseState()/playInOrder()` 风格，避免引入新夹具方言。
4. **纯函数契约**：对 `deriveLastPlayInfo`/`evaluateSelection`/`selectionText` 用 `Object.freeze` 入参，断言不改 `hands`/`lastPlay`/`selectedCards`。
5. **flaky 隔离**：任何依赖真实时间、真实浏览器布局或网络房间的用例**不得混入 Vitest 引擎套件**；几何采样统一 `requestAnimationFrame` 后取 rect；随机 stub 必须 restore。

---

## 5. 质量门构成建议与「CONCERNS 不阻塞放行」边界

### 5.1 四层质量门（建议沿用 M2B 口径，本冲刺**应沿用**）

| 层 | 内容 | 命令 / 证据 | 本轮判定方式 |
|---|---|---|---|
| **L1 静态门** | 类型检查 + 构建 | `npm run lint`（`tsc --noEmit`）、`npm run build` | 0 error；`git diff` + `rg` 完成 C1/C8/C12/C15 静态取证 |
| **L2 引擎/单元门** | 既有 40 条 + §4 新增 Vitest 用例 + AI 规则一致性检查 | `npx vitest run`、专项 `--reporter=verbose` 单跑 | 全绿、0 failed suite；C7 一致性 100% |
| **L3 几何/交互门** | 9 视口 41/41 + C9–C11/C16 交互（若落地） | `npx playwright test ... --reporter=line` | 41/41 为**必需检查项**；交互 spec 视授权情况判 PASS / INCOMPLETE |
| **L4 烟雾 + 签收门** | `?popup=gd-ai` / `?popup=gd-online` 入口可达、完整一局不卡死、§2 四组红线复核、结构化 Playtest 报告、用户拍板留痕 | 长时对局 / 人工签收 / 证据评审（ADEQUATE / INCOMPLETE / MISSING） | 缺项登记挂账，可判 CONCERNS |

**理由**：三项归一同时触碰 AI 决策、React hook 状态机、两端选牌口径，风险面比 M2B 更宽（AI 出非法牌属 Blocker 级），更需要 L2 纯函数门 + L3 几何门双层兜底；L4 沿用 M2B 挂账口径即可，不必另立门。

### 5.2 CONCERNS 不阻塞放行的**精确边界**

允许判 CONCERNS 并放行，当且仅当：

- 无 Blocker / Critical 未闭环；
- L1、L2、L3 全绿（41/41 + 既有 40 条零回归 + 新增用例全绿）；
- §2 四组红线均有实测证据，6 处文案 golden 未变；
- 未闭环项**仅限**：C8② 的 `PAIR_SEQ` 专项 golden（属有解释的增强登记，缺则 C8 判 INCOMPLETE 而非 FAIL）、C9–C11 组件层 hook 证据、C16 交互矩阵、C7④⑤ 运行时延迟/炸弹统计、A12 双端 harness、Playtest 签收、flaky 第 3 轮、coverage 阈值；
- 每项挂账都有「责任人 + 排期（M2 收口 / M3 前）」并写入交付留痕。

**以下情形不得用 CONCERNS 放行，一律 FAIL / 阻断**：任一红线回归；C7 规则一致性失败；`canPlay` 的 `isMyTurn` 语义被静默改动而未拍板；提示循环顺序错乱或 key 失效不重置；新增用例靠放宽 `mistakeChance` 阈值、skip 用例、改 `src/` 迁就测试变绿（见 §6）；Playwright 9 视口任一失败。

**放行权限**：质量门为建议性门控，CONCERNS 可由用户决定放行；但**发布签字、对外宣称「M2 完成」、任何 `src/` 测试钩子新增**均须人工审批。

---

## 6. 「测试演进 ≠ 凑绿」原则与 M2B 实证引用

**允许演进**（须满足全部条件）：旧断言锁定的是已修 bug、历史实现细节或归一前的旧契约；有明确的修复/归一取证；改为断言**新契约的正确行为**且强度不降低；写明原因并由质量负责人评审；保留修复前后对照说明。先例：`m2a-delivery-report.md` §1.2 把「锁定不可达现状」的断言改为修复后行为，标注「测试演进，非凑绿」；`m2-acceptance-checklist.md` §8 把该原则固化为条款。

**禁止凑绿**：为让红变绿而放宽阈值、删/跳过用例、改产品代码去迁就测试、把失败笼统归因于环境却无法复现、用被测函数自己的输出当期望值。flaky 测试必须隔离，不得污染 CI 信号。

**M2B 实证**（`m2-acceptance-checklist.md` §8、`m2b-delivery-report.md` §1.2/§4）：新增 22 用例首跑 `2 failed | 38 passed (40)`，两条失败均为**夹具假设错误**（`hand(2)` 每人 2 张却按 1 张推演）：①「状态快照轨迹」误断言整条轨迹 `finished` 恒为空 → 真实语义是第 5 手出掉最后一张时**同一步登记头游**且 `current` 仍推进，改为分段断言、强度更高；②「最后活人仍持牌不提前结束」只出 1 张就期望 `over` → 真实语义是连出两手才结算，改为逐步断言。归因经一次性 `/tmp` 独立探测确认，**未改任何 `src/`、未改现有 4 个 spec 断言、未放宽阈值、未 skip**，修正后 40/40。属「夹具校正」，不属凑绿。

**本轮 M2C 的具体防凑绿条款**：

1. 归一后若「四档分层」用例红，**不得**把 `mistakeChance` 期望值改成实测值、不得删掉 easy/master 差异断言；应归因于 `difficulty` 是否真的注入 `aiDecide`。
2. 若「双端决策等价」用例红，**不得**用 `aiDecide(ctxA)` 的输出去断言 `aiDecide(ctxB)`；须用独立手写期望并定位 ctx 组装或 rng 差异。
3. 若「提示循环」用例红，**不得**把期望循环顺序改成 hook 的实际输出；须回查 `core.ts:742 allBeats` 的 **core 口径 golden**（`min≤14` 步长 1 + 按 id 去重），**不得**退回用存档联机本地副本顺序（`PAIR_SEQ` 步长 2 且无去重）来「对齐」红用例。`PAIR_SEQ` 的 8→13 项差异已登记为有解释的增强，用旧基线迁就测试属凑绿；反之把 13 项 golden 改成实测 8 项同样属放宽阈值。
4. 若「文案 golden」红，**不得**直接改 golden 了事；6 处结算文案已由用户拍板，变更须重新走拍板。
5. 新用例若因真实时间/浏览器布局随机失败，应**隔离为独立 Playwright 套件并重跑确认**，不得用 `retries` 或 `test.skip` 掩盖；M2B 的 41 视口断言以 rAF 后采样为准，本轮沿用。

---

## 7. 只读实跑基线取证（本轮）

| 验证项 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| Vitest 全量 | `npx vitest run` | **0** | **4 文件 / 40 passed (40)**，0 failed suite，2.71s（Vitest v2.1.9）；`room-a-strike 5` + `room-finished 4` + `m2b-state-unification 22` + `core-smoke 9` |
| 类型检查 | `npm run lint`（`tsc --noEmit`） | **0** | 零错误 |
| 仓库状态 | `git status --short` / `git log -1 --oneline` | 0 | 工作区干净；`7d0b631 (HEAD -> main, origin/main) Merge pull request #12 ...` |
| 瞬态产物检查 | `ls -1 vitest.config.ts.timestamp-*.mjs`、`ls -1 docs/restructure/qa/vitest.config.ts.timestamp-*.mjs` | — | **均无**（本轮实跑未产生，也未见历史遗留；`m2-acceptance-checklist.md` §11 曾登记过一处，当前已不在） |
| 断言密度统计 | `grep -cE 'expect\('` 逐文件 | — | core-smoke 17 / room-a-strike 22 / room-finished 18 / m2b 174 / m1-layout 28（模板） |

**基线本身无失败，无需修复。** 本轮未跑 `npx playwright test`（需 dev server 常驻，超出「不启动长期占用端口的服务」边界），41/41 沿用 `m2-acceptance-checklist.md` §9 与 `m2b-delivery-report.md` §2 的既有取证；`npm run build` 亦未重复执行。

> 环境：`export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`（node v22.23.4）；所有 Bash 命令均先设置该 PATH。

---

## 8. 待主理人 / 用户拍板事项与风险提示

> **ENG 实装进展（主理人中转，QA 未复跑，不作为通过结论）**：`configOverride` 已锁定 `difficulty`/`mistakeChance`/`thinkDelay`；循环/最小单张/选牌逻辑已抽到 `src/engine/guandan/selection.ts` 纯函数（hook 只做 refs+绑定）；单机 `canPlay` 不含 `isMyTurn`、联机显式 `&& isMyTurn` 保持原样；未新增 Playwright spec。ENG 自检 800 个 AI 局面合法性 0 失败、`configOverride` 锁定与循环/key 边缘全通过，四层正式验证在跑。以下拍板项按此进展更新；**口径修正依据**：联机本地 `allBeats` 与 `core` 并非完全相同（见 C8②），`bombCandidates` 为被动去重（见 §1.2 观察项）。

1. **新增 Playwright spec 的目录约束**（§3.2 末尾）：`vitest.config.ts` 的 `include` 会误收集 `tests/guandan/` 下任何新 Playwright spec；建议放 `tests/e2e/` 或另开目录。若必须放同目录，需授权修改 `vitest.config.ts` 的 `exclude`（本轮不改）。
2. **纯函数抽取已落地**：ENG 已把循环核心、最小单张判定、`deriveLastPlayInfo`/`evaluateSelection`/`selectionText` 放进 `src/engine/guandan/selection.ts`，C9–C11、C12–C15 可按 §4 的 Vitest 纯函数路径补测，L2 门不再依赖降级到 Playwright/人工；hook 的 refs+绑定部分仍留组件层。
3. **`isMyTurn` 口径**：ENG 已按「不回归」实装（单机不含、联机显式 `&& isMyTurn`），无需本轮拍板；未来若要修 BUG-GD-CRIT-005 让单机也含 `isMyTurn`，仍须显式登记并用户拍板，属《QA 方案》§7 第 4 项决策的延后闭环。
4. **`configOverride` 的字段边界**：ENG 已锁定 `difficulty`/`mistakeChance`/`thinkDelay` 不被覆盖（C4③），仍须在补测中以断言固化，避免学习档案把四档难度冲刷掉。
5. **A12 / G7 双端 harness**：沿用 M2B 挂账，M3 前立项；本轮以 C6 引擎层等价作前置护栏。
6. **M2 收口 Playtest**：结构化 Playtest 报告（新玩家体验 / 中盘系统 / 难度曲线）由 QA 出模板，主理人安排人工签收；四档 AI 胜率梯度属该项，不并入本轮门控。
7. **vitest 瞬态产物**：本轮检查未见 `vitest.config.ts.timestamp-*.mjs`；若后续实跑出现于 `docs/restructure/qa/` 或仓库根，仅需提示主理人在 commit 前排除/清理，QA 不自行删除。
8. **本清单判定列全部「待验」**：ENG-GD-M2C 落地后须按 §0 逐条实跑填写，并出一份「质量门判定 + 红线复核」简报，不得直接沿用本清单的阈值文字当作通过结论。
9. **C8 口径修正与两项登记（本轮更新）**：`allBeats` golden 一律以 `core.ts:742` 实现为准（§1.2 C8① / §3.2 G3 / §4.4）；`PAIR_SEQ` 8→13 项作为**有解释的增强**登记于 §1.2 C8②、§2 末尾「有解释差异登记」、§3.2 G3、§4.4「PAIR_SEQ 专项 golden」，须补 1 组专项 golden，未补判 INCOMPLETE 而非 FAIL；`bombCandidates` 被动去重登记于 §1.2 观察项、§3.2 G3、§4.4「core.bombCandidates 等价」，ENG 已给 26 条语句逐行等价证据，QA 补 1 组断言即可闭环，原「M3 遗留/不静默扩范围」提示作废。

---

*严守真 · 游戏开发工作室质量负责人 · 质量门为建议性门控，放行由用户决定。本文件为新增未跟踪文档，未执行任何 git 写操作。*
