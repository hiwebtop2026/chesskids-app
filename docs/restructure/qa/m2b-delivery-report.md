# M2B「状态机归一」交付报告 — 主理人汇编

| 项 | 内容 |
|---|---|
| 汇编人 | 游承峰（游戏开发工作室主理人） |
| 日期 | 2026-12-19 |
| 里程碑 | M2「核心归一」第一冲刺 — 单机状态机归一（用户拍板：逐项推进、直接替换不留对照开关） |
| 参与专家 | 程基岩（ENG-GD-M2B 技术）、严守真（QA-GD-M2B 质量） |
| git 基线 | `7da32a6`（= `origin/main`，PR #11 合并后） |
| 质量门 | 四层全绿；阶段门控 **CONCERNS（无 Blocker，不阻塞放行）**，挂账见 §4 |

---

## 1. 本轮完成内容

### 1.1 程基岩 — 单机状态类型是收敛 + 唯一回合引擎（`src/modules/GuandanGame.tsx`，+64/-262，1782→1584 行）

**结构诊断**：单机 `GameState` 与联机 `GDGameState` 字段几乎全同，仅三类差异 —— 单机 `lastPlay` 多带 `info: PlayInfo`、单机 `phase` 含未用 `'idle'`、联机多 `playerNames`/可选 `handCounts`。真正的债在行为分叉：`commitTurn` 内联约 150 行 reducer 复制了校验、出牌推进、接风、结算/升级/打A/进贡，与 `room.ts` 的 `validateGDState`+`gdApplyTurn` 同构但**文案不同**、且**缺少 M2a 的 `:91` 收紧提前结束条件**；`startNew` 复制 `gdNewGame`，`nextAlive` 复制 `nextAliveSeat`。

**方案（真归一，不加状态适配层）**：
- `interface GameState` → `type GameState = GDGameState`，状态可序列化、与联机/服务端同构。
- 删除 150 行 `commitTurn`，新增约 24 行 `dispatchTurn`：只负责 UI 侧唯一副作用 `recordRef`（牌局逐步记录），随后 `setGame(prev => gdApplyTurn(prev, player, play))`。记录从 setState updater 内移到回调体，顺带消除 React StrictMode 下 updater 双调用导致重复记录的风险。
- 单机特有的 `info` 不写回共享类型，改为 `lastPlayInfo = useMemo(analyzePlay(lastPlay.cards, level))` 纯派生；4 个消费点（hint 的 `findSmallestBeat`、applyHint 的 `allBeats`、selBeats 的 `canBeat`、AI 回 effect 的 `aiPlay`）统一读它。
- `startNew` 改用 `gdNewGame(lv, NAMES, first, keepStrikes, tributePlan)`（传 NAMES 使进贡文案逐字一致）；`nextAlive` 改用 `nextAliveSeat`；3 个调用点（手动出牌 / 过牌 / AI 回合）同步改名。

**范围纪律**：仅 1 个文件；`room.ts`、`styles/`、`tests/`、`docs/` 零改动，M2a 的 `:91` 与 `:189` 修复完整保留。净减 198 行。

### 1.2 严守真 — 验收清单与 22 项专项回归

- `docs/restructure/qa/m2-acceptance-checklist.md`（295 行，11 节）：§0 判定阈值、§1 A1–A12 验收标准 + 六处文案差异全表、§2 不回归红线（M1 七项 + M2a 两处）、§3 状态机语义等价性分支对照（标出 6 类归一必然差异与 2 项无害残留）、§4 资产盘点与 8 项覆盖缺口、§5 组件层可执行验证方案、§6 门控判定、§7 风险放行建议、§8「测试演进 ≠ 凑绿」、§9 实跑取证、§10 待拍板项、§11 工作区状态。
- `tests/guandan/m2b-state-unification.spec.ts`（497 行，22 用例 / 5 组）：`gdNewGame` 开局契约 2、双下→下一局进贡/还贡/抗贡 5、`gdApplyTurn` 接风与轮次 6、最后一手/结算块/文案/打A 5、M2a 红线复测 4。夹具确定性（`rng=()=>0` 与 LCG(66)），进贡期望值由独立 `buildDeck`/`shuffle` 推演得出，不复用被测函数输出。
- 覆盖到的关键缺口：进贡/还贡牌张精确转移与 108 id 不丢不重、红桃级牌/两张大王抗贡、抗贡后 `tributePlan[0].to` 先出、`names[t.from] || SEAT_NAMES[t.from]` 回退、接风三路、pass 阈值「活人-1」、`roundEnded` 后 `roundPlays` 复位、6 点状态快照轨迹、`lastPlay` 无 info 且 `analyzePlay` 派生等价、打 A 三把链贯通、6 处文案 golden。

**「测试演进 ≠ 凑绿」实证**：首跑 `2 failed | 38 passed (40)`，两处均为夹具假设错误（每人 2 张却按 1 张推演）；经一次性探测脚本确认真实语义后改为**更强**断言（第 5 手同一步登记头游 `finished=[0]`；最后活人连出两手才 `over` 且产出「升 2 级」）。未改 `src/`、未改现有断言、未放宽阈值、未 skip。

---

## 2. 主理人独立复核（不采信成员自报）

| 验证项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run lint` | ✅ 0 错误（含新增 spec 类型检查） |
| 构建 | `npm run build` | ✅ 142 modules，13.73s |
| Vitest 全量 | `npx vitest run` | ✅ **4 文件 / 40 测试全绿**（core-smoke 9 + room-a-strike 5 + room-finished 4 + m2b 22），0 failed suite |
| Playwright 9 视口 | `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line` | ✅ **41/41**（2.6m，主理人独立复核）；QA 另有两轮 EXIT=0 留痕（flaky 2/3） |

**一致性检查**：`commitTurn` 无残留（仅注释提及）；`gdApplyTurn`/`dispatchTurn`/`gdNewGame`/`nextAliveSeat` 调用点正确；M1 的 `winnerTeam` + `levelBeforeRef.current !== 14` 守卫（:1155-1158 / :1254-1257）、`ResizeObserver`（:1126/:1138）、`setActionsEl`（:1132/:1425）、`aria-live`（:1428）全部在位且未被 diff hunk 触及；`room.ts` 零改动使 M2a 修复必然保留。

---

## 3. 质量门判定

**四层质量门全绿，无 Blocker / Critical，准予 commit。** 严守真的阶段门控为 **CONCERNS（建议性、不阻塞放行）**，唯一起因是「组件层/长时对局证据 + 用户决策留痕」未闭环，符合 QA 方案 §4.1。

**用户已拍板并留痕**：接受状态机归一带来的 **6 处结算文案差异**，向联机/服务端口径靠拢（如「我方获胜」→「头游方获胜」、「对方双下」→「对手方双下」）。理由：「头游方获胜」修正了客机坐 1/3 席时「我方获胜」的语义歧义（引擎 `winnerTeam` 只认 team 0），且文案源统一本就是归一目标；纯文案、无逻辑/数值影响。**不另立文案策略参数项，不退回单机内联引擎。**

**风险 4（结算态观感）**：Minor，QA 建议放行 + M3 截图复核。`phase='over'` 后 AI effect 与出牌特效均守门返回，结算面板为 `.gd-overlay` 遮罩，最后一手牌留在出牌区不构成误导；引擎侧已锁定显示条件（`roundId` 匹配仍渲染，但无条目满足 `isLatest`）。若视觉评审要清空，应作为 M3 独立 UI 项处理并补 1 条 spec。

---

## 4. 已知风险与挂账（跨成员一致性检查）

| 项 | 状态 | 处置 |
|---|---|---|
| A10 组件层 `dispatchTurn` 时序 / `recordRef` 副作用 / `lastPlayInfo` 四消费点 | 无 RTL 运行时，未自动化 | §5 已给可执行 Playwright 方案；程基岩一次性 /tmp 冒烟（390×844，6 次真人出牌/过牌 + AI 自动回合 + 8s 纯 AI 观察，控制台 0 error/0 pageerror，`--gd-actions-h` 稳定 43px）已提供定性证据，脚本已删不可复现 |
| A11 完整一局直至结算弹层的长时自动化 | 未做 | §5 Playwright 长时对局方案待授权 |
| A12 单机/联机同一步骤状态快照比对 | 需联机 harness + `src/` 测试钩子 | M3 前立项，属新授权 |
| Playwright 多轮 flaky | 2/3 轮 EXIT=0 | CI 前补第 3 轮 |
| Playtest 签收 / coverage 阈值 / 三端矩阵 | 沿用 M2a、QA 方案遗留挂账 | M2 收口时补齐 |
| AI 回调节奏（`dispatchTurn` 依赖 `[game]`） | 超时仍 520~900ms，冒烟无死锁 | A11 长时对局重点看头游后跳座与接风 |
| 5 个核心规划文档未入库 | 只在 `archive/pre-merge-main` | 用 `git show archive/pre-merge-main:<path>` 读取；如需入库另开纯文档 PR |

---

## 5. 下一步（M2 剩余三项，按用户「逐项推进」）

1. 删内联 AI（`GuandanGame.tsx:482` 的 `aiPlay` + 本地 `evaluateHandStrength`）统一 `guandanAI.ts:673` 的 `aiDecide` —— 依赖 **D2 AI 算法取舍决策**。
2. 提示函数去重（单机 `hint`/`applyHint` 与联机 `GuandanOnlineGame.tsx:1052` 附近同类逻辑）。
3. 统一 `canPlay` / `lastPlay` 口径。

M2 收口时补结构化 Playtest 报告与签收；CSS 归一属 M3，本轮未触碰。

---

*主理人签名：游承峰 · 游戏开发工作室 · Full 评审门控；本次 commit 依据用户「先实跑测试，全绿了再 commit」的既定授权执行。*
