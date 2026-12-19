# 远端 `main` 变更日志 — 本轮掼蛋重构（PR #11–#15）

| 项 | 内容 |
|---|---|
| 文档类型 | 变更日志（Changelog · 可核对版） |
| 汇编 | 路远行（游戏发布与运营管理师），主理人游承峰调度 |
| 日期 | 2026-12-19 |
| 生成依据 | `git diff --stat 8d26cce d0e225b`、`git diff --name-status`、`git diff --numstat`、`git log --graph`；分批口径为各 merge commit 的 `merge^1..merge` |
| git 基线 | `8d26cce`（`origin/main` 的浅克隆 grafted 边界 / PR #5 merge） |
| HEAD | `d0e225b`（PR #15 merge，2026-12-19 17:36:37 +0800） |
| 覆盖区间 | `8d26cce..d0e225b`，5 个 PR / 区间内 10 个 commit（5 个 merge commit + 5 个分支单 commit；若把基线 `8d26cce` 计入可见节点则为 11 个） |
| 适用范围 | 本轮工作引入的全部改动；不含仓库自诞生起的完整历史（见 §4.3） |
| 质量门 | `npm run lint`（`tsc --noEmit`）/ `npm run build` 全绿；Vitest 7 文件 75/75；Playwright 9 视口 41/41 |
| 交付性质 | 文档汇编，未改动任何源码 / 配置；未执行 commit / push / 建 PR |

---

## 0. 阅读约定与生成方法

| 约定 | 说明 |
|---|---|
| 路径 | 一律为仓库相对路径，用反引号标注 |
| 「总体净变更」 | `git diff --stat 8d26cce d0e225b`，即基线与 HEAD 两棵树相减，同一文件跨多批反复修改只计一次 |
| 「按 PR 分批」 | 各 merge commit 相对其第一父的差分（`merge^1..merge`），用于还原每一批交付了什么 |
| 行数口径 | 新增文件 = 插入行数；修改文件 = 插入 + 删除的变更行数（与 `--stat` 的 `| N` 一致） |
| 文件状态标记 | `A` 新增、`M` 修改、`R083` 重命名（相似度 83%）、`D` 删除 |

`git log --graph` 显示为 5 个两两父子相连的 merge commit，每个 merge 的第二父是对应分支的单 commit；PR #11 的 merge `7da32a6` 双亲为 `8d26cce` 与 `ce3a9fa`。

---

## 1. 总体统计

| 指标 | 数值 |
|---|---|
| 变更文件总数 | **36** |
| 新增（`A`） | **22** |
| 修改（`M`） | **14** |
| 删除（`D`） | **0** |
| 重命名 | 1 次（`R083`，仅出现在 PR #15 分批口径中，净结果表现为新增） |
| 插入行数 | **4689** |
| 删除行数 | **1007** |
| 净增行数 | **3682** |
| 当前 `main` 文件树 | 202 blob |
| 质量门 | lint / build 全绿；Vitest **7 文件 75/75**；Playwright **9 视口 41/41** |

### 1.1 按 PR 分批总表

| PR | merge commit | 内容 | 文件数 | 增 / 删 |
|---|---|---|---|---|
| #11 | `7da32a6` | M1 体验救急 + M2a 引擎根因 | 17 | 1509+ / 20- |
| #12 | `7d0b631` | M2B 状态机归一 | 4 | 941+ / 262- |
| #13 | `647de4f` | M2C 三项归一 + 理牌居中 | 11 | 1853+ / 731- |
| #14 | `a61ef61` | 横屏理牌根治 + iOS 全屏引导 | 11 | 382+ / 10- |
| #15 | `d0e225b` | HANDOFF 历史归档 | 2 | 20+ / 0- |
| **分段加总** | — | — | **45**（含跨批重复） | **4705+ / 1023-** |
| **总体净变更** | `8d26cce..d0e225b` | — | **36** | **4689+ / 1007-** |

> 分段加总比净变更多 16 行、多 9 个文件计数，原因见 §4.1，属正常现象，不是数据错误。

---

## 2. 按 PR 分批明细

### 2.1 PR #11 · `7da32a6` — M1 体验救急 + M2a 引擎根因（17 文件，1509+ / 20-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `.gitignore` |
| A | `docs/restructure/HANDOFF.md` |
| A | `docs/restructure/qa/m1-acceptance-checklist.md` |
| A | `docs/restructure/qa/m1-delivery-report.md` |
| A | `docs/restructure/qa/m2a-delivery-report.md` |
| M | `package-lock.json` |
| M | `package.json` |
| M | `src/components/GuandanResultPanel.tsx` |
| M | `src/engine/guandan/room.ts` |
| M | `src/modules/GuandanGame.tsx` |
| M | `src/modules/GuandanOnlineGame.tsx` |
| M | `src/styles/guandan-stage.css` |
| A | `tests/guandan/core-smoke.spec.ts` |
| A | `tests/guandan/m1-layout.spec.ts` |
| A | `tests/guandan/room-a-strike.spec.ts` |
| A | `tests/guandan/room-finished.spec.ts` |
| A | `vitest.config.ts` |

**内容摘要**

- **M1 · 7 项体验修复**：`--gd-actions-h` 用 `ResizeObserver` 实测写入、席位名、张数环、胜利语义、中文复盘、320px 按钮、`aria-live`；并建立测试基线。
- **M2a · `src/engine/guandan/room.ts` 两处引擎根因**：修非结算分支丢 `finished` 写回、收紧提前结束条件；新增 `tests/guandan/room-finished.spec.ts` 专项回归。
- **测试框架隔离**：新增 `vitest.config.ts`，隔离 Playwright spec 与 AppleDouble 资源叉；`.gitignore` 同步收紧。
- **交付文档**：M1 验收清单 / 交付报告、M2a 交付报告入库；`docs/restructure/HANDOFF.md` 亦随本批误入库（后续处置见 §4.2）。

### 2.2 PR #12 · `7d0b631` — M2B 状态机归一（4 文件，941+ / 262-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| A | `docs/restructure/qa/m2-acceptance-checklist.md` |
| A | `docs/restructure/qa/m2b-delivery-report.md` |
| M | `src/modules/GuandanGame.tsx` |
| A | `tests/guandan/m2b-state-unification.spec.ts` |

**内容摘要**

- 单机 `GameState` 归一为 `GDGameState`，删除约 150 行 `commitTurn`，改薄适配 `gdApplyTurn`，确立唯一回合引擎。
- 新增 `tests/guandan/m2b-state-unification.spec.ts`，22 用例状态机回归。
- 新增 M2 验收清单与 M2B 交付报告。

### 2.3 PR #13 · `647de4f` — M2C 三项归一 + 理牌居中（11 文件，1853+ / 731-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| A | `docs/restructure/qa/m2c-acceptance-checklist.md` |
| A | `docs/restructure/qa/m2c-delivery-report.md` |
| A | `src/engine/guandan/selection.ts` |
| A | `src/modules/guandan/useGdHint.ts` |
| M | `src/engine/guandanAI.ts` |
| M | `src/modules/GuandanGame.tsx` |
| M | `src/modules/GuandanOnlineGame.tsx` |
| M | `src/styles/guandan-stage.css` |
| A | `tests/guandan/m2c-ai-decision-equivalence.spec.ts` |
| A | `tests/guandan/m2c-hint-cycle.spec.ts` |
| A | `tests/guandan/m2c-selection-unification.spec.ts` |

**内容摘要**

- **AI 决策统一**：统一走 `aiDecide`，以 `configOverride` 注入 `learningProfile.evalParams`，锁死四档难度。
- **提示函数去重**：抽出 `src/engine/guandan/selection.ts` 纯函数核 + `src/modules/guandan/useGdHint.ts` hook，两端复用。
- **口径统一**：`canPlay` / `lastPlay` 与选牌文案口径归一；联机删除本地 `allBeats` / `bombCandidates`，改用 `core` 导出版。
- **顺带修复**：「一键理牌后牌面未居中」，`align-content: safe center` + `overflow-x: auto`。
- 新增 M2C 验收清单、交付报告与 3 个专项 spec。

### 2.4 PR #14 · `a61ef61` — 横屏理牌根治 + iOS 全屏引导（11 文件，382+ / 10-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `index.html` |
| M | `src/App.tsx` |
| M | `src/components/index.ts` |
| M | `src/main.tsx` |
| M | `src/modules/GuandanGame.tsx` |
| M | `src/modules/GuandanOnlineGame.tsx` |
| M | `src/styles/guandan-stage.css` |
| M | `src/utils/fullscreen.ts` |
| A | `src/components/StandaloneGuide.tsx` |
| A | `src/styles/standalone-guide.css` |
| A | `src/utils/standalone.ts` |

**内容摘要**

- **横屏一键理牌根治**：修复前手牌坞被撑到 1149~1194px，操作区 / 跟牌提示被推出屏幕；改为 `row` + `nowrap` 限高 96px、组内横向叠压、`safe center` 居中可滚动。实测 4 视口手牌坞 77px、零重叠。
- **iOS 全屏游玩引导**：修正 `apple-mobile-web-app-status-bar-style` 拼写、`standalone` 检测与一次性引导、`webkit` Fullscreen 兜底、菜单「全屏游玩」入口、安全区让位。

### 2.5 PR #15 · `d0e225b` — HANDOFF 历史归档（2 文件，20+ / 0-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| R083 | `docs/restructure/HANDOFF.md` → `docs/restructure/archive/HANDOFF.md` |
| M | `docs/restructure/qa/m2a-delivery-report.md` |

**内容摘要**

- 把 02:48 沙箱故障期临时交接稿 `HANDOFF.md` 移入 `archive/` 并加「历史归档 · 已失效 / DO NOT FOLLOW」标注。
- `docs/restructure/qa/m2a-delivery-report.md` 补记「后续处置」引用块，说明该文件曾随 PR #11 误入库及现行依据。

---

## 3. 最终净结果清单（按类别，带行数）

> 口径：`git diff --numstat 8d26cce d0e225b`。新增类的行数即插入行数；修改类给出「变更行数 = 插入 + 删除」。8 新增文档 + 5 新增源码 + 9 新增测试 + 14 修改 = **36 文件**（其中「新增测试 9」含 `vitest.config.ts` 配置 1 项）。

### 3.1 新增文档（8）

| 路径 | 行数 |
|---|---|
| `docs/restructure/archive/HANDOFF.md` | 112 |
| `docs/restructure/qa/m1-acceptance-checklist.md` | 106 |
| `docs/restructure/qa/m1-delivery-report.md` | 99 |
| `docs/restructure/qa/m2-acceptance-checklist.md` | 295 |
| `docs/restructure/qa/m2a-delivery-report.md` | 96 |
| `docs/restructure/qa/m2b-delivery-report.md` | 85 |
| `docs/restructure/qa/m2c-acceptance-checklist.md` | 283 |
| `docs/restructure/qa/m2c-delivery-report.md` | 94 |

### 3.2 新增源码（5）

| 路径 | 行数 |
|---|---|
| `src/engine/guandan/selection.ts` | 177 |
| `src/components/StandaloneGuide.tsx` | 86 |
| `src/utils/standalone.ts` | 72 |
| `src/modules/guandan/useGdHint.ts` | 55 |
| `src/styles/standalone-guide.css` | 89 |

### 3.3 新增测试与测试配置（9）

| 路径 | 行数 |
|---|---|
| `tests/guandan/m2b-state-unification.spec.ts` | 497 |
| `tests/guandan/m2c-ai-decision-equivalence.spec.ts` | 464 |
| `tests/guandan/m2c-hint-cycle.spec.ts` | 424 |
| `tests/guandan/m2c-selection-unification.spec.ts` | 263 |
| `tests/guandan/m1-layout.spec.ts` | 253 |
| `tests/guandan/room-a-strike.spec.ts` | 122 |
| `tests/guandan/room-finished.spec.ts` | 108 |
| `tests/guandan/core-smoke.spec.ts` | 78 |
| `vitest.config.ts` | 16 |

### 3.4 修改（14）

| 路径 | 变更行数 | 插入 / 删除 |
|---|---|---|
| `src/modules/GuandanGame.tsx` | 993 | 118 / 875（大幅删减内联 AI / `commitTurn`） |
| `package-lock.json` | 469 | 468 / 1 |
| `src/modules/GuandanOnlineGame.tsx` | 159 | 53 / 106 |
| `src/styles/guandan-stage.css` | 109 | 102 / 7 |
| `src/utils/fullscreen.ts` | 37 | 29 / 8 |
| `src/engine/guandanAI.ts` | 18 | 17 / 1 |
| `src/components/GuandanResultPanel.tsx` | 8 | 4 / 4 |
| `.gitignore` | 7 | 7 / 0 |
| `src/engine/guandan/room.ts` | 7 | 5 / 2 |
| `index.html` | 4 | 3 / 1 |
| `package.json` | 4 | 3 / 1 |
| `src/App.tsx` | 4 | 3 / 1 |
| `src/components/index.ts` | 2 | 2 / 0 |
| `src/main.tsx` | 1 | 1 / 0 |

---

## 4. 核对要点与已知风险

### 4.1 分段加总 ≠ 总体净变更（16 行差额）

| 口径 | 文件计数 | 插入 | 删除 |
|---|---|---|---|
| 5 批分段加总 | 45 | 4705 | 1023 |
| 总体净变更 | 36 | 4689 | 1007 |
| 差额 | 9 | 16 | 16 |

`src/modules/GuandanGame.tsx`、`src/styles/guandan-stage.css` 等文件被多批反复修改，分段 diff 对同一文件的中间态重复计数。**差额属正常，不是数据错误**；对外引用总体数字时应使用 4689+ / 1007-，回溯单批交付内容时使用 §2 的分批数字。

### 4.2 `HANDOFF.md` 误入库与归档处置

- `docs/restructure/HANDOFF.md` 曾随 PR #11 误入远端 `main`；PR #15 以 `R083` 移入 `docs/restructure/archive/HANDOFF.md` 并加「历史归档 · 已失效 / DO NOT FOLLOW」标注。
- 远端 `main` 中旧路径 `docs/restructure/HANDOFF.md` **已不存在**；`docs/restructure/qa/m2a-delivery-report.md` 已补记矛盾说明与现行依据。
- 由于旧路径是**在本轮区间内**才新增的，从 `8d26cce` 到 `d0e225b` 的总体 `name-status` 只显示 `A docs/restructure/archive/HANDOFF.md`，不显示 `R083`；`R083` 只在 PR #15 的 `merge^1..merge` 分批口径中可见。核对时勿据此判定归档未执行。
- 现行依据为 `docs/restructure/qa/` 下各交付报告与验收清单、`tests/guandan/` 下回归用例，**不得引用归档文中的任何状态与指令**。

### 4.3 基线为 grafted 浅克隆边界

`8d26cce` 是 `origin/main` 的浅克隆 grafted 边界（PR #5 merge），其父历史在本地不可见。本清单覆盖的是**本轮工作引入的全部改动**，不是仓库自诞生起的完整历史；不可用于追溯更早版本的变更。

### 4.4 未入库的规划文档（5 项）

以下 5 个规划文档仍只在 `archive/pre-merge-main` 分支，未进入本轮 `main` 变更范围：

- `README.md`
- `industry-benchmark.md`
- `guandan-refactor-plan.md`
- `guandan-gdd-ux.md`
- `guandan-qa-plan.md`

### 4.5 挂账事项（本轮未收口）

| 归属 | 挂账内容 |
|---|---|
| M2 收口 | Playtest / 组件层交互矩阵 / A12 双端 harness / coverage 阈值 |
| M3 结构根治 | `global.css` 与 `guandan-stage.css` 双轨 `!important` 覆盖归一 |

以上属 CONCERNS 级挂账，不影响本轮改动的合并与质量门判定，但需在后续里程碑排期，避免长期悬置。

---

## 5. 质量门状态

| 验证项 | 命令 / 口径 | 结果 |
|---|---|---|
| 类型检查（lint） | `npm run lint`（`tsc --noEmit`） | ✅ 全绿，0 错误 |
| 构建 | `npm run build` | ✅ 全绿 |
| Vitest 全量 | `npx vitest run` | ✅ **7 文件 / 75 测试全绿** |
| Playwright 多视口 | `tests/guandan/m1-layout.spec.ts`，9 视口 | ✅ **41 / 41** |
| 总体净变更复核 | `git diff --stat 8d26cce d0e225b` | ✅ 36 文件 / 4689+ / 1007-，与 §1 一致 |
| 分批复核 | 各 `merge^1..merge` 的 `--stat` / `--numstat` | ✅ 5 批数字与 §1.1 / §2 一致 |

> **口径说明**：本表前四行（lint / build / Vitest / Playwright）为**引用本轮已有的质量门结论**；CHANGELOG 汇编过程仅执行只读 git 命令与文档阅读，**未重跑** lint / build / Vitest / Playwright。表末「总体净变更复核」与「分批复核」两行是本次只读核验实际执行的命令。
>
> Vitest 7 文件与 `tests/guandan/` 下 8 个 spec 的差额，来自被 `vitest.config.ts` 排除、交由 Playwright 运行的 `m1-layout.spec.ts`。

### 5.1 发布门控判定

| 项 | 判定 |
|---|---|
| 本变更日志文档交付 | **GO**（数据已与 `git` 只读核验一致，无 Blocker） |
| 上线 / 热修 / 回滚等高影响动作 | **未经用户单独审批不得执行**；本文档不构成任何上线授权 |
| 遗留 CONCERNS | §4.5 挂账事项，需后续里程碑排期 |

---

*汇编：路远行 · 游戏发布与运营管理师 · 游戏开发工作室。数据来源为远端 `main` 只读 git 核验（`8d26cce..d0e225b`），未修改任何源码或配置，未执行 commit / push / 建 PR。*
