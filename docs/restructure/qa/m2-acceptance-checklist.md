# M2「状态机归一」逐项可测验收清单（QA-GD-M2B）

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M2B（严守真 / quality-lead） |
| 日期 | 2026-12-19 |
| 适用改动 | ENG-GD-M2B：`src/modules/GuandanGame.tsx` 单文件 +64/-262（1782→1584 行），删除 150 行内联 `commitTurn`，单机改用 `room.ts` 唯一回合引擎 |
| 基线 | `main = 7da32a6`（= origin/main）；`room.ts` / styles / 既有 4 个 spec / docs 零改动 |
| 输入 | `guandan-qa-plan.md`（存档分支 §3.4 / §4 / §5 / §7）、`docs/restructure/README.md` §4/§7、`m1-acceptance-checklist.md`、`m2a-delivery-report.md`、`git diff` 全文、`room.ts:1-303` |
| 强度 | Full；质量门为**建议性门控（advisory）**，最终放行由用户拍板 |
| 范围约束 | QA 不碰 `src/` 产品代码、不改现有 4 个 spec 的任何断言、不 commit |

## 0. 判定口径

沿用《QA 方案》§4.1，并按 M2 归一场景细化：

| 判定 | 阈值 |
|---|---|
| **PASS** | ① `npx vitest run` 全绿（含本轮新增用例）、0 failed suite；② `npx playwright test tests/guandan/m1-layout.spec.ts` **41/41**；③ `npm run lint` / `npm run build` 0 error；④ §2 不回归红线全部有实测证据；⑤ §1 中 A1-A9（引擎可自动化项）全部 PASS；⑥ 无 Blocker/Critical 未闭环；⑦ 用户已对 §7 两项差异拍板并留痕。 |
| **CONCERNS** | 无 Blocker；①-⑤ 全绿，但 §1 的 A10-A12（组件层 / 长时对局 / 状态快照比对）缺实测证据，或 §7 文案差异 / 结算态观感待用户拍板，或存在 ≥1 Critical 未闭环。**可继续开发，但不得对外宣称「M2 归一完成」。** |
| **FAIL** | 任一 Blocker；或 vitest / Playwright 任一失败（除已定位的配置/夹具问题并修复后重跑全绿）；或 lint/build 失败；或 §2 任一红线回归；或双下→进贡、头游后接风、打 A 退回 2 任一关键路径卡死。 |

**取证规则**：静态代码证据不得单独作为通过依据；每条验收标准必须落到「命令 + 退出码 + 通过数」或「可复现的手工/浏览器步骤」。几何断言以 `requestAnimationFrame` 后采样为准（《QA 方案》§5 flaky 控制）。

---

## 1. M2 归一逐项可测验收标准（A1-A12）

| 编号 | 验收项 | 验收方法与通过阈值 | 层 | 自动化落点 | 判定 |
|---|---|---|---|---|---|
| **A1** | 唯一状态类型 | 单机 `type GameState = GDGameState`，无独立 `interface GameState`；状态字段与联机/服务端同构、可序列化（`lastPlay` 不含 `info`） | 静态 + 引擎 | `git diff` 取证；新增 spec「lastPlay 只存 cards」断言 `Object.keys(lastPlay)=['cards','player']`、状态无 `info`，`analyzePlay(cards, level)` 派生等价 | **PASS** |
| **A2** | 唯一回合引擎 | `gdApplyTurn` 为唯一回合推进/接风/结算入口；3 个调用点（手动出牌 / 过牌 / AI 回合）全部走 `dispatchTurn`；`dispatchTurn` 仅保留 `recordRef` 牌局记录副作用 | 静态 | `git diff` 全文 + `grep commitTurn` 无残留；`dispatchTurn` 的依赖与 `setGame(prev => gdApplyTurn(...))` 函数式写法可复核 | **PASS（静态）**；组件层运行时见 A10 |
| **A3** | `current` / `turnStart` 推进 | 出牌分支 `current=nextSeat, turnStart=nextSeat`；`validateGDState` 修正后 `turnStart=current`；接风/普通过牌分支只回写 `current`（**已知语义：不回写 turnStart**）；`turnStart` 全仓无读取点，仅写入 → 无功能影响 | 引擎 | 新增 spec「状态快照轨迹」逐手断言 6 个快照；「nextAliveSeat 头游后跳座」 | **PASS** |
| **A4** | `finished` 登记与头游跳座 | 出完最后一张的手牌同一步写回 `finished`；`current` 跳过已出完座位；duo/四人出完才进结算块 | 引擎 | 既有 `room-finished.spec.ts` + 新增 spec「finished 立即写回」「轨迹第 5 手同一步登记头游」 | **PASS** |
| **A5** | `lastPlayBy` / `gd-latest` | 出牌分支 = player；接风分支 = freer；**结算分支 = -1**（归一差异）→ 结算遮罩下 `gd-latest` 高亮消失 | 引擎 + 视觉 | 新增 spec「结算态显示层语义」断言 `roundPlays` 匹配 `roundId` 仍有可见条目、但无任何条目满足 `isLatest` 条件；观感见 §7 | **PASS（引擎）/ 待视觉复核** |
| **A6** | `roundEnded` / `roundId` / `roundPlays` | 一圈全过 → `roundEnded=true`、`roundId+1`、`roundPlays=[]`、`lastPlay=null`；下一手出牌 → `roundPlays` 仅含该手且 `roundId` 匹配、`roundEnded=false`；**结算分支保留 `roundPlays`**（旧 `commitTurn` 清空） | 引擎 | 新增 spec「普通一圈全过」「roundEnded 后下一手」「最后一手进入结算块」 | **PASS** |
| **A7** | 接风（头游后不卡死） | 最后出牌者未出完 → 本人自由出牌；已出完 → 对家 `lastPlayBy^2` 接风；对家也出完 → `nextAliveSeat` 兜底；pass 阈值 `max(1, 活人-最后出牌者数)`，头游后不等满 3 pass | 引擎 | 新增 spec 3 条（普通 / 头游对家 / 对家也出完兜底），逐条断言 `current`、`lastPlayBy`、`roundId`、`roundPass` | **PASS（引擎）/ 长时对局见 A11** |
| **A8** | 进贡 / 还贡 / 抗贡 / 名次 | **2026-12-24 按标准掼蛋修订 + 进贡/还贡确认门控**：每局结算均产出 `tributePlan`——末游→头游；双下时另加三游→二游。`gdNewGame` 进贡最大非变牌（红桃级牌除外），受贡方还最小 ≤10 非变牌（全手牌 >10 时兜底还最小非变牌）；抗贡仅看进贡方**合计**两张大王（单贡一人、双下两家合计）；先手：抗贡→头游，单贡→末游，双贡→进贡牌大者（同点→向头游进贡者）；`names[s] \|\| SEAT_NAMES[s]` 回退；四家各 27 张、108 张 id 不丢不重。新一局开局返回结构化 `tributeInfo`（交换牌/抗贡方/先手），单机弹「进贡 / 还贡环节」确认弹层、`tributeGate` 未确认前禁止本人出牌与 AI 调度；联机（P2P 房主 / 服务端权威）全员 `TRIBUTE_ACK` 确认前拒绝出牌且不启动回合/AI/超时计时，全员确认后清除状态标记再放行 | 引擎 + E2E | `m2b-state-unification.spec.ts`（双下/单贡/抗贡/先手/文案/40 种子守恒/预告文案/`tributeInfo` 明细与清空/`gdCardText`/`gdTributeKey`）+ `tests/e2e/m3-tribute-flow.spec.ts`（结算预览→开始下一局→进贡确认弹层阻塞→确认后出牌/提示条）；服务端门控另经真实 WS 房间全流程脚本验证（未确认出牌被拒、全员确认后清除标记并放行） | **PASS** |
| **A9** | 打 A / `aStrikes` / 连 3 把退回 2 | `keepStrikes` 经 `gdNewGame` 贯通多局；未过 A → `aStrikes+1`、第 3 把 `level=2` 且归零；双上过 A → `winnerTeam=0`、`aStrikes=0`；升超 A 停在 14 | 引擎 | 既有 `room-a-strike.spec.ts` / `room-finished.spec.ts` + 新增 spec「三把链」「双上清零」「文案 golden」 | **PASS** |
| **A10** | 组件层 `dispatchTurn` 语义 | `recordRef` 出牌/过牌副作用只记一次且 `countAfter` 正确；`setGame` 函数式更新不丢步；`lastPlayInfo` 4 个消费点（hint / applyHint / selBeats / AI effect）读到同一派生值；`canPlay` 与「轮到你」一致 | 组件 / 浏览器 | **本轮未自动化**：无 RTL/React 测试运行时；给出 §5.2 可执行 Playwright 方案，不硬造不可靠 Vitest 测试 | **MISSING（不阻塞，见 §6）** |
| **A11** | AI 回调节奏 / 完整一局 | `dispatchTurn = useCallback(..., [game])`、AI effect `[game, dispatchTurn, lastPlayInfo]`、超时仍 `520 + rand(380)` ms；**完整一局直至结算弹层**不卡死（重点：头游后跳座、接风、双下结算、下一局） | 浏览器 | **本轮未自动化**：程基岩自验做了 390×844 6 次真人出牌/过牌 + AI 回合 + 8s 纯 AI 观察（控制台 0 error / 0 pageerror、`--gd-actions-h` 43px），属一次性 /tmp 脚本已删；给出 §5.1 可执行长时方案 | **INCOMPLETE（不阻塞，见 §6）** |
| **A12** | 单机/联机同一步骤状态快照比对 | 规划文档 §7 缓解项、`guandan-qa-plan.md` §5 M2 验收口径提及；应对同一串 `(player, play)` 步骤在 `GuandanGame` 与 `GuandanOnlineGame` 上做状态快照逐字段 diff | 双端 harness | **本轮未自动化**：无联机房间 harness / 确定性牌堆注入；已用引擎层「状态快照轨迹」部分替代（因为两端现共用同一 `gdApplyTurn`），但严格意义的双端比对仍缺 | **MISSING（不阻塞，M3 前补齐）** |

### 1.1 归一带来的 6 处文案差异（A9 附，进入 `resultText` → 牌局记录 / 复盘 / 结算面板）

| # | 旧 `commitTurn` | 新 `gdApplyTurn` | 触发分支 |
|---|---|---|---|
| 1 | `对方双下，升 3 级` | `对手方双下，升 3 级` | 对手方 duo |
| 2 | `对方升 2 级` | `对手方升 2 级` | 对手方二游 |
| 3 | `对方升 1 级` | `对手方升 1 级` | 对手方三游 |
| 4 | `🏆 双上打过 A！我方获胜！` | `🏆 双上打过 A！头游方获胜！` | 打 A 双上 |
| 5 | `对方双上打过 A，我方退回 2 重新打` | `对手方双上打过 A，退回 2 重新打` | 打 A 对手双上 |
| 6 | `对方打到 A，我方须双上才赢` | `对手方打到 A，须双上才能赢` | 升到 A |

**未变**：`双下！升 3 级`、`升 2 级`、`升 1 级`、`🚀 打到 A！下一局双上即获胜！`、`打 A 未过（第 N 把，连 3 把不过退回 2）`、`连续 3 把未过 A，退回 2 重新打`。
新增 spec「文案归一 golden」把 6 处新措辞 + 2 处不变项固化为**基线锁定**（供用户拍板，非「正确性通过」的结论）。

---

## 2. 必须守住的不回归红线

### 2.1 M1 七项体验修复（任一回归即 FAIL）

| # | 红线 | 护栏 | 实测 |
|---|---|---|---|
| M1-1 | P0 南出牌区 100% 遮挡（含 `--gd-actions-h` / `--gd-hand-h` 由 JS ResizeObserver 实测写回，非 CSS 兜底） | `m1-layout.spec.ts` 9 视口 × 2 断言（重叠 ≤1px、中心不命中 `.gd-hand`、变量与实测高度差 ≤2px） | 41/41（见 §9） |
| M1-2 | P1-1 ≤640px 左右席位名 0 宽 | 4 档窄视口 `width > 0` 且文本非空 | 同上 |
| M1-3 | P1-2 张数环折行 | 9 视口 `height < 24px` 且 `getClientRects().length === 1` | 同上 |
| M1-4 | P2-1 打 A 胜利语义（回落不庆祝） | `room-a-strike.spec.ts` 引擎 `winnerTeam`、`room-finished.spec.ts`；组件 `levelBeforeRef !== 14` 守卫**仍无自动化** | 引擎层全绿；组件守卫为 M1 遗留缺口 |
| M1-5 | P2-2 复盘条目英文枚举上屏 | `GuandanResultPanel.tsx:100 GD_TYPE_LABEL` 中文映射 | 人工/组件项，M1 遗留缺口 |
| M1-6 | P2-3 320×568 操作区按钮换行 / 右侧席位贴边 | 按钮高度极差 ≤6px、单行、`.gd-seat-right` 右边界 ≤320px | 同上 41/41 |
| M1-7 | P2-5 低端机 / 无障碍降级（`aria-live="polite"` 轮次提示等） | 9 视口 `.gd-turn-hint[aria-live=polite]` + 文本非空 | 同上 41/41；reduce 动效/振动去重仍为人工项 |

> M2B 改动集中在 `GuandanGame.tsx` 的状态逻辑，未触碰 `guandan-stage.css`；9 视口几何回归是「UI 未受损」的独立护栏，本轮必须全绿。

### 2.2 M2a 两处引擎修复（归一后单机也走这条路径）

| # | 红线 | 位置 | 本轮复测落点 |
|---|---|---|---|
| M2a-1 | `validateGDState` 收紧「只剩 1 活人且已登记 ≥3 人出完」的提前结束：仅最后活人**也已无牌**才结束，否则让其出完最后一手进结算块 | `room.ts:91` | 新增 spec「最后活人仍持牌时不得提前结束」：2 张牌连出两手，第 1 手后仍 `playing`，第 2 手才 `over` 并产出 `升 2 级`；既有 `room-finished.spec.ts`「连 3 把退回 2 可达」 |
| M2a-2 | 非结算分支写回局部 `finished`，玩家出完牌即时自洽、不依赖下一帧 `validateGDState` 补登记 | `room.ts:189` | 新增 spec「finished 立即写回」+「轨迹同一步登记头游」；既有 `room-finished.spec.ts` 同名用例 |

**红线守则**：`room.ts` 本轮零改动；若未来 M2 剩余项触碰引擎，必须先跑本节 2 条 + 18 条既有用例，全绿再动。

---

## 3. 状态机语义等价性检查点（旧 `commitTurn` vs 新 `gdApplyTurn`）

以 `git diff` 全文与 `room.ts:102-216` 逐分支比对。**「等价」= 规则语义一致；下表「差异」列是归一的必然结果，需单独评审，不算回归。**

| 检查点 | 旧内联 `commitTurn` | 新 `gdApplyTurn` | 判定 |
|---|---|---|---|
| 入口校验 | 内联 4 步（空手补登记 / finished 清理 / current 推进 / `phase!=='playing'` return） | `validateGDState(prev)`；**新增**「最终活人仍持牌不提前结束」的 M2a 收紧 | 规则等价 + 修复收益 |
| `current` / `turnStart` | 出牌后两者同为 `nextSeat`；过牌/接风只回写 `current` | 同（`:191` / `:215` / `:212`） | 等价 |
| `finished` 登记 | 出牌分支写回；结算分支写回 | 同（`:189` / `:182`），且享 M2a 即时写回 | 等价 |
| `lastPlay` | `{player, cards, info}`，`info=analyzePlay(play, level)!` | `{player, cards}`，`info` 由 `lastPlayInfo = useMemo(analyzePlay(lastPlay.cards, level))` 派生 | **差异（设计目标）**：4 个消费点统一读派生值；引擎层 spec 断言无 `info`、派生等价 |
| `lastPlayBy` | 出牌 = player；接风 = freer；**结算分支未设置**（保留 `st.lastPlayBy`，且 `lastPlay` 仍为最后一手） | 出牌 = player；接风 = freer；**结算 = -1**，`lastPlay=null` | **差异（风险 4 根因之一）**：`gd-latest` 高亮在结算态消失 |
| `roundEnded` / `roundId` | 一圈全过 → `true` / `+1`；下一手出牌重置 `roundPlays` 为单条、`roundEnded=false` | 同（`:112-116`、`:212`） | 等价 |
| `roundPlays`（结算） | 结算分支清空 `[]` | **保留** `roundPlays`（`:181` 展开后 `roundPass:[]` 但不覆盖 `roundPlays`） | **差异（风险 4 根因之二）**：最后一手牌留在出牌区 |
| 接风 `freer` | 最后出牌者已出完 → 对家 `^2`；对家也出完 → `nextAlive`；双重保险 | 同（`:202-211`），`nextAlive` 换成 `nextAliveSeat`（实现逐行同构） | 等价 |
| pass 阈值 | `max(1, 活人 - lastPlayBy 数)`，头游后不等满 3 pass | 同（`:198-199`） | 等价 |
| 双下 / 名次 / 进贡计划 | duo 判定 `(finished[0]^2)===finished[1]`，按剩余手牌数推定 3/4 游，`tributePlan` 同结构 | 同（`:128-149`），`myTeamWon` 用 `teamOf(order[0])===0` 替代 `order[0]===0\|\|2` | 等价（teamOf 同义） |
| 结算文案 | 单机自算 6 处「对方/我方」措辞 | 联机口径 6 处「对手方/头游方」 | **差异（风险 3）**，见 §1.1 / §7 |
| `startNew` 发牌 / 进贡 | 内联 `shuffle(buildDeck())` + 60 行进贡逻辑，名字用 `NAMES[t.from]` | `gdNewGame(lv, NAMES, first, keepStrikes, tributePlan)`；名字用 `names[t.from] \|\| SEAT_NAMES[t.from]` | 等价（传 `NAMES` 后逐字一致），新增 spec 5 条覆盖 |
| 抗贡后先手 | `antiSeat !== undefined ? tributePlan[0].to : first` | `gdNewGame` 内部 `firstSeat2` 同式 | 等价，新增 spec 断言 |
| AI 回调节奏 | `commitTurn` deps `[]`，AI effect `[game, commitTurn]`，超时 520~900ms | `dispatchTurn` deps `[game]`，AI effect `[game, dispatchTurn, lastPlayInfo]`，超时不变 | **非等价（结构）**：`dispatchTurn` 每次 `game` 变更即重建 → AI effect 重跑并 `clearTimeout` 后重新调度；节奏未变但需 A11 长时对局确认无抖动/死锁 |

**已知无害语义**：`turnStart` 在接风/普通过牌分支不回写（新旧一致），全仓仅写入无读取点（`grep -rn turnStart src/` 全部为赋值），不影响轮次判断。
**低风险残留**：`dispatchTurn` 用闭包 `const st = game` 计算 `recordRef`，而 `setGame` 是函数式更新；若同一 render 内发生两次 dispatch（当前仅手动点击 + 单个 AI 定时器，不会并发），记录可能取到旧快照。属理论风险，A10 组件层验证时一并核对。

---

## 4. 现有回归资产盘点与覆盖缺口

### 4.1 资产盘点（本轮结束后）

| 文件 | 框架 | 用例数 | 覆盖 |
|---|---|---|---|
| `tests/guandan/core-smoke.spec.ts` | Vitest | 9 | `analyzePlay` 牌型 / `canBeat` 比牌基础烟测 |
| `tests/guandan/room-a-strike.spec.ts` | Vitest | 5 | `teamOf`、打 A 分支（M2a 演进后断言） |
| `tests/guandan/room-finished.spec.ts` | Vitest | 4 | M2a「finished 写回」「分支可达」「核心结算不受损」 |
| **`tests/guandan/m2b-state-unification.spec.ts`（新增）** | **Vitest** | **22** | **本轮 A1/A3-A9 全部引擎检查点 + M2a 红线复测，详见 §4.2** |
| `tests/guandan/m1-layout.spec.ts` | Playwright | 41 | 9 视口 × P0/P1-1/P1-2/P2-3/P2-5 几何与 DOM 回归（M1 七项红线的自动护栏） |
| `vitest.config.ts` | 配置 | — | `include: tests/guandan/*.spec.ts`，排除 `m1-layout.spec.ts` / `**/._*` / node_modules / dist |

**合计 Vitest 40 / Playwright 41。** 本轮新增 1 文件 22 用例，未改既有 4 个 spec、未改任何断言。

### 4.2 新增 22 用例分组

| 组 | 用例数 | 对应验收项 |
|---|---|---|
| `gdNewGame` 开局契约 | 2 | A1/A8/A9（27×4、108 id、firstSeat、keepStrikes、handCounts） |
| 双下 → 下一局进贡/还贡/抗贡 | 5 | A8（duo plan、正常两路含牌张精确转移、红桃级牌抗贡、两张大王抗贡+正常共存、names 回退） |
| `gdApplyTurn` 接风与轮次 | 6 | A3/A5/A6/A7（普通接风、头游对家接风、兜底、roundEnded 复位、6 点状态快照轨迹、`lastPlay` 无 info 派生等价） |
| 最后一手 / 结算块 / 文案 / 打 A | 5 | A5/A6/A9 + 风险 3/4 引擎侧语义（结算块字段、显示层条件、6 处文案 golden、三把链、双上清零） |
| M2a 红线复测 | 4 | §2.2（提前结束收紧、current 修正、finished 写回、nextAliveSeat 跳座） |

夹具均为确定性：`rng=()=>0` 与 LCG(66)，进贡期望值由独立 `buildDeck/shuffle` 推演得出，不复用被测函数结果；`seq` 保证 `GCard.id` 全局唯一。

### 4.3 覆盖缺口（如实登记，不粉饰）

| 缺口 | 影响 | 建议落点 |
|---|---|---|
| 组件层 `dispatchTurn` 时序 / `recordRef` 副作用 / `lastPlayInfo` 4 消费点 | A10 MISSING；单机组件层行为无自动化护栏 | §5.2 Playwright 方案，或 M3 前引入 RTL |
| 完整一局直至结算弹层、头游后跳座+接风长时观察 | A11 INCOMPLETE；程基岩一次性 /tmp 脚本已删，证据不可复现 | §5.1 长时自动化 |
| 单机/联机同一步骤状态快照比对 | A12 MISSING（规划 §5 M2 验收口径 / README §7 缓解项） | 需联机房间 harness + 确定性牌堆注入；因两端现共用 `gdApplyTurn`，风险已大幅下降，建议 M3 前补 |
| 结算态观感截图（风险 4） | 视觉层无自动比对 | §5.3 截图步骤 |
| 文案差异 6 处的产品决策 | 用户未拍板，golden 用例是基线锁定不是「认可」 | §7 |
| Playtest 签收（新玩家体验 / 中盘系统 / 难度曲线） | M2a 报告 §4 遗留 | M2 收口时补一次结构化 Playtest 报告 |
| Playwright 多轮 flaky 稳定性（连跑 3 轮） | M2a 报告 §4 遗留 | 本轮**两轮独立运行均 EXIT=0**（一轮完整 41 passed 输出，另一轮仅退出码留痕）；建议 CI 前补第 3 轮确认无抖动 |
| `vitest` coverage provider / 阈值（**事实更新，G10 已闭环**） | 原为「未配 coverage provider / 阈值」；现 `vitest.config.ts:21-36` 已配 `@vitest/coverage-v8` 与四维 80% 阈值，实测 94.26 / 94.02 / 93.24 / 94.26（分母为掼蛋引擎 5 文件，见 `m2-closeout-gate-review.md` §4.3 C-5） | 历史缺口已闭环；全仓其它模块不在该分母内 |
| 三端矩阵（Electron / iPad 真机 / WebKit）、`desktop:smoke`、弱网/微信内核 | 《QA 方案》§3.3/§4.3 未闭环 | 长期挂「待验证」，不并入 M2B |

---

## 5. 组件层可执行验证方案（本轮不硬造测试的理由与做法）

Vitest 环境无 DOM / React 运行时（`vitest.config.ts` 未配 `jsdom`，也未装 `@testing-library/react`）；`dispatchTurn` 是 `useCallback` 闭包 + `setGame` 函数式更新 + `recordRef` 副作用，强行用引擎单测「模拟组件语义」只会造出不可靠测试。**故 A10-A12 给出可执行的 Playwright 方案，交后续任务落地。**

### 5.1 A11：完整一局长时自动化（头游后跳座 / 接风 / 结算弹层）

```
前置：dev server 127.0.0.1:3000 常驻（本轮已就绪，勿另起）
脚本：tests/guandan/m2b-full-game.spec.ts（Playwright，独立文件，不进 vitest include）
步骤：
  1. page.goto('/?popup=gd-ai')；监听 pageerror / console error（累计计数须为 0）
  2. 循环最多 400 步、总超时 10min：
     - 若 .gd-overlay 可见 → 记录结算文案并退出循环（PASS）
     - 若「出牌」按钮可点（.gd-actions .gd-btn 且非 disabled）→ 点击；否则若「过牌」可点 → 点击
     - 否则 waitForTimeout(1000) 等待 AI 回合（超时 520~900ms）
     - 每步断言 .gd3-stage.gd-table 存在、无 pageerror
  3. 断言：出现 .gd-overlay 与 GuandanResultPanel；.gd-play-south 与 .gd-hand 重叠 ≤1px（M1 红线）
  4. 断言：过程中 .gd-turn-hint 文本有变化（current 在推进，未卡死）
重点观察：头游出现后 current 跳座、一圈全过接风、双下结算、点击「开始下一局」后的进贡栏 .gd-gong-bar
```

### 5.2 A10：`dispatchTurn` / `recordRef` 语义

```
在 5.1 的循环内追加：
  - 每次真人出牌/过牌后读 localStorage 中 GDMatchRecord.moves（本局结束写入）
    断言 move 数与真人操作数+AI 回合数一致、无重复 round/player 组合、
    action 为 'play' 时 type/cards/countAfter 非空且与屏幕出牌区一致
  - 断言「轮到你」提示与「出牌」按钮可用性同步（canPlay 一致性）
  - 断言 --gd-actions-h 在整个长局中恒为稳定值（程基岩自验 43px）
```

### 5.3 风险 4 观感截图

```
在 5.1 出现 .gd-overlay 的瞬间 page.screenshot({ path: 'docs/restructure/qa/evidence/m2b-settlement.png' })
人工核对：结算遮罩下最后一手牌是否仍留在出牌区、gd-latest 高亮消失是否影响可读性
```

### 5.4 A12：双端状态快照比对（M3 前）

```
需联机 harness：?popup=gd-online 双 page + 固定房间码，注入同一确定性牌堆
（gdNewGame 第 6 参 rng 已支持；组件需暴露测试钩子，属 src/ 改动，须用户授权）
对同一串 (player, play) 导出 game 状态的可序列化快照，逐字段 diff：
  current/turnStart/finished/lastPlay/lastPlayBy/roundPass/roundPlays/roundEnded/roundId/
  phase/winnerTeam/resultText/aStrikes/tributePlan/gongMessage
```

---

## 6. 当前质量门判定

**判定：CONCERNS（建议性门控，非阻塞放行）**

- ✅ `npx vitest run`：**4 文件 / 40 测试全绿**（含新增 22 用例），0 failed suite
- ✅ `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line`：**41/41**（见 §9）
- ✅ `npm run lint` / `npm run build`：由主理人独立复核 0 error（本轮 QA 复跑 lint 见 §9）
- ✅ §1 中 A1-A9 引擎可自动化项全部 PASS；§2 的 M1 七项红线（41/41 护栏）与 M2a 两处红线（专项复测）均有证据
- ⚠️ A10/A11/A12 缺自动化实测（组件层 dispatch、长时完整一局、双端快照比对）
- ⚠️ 风险 3（6 处文案差异）待用户拍板；风险 4（结算态观感）待截图确认
- ⚠️ Playwright 两轮独立运行均 EXIT=0（一轮有完整 `41 passed` 输出，另一轮仅退出码留痕），M2a 要求的 3 轮连跑尚差 1 轮

**阻塞项：无 Blocker / Critical。** 引擎与几何层已达 PASS 条件；判 CONCERNS 的唯一起因是「组件层/长时对局证据 + 两项用户决策」未闭环，符合《QA 方案》§4.1 的 CONCERNS 定义。

---

## 7. 对已知风险 3 / 4 的放行建议

| 风险 | 影响面 | 严重度 | 是否阻塞放行 | 建议 |
|---|---|---|---|---|
| **风险 3：6 处文案差异** | `resultText` → 牌局记录（`GDMatchRecord.resultText`）、历史复盘、结算面板；纯文案，无逻辑/数值/状态影响 | **Minor** | **不阻塞**，但**须用户拍板留痕** | 归一向联机/服务端口径靠拢是本次改动的既定目标，措辞由「对方/我方」改「对手方/头游方」在语义上更准确（引擎 `winnerTeam` 只认 team 0，旧「我方获胜」在客机视角本就歧义）。建议**接受**，并在交付说明中列明 6 处差异；若用户要求保留旧措辞，应改 `room.ts` 统一口径（联机同步变化），而非退回单机内联引擎。新增 spec「文案归一 golden」已锁定基线，决策变更时按 §8 演进断言。 |
| **风险 4：结算态视觉微差** | 结算遮罩下最后一手牌仍留在出牌区（`roundPlays` 保留）、`gd-latest` 高亮消失（`lastPlayBy=-1`）；`phase='over'` 后 AI effect / 出牌特效均已 `if (phase!=='playing') return`，无逻辑影响 | **Minor** | **不阻塞**，建议**放行 + 截图复核** | 引擎层已由新增 spec 锁定：`roundPlays` 匹配 `roundId` 会渲染、但无条目满足 `isLatest` 条件；`roundPass=[]`、`roundEnded=false`、不产生新回合。属观感而非正确性；且结算面板是 `.gd-overlay` 遮罩，最后一手牌在遮罩下不构成误导。若视觉评审认为需要清空，应作为独立的 UI 打磨项（M3）在 `gdApplyTurn` 结算分支显式处理并补一条 spec，**不在 M2B 范围内改 `src/`**。 |

两项均不构成 Blocker/Critical，故不阻塞 M2B 放行；但按 Full 评审门控，需把「用户已阅并接受」记入交付留痕。

---

## 8. 「测试演进 ≠ 凑绿」原则（本轮实证）

**允许演进**（须满足全部条件）：旧断言锁定的是已修 bug、历史实现细节或归一前的旧契约；有明确的修复/归一取证；改为断言**新契约的正确行为**且强度不降低；写明原因并由质量负责人评审；保留修复前后对照说明。先例：`m2a-delivery-report.md` §1.2 把「锁定不可达现状」的断言改为修复后行为，标注「测试演进，非凑绿」。

**禁止凑绿**：为让红变绿而放宽阈值、删/跳过用例、改产品代码去迁就测试、把失败笼统归因于环境却无法复现、用被测函数自己的输出当期望值。flaky 测试必须隔离，不得污染 CI 信号。

**本轮实证**：新增 22 用例首跑 `2 failed | 38 passed (40)`，两条失败均为**夹具假设错误**（`hand(2)` 每人 2 张却按 1 张推演）：
1. 「状态快照轨迹」误断言整条轨迹 `finished` 恒为空 → 真实语义是第 5 手出掉最后一张时**同一步登记头游 `finished=[0]`** 且 `current` 仍推进到 1；改为分段断言（前 5 个快照为空、末个为 `[0]`），断言更强。
2. 「最后活人仍持牌不提前结束」只出 1 张就期望 `over` → 真实语义是连出两手才结算；改为逐步断言（第 1 手仍 `playing`、第 2 手 `over` 且 `升 2 级`），更贴合 M2a 红线。

归因经一次性 `/tmp/qa-m2b-probe9.mjs` 独立探测确认（脚本未入库、已不再依赖），**未改任何 `src/`、未改现有 4 个 spec 的任何断言、未放宽任何阈值、未 skip 用例**，修正后全量 40/40。属「夹具校正」，不属凑绿。

---

## 9. 实跑取证

| 验证项 | 命令 | 退出码 | 结果 |
|---|---|---|---|
| dev server | `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/` | — | `200` |
| 基线 Vitest（新增前） | `npx vitest run` | 0 | 3 文件 / **18 passed** |
| 新增后首次 Vitest | `npx vitest run` | 1（用例失败） | 4 文件 / `2 failed \| 38 passed (40)`，两处夹具假设错误，归因与修正见 §8 |
| 新增后全量 Vitest | `npx vitest run` | 0 | 4 文件 / **40 passed (40)**，0 failed suite，7.01s |
| 新增专项单跑 | `npx vitest run tests/guandan/m2b-state-unification.spec.ts --reporter=verbose` | 0 | **22 passed (22)** |
| Playwright 9 视口几何回归 | `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line` | 0 | `Running 41 tests using 2 workers` → **41 passed (5.7m)**，0 failed |
| 基线 Playwright（新增前，后台独立一轮） | 同上 | 0 | 后台任务 `OCkd4p` 完成回报 `exit code 0`；输出快照已被任务系统回收（仅退出码留痕，不额外声称通过数）→ 与上一行构成**两轮独立运行均 EXIT=0** |
| 类型检查 | `npm run lint`（`tsc --noEmit`） | 0 | 零错误（含新增 spec 的类型检查） |
| 最终 Vitest 复跑 | `npx vitest run` | `VITEST_EXIT=0` | 4 文件 / **40 passed (40)**，6.46s |

`npm run build` 由主理人对 ENG-GD-M2B 独立复核为 0 error（12.35s），本轮 QA 未重复执行；QA 未改任何 `src/`，故不影响既有结论。

> 环境：`export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`（node v22.23.4）；dev server 由主理人常驻 `http://127.0.0.1:3000`（`curl` 返回 200），QA 未另起/未杀服务。

（Playwright 与 lint 的最终数值已在本节表中落定；本轮以实际命令输出为准。）

---

## 10. 待用户 / 主理人拍板事项

1. **风险 3 文案差异 6 处**：接受归一后联机口径（QA 建议：接受），还是要求保留旧措辞（需改 `room.ts` 统一口径，联机同步变化）。
2. **风险 4 结算态观感**：是否接受「最后一手牌留在出牌区 + `gd-latest` 消失」（QA 建议：放行 + M3 截图复核）。
3. **A10/A11/A12 补测排期**：是否授权在 M3 前引入 RTL/Playwright 长时对局与联机快照 harness（其中 A12 需 `src/` 暴露测试钩子，属新授权范围）。
4. **Playwright 多轮 flaky 验证**：本轮已两轮独立运行 EXIT=0，是否补第 3 轮后再进 CI 必需检查项。
5. **M2 收口 Playtest**：结构化 Playtest 报告（新玩家体验 / 中盘系统 / 难度曲线）由 QA 出模板，主理人安排人工签收。

---

## 11. 工作区状态（只读确认）

`git status --short` 本轮最终输出：

```
 M src/modules/GuandanGame.tsx                              ← ENG-GD-M2B 的工程改动，QA 未触碰
?? docs/restructure/qa/m2-acceptance-checklist.md          ← 本轮 QA 新增
?? tests/guandan/m2b-state-unification.spec.ts             ← 本轮 QA 新增
?? vitest.config.ts.timestamp-1797649134484-e441280b5c169.mjs  ← 先前会话遗留的 vitest 配置临时产物，非本轮产出
```

**QA 新增/修改文件仅 2 个**（1 份验收清单 + 1 个 spec）。未改 `src/`、未改现有 4 个 spec、未改 `vitest.config.ts`、未 commit / add / push。那一 `.mjs` 时间戳文件在 QA 接手时即已存在，属测试框架运行的瞬态产物，建议主理人在 commit 前排除或删除（勿纳入版本库）。

---

*严守真 · 游戏开发工作室质量负责人 · 质量门为建议性门控，放行由用户决定。*
