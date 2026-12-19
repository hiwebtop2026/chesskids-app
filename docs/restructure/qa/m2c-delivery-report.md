# M2C 交付报告 — M2 剩余三项归一 + 理牌居中修复（主理人汇编）

| 项 | 内容 |
|---|---|
| 汇编人 | 游承峰（游戏开发工作室主理人） |
| 日期 | 2026-12-19 |
| 里程碑 | M2「核心归一」收官冲刺：AI 统一 / 提示去重 / 选牌口径归一（用户授权「一起做了」）+ 用户截图反馈的理牌分组居中修复 |
| 参与专家 | 程基岩（ENG-GD-M2C）、严守真（QA-GD-M2C-PLAN / PLAN-UPDATE / IMPL） |
| git 基线 | `7d0b631`（= `origin/main`，PR #12 合并后） |
| 质量门 | 四层全绿；阶段门控 **CONCERNS（无 Blocker，不阻塞放行）**，挂账见 §4 |

---

## 1. 本轮完成内容

### 1.1 程基岩 — M2 剩余三项（5 文件，净减约 440 行）

**项 1 · 删内联 AI，统一 `aiDecide`（D2 既定方案：保留四档、单机用 evalParams 注入）**
- `src/engine/guandanAI.ts`（+17/-1）：`AIDecisionContext` 新增 `configOverride?: Partial<ReturnType<typeof getAIConfig>>`；`aiDecide` 合并时强制回写 `difficulty`/`mistakeChance`/`thinkDelay`，故 `learningProfile.evalParams` 只覆盖 12/13 个评估权重，不冲刷四档梯度与失误概率。
- `src/modules/GuandanGame.tsx`（+44/-625）：整块删除 540+ 行内联 AI（`evaluateHandStrength`/`aiLead`/`shouldBomb`/`aiKeyCard`/`aiSmartBeat`/`export aiPlay`），AI effect 改调 `aiDecide({..., difficulty: actualDifficulty, configOverride: learningProfile?.evalParams })`。保留 `bombsUsedRef` 统计口径、520–899ms 思考延迟、`clearTimeout` 与全部防御分支。
- 语义对齐：单机 `actualDifficulty` 仍由 `resolveAutoAiDifficulty(playerElo, winStreak)` 得出；旧内联 AI 默认权重恰为 medium 档，新链路在 medium 下等价，其它档位现在**真生效**（含 mistakeChance 0.25/0.08/0.02/0），即 D2/D4 期望的行为变化而非回归。

**项 2 · 提示函数去重 + 共享纯函数核**
- 新增 `src/engine/guandan/selection.ts`（177 行纯函数）：`deriveLastPlayInfo`/`evaluateSelection`/`selectionText` + `smallestLeadIds`/`smallestLegalHintIds`/`hintCycleKey`/`hintBeatIds`/`advanceHintCycle`/`nextHintSelection`/`GD_HINT_INITIAL_CYCLE`，循环推进 `(idx+1)%len`、key `${lastPlayBy}:${ids}` 失效重置、无上家牌最小单张全部可被 Vitest 直接调用。
- 新增 `src/modules/guandan/useGdHint.ts`（55 行）：仅 1 个 `useRef<GdHintCycleState>` + `useCallback` React 绑定，两端复用。
- `GuandanOnlineGame.tsx`（+24/-103）：删除本地 `allBeats` 与本地 `bombCandidates`，改用 `core.ts` 导出版；两端 `applyHint` 来自 hook。

**项 3 · 统一 `canPlay` / `lastPlay` 口径**
- 两端 `lastPlayInfo`/`prevInfo` 统一 `deriveLastPlayInfo`；联机 `doPlay` 手工出牌校验与 `autoPlaySmallest` 一并改用；`evaluateSelection(selInfo, prevInfo)` 返回 `{selBeats, canPlay}`；`selText` 由 `selectionText(..., describePlay)` 生成（describe 由调用方注入，避免引擎层反向依赖 components）。
- **isMyTurn 口径零改动**：单机 `canPlay = evaluateSelection(...).canPlay`（不含 isMyTurn），联机 `canPlay = canPlayRules && isMyTurn`（显式 UI gate）。

**范围纪律**：`room.ts`/`core.ts`/`vitest.config.ts`/现有 5 个 spec 零改动；M1 七项、M2a 两处、M2B 状态机归一完整保留；未碰 CSS 归一（属 M3）。

### 1.2 主理人 — 理牌分组居中修复（用户截图反馈）

`src/styles/guandan-stage.css` 的 `.gd3-stage .gd-hand-grouped`：
- **根因**：`global.css` 设计为 `flex-direction: row; justify-content: center`，但 `guandan-stage.css:1239` 用 `flex-direction: column !important` 覆盖，配合 `:557` 的 `align-content: flex-start` —— 在 `column + wrap` 下该属性决定 wrap 出的多列在水平方向的分布，`flex-start` 使所有列贴左，且 `overflow-x: hidden` 锁死滚动。
- **修复**：`align-items` 与 `align-content` 改为居中，用 `align-content: safe center` 渐进增强（内容超宽时退化为 flex-start 避免开头被裁），并补 `overflow-x: auto !important` 覆盖 `:1239` 的 `overflow: hidden`。
- **真机实测**（进入人机对局点一键理牌）：1080×820 下分组由 x=22–329（中心 175）变为 379–701（中心 540 = 容器中心）；1440×900、390×844、812×375 均精确居中且无裁切；320×568 内容宽 347 超出屏宽，`safe center` 退化为左对齐并允许横向滚动，优于原本"裁掉且不可滚"。

### 1.3 严守真 — 验收清单与 35 项专项回归

- `docs/restructure/qa/m2c-acceptance-checklist.md`（283 行）：§0 判定阈值、§1 C1–C16 逐项标准、§2 四组不回归红线、§3 覆盖缺口、§4 测试设计、§5 质量门、§6 防凑绿、§8 待拍板。中途按 ENG 实装发现修正 C8 golden 口径（以 `core.ts` 为准，PAIR_SEQ 8→13 项属有解释增强）并登记 `bombCandidates` 被动去重。
- 3 个新 Vitest spec（共 1151 行 / 35 例 / 257 处 expect）：
  - `m2c-ai-decision-equivalence.spec.ts`（14 例）：四档 14 字段 golden、`vi.spyOn(Math,'random')` 确定性失误、configOverride 12 字段与不可篡改三字段、`resolveAutoAiDifficulty` 14 组边界、**64 组双端决策逐字段等价**、C7 合法性 128 次 100%。
  - `m2c-selection-unification.spec.ts`（11 例）：派生契约、9 行三态表、五态文案 golden、6 组合 canPlay 矩阵、freeze 入参不可变。
  - `m2c-hint-cycle.spec.ts`（10 例）：6 组 core.allBeats 独立手写 golden、**PAIR_SEQ 13 项专项**、bombCandidates 26 语句等价、循环 spy 计数=1、key 失效（含同 lastPlayBy 换牌面）、最小单张与 enabled。
- 防凑绿：期望值全部硬编码/独立推演，未用被测函数自身输出生成期望；3 处夹具假设误差由一次性 /tmp 探测脚本校正后重建无污染夹具，无 skip、无阈值放宽、无 src/ 改动。

---

## 2. 主理人独立复核（不采信成员自报）

| 验证项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run lint` | ✅ 0 错误 |
| 构建 | `npm run build` | ✅ 17.08s（144 modules） |
| Vitest 全量 | `npx vitest run` | ✅ **7 文件 / 75 测试全绿**（既有 40 零回归 + 新增 35），0 failed suite |
| Playwright 9 视口 | `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line` | ✅ **41/41**；QA 另连跑 2 轮均 41/41（flaky 已达 3 轮） |
| 理牌居中 | 真机 chromium 多视口探测 | ✅ 4 视口居中无裁切；320px 安全降级可滚动 |

**一致性检查**：M1 七项经 41/41 护栏复验；M2a 两处经 `room-finished` 4 + m2b 红线复测 4 条，`room.ts` 零改动；M2B 归一经 m2b 22 条与静态取证；6 处结算文案 golden 全绿无回退；`isMyTurn` 未被静默改动。

---

## 3. 质量门判定

**四层全绿、无 Blocker / Critical，准予 commit。** 严守真的阶段门控为 **CONCERNS（建议性、不阻塞放行）**：§0 的 PASS ①–⑦ 全部满足（L1/L2/L3 全绿、四组红线有实测、C2–C7/C12–C15 全 PASS、C7 100%），未闭环的仅是组件/浏览器层缺口，按 §5.2 属「可继续开发、不阻塞放行，但不得对外宣称 M2 核心归一完成」。

**本轮已闭环**：C8②（PAIR_SEQ 有解释增强）、`bombCandidates` 被动去重、flaky 第 3 轮，均不再计入挂账。

---

## 4. 已知风险与挂账

| 项 | 状态 | 处置 |
|---|---|---|
| C9–C11 hook refs 绑定、C16 交互矩阵 | 组件层未自动化 | `tests/e2e/` 下 Playwright 交互 spec（勿放 `tests/guandan/`，会被 Vitest 误收集），M2 收口 |
| C7④⑤ AI 延迟 520–899ms 与 `bombsUsedRef` 运行时观测（G6） | 需组件钩子 | 新授权 |
| A12/G7 双端状态快照 harness、G8 四档 Playtest 胜率梯度、G10 coverage 阈值 | 沿用 M2B 挂账 | M3 前 / M2 收口 |
| 传输层 `case 'PLAY'` 的 `analyzePlay` 二次校验未归一 | 刻意留白避免扩面 | 登记，后续立项 |
| `partnerSaveThreshold` 对 aiDecide 最终决策无可达可观测效果 | QA 诚实发现（非缺陷、不判回归） | 已用「注入不产生 undefined 权重、不破坏确定性」契约断言固化；若需生效属策略调整，单独立项 |
| 5 个核心规划文档未入库 | 仅 `archive/pre-merge-main` | 用 `git show archive/pre-merge-main:<path>` 读取；入库需另开纯文档 PR |
| 320×568 理牌分组需横向滚动 | `safe center` 有意的降级 | 保证开头不被裁；若要完全居中需缩小该视口组内牌宽，属 M3 UI 项 |

---

## 5. 下一步

M2 收口：补组件层交互 spec、Playtest 签收与结构化报告，再宣称「M2 核心归一完成」。随后进入 M3「结构根治」（抽 `GdStage` 共享组件树、CSS 收敛为唯一来源、`key={invalidAt}` 改 `onAnimationEnd`）。

---

*主理人签名：游承峰 · 游戏开发工作室 · Full 评审门控；本次 commit 依据用户「先实跑测试，全绿了再 commit」的既定授权执行。*
