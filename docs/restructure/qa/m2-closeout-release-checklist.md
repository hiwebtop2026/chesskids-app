# M2 收口 · 发布清单草案（RELEASE-GD-M2-CLOSEOUT-CHECKLIST）

| 项 | 内容 |
|---|---|
| Task ID | RELEASE-GD-M2-CLOSEOUT-CHECKLIST（路远行 / release-ops-lead · 游戏发布与运营管理师），主理人游承峰调度 |
| 日期 | 2026-12-19 |
| 文档性质 | **草案（Draft）· 待用户签收与拍板后生效**：仅做发布范围、补丁说明、上线清单、回滚预案、发布后验证与风险挂账的起草；**不构成发布授权，不执行发布 / 部署，不宣称「M2 归一完成」** |
| 依据 | `docs/restructure/qa/m2-closeout-gate-review.md` §3 / §4.1 / §4.2 / §4.4 / §5 / §6；`docs/restructure/qa/m2-closeout-playtest.md` §3 / §4.2 / §6；`docs/restructure/qa/CHANGELOG.md` §1 / §2 / §4.5 / §5.1；`docs/restructure/qa/m2c-delivery-report.md` §4；`git log` / `git diff --stat 8d26cce 46b2d47` / 各 merge commit 提交说明的只读核验；`index.html`、`public/manifest.webmanifest`、`package.json`、`.github/workflows/deploy.yml` |
| git 基线 | **HEAD `46b2d47`**（= `origin/main`，PR #18 合并，2026-12-19 19:56:54 +0800）；`git status --short` 仅有未跟踪的 `docs/restructure/qa/m2-closeout-gate-review.md`（严守真门控复核报告，本任务**未修改**） |
| 适用范围 | Phase 7 发布管理域：本轮 8 批 PR 的发布范围与版本建议、补丁说明、上线清单、回滚预案、发布后验证、风险与排期引用。**不涉及** A12/G7 双端 harness、G8 策略分层、`src/` 测试钩子、任何发布/部署执行动作 |
| 当前门控 | **CONCERNS**（`m2-closeout-gate-review.md` §4.1，建议性门控，不阻塞继续开发，**不得对外宣称「M2 归一完成」**）；唯一硬阻塞 **B1 人工 Playtest 签收与用户拍板留痕 MISSING**；发布签字须**单独人工审批** |
| 交付性质 | 唯一写入仓库的文件为本草案；其余为只读 `git` / 文档核验；未改 `src/`、任何 spec / 配置 / `package.json` / `.gitignore`、其它 docs 文件；未装依赖、未启停 dev server、未执行任何 git 写操作、未调用任何发布 / 部署工具 |

---

## 1. 发布范围与版本建议

### 1.1 本轮 8 批 PR 变更摘要

> 口径：`8d26cce..46b2d47`，**16 个 commit**（8 个 merge commit + 8 个分支单 commit），净变更 **43 文件 / 7662+ / 1035-**，当前 `main` 文件树 **209 blob**。分批内容取自各 merge commit 提交说明与 `docs/restructure/qa/CHANGELOG.md` §2；「用户可见」列仅供补丁说明归类，不表示已发布。

| PR | merge commit | 内容摘要 | 用户可见维度 |
|---|---|---|---|
| #11 | `7da32a6` | M1 七项体验救急 + M2a 两处引擎根因；新增 `vitest.config.ts` 与测试基线 | 体验修复 / 规则正确性 / 测试 |
| #12 | `7d0b631` | M2B 状态机归一：删 `commitTurn`、单机改用唯一 `gdApplyTurn` | 规则正确性（单机/联机口径一致） |
| #13 | `647de4f` | M2C 三项归一：`aiDecide` 统一、提示函数去重、选牌口径归一；理牌居中 | 规则 / AI 正确性 / 体验修复 |
| #14 | `a61ef61` | 横屏一键理牌布局根治 + iOS 全屏游玩引导（`StandaloneGuide` / `standalone.ts`） | 体验修复（横屏 / PWA） |
| #15 | `d0e225b` | `HANDOFF.md` 历史归档并加失效标注 | 文档（无玩家可见变化） |
| #16 | `811b43a` | 新增 `docs/restructure/qa/CHANGELOG.md`（远端 `main` 变更日志） | 文档（无玩家可见变化） |
| #17 | `812bd63` | M2 收口四工作包：`tests/e2e/m2c-interaction.spec.ts`、`tests/e2e/m2c-parity-harness.spec.ts`、coverage 阈值与 43 例真断言、结构化 Playtest 报告 | 测试与文档（无新增玩法） |
| #18 | `46b2d47` | 根治 AI 出非法牌（双王残局 / 小炸压大炸）2 项 Critical；`src/engine/guandanAI.ts` + `tests/guandan/m2-closeout-critical-regression.spec.ts` | **规则 / AI 正确性** |

**质量门现状（引用既有实跑，本草案未重跑）**：`npm run lint` 0、`npm run build` 0、Vitest 10 文件 126 passed、coverage 94.26 / 94.02 / 93.24 / 94.26（阈值 80%）、Playwright 全套 58 passed / 1 skipped；1200 局 Playtest 复采非法动作 **102/102 → 0/0**。详见 `m2-closeout-gate-review.md` §2.5 / §4.1。

### 1.2 版本建议（建议口径，**不得擅自定版**）

| 项 | 现状 / 建议 |
|---|---|
| 当前版本字段 | `package.json` 为 `"version": "1.0.0"`、`"private": true`；`git tag -l` 无 tag，仓库尚无发布标签体系 |
| 版本口径建议 | 建议把 `46b2d47` 标注为**「M2 收口候选构建 / release candidate」**，用构建号或候选标签（如 `1.0.0+build.46b2d47`、`v1.0.1-rc.1`）标识，避免与既有 `1.0.0` 混淆；正式版本号、是否升 patch / minor、是否打 tag 由**用户拍板** |
| 版本与门控关系 | 门控为 CONCERNS 且 B1 MISSING，**不建议**使用「正式版 / GA」口径对外；若按 §4.4 豁免放行，只能使用候选 / 调试口径并明令不得宣称「M2 归一完成」 |
| 本草案边界 | 只给口径建议，**未修改 `package.json`、未打 tag、未定版**；版本条目须在 CHANGELOG 补齐时一并留痕 |

### 1.3 与 CHANGELOG 的衔接

| 项 | 说明 | 状态 |
|---|---|---|
| 既有 CHANGELOG | `docs/restructure/qa/CHANGELOG.md` 覆盖 `8d26cce..d0e225b`（PR #11–#15），36 文件 / 4689+ / 1007-；§5.1 已声明「上线 / 热修 / 回滚等高影响动作未经用户单独审批不得执行」 | 已完成（既有文档） |
| PR #16 自身 | 即 CHANGELOG 入库，现有文档未自记该批次，属正常 | 已完成（事实登记） |
| **补记 #17 / #18** | PR #17（9 文件 / 2345+）与 PR #18（2 文件 / 310+ / 19-）**未补入 CHANGELOG**，含 `#17` 的 coverage 阈值、四工作包与 `#18` 的 2 项 Critical 闭环；发布前须补齐并写入版本条目 | **待成员**（须用户授权改文档） |
| 补丁说明取材 | 本草案 §2 依据 CHANGELOG §2 分批摘要 + 各 merge / 分支 commit 说明 + 门控报告 §2 归纳，**不新增未实装功能描述** | 已完成（本草案） |

---

## 2. 补丁说明（patch notes · 面向玩家 / 运营）

> 以下为**草案文案**，仅在用户签收、发布签字单独审批后方可对外使用；当前门控 CONCERNS，对外沟通不得宣称「M2 归一完成」，也不得使用「正式上线」口径。

### 2.1 体验修复（玩家可感知）

| 类别 | 补丁说明要点（玩家语言） | 依据 | 不得超出的口径 |
|---|---|---|---|
| 出牌区与窄屏 | 「出牌区不再被手牌挡住」「窄屏上席位名、剩余张数不再挤成两行或变成 0 宽」「小屏按钮不换行错位」，并为读屏补了轮次播报 | PR #11（M1-1/2/3/6/7）；门控 §2.1 五组自动化护栏 ADEQUATE | 无障碍降级中的 reduce 动效 / 振动去重仍属人工项 |
| 一键理牌 | 「理牌后牌面回到中间，不再贴左或被裁掉」；「横屏点一键理牌，操作区和跟牌提示不会再被挤出屏幕」 | PR #13 顺带修复、PR #14；`docs/restructure/qa/CHANGELOG.md` §2.3 / §2.4 | 320×568 需横向滚动是有意的降级，不宣称「全视口完美居中」 |
| iOS 全屏游玩 | 「把游戏加到主屏幕后，会有一次全屏游玩引导；菜单里也能直接进全屏」，修正了 iOS 状态栏样式拼写并做安全区让位 | PR #14（`StandaloneGuide.tsx` / `standalone.ts` / `fullscreen.ts` / `index.html`） | 真机 standalone 效果须 §5 发布后验证，不预先宣称「已验证」 |

### 2.2 规则 / AI 正确性（玩家最关心）

| 类别 | 补丁说明要点（玩家语言） | 依据 | 不得超出的口径 |
|---|---|---|---|
| 结算与回合 | 「打到 A 的胜利判定、头游后的跳座与接风、双下结算更稳；单机与联机现在走同一套回合规则」 | PR #11（M2a）、PR #12（M2B）；门控 §2.2 / §2.3 判 ADEQUATE | M1-4 组件守卫 `levelBeforeRef.current !== 14` 缺组件级证据（B4），不宣称「已有自动化覆盖」 |
| AI 与提示 | 「AI 出牌决策统一到一套算法，四档难度参数真正生效；『提示』循环顺序与换上家后的重置更一致，选牌说明口径统一」 | PR #13；`docs/restructure/qa/m2c-delivery-report.md` §1.1 | **G8 四档梯度仍 INCOMPLETE（B3）**，不写「四档难度体感分明」 |
| AI 不出非法牌 | 「修掉了 AI 在残局把两张大王当对子打、以及用 4 张炸冒充大炸压牌这两类违规出牌」；1200 局复采非法动作 102/102 → 0/0 | PR #18 `ed8bd36`；门控 §4.3 C-1、§2.5 C7 闭环复验 8 passed + 186 局不变量 | 这是**既有 AI 引擎缺陷修复**，不描述为新增玩法、不宣称「规则 100% 无懈可击」 |
| 结算文案 | 6 处结算文案归一 golden 未回退到旧措辞 | 门控 §2.4 判 ADEQUATE | M1-5 复盘条目中文牌型映射上屏仍 INCOMPLETE（B4），不写入「已修复」 |

### 2.3 测试与文档（运营内部，不写成玩家功能）

| 类别 | 说明 |
|---|---|
| 回归护栏 | 新增组件层交互矩阵、双端 harness（含 1 例显式 `[INCOMPLETE]` 占位）、coverage 四维 80% 阈值、C7 Critical golden 与 186 局不变量；Vitest 126 passed、Playwright 58 passed / 1 skipped |
| 交付文档 | `docs/restructure/qa/CHANGELOG.md`、结构化 Playtest 报告、门控复核报告、`HANDOFF.md` 归档加「历史归档 · 已失效」标注 |
| 明确边界 | **本轮无新增玩法、关卡、商店、本地化语种、赛季 / 活动 / 通行证或 Live Ops 内容**；补丁说明不得虚构功能；A12/G7 严格双端快照、G8 梯度、C7④⑤ / A11 等仍挂账 |

---

## 3. 上线清单（go-live checklist）

> 状态口径：`已完成` = 有本轮只读核验或既有报告留痕；`待用户` = 须用户本人签收 / 拍板 / 单独审批；`待成员` = 须主理人调度相应成员完成后复核。**当前 go/no-go 判定：NO-GO**（B1 未清，§4.4 豁免未留痕，发布签字未单独审批）。

### 3.1 前置条件与门控

| # | 项 | 状态 | 依据与说明 |
|---|---|---|---|
| 3.1-1 | **B1 人工 Playtest 签收**：`m2-closeout-playtest.md` §4.2 空白表 8 字段由真人试玩填写，尤其「easy 的失误是否孩子可识别」 | **待用户** | 门控 §4.2 B1 / §3.2；未填前 S1 / S6 / S10 恒 MISSING，**唯一硬阻塞** |
| 3.1-2 | **用户拍板留痕**：是否准予宣称「M2 归一完成」、是否进 M3；若放行须**明令不得宣称完成** | **待用户** | 门控 §4.4 第 1 条；门控报告 §3.2 第 8 行 |
| 3.1-3 | **§4.4 四条豁免前提显式留痕**（B2–B5 挂账登记责任人与排期；flaky 20s 抖动 + CI 隔离 + 失败按 §6 第 5 条隔离复跑、不接受 retries/skip/放宽断言；build 首次 EXIT=1 属沙箱守卫抖动、以原命令重跑为准） | **待用户** | `m2-closeout-gate-review.md` §4.4；显式文字 + 日期 + 署名 |
| 3.1-4 | **发布签字单独人工审批**（与「按 CONCERNS 放行继续开发」是两件事） | **待用户** | 门控 §4.4 第 1 条 / §3.3；`CHANGELOG.md` §5.1 |
| 3.1-5 | **Phase 7 门 1：本发布清单草案**交付并评审；草案签收生效仍须用户拍板 | **已完成**（起草）/ **待用户**（生效） | 本文件；`docs/restructure/qa/m2-closeout-release-checklist.md` |
| 3.1-6 | **Phase 7 门 2：严守真最终 QA 签字**（区别于已交付的门控复核报告） | **待成员** | `m2-closeout-gate-review.md` §4.1 为建议性判定，非最终 QA 签字；不冒充 |
| 3.1-7 | 门控口径如实登记：CONCERNS、不得宣称「M2 归一完成」、调试预览 ≠ 正式上线 | **已完成** | 本草案文档头 / §3.4 / §7 |
| 3.1-8 | CHANGELOG 补记 PR #17 / #18 与版本条目，形成可核对的发布变更日志 | **待成员** | §1.3；须用户授权改文档 |
| 3.1-9 | 版本号 / 标签定版（建议候选口径，见 §1.2） | **待用户** | `package.json` 仍为 `1.0.0`，无 tag |

### 3.2 构建与验证命令（发布前复核口径）

> 环境：`export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`（node v22.23.4）。下表命令为**发布前应复核的 canonical 口径**，引用既有实跑结论，**本草案未重跑、未执行任何构建 / 部署**。

| # | 命令 / 项 | 既有证据 | 状态 |
|---|---|---|---|
| 3.2-1 | `npm run lint`（`tsc --noEmit`） | EXIT=0 | 已完成（既有实跑） |
| 3.2-2 | `npm run build`（`tsc && vite build`） | 首次 EXIT=1 属 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]` 沙箱守卫抖动（`dist/assets`，`count=53` / `threshold=50`），原命令重跑 **EXIT=0（16.54s）** | **待成员**：主理人在其上下文复核 canonical 命令一次后再作为发布证据（§4.4 第 4 条 / §5 R2） |
| 3.2-3 | `npx vitest run` | 10 文件 / 126 passed，EXIT=0 | 已完成（既有实跑） |
| 3.2-4 | `npx vitest run --coverage` | 94.26 / 94.02 / 93.24 / 94.26，四维均高于 80% 阈值 | 已完成（既有实跑）；引用须注明分母为 `vitest.config.ts` 锁定的掼蛋引擎 5 文件（§5 R6） |
| 3.2-5 | `npx playwright test tests/guandan/m1-layout.spec.ts tests/e2e/m2c-interaction.spec.ts tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | 58 passed / 1 skipped (4.3m)，EXIT=0；1 skipped 为 `m2c-parity-harness.spec.ts:363` 显式 `[INCOMPLETE]`，非掩盖失败 | 已完成（既有实跑） |
| 3.2-6 | flaky 入口 20s 等待处置：CI 独立套件、无并行负载运行；失败按 §6 第 5 条以 `--workers=1` / `--grep` 隔离复跑定位 | 3 轮 41/41 ×3（123 passed）、历史两例隔离 2/2 | **待成员**：CI 隔离运行约定与隔离复跑 SOP（§6 P1） |
| 3.2-7 | `dist/` 残留 50+ 文件确认 / `vitest.config.ts.timestamp-*` 排除确认 | 已有 3 个瞬态产物，`git status --short` 为空（已被 `.gitignore` 忽略） | **待成员**：主理人于 commit / CI 前确认，QA 不自行删除（§5 R2 / R5） |
| 3.2-8 | 发布构建产物须重新生成并校验与 `46b2d47` 一致，留构建号与校验记录 | 调试预览基于 `46b2d47` 的 `dist/` | **待成员**（须在发布签字后进行，本草案不执行） |

### 3.3 PWA / 三端（Web / PWA / Electron）注意事项

| # | 端 / 项 | 注意事项 | 状态 |
|---|---|---|---|
| 3.3-1 | Web / CI 部署 | `.github/workflows/deploy.yml` 在 `push` 到 `main` / `master` 或 `workflow_dispatch` 时自动 `npm ci` + `npm run build` 并部署 GitHub Pages。**任何 main 变更（含回滚 revert）都会触发部署**，属高影响动作，须纳入发布与回滚审批口径 | **待用户**：确认目标站点、部署触发口径与是否允许自动部署；本草案不触发 |
| 3.3-2 | PWA | `public/manifest.webmanifest`：`display: standalone`、`orientation: any`、`start_url: /`、192/512 图标；`index.html` 有 `apple-mobile-web-app-capable`、`apple-mobile-web-app-status-bar-style=black-translucent`、`viewport-fit=cover`、`theme-color` 与 no-cache 头；`index.html` 的 `CHESSKIDS_DESKTOP_STRIP_*` 段在桌面构建中会被整段移除（改本地打包 `three`） | **待成员**：发布前核对 manifest / 图标 / 缓存头与 `dist/` 产物一致；真机验证见 §5 |
| 3.3-3 | Electron（桌面） | `package.json` 提供 `desktop:build` / `desktop:smoke` / `desktop:package[:win|:mac|:linux]`；三端矩阵（Electron / iPad 真机 / WebKit）、弱网 / 微信内核、`desktop:smoke` 属门控 §6 **P2 长期「待验证」，不并入 M2 收口门控** | **待成员**（长期挂账，不作本轮发布前置） |
| 3.3-4 | 三端一致性口径 | 本轮 9 视口几何护栏与 58 passed 覆盖浏览器层，**不代表 PWA standalone / Electron / iPad 真机已验证**；补丁说明不得据此宣称「三端已适配」 | 已完成（如实标注）/ **待成员**（补证） |

### 3.4 调试预览链接与正式链接的关系

| 项 | 内容 | 状态 |
|---|---|---|
| 调试预览链接 | `https://guandan-debug-preview.app.workbuddy.host/?sharecode=MZJBE4YYCF`，基于 `46b2d47` 的 `dist/` 构建产物，用途为**调试 / 验收预览** | 已完成（已发布，事实登记） |
| **不等于正式上线** | 该链接**不是正式发布链接、不代表正式上线、不构成发布授权**；不得在社区 / 对外沟通中称为「正式版」「上线」 | 已完成（如实标注）/ **待用户**（对外口径审批） |
| 正式链接 | 当前**无经审批的正式发布链接**；本草案不生成、不发布、不调用任何部署工具；正式链接的确定与发布须用户在发布签字中单独批准 | **待用户** |
| 预览与门控关系 | 调试预览可用不影响门控 CONCERNS 判定，不能替代 B1 签收、§4.4 豁免留痕与 Phase 7 两道门 | 已完成（如实标注） |

---

## 4. 回滚预案

### 4.1 当前状态与回滚锚点

| 项 | 内容 |
|---|---|
| 远端 `main` | `46b2d47` = `origin/main` = 本地 HEAD；`git status --short` 仅有未跟踪的 `docs/restructure/qa/m2-closeout-gate-review.md`，工作区无已跟踪改动 |
| 区间 | `8d26cce`（grafted 浅克隆边界 / PR #5 merge）..`46b2d47`，16 commit、8 个 merge commit、43 文件净变更 |
| 部署联动 | `.github/workflows/deploy.yml` 在 `push` 到 `main` 时自动部署 GitHub Pages；**回滚 commit 推到 main 同样会触发部署**，回滚前后均须把 CI 行为纳入审批与审计 |
| 无 tag / 无版本标签 | `git tag -l` 为空，回滚锚点只能以 merge commit 与基线 `8d26cce` 表达 |

### 4.2 可回滚的 merge commit 顺序（**逆序，由新到旧**）

> 回滚须**从最新往回逐个**处理，不得跳序；每一步均须用户单独审批回滚深度（例如仅回滚 #18，或整批回到 `8d26cce`）。**建议方式**：`git revert -m 1 <merge commit>` 生成 revert commit 并经 PR 评审合入，保留完整审计轨迹。

| 步 | merge commit | PR | 内容 | 回滚影响面 |
|---|---|---|---|---|
| 1 | `46b2d47` | #18 | AI 出非法牌根治 | 回滚将**重新引入 2 项 Critical**（1200 局 102 次非法动作），仅在紧急止损时考虑，须先批准替代热修方案 |
| 2 | `812bd63` | #17 | M2 收口四工作包 | 删除组件交互 spec / 双端 harness / coverage 阈值 / Playtest 报告，质量门证据链回退 |
| 3 | `811b43a` | #16 | CHANGELOG 入库 | 移除变更日志文档 |
| 4 | `d0e225b` | #15 | HANDOFF 归档 | 归档失效标注回退，须注意旧路径状态 |
| 5 | `a61ef61` | #14 | 横屏理牌根治 + iOS 全屏引导 | **用户可见体验回退**（横屏手牌坞 / standalone 引导） |
| 6 | `647de4f` | #13 | M2C 三项归一 + 理牌居中 | 规则 / AI / 提示口径回退，跨端一致性受损 |
| 7 | `7d0b631` | #12 | M2B 状态机归一 | 单机回合引擎回到 `commitTurn` 双轨 |
| 8 | `7da32a6` | #11 | M1 七项体验 + M2a 引擎根因 | 体验与结算语义大幅回退 |
| 基线 | `8d26cce` | (PR #5) | grafted 浅克隆边界 | 整批回滚的终点；其父历史本地不可见 |

### 4.3 触发条件、审批与审计

| 项 | 内容 |
|---|---|
| 触发条件 | ① 发布后发现 Critical / 规则一致性回归（如 AI 非法牌复现、结算错座 / 卡死）；② iOS standalone / 横屏全屏入口不可用导致主路径不可用；③ 构建产物与 `46b2d47` 不一致或自动部署误发；④ 调试预览被误当正式链接扩散；⑤ 玩家反馈集中在某一批 PR 且无快速热修方案 |
| 处置顺序 | 先止损（下线 / 切换预览口径）→ 定位到具体 merge commit → **用户单独批准回滚深度与方式** → 按 §4.2 逆序 `git revert -m 1` 并经 PR 评审 → 重跑 §3.2 全量质量门 → 回填审计与社区沟通 |
| 审批要求 | **回滚属高影响动作，须用户单独批准**；主理人 / 成员不得自行执行；热修走简化流程但**保留完整审计与回滚预案**；字符串 / 文案冻结后除热修不得再改（本轮 6 处结算文案 golden 不得回滚式改写） |
| **禁止事项** | **不得 `git reset --hard` / `git push --force` / 改写远端 `main` 历史 / 删文件**；不得用改 spec、`retries`、`test.skip`、放宽断言凑绿；不得绕过 PR 评审；本草案**未执行**任何回滚、git 写操作或部署调用 |
| 审计留痕 | 记录触发条件、时间、审批人、回滚深度、revert commit、质量门复核结果、对外沟通文案与社区反馈；回滚后按 §6 挂账口径重新评估门控，不得自动恢复为 PASS |

---

## 5. 发布后验证项

> 以下均为**发布签字与正式发布之后**的验证与观测口径；本草案不执行。状态统一为待用户 / 待成员，避免把既有自动化代理证据冒充真机验证。

| # | 验证项 | 口径与命令 / 操作 | 状态 |
|---|---|---|---|
| 5-1 | **真机 iOS 横屏 / standalone** | iPhone Safari 与「添加到主屏幕」启动两种路径；验证 `apple-mobile-web-app-status-bar-style=black-translucent` 状态栏、`viewport-fit=cover` 安全区让位、`StandaloneGuide` 一次性引导、菜单「全屏游玩」入口、`webkit` Fullscreen 兜底；横屏与竖屏各走一局 | **待用户**（真人真机）/ **待成员**（记录留痕） |
| 5-2 | **横屏一键理牌** | 在 `812×375` 等横屏视口点一键理牌：手牌坞不被撑出屏幕、操作区与跟牌提示可见、分组居中零重叠；`320×568` 允许横向滚动且开头不被裁；对照 `m1-layout.spec.ts` 9 视口几何护栏 | **待成员**（真机复核）/ **待用户**（体验签收） |
| 5-3 | **`?popup=gd-ai` / `?popup=gd-online` 入口** | 两入口 HTTP 200（`m2-closeout-playtest.md` §3 L4-1 已有证据）+ **真机 UI 实际进入对局**并各完成至少 1 局 27 张；注明实际生效 difficulty 来源（当前 auto 自适应，GDD §2.3 ⑥ 无手动切换入口） | **待用户**（真人试玩，与 B1 签收同批） |
| 5-4 | **质量门复核** | 按 §3.2canonical 命令复跑 lint / build / `npx vitest run` / `--coverage` / Playwright 全套与四组红线；flaky 采用 CI 隔离运行，失败按 `m2c-acceptance-checklist.md` §6 第 5 条 `--workers=1` / `--grep` 隔离复跑定位，**不接受** `retries` / `test.skip` / 放宽断言 / 改 spec 凑绿 | **待成员**（严守真 / 工程侧） |
| 5-5 | **监控 / 反馈收集口径** | 仓库内未见可引用的发布后监控 / 遥测 / 崩溃上报接入（只读核验 `src/` / `server/` / `desktop/` / `package.json` 无相关依赖或配置），故**不虚构已接入能力**；建议先建立反馈渠道与 Bug 编号规则：逐条记录现象、复现步骤、设备 / 视口、严重度，勿与已闭环的 `BUG-GD-M2-CLOSEOUT-001/002` 混淆（门控 §3.2 第 6 行） | **待用户**（渠道与口径审批）/ **待成员**（登记与归集） |
| 5-6 | **社区沟通口径** | 补丁说明按 §2 使用玩家语言；仅称「体验修复与 AI 规则正确性修复」，**不得宣称「M2 归一完成」**、不得称正式版 / 上线，不得虚构功能；危机沟通、热修公告与回滚说明须用户单独审批 | **待用户** |

---

## 6. 已知风险与缓解、挂账排期引用

### 6.1 发布域风险与缓解

| # | 风险 / 发现 | 状态 | 缓解 / 处置 |
|---|---|---|---|
| D-R1 | **门控 CONCERNS、B1 唯一硬阻塞 MISSING**：人工签收与用户拍板留痕未完成，发布签字未单独审批 | 未闭环（NO-GO） | §3.1 全部标 `待用户`；不得因为质量门全绿或调试预览可用而放行；不宣称「M2 归一完成」 |
| D-R2 | **调试预览链接被误认为正式上线** | 已登记 | §3.4 明确口径；对外文案经用户审批；正式链接当前不存在 |
| D-R3 | **`.github/workflows/deploy.yml` 在 push `main` 时自动部署 GitHub Pages**；回滚 / 任何 main 变更同样触发 | 环境事实、审批缺口 | §3.3-1 / §4.1 纳入审批与审计；本草案不触发部署；发布前确认目标站点与触发口径 |
| D-R4 | **CHANGELOG 未补 PR #17 / #18**、无 tag、`package.json` 仍 `1.0.0` | 待办 | §1.3 / §3.1-8 / §3.1-9；补记版本条目，版本号由用户定版 |
| D-R5 | **门控复核报告 `m2-closeout-gate-review.md` 为未跟踪文件（未入库）**，发布证据链存在可追溯性缺口 | 已登记 | 由主理人决定入库时点与方式（属 git 写操作，本草案不执行、不修改该文件） |
| D-R6 | flaky 入口 20s 等待在并行负载下残余抖动（门控 §5 R1） | 环境抖动，脆弱点仍在 | CI 独立套件无并行负载运行；失败按 §6 第 5 条隔离复跑；不接受 retries / skip / 放宽断言 / 改 spec；若频度升高须新授权 |
| D-R7 | `npm run build` 首次 EXIT=1 属沙箱守卫抖动（门控 §5 R2） | 非代码回归 | 以原命令重跑 EXIT=0 为准；主理人在其上下文复核 canonical 命令；commit / CI 前确认 `dist/` 残留与 `vitest.config.ts.timestamp-*` 排除（R5） |
| D-R8 | A12/G7 双端快照、G8 四档梯度、C7④⑤ / A11 / 三端矩阵仍 INCOMPLETE（门控 §4.2 B2–B5） | 挂账 | 按 §6.2 排期引用，不擅自改判；补丁说明不写「四档分明」「三端已适配」 |
| D-R9 | coverage 94% 的分母是 `vitest.config.ts` 锁定的掼蛋引擎 5 文件（门控 §5 R6）；`-t` 命令显示的 `21 skipped` 易被误读（R7）；§2.1 组判 INCOMPLETE（R8） | 口径限制 | 引用时注明分母；不把过滤结果当全量证据；不因 41/41 几何全绿把 M1-4 / M1-5 改判 ADEQUATE |
| D-R10 | 回滚深度涉及 PR #18 时，会重新引入 2 项 Critical | 回滚风险 | §4.2 步 1 标注影响面；优先热修，回滚须用户单独批准并保留审计 |
| D-R11 | 无监控 / 遥测接入、无玩家反馈渠道登记 | 待办 | §5-5 只给口径不虚构能力；渠道与编号规则须用户审批 |

### 6.2 挂账排期引用（**原样引用 `m2-closeout-gate-review.md` §6，不擅自改判**）

| 优先级 | 事项 | 建议责任人 | 建议排期 |
|---|---|---|---|
| P0 | 人工 Playtest 签收与用户拍板留痕（§3 清单 8 字段，尤其「easy 失误孩子可识别」） | 主理人安排真人试玩 / 用户拍板 | **M2 收口立即** |
| P0 | 用户按 CONCERNS 放行的豁免留痕（§4.4 四条前提） | 用户 / 主理人 | 与签收同批 |
| P1 | flaky 脆弱点处置：CI 隔离运行约定、失败隔离复跑 SOP | 质量负责人 / 工程侧 | M2 收口 → CI 接入时 |
| P1 | §2.1 组 M1-4 组件守卫 / M1-5 中文映射补证 | 质量负责人 / 工程侧 | M2 收口或 M3 前 |
| P1 | G8 四档梯度策略分层（medium / hard / master）与重采 | 文策渊（数值）/ 程基岩（实现）/ 严守真（复采） | M3 前立项 |
| P1 | A12/G7 严格双端快照 harness（需房间服务 + `src/` 钩子） | 程基岩 / 严守真，**须用户新授权** | M3 前立项 |
| P2 | C7④⑤（AI 延迟 520–899ms / `bombsUsedRef`）、A11 浏览器完整一局至结算弹层 | 工程侧 / 质量负责人 | M3 前 |
| P2 | 三端矩阵（Electron / iPad 真机 / WebKit）、弱网 / 微信内核、`desktop:smoke` | 发布与运营 / 质量负责人 | 长期「待验证」，不并入 M2 收口门控 |
| P2 | `npm run build` 沙箱守卫复核与 `vitest.config.ts.timestamp-*` 排除确认（R2 / R5） | 主理人 | 下次 commit / CI 前 |

> 上表仅作**引用**，交付判据与责任人、排期一律以 `docs/restructure/qa/m2-closeout-gate-review.md` §6 原文为准；本草案不改判门控、不缩短排期、不把 P1/P2 挂账写成已完成。

---

## 7. 声明与署名

**本草案不构成发布授权，不执行发布。** 具体声明：

1. 本文为 Phase 7 发布管理域**草案**，**待用户签收与拍板后生效**；当前门控 **CONCERNS**，B1 人工签收 MISSING，**不得对外宣称「M2 归一完成」**。
2. **发布签字须单独人工审批**；按 CONCERNS 放行继续开发、§4.4 豁免留痕、发布签字、上线、热修、回滚为互不替代的动作，均须用户本人批准。
3. `https://guandan-debug-preview.app.workbuddy.host/?sharecode=MZJBE4YYCF` 为**调试预览链接，不等于正式上线**；当前无经审批的正式发布链接。
4. 本任务**未执行**任何发布 / 部署工具调用、`git` 写操作（commit / push / 建 PR / 删文件 / reset / force push）、未装依赖、未启停 dev server、未改 `src/` / spec / 配置 / `package.json` / `.gitignore` / 其它 docs，未修改 `m2-closeout-gate-review.md`；除本文件外无仓库写入，临时核验输出不入库。
5. 质量门为**建议性门控**；最终放行、版本定版、对外宣称与 go/no-go 判定一律由用户拍板。本草案的 go-live 结论为 **NO-GO（待前置条件闭环）**。

---

*路远行 · 游戏发布与运营管理师 · 游戏开发工作室 · RELEASE-GD-M2-CLOSEOUT-CHECKLIST；草案基于 `46b2d47` 只读 git 与文档核验起草，门控 CONCERNS、B1 签收未完成、发布签字须单独人工审批，调试预览链接不等于正式上线。本草案不构成发布授权、不执行发布。*
