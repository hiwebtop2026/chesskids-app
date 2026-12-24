# M3 首批 · Phase 7 门 2 最终 QA 门控复核与判定（QA-GD-M3-FINAL-SIGNOFF）

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M3-FINAL-SIGNOFF（严守真 / quality-lead 质量负责人） |
| 日期 | 2026-12-20 |
| 文档性质 | **Phase 7 门 2 最终 QA 门控复核记录（建议性门控）**；**QA 签字 ≠ 发布放行**，不构成发布签字、上线/部署授权，不改判既有门控与 go/no-go |
| 依据 | `docs/restructure/qa/m2-closeout-gate-review.md` §4.1 / §4.2 / §0 阈值；`docs/restructure/qa/m2-closeout-release-checklist.md` §3.1 / §3.2 / §7（NO-GO）；`docs/restructure/qa/m3-b2-parity-harness.md`；`docs/restructure/qa/m3-standalone-exit-ux-report.md` §10/§11；`docs/restructure/qa/m2c-acceptance-checklist.md` §0 / §6 第 5 条 |
| 环境 / HEAD | `/Volumes/MACDATA/wbworkspace/chesskids-app`；`31ea215`（main = origin/main，工作区干净）；`export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`（node v22.23.4）；Vitest 2.1.9 + `@vitest/coverage-v8`、Playwright 1.44.1 + Chromium；dev server `127.0.0.1:3000` 常驻（HTTP 200），harness 自拉 3001 ws 实例，本轮**未启停服务** |
| 复核范围 | PR #23（`429f2aa`，进 M3 拍板归档）、PR #24（`f963d85`，M3 首批代码）、PR #25（`31ea215`，CHANGELOG 续写）合入后的独立质量门实跑、B2 L3 证据核验、退出 UX 14 用例核验、生产产物钩子泄漏核验 |
| 边界 | 未改 `src/` / `tests/` / 配置 / workflow；未改 `m2-closeout-gate-review.md` 的 CONCERNS 判定与发布清单 NO-GO；未代发布签字、未触发 `workflow_dispatch` 或任何部署；未宣称「M2 归一完成」或「M3 完成」；未执行任何 git 写操作；未加 `retries` / `test.skip` / 放宽断言 / 改 spec 凑绿 |
| 日志 | 全部位于 `/tmp/qa-m3-final-*.log`，不入库 |

---

## 1. 五道质量门独立实跑

| # | 命令（原样执行） | EXIT | 关键输出 | 是否重跑 |
|---|---|---|---|---|
| L1-a | `npm run lint`（`tsc --noEmit`） | **0** | 零错误 | 否，首次通过 |
| L1-b | `npm run build`（`tsc && vite build`） | **0** | ✓ 147 modules transformed；`✓ built in 6.21s`；`dist/` 49 文件 | **否**；本轮**未出现** `node-safe-delete-shim` 守卫抖动，一次通过（与 gate-review §5 R2 的既往抖动不同，无需按口径重跑） |
| L2-a | `npx vitest run` | **0** | **10 文件 / 126 passed (126)**，0 failed suite（含 `m2-closeout-critical-regression.spec.ts` 8 条与 186 局 C7 不变量） | 否 |
| L2-b | `npx vitest run --coverage` | **0** | 126 passed；四维 **94.26 / 94.02 / 93.24 / 94.26**，阈值 80% 全过（详见 §1.1） | 否 |
| L3 | `npx playwright test tests/e2e/m3-standalone-exit.spec.ts tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | **0** | **23 passed / 0 failed / 0 skipped（1.3m）**；B2 L3 三回合 `fields=19 diffs=0`、DOM 手牌 26/25/21 张两端一致 | 否 |

### 1.1 Coverage 四维（分母为 `vitest.config.ts` 锁定的掼蛋引擎 5 文件）

| 维度 | 实测 | 阈值 | 逐文件要点 |
|---|---|---|---|
| Statements | **94.26%** | 80% | `guandanAI.ts` 93.30 / `guandanLearning.ts` 100 / `core.ts` 95.20 / `room.ts` 83.49 / `selection.ts` 100 |
| Branches | **94.02%** | 80% | 同上口径 |
| Functions | **93.24%** | 80% | 同上口径 |
| Lines | **94.26%** | 80% | 同上口径 |

> 口径限制沿用 gate-review §5 R6：高覆盖只覆盖引擎 5 文件，不代表组件/浏览器/真机层；本轮数值与 `3ab2e80` 基线完全一致。

### 1.2 历史 Playwright 全套补跑（发现失败，见 §2）

`npx playwright test tests/guandan/m1-layout.spec.ts tests/e2e/m2c-interaction.spec.ts tests/e2e/m2c-parity-harness.spec.ts tests/e2e/m3-standalone-exit.spec.ts --reporter=line` → **EXIT=1，73 tests：64 passed / 1 failed / 8 did not run（3.0m）**；失败项为 `tests/e2e/m2c-interaction.spec.ts:300` C16①。该命令是「如时间允许」的补跑项，但**结果必须计入判定**。

---

## 2. 全套失败定位（本轮最重要的真实发现）

| 步骤 | 命令 / 证据 | 结果 |
|---|---|---|
| 全套实跑（本轮） | 上述 4 spec 合并，2 workers | EXIT=1；`C16①` 失败：`page.evaluate: TypeError: Cannot read properties of undefined (reading 'key')`，栈在 `readAi (m2c-interaction.spec.ts:169:15)` 被 `:302` 调用；同文件 `test.describe.configure({ mode: 'serial' })`（`:41`）导致后续 8 例 `did not run` |
| 隔离复跑（本轮，非重试凑绿） | `npx playwright test tests/e2e/m2c-interaction.spec.ts --reporter=line --workers=1` | **EXIT=1，1 failed / 8 did not run**，同一错误、同一行号 → **可稳定复现，非 flaky**（按 §6 第 5 条隔离确认，未用 `retries` / `skip`） |
| 根因取证（本轮静态比对） | `git diff 3ab2e80 31ea215 -- src/modules/GuandanGame.tsx` 与 `tests/e2e/m2c-interaction.spec.ts:105–129` | 该 spec 用 React Fiber **硬编码 hook 序号**读组件内部状态（`hooks[0]/[1]/[13]/[35]` 等，`AI_READ` 的 `cyc = hooks[35].memoizedState.current`）；M3 为退出 UX 新增 `useLayoutEffect`、多个 `useEffect`、`handleExit` `useCallback` 等（`GuandanGame.tsx:209/214/221/227/233/267/346…`），hook 链整体位移，`hooks[35].memoizedState.current` 为空 → 读 `.key` 报错 |
| 归因结论 | — | **测试夹具/探针失效（fixture drift），非产品行为回归**：M3 的 B2/退出 UX 合并跑 23/23 全绿、14 退出用例全绿、19 字段 L3 diff=0；没有证据表明 `canPlay` / `doPlay` 守卫或提示循环行为回退。但夹具**未修复、未重跑全绿**，按 `m2c-acceptance-checklist.md` §0「Playwright 任一失败」严格阈值，**门 2 本次不得判 PASS** |

**阻塞项 B-NEW-1（P0，新发现）**：`tests/e2e/m2c-interaction.spec.ts` 的 hook 序号探针在 `31ea215` 失效，导致全套 1 failed + 8 did not run（serial 模式放大信号丢失）。修复方向（**须新任务授权，本任务未改任何 spec**）：把 C9–C16 的状态读取从硬编码 fiber 序号迁到 M3 已落地的 DEV `__GD_TEST_HOOKS__` 或稳定的可见 DOM/行为断言；修后原命令全套重跑全绿再复签。**不得**用 `retries` / `test.skip` / 放宽断言 / 改产品代码迁就探针。责任人建议：工程侧（提供稳定 DEV 钩子）+ 质量负责人（迁移夹具与复验）；排期：门 2 复签前（建议口径，非日历承诺）。

---

## 3. B2 L3 严格双端证据独立核验

| 核验项 | 本轮实测 / 读码结论 | 证据级别 |
|---|---|---|
| `[INCOMPLETE]` 占位是否被真实断言替换 | `tests/e2e/m2c-parity-harness.spec.ts:496` 为真实 `test('A12/L3：… 3 回合相同动作后 GDGameState 逐字段一致', …)`；旧 `test.skip(true, '[INCOMPLETE] A12…')` 已不存在。全文件 `grep test.skip / test.fixme` **0 命中**；无 `retries` 配置 | 本轮读码 + 合并跑 EXIT=0 |
| 19 字段逐字段 diff 是否真实 | `SNAPSHOT_FIELDS`（`:72–77`）列出 19 字段：`hands / level / current / lastPlay / lastPlayBy / turnStart / finished / roundPass / roundPlays / roundEnded / roundId / phase / winnerTeam / resultText / playerNames / aStrikes / tributePlan / gongMessage / handCounts`；`snapshot()` 稳定序列化、`diffSnapshots()` 过滤差异，`assertParity()` 先断言 `diffs === []`，再显式 `hands/current/lastPlay/finished` 四项（`:482–494`） | 本轮读码，断言强于「只挑部分字段比」 |
| DOM 比对是否真实存在 | `readDom()`（`:432–441`）取手牌 `aria-label`、`.gd-seat-count`、轮次提示、牌桌存在性；每回合断言两端 `handLabels / counts / turnHint` 相等（`:559–565`） | 本轮读码 + 运行日志 |
| 实跑结果 | 合并跑 L3 日志：`action=13 fields=19 diffs=0 dom=26张`、`action=74 … dom=25张`、`action=50,65,24,11 … dom=21张`，`[L3 PASS] seed=66 transport=server room=H4QYVL turns=3 fields=19 skipped=0`；全套补跑中 L3 亦 PASS（另一 room 号） | **本轮实跑 ADEQUATE**（两次独立运行） |
| 超时设置的性质 | `test.setTimeout(120_000)`（`:498`）仅为容纳真实 AI 托管等待，**不是** retries、不是 skip、不是放宽断言；`waitForTimeout(1300)` 为发牌动画稳定等待，非断言阈值放宽 | 本轮读码澄清 |
| 证据边界（不得夸大） | 仅覆盖**服务端权威通道**（`transport==='server'`），不覆盖 PeerJS P2P 降级；仅 **3 个 seat0 回合**，不跑到 `phase==='over'`，进贡/打 A/升级分支仍由 L1 与既有单测覆盖；两端均为座位 0 可见投影，未绕过遮罩比对对手手牌；测试要求 3001 端口空闲 | 与 `m3-b2-parity-harness.md` §6 一致，属 **CONCERNS 级**，不因 23/23 全绿自动消除 |

**B2 核验结论**：L3 占位已由真实用例闭环，本轮两次实跑 PASS，A12/G7 的「严格双端 UI 逐字段 diff」证据**在本轮范围内 ADEQUATE**；但限于 server 通道 + 3 回合，不得据此宣称 A12/G7 全场景完成。

---

## 4. 退出 UX 14 用例与 D-01 / D-02 红转绿核验

| 核验项 | 结论 |
|---|---|
| 14/14 实跑 | 本轮合并跑中 `m3-standalone-exit.spec.ts` **14 passed / 0 failed / 0 skipped**；全套补跑中同样 14/14 通过；B3（`:104`）、D1（`:145`）均转绿 |
| D-01（B3）断言是否被改动 | 当前断言仍为 `.home-back-btn` **可见** → 点击 → `.app-home` 可见（`:104–111`），与 `m3-standalone-exit-ux-report.md` §10/§11.4 记录的红灯断言行号与语义一致；未发现删断言、改选择器为「只要 DOM 存在」或放宽可见性 |
| D-02（D1）断言是否被改动 | 当前断言仍为进入牌桌 `ios-immersive===true` → 菜单退出 → `ios-immersive===false` 且 `.app-header` **可见**（`:145–163`），与红灯记录一致；未发现放宽 |
| 修复真实性（读码） | `src/utils/fullscreen.ts:66–78` `exitFullscreen()` 幂等清 `ios-immersive` 并成对退出 native/webkit 全屏；`src/App.tsx:288–294` `goHome()` 先清 `gd-float-active` 再兜底 `exitFullscreen()`；`src/modules/GuandanGame.tsx:840` / `GuandanOnlineGame.tsx:1624` 在牌桌内新增常驻 `.home-back-btn gd-home-back`；`global.css:7139` 等为其样式。三道防线对应 D-02 根因，D-01 由常驻按钮解决 → **真实修复，非断言放宽** |
| 证据级别 | 红灯记录（引用 `m3-standalone-exit-ux-report.md` §10/§11.4，本轮未重跑红灯版本）+ 本轮源码/断言核对 + 本轮 14/14 实跑（绿）。**UA / viewport / `navigator.standalone` 均为模拟**，Playwright 1.44 无法伪造 `(display-mode: standalone)` 与 iOS 真全屏语义 |

---

## 5. 生产产物测试钩子泄漏核验

| 标识符 | 源码存在（DEV 门控） | 本轮 `dist/` 命中数 | 判定 |
|---|---|---|---|
| `__GD_TEST_HOOKS__` | `GuandanGame.tsx` / `GuandanOnlineGame.tsx` 均有 `interface Window` 声明与挂载，条件 `GD_TEST_HOOK_ENABLED = import.meta.env.DEV` | **0** | 无泄漏 |
| `gdTestLcg` | `GuandanGame.tsx` 中用于 `?test=1` 确定性牌堆 | **0** | 无泄漏 |
| `GD_TEST_HOOK_ENABLED` | 两模块均以 `import.meta.env.DEV` 定义 | **0** | 无泄漏 |

口径：本轮 `npm run build` 在 HEAD `31ea215`  freshly 生成 `dist/`（49 文件），逐标识符全文检索（`Grep` 工具 count 模式，三模式均 `No matches found`）；Vite 生产构建将 `import.meta.env.DEV` 常量折叠并摇树，DEV 钩子未进入产物。证据级别：**本轮实跑 + 本轮构建产物检索 ADEQUATE**。注意：这仅证明客户端 `dist/` 无钩子泄漏，不覆盖服务端 `GD_TEST_*` 环境变量的运行期配置（harness 自拉 3001 测试实例，不在生产链路）。

---

## 6. Phase 7 门 2 QA 判定：**FAIL（建议性门控）**

| 层 | 结果 | 证据级别 |
|---|---|---|
| L1 静态 | lint 0 / build 0（一次通过） | 本轮实跑 ADEQUATE |
| L2 引擎 | 126/126；coverage 四维 ≥80% | 本轮实跑 ADEQUATE |
| L3 M3 合并套件 | 23/23（B2 L3 + 退出 UX 14） | 本轮实跑 ADEQUATE |
| L3 历史全套回归 | **64 passed / 1 failed / 8 did not run，EXIT=1**；隔离复跑同错 | 本轮实跑 ADEQUATE，**FAIL 证据** |
| 钩子泄漏 | 三标识符 dist 0 命中 | 本轮实跑 ADEQUATE |
| 真机 / P2P / 整局 / 双轨 CSS | 未验 / 未覆盖 / 未根治 | 既有挂账 CONCERNS |

**判定理由**：`m2c-acceptance-checklist.md` §0 的 FAIL 阈值含「vitest / Playwright 任一失败（除已定位的夹具问题**并修复后重跑全绿**）」。本轮已定位为 B-NEW-1 夹具失效（hook 序号漂移），但**未修复、未重跑全绿**，故严格口径下门 2 不能判 PASS，也不能用 CONCERNS 掩盖一个可稳定复现的红灯。已闭环的两项 M3 交付（B2 L3、退出 UX 14 例）证据充分，但不抵消全套回归失败。

**阻塞项清单**

| # | 阻塞项 | 级别 | 证据级别 / 处置 |
|---|---|---|---|
| B-NEW-1 | `m2c-interaction.spec.ts` hook 序号探针失效；全套 1 failed + 8 did not run，隔离复跑同错 | **P0 / Blocking（门 2 复签前必须闭环）** | 本轮实跑 + 静态 diff；修夹具并全套重跑全绿，须新任务授权 |
| B-CONC-1 | 真机 7 项未验（主屏图标启动、`window.close` 行为、PWA standalone 返回桌面、iPadOS 双状态退出、StandaloneGuide 自动收起、`.gd-home-back` 刘海屏遮挡、返回后 tab/皮肤可点） | CONCERNS | 引用 `m3-standalone-exit-ux-report.md` §11.5；UA 模拟不可替代 |
| B-CONC-2 | B2 仅 server 通道、仅 3 个 seat0 回合、无整局到 `over`、无 P2P 降级 | CONCERNS | 本轮读码 + `m3-b2-parity-harness.md` §6 |
| B-CONC-3 | CSS 双轨 `!important` 未根治：`src/styles/global.css` 82 处、`src/styles/guandan-stage.css` 315 处（含 `.app-header{display:none!important}` 相关口径） | CONCERNS | 本轮计数 + M3 UI 项既有挂账 |
| B-CONC-4 | 既有挂账：B3 G8 四档梯度、B4 M1-4/M1-5 补证、B5 C7④⑤/A11/三端矩阵、flaky CI SOP | CONCERNS | 引用 gate-review §4.2 / §6；本轮未改变 |

---

## 7. 真机待验边界与既有门控一致性声明

1. **QA 签字 ≠ 发布放行**。本报告是 Phase 7 门 2 的**建议性门控判定**，不产生发布签字、不触发 `workflow_dispatch`、不构成上线/热修/回滚授权；发布签字仍须用户本人以显式文字 + 日期 + 署名单独给出（用户 2026-12-19 23:45 拍板「发布签字那一步单独审批，别被签收压了」）。
2. **不改判既有门控**：`m2-closeout-gate-review.md` §4.1 的 **CONCERNS** 判定未被修改、未被替代；本报告 FAIL 仅针对**本次门 2 最终 QA 复核的实跑结果**，不回写也不推翻原报告。`m2-closeout-release-checklist.md` 的 **go/no-go = NO-GO 不变**（B-NEW-1 使门 2 复签前提更不充分）。
3. **不宣称**「M2 归一完成」或「M3 完成」；B1 人工 Playtest 签收已按用户 2026-12-20 授权代拟并确认同意闭环（`m2-closeout-playtest.md` §4.2 正式签收表，S1 / S6 改判 ADEQUATE，**属用户授权代签 + 确认，非用户逐项亲笔填写的原始观察记录**；设备/局数/残局逐道/孩子原话未逐项提供，诚实性口径见 `m2-closeout-release-checklist.md` §3.1-1 / §7 第 1 条）。B1 闭环不替代发布签字，也不改判 CONCERNS / NO-GO。
4. **真机 7 项、B2 server-only/3 回合、CSS 双轨 `!important`** 均为 CONCERNS 级，不因五门全绿或 23/23 通过而自动消除；本轮 14/14 是 Playwright 桌面 Chromium（UA/视口模拟）实测，不等于 iOS/Android 真机结论。
5. 本轮**未执行任何 git 写操作**（commit / push / PR / reset / checkout）、未装依赖、未改任何 `src/` / `tests/` / 配置 / workflow、未启停 dev server、未触发部署；唯一写入仓库的文件为本报告。

---

## 8. B-NEW-1 修复与门 2 复签（QA-GD-M3-FIX-BNEW1-RESIGN）

> **阅读口径**：§1–§7 为 2026-12-20 初签时的原始记录（门 2 判定 **FAIL**，因 B-NEW-1 未修复），**保留不回写、不抹除历史红灯**；本节为 2026-12-22 用户授权闭环 B-NEW-1 后的**复签记录**，门 2 最终有效判定以本节 §8.4 为准。

### 8.1 任务与环境

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M3-FIX-BNEW1-RESIGN（P0 / Blocking；用户「请继续完成未完成的任务」授权闭环） |
| 日期 | 2026-12-22 |
| HEAD / 工作区 | `31ea215`（main = origin/main）；本任务代码改动留在工作区，**未执行任何 git 写操作**；dev server `127.0.0.1:3000` 由主理人维护，本轮未启停 |
| 修复目标 | 消除 `tests/e2e/m2c-interaction.spec.ts` 对 React Fiber hook 硬编码序号的依赖，使 C9–C16 夹具对未来 hook 链位移免疫，并让历史 Playwright 全套原命令重跑全绿 |

### 8.2 改动清单（严格限定在 DEV 门控与测试夹具）

| 文件 | 改动摘要 | 边界核验 |
|---|---|---|
| `src/modules/GuandanGame.tsx`（+21 / 若干 -） | 仅在 `if (!GD_TEST_HOOK_ENABLED) return;` 后的 DEV 门控 `api` 内新增只读 `getDebug()`（返回 `{ state: gdClone(game), selected, record }`）与 `inject()`（用同一 `gdNewGame(2, names, 1, 0, null, () => rng)` 重建同构局面并 `setGame`/`setSelected`）；`useEffect` deps 增加 `selected` | 非 DEV 门控区、玩法逻辑、`gdApplyTurn` **均未改动** |
| `src/modules/GuandanOnlineGame.tsx`（+23 / 若干 -） | 同一 DEV 门控 `api` 内新增 `getDebug()`（返回 `{ state, selected, status, mySeat, transport, role, players }`）与 `inject()`（设 `role='host'`、`transport='p2p'`、`status='playing'` 并注入同构 `GDOnlineState`）；deps 增加 `selected`/`players`；类型修正为 `GDOnlineState` | 同上；生产构建下 `import.meta.env.DEV` 常量折叠，钩子块摇树 |
| `tests/e2e/m2c-interaction.spec.ts`（252 行变更） | 删除 `FIBER_WALK` 与 `AI_READ` / `ONLINE_READ` 中的硬编码 hook 序号（`hooks[0]/[1]/[13]/[35]/[19]` 等）；`readAi()` / `readOnline()` 改用 `__GD_TEST_HOOKS__.local/online.getDebug()` 按名称读取；`injectAi()` / `injectOnline()` 改用 DEV `inject()`；仅 `useGdHint` 的 `cycleRef` 无法从组件直接暴露，改用 `FIND_CYCLE` **形状匹配**唯一 `{key, idx, beats}` ref（不依赖任何序号）；更新文件头与注释说明 | 9 个用例（C9–C16）数量、断言语义、真实 DOM 点击路径**保持不变**；未加 `retries` / `test.skip` / `test.fixme`，未删用例、未放宽或删断言 |
| `src/styles/guandan-stage.css`（+136） | **合法并行产物**（ENG-GD-M3-SORT-LAYOUT，用户要求参考腾讯大掼蛋图优化理牌效果），非本任务产物 | 本轮**未触碰、未回退、未修改**，在验收结果中如实登记 |

### 8.3 全套实跑与无回归确认表

| # | 命令（原样执行） | EXIT | 关键输出 | 备注 |
|---|---|---|---|---|
| 1 | `npx playwright test tests/e2e/m2c-interaction.spec.ts --reporter=line --workers=1` | **0** | **9 passed (55.9s)**，0 failed / 0 skipped | 隔离复跑，确认 B-NEW-1 夹具修复，非重试凑绿；`/tmp/qa-bnew1-interaction-isolated.log` |
| 2 | `npx playwright test tests/guandan/m1-layout.spec.ts tests/e2e/m2c-interaction.spec.ts tests/e2e/m2c-parity-harness.spec.ts tests/e2e/m3-standalone-exit.spec.ts --reporter=line` | **0** | **73 passed (5.2m)**，**0 failed / 0 skipped / 0 did not run** | 原命令全套验收，B-NEW-1 闭环；`/tmp/qa-bnew1-pw-full.log` |
| 3 | `npm run lint` | **0** | `tsc --noEmit` 零错误 | `/tmp/qa-bnew1-lint.log` |
| 4 | `npm run build` | **0** | `✓ built in 14.23s`；`dist/assets/GuandanGame-B8AJRI5h.js`、`dist/assets/GuandanOnlineGame-BIdp_dW8.js`、`dist/assets/index-BTk-39VE.js` 等 | 本轮**未出现**沙箱守卫抖动，一次通过；`/tmp/qa-bnew1-build.log` |
| 5 | `npx vitest run` | **0** | **10 文件 / 126 passed (126)** | `/tmp/qa-bnew1-vitest.log` |
| 6 | `npx vitest run --coverage` | **0** | 126 passed；四维 **94.26 / 94.02 / 93.24 / 94.26**，阈值 80% 全过 | 与 `3ab2e80` / `31ea215` 基线一致；`/tmp/qa-bnew1-coverage.log` |

**B2 合并跑与并行负载抖动（如实留痕）**

| 轮次 | 命令 | EXIT | 结果 |
|---|---|---|---|
| 首跑 | `npx playwright test tests/e2e/m3-standalone-exit.spec.ts tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | **1** | 22 passed / 1 failed；失败为 `m3-standalone-exit.spec.ts:55` A1 在 `:63` 等 `.app-home` `toBeVisible()` 5s 超时（`Expected: visible / Received: <element(s) not found>`）；同用例 `:62` 的 URL 断言已通过，属**入口/首页渲染未完成**，非行为或几何断言失败；`/tmp/qa-bnew1-b2-merged.log` |
| 隔离定位 | `npx playwright test tests/e2e/m3-standalone-exit.spec.ts --reporter=line --workers=1 --grep "A1 popup=gd-ai"` | **0** | **1 passed (19.7s)** → 按 §6 第 5 条确认属并行负载下的渲染时序抖动，非真实回归；未加 `retries` / `skip` / 放宽断言；`/tmp/qa-bnew1-a1-isolated.log` |
| 复跑 | 同上合并跑原命令 | **0** | **23 passed / 0 failed / 0 skipped (1.9m)**；B2 L3 `fields=19 diffs=0 dom=26/25/21张`，`[L3 PASS] seed=66 transport=server turns=3 skipped=0`；`/tmp/qa-bnew1-b2-merged-rerun.log` |

**生产产物钩子泄漏复核（本轮 `npm run build` 新产 `dist/`）**

| 标识符 | `dist/` 命中数 |
|---|---|
| `__GD_TEST_HOOKS__` | **0** |
| `gdTestLcg` | **0** |
| `GD_TEST_HOOK_ENABLED` | **0** |

### 8.4 门 2 复签判定：**PASS（建议性门控，仅针对本次最终 QA 复核）**

依据 `docs/restructure/qa/m2c-acceptance-checklist.md` §0「Playwright 任一失败（**除已定位的夹具问题并修复后重跑全绿**）」：B-NEW-1 已定位为 hook 序号夹具漂移并完成根因修复，全套原命令 **73/73 EXIT=0、0 failed / 0 skipped / 0 did not run**，隔离复跑 **9/9 EXIT=0**，五道质量门与 B2 合并跑、dist 钩子泄漏复核全部通过，无其它 Blocker → **Phase 7 门 2 由初签 FAIL 复签为 PASS**。

**残留边界（CONCERNS 级，不因门 2 复签 PASS 而消除）**

| # | 残留项 | 级别 / 说明 |
|---|---|---|
| B-CONC-1 | 真机 7 项未验（主屏图标启动、`window.close` 行为、PWA standalone 返回桌面、iPadOS 双状态退出、StandaloneGuide 自动收起、`.gd-home-back` 刘海屏遮挡、返回后 tab/皮肤可点） | CONCERNS；Playwright UA/viewport/`navigator.standalone` 模拟 ≠ 真机 |
| B-CONC-2 | B2 仅 server 通道、仅 3 个 seat0 回合、无整局到 `over`、无 P2P 降级 | CONCERNS；与 `m3-b2-parity-harness.md` §6 一致 |
| B-CONC-3 | CSS 双轨 `!important` 未根治（`global.css` 82 处、`guandan-stage.css` 315 处） | CONCERNS；并行理牌优化 CSS 未触碰 |
| B-CONC-4 | 既有挂账：B3 G8 四档梯度、B4 M1-4/M1-5 补证、B5 C7④⑤/A11/三端矩阵、flaky CI SOP；A1 并行负载渲染时序抖动 | CONCERNS；按 §6 第 5 条隔离复跑定位，禁止凑绿 |

**一致性声明**：`m2-closeout-gate-review.md` §4.1 的 **CONCERNS** 判定不变；`m2-closeout-release-checklist.md` 的 **go/no-go = NO-GO** 不变；门 2 复签 PASS **≠ 发布放行**，不代发布签字（仍须用户书面审批），不触发 `workflow_dispatch` 或任何部署；不宣称「M2 归一完成」或「M3 完成」；B1 人工 Playtest 签收已按用户 2026-12-20 授权代拟并确认同意闭环（`m2-closeout-playtest.md` §4.2 正式签收表，S1 / S6 改判 ADEQUATE，属授权代签 + 确认、非原始逐项观察记录），该闭环**不替代独立门发布签字**；本轮未做任何 git 写操作（代码改动留工作区，由主理人统一提交），未启停 dev server，未装依赖，未改 `src/styles/guandan-stage.css`。

---

*严守真 · 游戏开发工作室质量负责人 · QA-GD-M3-FINAL-SIGNOFF 初签 FAIL（2026-12-20，B-NEW-1 未修复）→ QA-GD-M3-FIX-BNEW1-RESIGN 复签 PASS（2026-12-22，建议性门控，仅针对本次最终 QA 复核，全套 73/73 EXIT=0）；原门控 CONCERNS 与 go/no-go NO-GO 不变；发布签字为独立门，由用户拍板。*
