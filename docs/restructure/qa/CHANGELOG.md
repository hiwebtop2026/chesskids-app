# 远端 `main` 变更日志 — 本轮掼蛋重构（PR #11–#24）

| 项 | 内容 |
|---|---|
| 文档类型 | 变更日志（Changelog · 可核对版）；PR #16 首次入库（309 行，覆盖 PR #11–#15），PR #21 续写至 #20（445 行），本次为**第二次续写 PR #21–#24** |
| 汇编 | 路远行（游戏发布与运营管理师），主理人游承峰调度 |
| 日期 | 2026-12-19（首版 / 第一次续写同日）；2026-12-20（第二次续写，覆盖 M3 首批） |
| 生成依据 | 只读 `git diff --stat/--numstat/--name-status 8d26cce f963d85`、`git log --graph`/`--format`、`git ls-tree`、`git rev-list`、`git tag -l`；分批口径为各 merge commit 的 `merge^1..merge`；各分支 commit 提交说明；`gh api` 只读查询 PR 合并状态；`gh run view` / `gh api` 与 `curl` 只读线上复核 |
| git 基线 | `8d26cce`（`origin/main` 的浅克隆 grafted 边界 / PR #5 merge） |
| HEAD | `f963d85`（PR #24 merge，2026-12-20 22:34:50 +0800；= `origin/main`，本地 `main` 已 fast-forward 对齐，`git status -sb` 为 `## main`） |
| 覆盖区间 | `8d26cce..f963d85`，**14 个 PR / 29 个 commit**（14 个 merge commit + 15 个分支 commit；PR #19 含 2 个分支 commit）；若把基线 `8d26cce` 计入可见节点则为 30。本次续写新增 #21 / #22 / #23 / #24 四批，共 8 个 commit（4 merge + 4 分支） |
| 适用范围 | 本轮工作引入的全部改动；不含仓库自诞生起的完整历史（见 §4.3）；§4.6 的部署运行记录属**运行期事实登记**，不计入 diff 统计 |
| 质量门 | **引用既有结论、本轮未重跑**：`npm run lint`（`tsc --noEmit`）0、`npm run build` 沙箱守卫抖动后原命令重跑 0、Vitest 10 文件 126 passed、coverage 94.26 / 94.02 / 93.24 / 94.26、Playwright 历史 58 passed / 1 skipped；M3 首批独立复核：`npm run lint` 0、`npm run build` 重跑 0、生产产物钩子泄漏 0、Playwright 退出 UX + 双端 harness 合并跑 **23 passed / 0 skipped**；1200 局 Playtest 复采非法动作 102/102 → 0/0；详见 §5.0 |
| 交付性质 | 文档汇编与续写，未改动任何源码 / 测试 / 配置 / workflow；本次续写前已按用户拍板完成 PR #23 / #24 合并与本地 `main` fast-forward（合并动作属主理人执行、非本文件汇编）；本次写入仅为本文件状态同步；未执行任何部署或发布工具调用（仅 `gh api` / `gh` 只读查询） |

---

## 0. 阅读约定与生成方法

| 约定 | 说明 |
|---|---|
| 路径 | 一律为仓库相对路径，用反引号标注 |
| 「总体净变更」 | `git diff --stat 8d26cce f963d85`，即基线与 HEAD 两棵树相减，同一文件跨多批反复修改只计一次 |
| 「按 PR 分批」 | 各 merge commit 相对其第一父的差分（`merge^1..merge`），用于还原每一批交付了什么 |
| 行数口径 | 新增文件 = 插入行数；修改文件 = 插入 + 删除的变更行数（与 `--stat` 的 `| N` 一致） |
| 文件状态标记 | `A` 新增、`M` 修改、`R083` 重命名（相似度 83%）、`D` 删除 |
| 「引用既有结论」 | 质量门数值、Playtest 数值、门控判定均引自各 PR 提交说明、`docs/restructure/qa/m2-closeout-gate-review.md`、`docs/restructure/qa/m2-closeout-playtest.md` 与主理人独立复核结论；**本次续写未重跑** lint / build / Vitest / coverage / Playwright / Playtest，见 §5.0 |
| 「本轮只读实跑」 | 本次续写实际执行的仅为只读 `git` 统计核验、`gh api` 的 PR 状态查询、`gh run view` / `gh api` 的 run 记录查询与 `curl` 线上复核；**不冒充质量门复跑，不冒充发布签字** |

`git log --graph` 显示为 14 个沿第一父相连的 merge commit；除 PR #19 的第二父分支含 2 个 commit（`598d56b` / `cf43b82`）外，其余各分支均为单 commit；PR #11 的 merge `7da32a6` 双亲为 `8d26cce` 与 `ce3a9fa`。注意 #23 与 #24 的 merge 在图上并列（#23 的 merge `429f2aa` 与 #24 的分支 commit `e60c902` 共享父节点 `fd5ba04`），两者先后合入 `main`，但 #24 的分支未包含 #23 的文档改动，故最终树为两批叠加。

---

## 1. 总体统计

| 指标 | 数值 |
|---|---|
| 变更文件总数 | **55** |
| 新增（`A`） | **36** |
| 修改（`M`） | **19** |
| 删除（`D`） | **0** |
| 重命名 | 1 次（`R083`，仅出现在 PR #15 分批口径中，净结果表现为新增） |
| 插入行数 | **9734** |
| 删除行数 | **1097** |
| 净增行数 | **8637** |
| 当前 `main` 文件树 | **216 blob** |
| 质量门 | 引用既有结论、本轮未重跑：lint / build 全绿（build 沙箱守卫抖动后原命令重跑 0）；Vitest **10 文件 126/126**；coverage **94.26 / 94.02 / 93.24 / 94.26**（阈值 80%）；Playwright 历史 **58 passed / 1 skipped**、M3 首批独立复核 **23 passed / 0 skipped**；1200 局复采非法动作 **0/0** |

> 相对第一次续写（截至 #20：47 文件 / 8158+ / 1043- / 211 blob），本次新增 8 文件（5 新增 + 3 修改）、1576+ / 54-、5 blob；差额来自 #21–#24 的文档入库与 M3 首批代码 / 测试。

### 1.1 按 PR 分批总表

| PR | merge commit | 内容 | 文件数 | 增 / 删 |
|---|---|---|---|---|
| #11 | `7da32a6` | M1 体验救急 + M2a 引擎根因 | 17 | 1509+ / 20- |
| #12 | `7d0b631` | M2B 状态机归一 | 4 | 941+ / 262- |
| #13 | `647de4f` | M2C 三项归一 + 理牌居中 | 11 | 1853+ / 731- |
| #14 | `a61ef61` | 横屏理牌根治 + iOS 全屏引导 | 11 | 382+ / 10- |
| #15 | `d0e225b` | HANDOFF 历史归档 | 2 | 20+ / 0- |
| #16 | `811b43a` | 远端 `main` 变更日志入库 | 1 | 309+ / 0- |
| #17 | `812bd63` | M2 收口四工作包 | 9 | 2345+ / 0- |
| #18 | `46b2d47` | 根治 AI 出非法牌（2 项 Critical） | 2 | 310+ / 19- |
| #19 | `f3b6df8` | 部署审批门 + PWA manifest 相对路径修复 | 2 | 29+ / 8- |
| #20 | `3ab2e80` | 门控复核与发布清单草案入库 | 2 | 467+ / 0- |
| #21 | `30e2b17` | CHANGELOG 补 #16–#20 + 发布前 canonical 五门复核 | 4 | 362+ / 101- |
| #22 | `fd5ba04` | B1 授权代签闭环 + §4.4 豁免留痕归档 | 3 | 160+ / 30- |
| #23 | `429f2aa` | 归档用户进 M3 拍板，3.1-2 留痕闭环 | 3 | 5+ / 5- |
| #24 | `f963d85` | M3 首批：A12/G7 严格双端 harness + 主屏退出体验修复 | 11 | 1212+ / 81- |
| **分段加总** | — | — | **82**（含跨批重复） | **9904+ / 1267-** |
| **总体净变更** | `8d26cce..f963d85` | — | **55** | **9734+ / 1097-** |

> 分段加总比净变更多 27 个文件计数、多 170 行插入、多 170 行删除，原因见 §4.1，属正常现象，不是数据错误。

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

### 2.6 PR #16 · `811b43a` — 远端 `main` 变更日志入库（1 文件，309+ / 0-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| A | `docs/restructure/qa/CHANGELOG.md` |

**内容摘要**

- 分支 commit `18e4114` 新增本变更日志首版（309 行），覆盖 `8d26cce..d0e225b` 的 5 批 PR / 36 文件 / 4689+ / 1007-，含总体统计、分批明细、净结果清单、核对要点与 §5.1 发布门控判定。
- 首版 §5 已声明其中 lint / build / Vitest / Playwright 四行为**引用本轮已有质量门结论、汇编过程未重跑**；本次续写沿用该诚实性口径并扩充为 §5.0。

### 2.7 PR #17 · `812bd63` — M2 收口四工作包（9 文件，2345+ / 0-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `.gitignore` |
| A | `docs/restructure/qa/m2-closeout-playtest.md` |
| M | `package-lock.json` |
| M | `package.json` |
| A | `tests/e2e/m2c-interaction.spec.ts` |
| A | `tests/e2e/m2c-parity-harness.spec.ts` |
| A | `tests/guandan/m2-closeout-core-search-coverage.spec.ts` |
| A | `tests/guandan/m2-closeout-learning-coverage.spec.ts` |
| M | `vitest.config.ts` |

**内容摘要**（依据分支 commit `7742df7` 提交说明）

- **组件层交互矩阵（C9–C11/C16）**：`tests/e2e/m2c-interaction.spec.ts`（639 行 / 9 例），真实 DOM 点击 + React Fiber 只读 hooks 状态断言，连跑 3 轮 9/9；3 处不可达分支如实判 INCOMPLETE。
- **A12/G7 双端 harness**：`tests/e2e/m2c-parity-harness.spec.ts`（364 行 / 9 例），L1 同源轨迹等价 PASS（3 seed × 19 字段 diffs=0）；**L3 严格双端 UI 快照判 INCOMPLETE**（需 `src/` 钩子 + 房间服务，未擅动），登记 3 项真实不一致。
- **G10 coverage**：锁版 `@vitest/coverage-v8@2.1.9`，`vitest.config.ts` 加四维 80% 阈值（掼蛋引擎层 5 文件、all 默认、无 perFile）；补 43 例真断言（151 expect、期望硬编码）。
- **Playtest 报告**：`docs/restructure/qa/m2-closeout-playtest.md`（288 行），G8 实采 1200 局 / 160141 次决策，发现 2 项既有 AI 引擎 Critical；G8 梯度 INCOMPLETE，人工签收留空白模板（§4.2 8 字段）。
- `.gitignore` 补 `coverage/` 与 vitest 临时配置产物。
- 提交说明所列质量门（lint 0 / build 0 / Vitest 118/118 / coverage EXIT=0 / Playwright 58 passed + 1 skipped）为**引用该批主理人独立实跑结论**，本次续写未重跑。

### 2.8 PR #18 · `46b2d47` — 根治 AI 出非法牌（2 文件，310+ / 19-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `src/engine/guandanAI.ts` |
| A | `tests/guandan/m2-closeout-critical-regression.spec.ts` |

**内容摘要**（依据分支 commit `ed8bd36` 提交说明）

- 修复 Playtest 1200 局实采发现的 **102 次非法动作 / 8.50% 对局**；主理人以独立脚本重建采集循环复现；根因非 M2 归一回归，但归一后影响面扩到单机人机模式。
- 根因① `aiLead` 冲刺分支 `pairsNow` 未排除王（`groupByR` 把双王归为 length=2 组，`analyzePlay` 的 PAIR 要求 `c.k===undefined`），残局 2–5 张必走冲刺分支时打出双大王 / 双小王（85 例）。
- 根因② `decideBomb` / `aiFollow` 用 `bombCandidates` 元数据合成 `PlayInfo` 传给 `canBeat`，5/6 张组以大炸名义通过校验但只返回 4 张（17 例）；新增 `bombBeatInfo` 用 `analyzePlay(cards)` 真实牌型比牌替换 8 处合成 info 点，`aiDecide` 出口补不变量。
- **不改 `gdApplyTurn`**：联机六重守卫与服务端 `validatePlay` 在调用前已校验。
- 回归：8 例 golden（两组确定性残局 + 根因固化 + 防过度修复的合法 4 炸 + 186 局不变量）；**1200 局复采非法动作 102/102 → 0/0**。
- 提交说明所列质量门（lint 0 / build 0 / Vitest 126/126 / coverage 94.26,94.02,93.24,94.26 / Playwright 58 passed + 1 skipped）为**引用该批主理人独立实跑结论**，本次续写未重跑。

### 2.9 PR #19 · `f3b6df8` — 部署审批门 + PWA manifest 相对路径修复（2 文件，29+ / 8-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `.github/workflows/deploy.yml` |
| M | `public/manifest.webmanifest` |

**内容摘要**（依据分支 commit `598d56b` / `cf43b82` 提交说明，运行期事实详见 §4.6）

- `598d56b` **发布审批门**：去掉 `on.push`，仅留 `workflow_dispatch` 作为唯一受控发布通道；`deploy` job 加 fail-closed `if: github.event_name == 'workflow_dispatch'`；此后任何 `main` / `master` 变更（含 PR 合并、回滚 revert）不再自动上线 GitHub Pages，发布必须手动 `gh workflow run deploy.yml --ref main`，SOP 与维护约束写在 workflow 文件头注释。依据 `m2-closeout-gate-review.md` §4.4 与 `m2-closeout-release-checklist.md` §3.3-1 / D-R3 的「发布签字须单独人工审批」。
- `cf43b82` **PWA 相对路径修复**：GitHub Pages 项目站点部署于 `/chesskids-app/` 子路径，而 `public/manifest.webmanifest` 的 `start_url` / `scope` / `icons` 使用绝对路径 `/`，iOS「添加到主屏幕」后解析到域名根而 404，图标亦 404；Vite `base='./'` 会重写 `index.html` 资源引用但原样复制 `public/` 内容，形成双轨错位。改用相对 `./` 后 `start_url` / `scope` 解析到 `/chesskids-app/`，4 个图标目标线上均 200。
- 该 PR 是**唯一含 2 个分支 commit 的批次**，故 §0 的 commit 口径为 10 merge + 11 分支 commit。

### 2.10 PR #20 · `3ab2e80` — 门控复核与发布清单草案入库（2 文件，467+ / 0-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| A | `docs/restructure/qa/m2-closeout-gate-review.md` |
| A | `docs/restructure/qa/m2-closeout-release-checklist.md` |

**内容摘要**（依据分支 commit `d182a57` 提交说明）

- `docs/restructure/qa/m2-closeout-gate-review.md`（226 行）：严守真残余门控复核，**CONCERNS 判定**与 §4.4 四条豁免前提；B1 人工 Playtest 签收与用户拍板留痕为唯一硬阻塞（MISSING），B2–B5 挂账。
- `docs/restructure/qa/m2-closeout-release-checklist.md`（241 行）：Phase 7 发布清单草案，**go/no-go = NO-GO**；发布签字须单独人工审批，调试预览链接不等于正式上线。
- 两份均为**建议性门控 / 草案性质**，不构成发布授权，不对外宣称「M2 归一完成」；本批次为纯文档入库，不改动运行时代码。

### 2.11 PR #21 · `30e2b17` — CHANGELOG 补 #16–#20 + 发布前 canonical 五门复核（4 文件，362+ / 101-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `.gitignore` |
| M | `docs/restructure/qa/CHANGELOG.md` |
| A | `docs/restructure/qa/m2-closeout-prerelease-gate.md` |
| M | `docs/restructure/qa/m2-closeout-release-checklist.md` |

**内容摘要**（依据分支 commit `a4f8c34` 提交说明）

- `docs/restructure/qa/CHANGELOG.md` 第一次续写，覆盖扩张到 `8d26cce..3ab2e80`（PR #11–#20），由 309 行扩到 445 行。
- `docs/restructure/qa/m2-closeout-prerelease-gate.md`（116 行）：发布前 canonical 五门实跑证据登记，lint / build / Vitest / coverage / Playwright 五门 EXIT 全 0，Playwright 58 passed / 1 skipped。
- `docs/restructure/qa/m2-closeout-release-checklist.md` 同步状态；`.gitignore` 补 `vite.config.ts.timestamp-*.mjs`。
- 本批次为纯文档入库，不改动运行时代码。

### 2.12 PR #22 · `fd5ba04` — B1 授权代签闭环 + §4.4 豁免留痕归档（3 文件，160+ / 30-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `docs/restructure/qa/m2-closeout-playtest.md` |
| M | `docs/restructure/qa/m2-closeout-release-checklist.md` |
| A | `docs/restructure/qa/m2-closeout-signoff.md` |

**内容摘要**（依据分支 commit `88fed07` 提交说明）

- `docs/restructure/qa/m2-closeout-signoff.md`（122 行）：逐字收录用户 §4.4 豁免留痕原文与署名「晨晨2026.12.20」，逐条核对四项前提，登记 B2–B5 责任人与排期。
- `m2-closeout-playtest.md` 的 S1 / S6 改判 ADEQUATE（**用户授权代签，非原始逐项观察记录**），S10 补入「进 M3」。
- `m2-closeout-release-checklist.md` 记录 3.1-1 / 3.1-2 / 3.1-3 完成、3.1-4 待用户；**go/no-go 仍为 NO-GO，发布签字仍是独立门**。
- 本批次为纯文档入库，不改动运行时代码。

### 2.13 PR #23 · `429f2aa` — 归档用户进 M3 拍板（3 文件，5+ / 5-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| M | `docs/restructure/qa/m2-closeout-playtest.md` |
| M | `docs/restructure/qa/m2-closeout-release-checklist.md` |
| M | `docs/restructure/qa/m2-closeout-signoff.md` |

**内容摘要**（依据分支 commit `e9985a1` 提交说明）

- 把用户「进M3」拍板与 3.1-2 状态同步到签收表、发布清单与豁免留痕归档，三份文档各 1 行改动。
- 属状态留痕闭环，不改判门控、不构成发布签字。

### 2.14 PR #24 · `f963d85` — M3 首批：A12/G7 严格双端 harness + 主屏退出体验修复（11 文件，1212+ / 81-）

**文件清单（name-status）**

| 状态 | 路径 |
|---|---|
| A | `docs/restructure/qa/m3-b2-parity-harness.md` |
| A | `docs/restructure/qa/m3-standalone-exit-ux-report.md` |
| M | `server/guandan.js` |
| M | `server/index.js` |
| M | `src/App.tsx` |
| M | `src/modules/GuandanGame.tsx` |
| M | `src/modules/GuandanOnlineGame.tsx` |
| M | `src/styles/global.css` |
| M | `src/utils/fullscreen.ts` |
| M | `tests/e2e/m2c-parity-harness.spec.ts` |
| A | `tests/e2e/m3-standalone-exit.spec.ts` |

**内容摘要**（依据分支 commit `e60c902` 提交说明与主理人独立复核）

- **B2 · A12/G7 严格双端 UI 快照 harness**：`tests/e2e/m2c-parity-harness.spec.ts` 把原 `[INCOMPLETE]` 的 L3 占位替换为真实严格比对——DEV 编译期门控测试钩子 `window.__GD_TEST_HOOKS__`、服务端 `GD_TEST_SEED` / `GD_TEST_FIRST_SEAT` 确定性注入、3 回合 19 字段逐字段 diff + DOM 状态比对。结果 **9 passed / 0 skipped**，`[L3 PASS] seed=66 transport=server turns=3 fields=19 skipped=0`。证据级别为 **L3 严格双端 UI 快照等价**，仅覆盖 server 权威通道、仅 3 回合，不含 P2P 降级与整局结算分支。
- **主屏退出体验修复**：针对「添加到桌面图标后部分界面关闭退出有问题」，修 D-02（`onExit=goHome` 的 SPA 分支跳过清理，`ios-immersive` 残留致 header 不可见）与 D-01（`floating` 默认 true 隐藏 header，牌桌内 🏠 不可见）；改为单一 `handleExit()`、`goHome()` 幂等兜底清 `gd-float-active` 并 `exitFullscreen()`、牌桌内常驻 `.gd-home-back`、standalone 文案分支、卸载成对清理，去掉 `window.close()` 后 150ms 跳首页的竞态。
- `tests/e2e/m3-standalone-exit.spec.ts`（290 行 / 14 用例）为退出体验回归护栏，修复前 D-01 / D-02 红灯，修复后 14/14 通过；合并跑退出 UX + 双端 harness **23 passed / 0 skipped**，未用 retries / skip / 放宽断言。
- `docs/restructure/qa/m3-b2-parity-harness.md`（75 行）与 `m3-standalone-exit-ux-report.md`（251 行）为两份交付报告，后者 §11 保留原始 FAIL 清单并附修复复验。
- **边界如实登记**：本批不宣称「M2 归一完成」；门控仍 CONCERNS、go/no-go 仍 NO-GO、发布签字仍是独立门；7 项真机待验未闭环；CSS 双轨 `!important` 结构未根治。生产产物三个测试钩子标识计数均为 0，无泄漏。

---

## 3. 最终净结果清单（按类别，带行数）

> 口径：`git diff --numstat 8d26cce 3ab2e80`（**截至 PR #20 的第一次续写口径**）。新增类的行数即插入行数；修改类给出「变更行数 = 插入 + 删除」。12 新增文档 + 5 新增源码 + 14 新增测试 / 测试配置 + 16 修改 = **47 文件**（其中「新增测试 / 测试配置 14」含 `vitest.config.ts` 配置 1 项）。相对首版（36 文件）新增 11 项：4 份文档（`CHANGELOG.md`、`m2-closeout-playtest.md`、`m2-closeout-gate-review.md`、`m2-closeout-release-checklist.md`）、5 个测试 spec、2 个修改文件（`.github/workflows/deploy.yml`、`public/manifest.webmanifest`）。本表行数均为**截至 #20 入库时**的值；#21–#24 新增的 8 个文件与已有文件的行数变化见 §3.5。

### 3.1 新增文档（12）

| 路径 | 行数 |
|---|---|
| `docs/restructure/qa/CHANGELOG.md` | 309（本文件；本次续写后行数增加） |
| `docs/restructure/qa/m2-acceptance-checklist.md` | 295 |
| `docs/restructure/qa/m2-closeout-playtest.md` | 288 |
| `docs/restructure/qa/m2c-acceptance-checklist.md` | 283 |
| `docs/restructure/qa/m2-closeout-release-checklist.md` | 241（本次状态同步后行数增加） |
| `docs/restructure/qa/m2-closeout-gate-review.md` | 226 |
| `docs/restructure/archive/HANDOFF.md` | 112 |
| `docs/restructure/qa/m1-acceptance-checklist.md` | 106 |
| `docs/restructure/qa/m1-delivery-report.md` | 99 |
| `docs/restructure/qa/m2a-delivery-report.md` | 96 |
| `docs/restructure/qa/m2c-delivery-report.md` | 94 |
| `docs/restructure/qa/m2b-delivery-report.md` | 85 |

### 3.2 新增源码（5）

| 路径 | 行数 |
|---|---|
| `src/engine/guandan/selection.ts` | 177 |
| `src/components/StandaloneGuide.tsx` | 86 |
| `src/styles/standalone-guide.css` | 89 |
| `src/utils/standalone.ts` | 72 |
| `src/modules/guandan/useGdHint.ts` | 55 |

### 3.3 新增测试与测试配置（14）

| 路径 | 行数 |
|---|---|
| `tests/e2e/m2c-interaction.spec.ts` | 639 |
| `tests/guandan/m2b-state-unification.spec.ts` | 497 |
| `tests/guandan/m2c-ai-decision-equivalence.spec.ts` | 464 |
| `tests/guandan/m2c-hint-cycle.spec.ts` | 424 |
| `tests/guandan/m2-closeout-learning-coverage.spec.ts` | 404 |
| `tests/e2e/m2c-parity-harness.spec.ts` | 364 |
| `tests/guandan/m2c-selection-unification.spec.ts` | 263 |
| `tests/guandan/m2-closeout-critical-regression.spec.ts` | 262 |
| `tests/guandan/m1-layout.spec.ts` | 253 |
| `tests/guandan/m2-closeout-core-search-coverage.spec.ts` | 140 |
| `tests/guandan/room-a-strike.spec.ts` | 122 |
| `tests/guandan/room-finished.spec.ts` | 108 |
| `tests/guandan/core-smoke.spec.ts` | 78 |
| `vitest.config.ts` | 39 |

### 3.4 修改（16）

| 路径 | 变更行数 | 插入 / 删除 |
|---|---|---|
| `src/modules/GuandanGame.tsx` | 993 | 118 / 875（大幅删减内联 AI / `commitTurn`） |
| `package-lock.json` | 971 | 961 / 10 |
| `src/modules/GuandanOnlineGame.tsx` | 159 | 53 / 106 |
| `src/styles/guandan-stage.css` | 109 | 102 / 7 |
| `src/engine/guandanAI.ts` | 85 | 65 / 20（PR #13 归一 + PR #18 Critical 修复） |
| `src/utils/fullscreen.ts` | 37 | 29 / 8 |
| `.github/workflows/deploy.yml` | 25 | 23 / 2（审批门） |
| `public/manifest.webmanifest` | 12 | 6 / 6（相对路径修复） |
| `.gitignore` | 9 | 9 / 0 |
| `src/components/GuandanResultPanel.tsx` | 8 | 4 / 4 |
| `src/engine/guandan/room.ts` | 7 | 5 / 2 |
| `package.json` | 5 | 4 / 1 |
| `index.html` | 4 | 3 / 1 |
| `src/App.tsx` | 4 | 3 / 1 |
| `src/components/index.ts` | 2 | 2 / 0 |
| `src/main.tsx` | 1 | 1 / 0 |

> §3.1 表中 `CHANGELOG.md` / `m2-closeout-release-checklist.md` 的行数为**截至 #20 入库时**的行数（309 / 241）；后续续写与状态同步改动了这两份文档，改后口径见 §3.5。

### 3.5 本次续写增量（PR #21–#24，相对第一次续写新增 8 文件）

> 口径：`git diff --numstat 3ab2e80 f963d85`。新增 5 文件（4 文档 + 1 测试）、修改 3 文件（此前未进入本轮 diff 的运行时文件）。另有 4 份既有文档被续写 / 状态同步，行数变化一并列明。

**新增文件（5）**

| 路径 | 行数 | 来源批次 |
|---|---|---|
| `docs/restructure/qa/m2-closeout-prerelease-gate.md` | 116 | #21 |
| `docs/restructure/qa/m2-closeout-signoff.md` | 122 | #22 |
| `docs/restructure/qa/m3-b2-parity-harness.md` | 75 | #24 |
| `docs/restructure/qa/m3-standalone-exit-ux-report.md` | 251 | #24 |
| `tests/e2e/m3-standalone-exit.spec.ts` | 290 | #24 |

**新增修改文件（3，此前区间内未改动）**

| 路径 | 变更行数 | 插入 / 删除 | 来源批次 |
|---|---|---|---|
| `src/styles/global.css` | 53 | 53 / 0 | #24 |
| `server/guandan.js` | 37 | 31 / 6 | #24 |
| `server/index.js` | 6 | 6 / 0 | #24 |

**既有文档行数变化（4，不新增文件计数）**

| 路径 | 截至 #20 | 截至 #24（`f963d85`） | 变化来源 |
|---|---|---|---|
| `docs/restructure/qa/CHANGELOG.md` | 309 | 445（本次续写后进一步增加） | #21 第一次续写 + 本次第二次续写 |
| `docs/restructure/qa/m2-closeout-release-checklist.md` | 241 | 256 | #21 / #22 / #23 状态同步 |
| `docs/restructure/qa/m2-closeout-playtest.md` | 288 | 289 | #22 / #23 签收状态同步 |
| `docs/restructure/qa/m2-closeout-signoff.md` | —（#22 新增） | 122 | #23 「进 M3」状态同步 |

> 本文件在本次续写过程中的行数增加属**工作区未提交改动**，不在 `8d26cce..f963d85` 的已提交 diff 口径内；如后续提交，属下一次 PR 的交付内容。

---

## 4. 核对要点与已知风险

### 4.1 分段加总 ≠ 总体净变更（170 行差额）

| 口径 | 文件计数 | 插入 | 删除 |
|---|---|---|---|
| 14 批分段加总 | 82 | 9904 | 1267 |
| 总体净变更 | 55 | 9734 | 1097 |
| 差额 | 27 | 170 | 170 |

`src/modules/GuandanGame.tsx`、`src/styles/guandan-stage.css`、`src/engine/guandanAI.ts`、`vitest.config.ts` 等文件被多批反复修改，分段 diff 对同一文件的中间态重复计数；尤其 `CHANGELOG.md` 由 #16 新增、#21 / 本次续写两次改写，`m2-closeout-release-checklist.md` 在 #20 / #21 / #22 / #23 四次修改，重复计数更明显。**差额属正常，不是数据错误**；对外引用总体数字时应使用 9734+ / 1097-，回溯单批交付内容时使用 §2 的分批数字（首版口径 4689+ / 1007- 仅对应 `8d26cce..d0e225b`；第一次续写口径 8158+ / 1043- 仅对应 `8d26cce..3ab2e80`）。

### 4.2 `HANDOFF.md` 误入库与归档处置

- `docs/restructure/HANDOFF.md` 曾随 PR #11 误入远端 `main`；PR #15 以 `R083` 移入 `docs/restructure/archive/HANDOFF.md` 并加「历史归档 · 已失效 / DO NOT FOLLOW」标注。
- 远端 `main` 中旧路径 `docs/restructure/HANDOFF.md` **已不存在**；`docs/restructure/qa/m2a-delivery-report.md` 已补记矛盾说明与现行依据。
- 由于旧路径是**在本轮区间内**才新增的，从 `8d26cce` 到 `d0e225b` 的总体 `name-status` 只显示 `A docs/restructure/archive/HANDOFF.md`，不显示 `R083`；`R083` 只在 PR #15 的 `merge^1..merge` 分批口径中可见。核对时勿据此判定归档未执行。
- 现行依据为 `docs/restructure/qa/` 下各交付报告与验收清单、`tests/guandan/` 下回归用例，**不得引用归档文中的任何状态与指令**。

### 4.3 基线为 grafted 浅克隆边界

`8d26cce` 是 `origin/main` 的浅克隆 grafted 边界（PR #5 merge），其父历史在本地不可见。本清单覆盖的是 `8d26cce..f963d85` **本轮工作引入的全部改动**，不是仓库自诞生起的完整历史；不可用于追溯更早版本的变更，也不包含 §4.6 的运行期部署记录。

### 4.4 未入库的规划文档（5 项）

以下 5 个规划文档仍只在 `archive/pre-merge-main` 分支，未进入本轮 `main` 变更范围：

- `README.md`
- `industry-benchmark.md`
- `guandan-refactor-plan.md`
- `guandan-gdd-ux.md`
- `guandan-qa-plan.md`

### 4.5 挂账事项（本轮未收口）

| 归属 | 挂账内容 | 状态（截至 #24） |
|---|---|---|
| M2 收口 · B1 | 人工 Playtest 签收与用户拍板留痕 | **已收口**：用户授权代签（S1/S6 判 ADEQUATE）、§4.4 豁免留痕归档（PR #22）、进 M3 拍板归档（PR #23） |
| M2 收口 · B2 | A12/G7 严格双端快照 | **已收口**：L3 从 INCOMPLETE 到 PASS（PR #24，9 passed / 0 skipped）；残留边界：仅 server 通道、仅 3 回合、不含 P2P 与整局结算 |
| M2 收口 · B3 | G8 四档梯度 | 仍挂账 |
| M2 收口 · B4 | M1-4 / M1-5 补证 | 仍挂账 |
| M2 收口 · B5 | C7④⑤ / A11 / 三端矩阵 / 弱网 | 仍挂账 |
| M3 首批 · 真机 7 项 | iOS 主屏 `window.close` 行为、返回文案、Android standalone 返回键、iPadOS 双状态退出、StandaloneGuide 9s 收起与 dismiss 隔离、牌桌 🏠 刘海/窄屏遮挡、返回后 tab/皮肤按钮恢复 | 新挂账（PR #24），待真机验收 |
| M3 结构根治 | `global.css` 与 `guandan-stage.css` 双轨 `!important` 覆盖归一 | 仍挂账 |

以上属 CONCERNS 级挂账，不影响本轮改动的合并，但需在后续里程碑排期，避免长期悬置。首版所列「Playtest / 组件层交互矩阵 / A12 双端 harness / coverage 阈值」已由 PR #17 入库，门控复核与发布清单草案由 PR #20 入库，B1 由 PR #22 / #23 收口，B2 由 PR #24 收口；**但门控判定仍为 CONCERNS、不得改判 PASS、不得对外宣称「M2 归一完成」，B1 代签与 B2 PASS 均不构成发布签字**（`m2-closeout-gate-review.md` §4.1 / `m2-closeout-release-checklist.md`）。

### 4.6 发布审批门与首次手动部署登记（运行期事实，不计入 diff 统计）

| 项 | 内容 | 证据 / 本轮核验 |
|---|---|---|
| 审批门 | PR #19 `598d56b`：`.github/workflows/deploy.yml` 去掉 `on.push`，仅留 `workflow_dispatch`；`deploy` job 加 fail-closed `if: github.event_name == 'workflow_dispatch'`。此后**任何 `main` / `master` 变更（含 PR 合并、回滚 revert）不再自动上线 GitHub Pages** | 分支 commit 说明 + 本轮只读 `cat .github/workflows/deploy.yml` |
| 手动发布 SOP | 发布必须由有权人手动发起并显式选 ref：`gh workflow run deploy.yml --repo hiwebtop2026/chesskids-app --ref main`（或 Actions 页面 Run workflow → Use workflow from: main）；SOP 与「不要恢复 `on.push`」维护约束写在 workflow 文件头注释；`github-pages` environment 的 `deployment_branch_policy` 仅允许 main 部署，为 dispatch 选错 ref 时的第二道防线 | workflow 文件头注释（本轮只读核验） |
| 依据 | `docs/restructure/qa/m2-closeout-gate-review.md` §4.4 与 `docs/restructure/qa/m2-closeout-release-checklist.md` §3.3-1 / D-R3 的「**发布签字须单独人工审批**」 | 两份文档已由 PR #20 入库 |
| **首次实机手动发布 run** | `50492012455`：`event=workflow_dispatch`、`head_sha=3ab2e80a4f78165c134f7a5c7ee818cf0cb7447f`（即 `3ab2e80`）、`status=completed`、`conclusion=success`；`build` 26s（ID `155796486751`）、`deploy` 10s（ID `155796639836`）；`created_at=2026-12-19T13:16:51Z`（21:16:51 +0800）、`updated_at=13:17:42Z` | **本轮只读实跑** `gh run view 50492012455 --repo hiwebtop2026/chesskids-app` 与 `gh api repos/hiwebtop2026/chesskids-app/actions/runs/50492012455`；**未发起任何 workflow run** |
| PWA 相对路径修复 | PR #19 `cf43b82`：GitHub Pages 项目站点部署于 `/chesskids-app/` 子路径，而 `public/manifest.webmanifest` 的 `start_url` / `scope` / `icons` 用绝对路径 `/`，iOS「添加到主屏幕」后解析到域名根而 404，图标亦 404；Vite `base='./'` 会重写 `index.html` 资源引用但原样复制 `public/` 内容，形成双轨错位。改用相对 `./` 后 `start_url` / `scope` 解析到 `/chesskids-app/` | 分支 commit 说明 + 本轮只读 `cat public/manifest.webmanifest` |
| 线上复核 | 项目路径 `https://hiwebtop2026.github.io/chesskids-app/` **200**；线上 `manifest.webmanifest` 的 `start_url` / `scope` 为 `./`，4 个图标目标（`icons/icon-192.png`、`icons/icon-512.png`、`chess-icon.svg`）均 **200**；域名根 `https://hiwebtop2026.github.io/` 为 **404**（项目站点无根页面，属预期现象，也是修复前 iOS 主屏 404 的根因证据） | **本轮只读实跑** `curl` 探测；未做任何写操作 |
| 口径边界 | 该次 run 是**部署审批门的实机验证 / 通道验证**，不是经用户发布签字的正式上线；门控仍 CONCERNS，发布签字仍须单独人工审批，go/no-go 仍为 **NO-GO**（见 `m2-closeout-release-checklist.md` §3 / §7） | `m2-closeout-release-checklist.md`；`m2-closeout-gate-review.md` §4.4 |

> GitHub Actions 对该 run 的 annotations 提示 `actions/checkout@v4` / `actions/configure-pages@v5` / `actions/setup-node@v4` / `actions/upload-artifact@v4` / `actions/deploy-pages@v4` 仍指向 Node.js 20，被强制运行在 Node.js 24（弃用告警）。本轮只登记告警，**不据此改 workflow、不改 `package.json`、不判失败**（run 的 `conclusion=success`）。

---

## 5. 质量门状态

### 5.0 诚实性口径（引用既有结论 / 本轮实跑）

| 类别 | 数值来源 | 本轮是否实跑 |
|---|---|---|
| lint / build / Vitest / coverage / Playwright 历史数值 | `docs/restructure/qa/m2-closeout-gate-review.md` §2.5 / §4.1、PR #17 / #18 提交说明（主理人独立复核）、`docs/restructure/qa/m2-closeout-playtest.md` | **未重跑**（引用既有结论） |
| M3 首批质量门（lint 0 / build 重跑 0 / 钩子泄漏 0 / Playwright 23 passed 0 skipped） | PR #24 提交说明与主理人独立复核、`docs/restructure/qa/m3-b2-parity-harness.md`、`m3-standalone-exit-ux-report.md` §11 | **未重跑**（引用主理人独立复核结论；本次续写未重新执行命令） |
| 1200 局复采 102/102 → 0/0、C7 golden 8 例 / 186 局不变量 | PR #18 `ed8bd36` 提交说明、门控 §4.3 C-1 / §2.5 | **未重跑**（引用既有结论） |
| 门控判定 CONCERNS、B1–B5 阻塞项 | `m2-closeout-gate-review.md` §4.1 / §4.2 | 引用，未改判 |
| `git` 统计（55 文件 / 9734+ / 1097-、29 commit、216 blob、各分批数字、name-status / numstat） | 本次续写**实际执行**的只读 `git diff` / `git log` / `git ls-tree` / `git rev-list` / `git tag -l` | **本轮实跑**（只读） |
| PR #23 / #24 合并状态与本地 main 对齐 | 本次续写前主理人执行的 `gh api -X PUT .../merge` 与 `git merge --ff-only`，本轮只读 `git log` / `gh api` 复核 | **合并为主理人执行、状态核验为本轮实跑**（只读；合并非本文件汇编动作） |
| 首次手动发布 run 与线上复核 | `gh run view` / `gh api` / `curl` 只读查询 | **本轮实跑**（只读；未调用 `gh workflow run`、未部署） |

| 验证项 | 命令 / 口径 | 结果 | 数值来源 / 本轮是否实跑 |
|---|---|---|---|
| 类型检查（lint） | `npm run lint`（`tsc --noEmit`） | ✅ 0 错误 | 引用门控 §2.4 与 M3 首批独立复核；**未重跑** |
| 构建 | `npm run build` | ✅ 重跑 EXIT=0；首次 EXIT=1 属沙箱守卫抖动（门控 §5 R2） | 引用门控 §2.4 / §5 R2 与 M3 首批独立复核；**未重跑** |
| Vitest 全量 | `npx vitest run` | ✅ **10 文件 / 126 passed** | 引用门控 §2.4 / §4.1；**未重跑** |
| 覆盖率 | `npx vitest run --coverage` | ✅ **94.26 / 94.02 / 93.24 / 94.26**（阈值 80%） | 引用门控 §2.5 / §5 R6；**未重跑** |
| Playwright 历史全套 | `m1-layout.spec.ts` + `m2c-interaction.spec.ts` + `m2c-parity-harness.spec.ts` | ✅ **58 passed / 1 skipped**；1 skipped 为当时 `m2c-parity-harness.spec.ts:363` 显式 `[INCOMPLETE]` 占位（该占位已由 PR #24 替换为真实 L3） | 引用门控 §2.5；**未重跑** |
| Playwright · M3 首批合并跑 | `m3-standalone-exit.spec.ts` + `m2c-parity-harness.spec.ts --reporter=line` | ✅ **23 passed / 0 failed / 0 skipped** | 引用 PR #24 主理人独立复核；**未重跑** |
| 生产产物钩子泄漏 | 逐模式计数 `__GD_TEST_HOOKS__` / `gdTestLcg` / `GD_TEST_HOOK_ENABLED` | ✅ 三者均 **0 文件** | 引用 PR #24 主理人独立复核；**未重跑** |
| 1200 局 Playtest 复采 | PR #18 复采 | ✅ 非法动作 **102/102 → 0/0** | 引用 PR #18 提交说明 / 门控 §4.3 C-1；**未重跑** |
| 总体净变更复核 | `git diff --stat 8d26cce f963d85` | ✅ 55 文件 / 9734+ / 1097-，与 §1 一致 | **本轮实跑**（只读 `git`） |
| 分批复核 | 各 `merge^1..merge` 的 `--stat` / `--name-status` | ✅ 14 批数字与 §1.1 / §2 一致 | **本轮实跑**（只读 `git`） |
| PR 合并状态复核 | `gh api repos/.../pulls/23` / `24` + `git log --oneline` | ✅ #23 / #24 均 `merged=true`、`state=closed`；本地 `main` = `f963d85` = `origin/main` | **本轮实跑**（只读查询；合并动作由主理人此前执行） |
| 首次手动发布 run | `gh run view 50492012455` / `gh api repos/hiwebtop2026/chesskids-app/actions/runs/50492012455` | ✅ `event=workflow_dispatch`、`head_sha=3ab2e80`、`conclusion=success` | **本轮实跑**（只读查询；未发起 run） |
| 线上复核 | `curl` 项目路径 / manifest / 图标 / 域名根 | ✅ 200 / `start_url`+`scope`=`./` / 图标 200 / 根 404 | **本轮实跑**（只读 `curl`） |

> **口径说明**：前 8 行（lint / build / Vitest / coverage / Playwright 历史 / Playwright M3 / 钩子泄漏 / Playtest）均为**引用既有结论或主理人独立复核结论**；CHANGELOG 首版汇编与本次续写过程均**未重跑**这些命令。末 5 行是本次续写实际执行的只读核验。不得以本表冒充质量门复跑，也不得把首次手动发布 run 当作质量门或发布签字证据（见 §5.1）。
>
> Vitest 10 文件的口径由 `vitest.config.ts` 锁定（coverage 分母为掼蛋引擎 5 文件，见门控 §5 R6）；`m1-layout.spec.ts` 与 `tests/e2e/` 下用例交由 Playwright 运行，不由 Vitest 收集。引用 coverage 时须注明分母。

### 5.1 发布门控判定

| 项 | 判定 |
|---|---|
| 本变更日志续写（#21–#24）交付 | **GO**（数据已与只读 `git` / `gh` / `curl` 核验一致，无 Blocker）；仅为**文档交付 GO**，不代表发布放行 |
| 部署审批门 | **已落地**（PR #19）：唯一受控通道 `workflow_dispatch`，首次手动发布 run `50492012455` success；**但 dispatch 不替代发布签字**。PR #21–#24 合并未触发任何自动部署，审批门持续生效 |
| 上线 / 热修 / 回滚等高影响动作 | **未经用户单独审批不得执行**；本文档不构成任何上线授权或发布签字 |
| M2 门控 | 仍为 **CONCERNS**（`m2-closeout-gate-review.md` §4.1）；B1 代签、§4.4 豁免留痕、进 M3 拍板、B2 L3 PASS 均**只解除各自阻塞，不改判门控**；发布清单 go/no-go 仍为 **NO-GO**；不得对外宣称「M2 归一完成」 |
| M3 首批（PR #24） | **代码已合入 main**；L3 双端 harness PASS、退出 UX 14/14 通过；但真机 7 项待验、B2 仅 server 通道 / 仅 3 回合、CSS 双轨未根治；**不宣称 M3 完成** |
| 发布签字 | **独立门，仍待用户显式书面审批**（文字 + 日期 + 署名）；任何 `workflow_dispatch` 前必须完成；本文档、B1 代签、豁免留痕、进 M3、质量门全绿均不构成发布签字 |
| 遗留 CONCERNS | §4.5 挂账（B3 / B4 / B5 / M3 真机 7 项 / CSS 双轨）与门控 §4.2，按门控 §6 的 P0/P1/P2 排期，不擅自改判 |

---

*汇编与续写：路远行 · 游戏发布与运营管理师 · 游戏开发工作室。数据来源为远端 `main` 只读核验（`8d26cce..f963d85`）、各 PR 提交说明、`gh` / `gh run` 只读查询与 `curl` 线上复核；质量门数值均为引用既有结论或主理人独立复核、本轮未重跑。本次续写前主理人已按用户拍板完成 PR #23 / #24 合并与本地 `main` fast-forward（合并动作非本文件汇编）；本次续写仅修改本文件。未执行任何部署 / 发布工具调用，未定版或打 tag。*
