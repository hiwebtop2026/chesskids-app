# M2 收口 · 发布清单草案（RELEASE-GD-M2-CLOSEOUT-CHECKLIST）

| 项 | 内容 |
|---|---|
| Task ID | RELEASE-GD-M2-CLOSEOUT-CHECKLIST（路远行 / release-ops-lead · 游戏发布与运营管理师），主理人游承峰调度 |
| 日期 | 2026-12-19（起草 / 状态同步同日）；2026-12-23（第一批发布资产与文档一致性时间线同步） |
| 文档性质 | **草案（Draft）· 待用户签收与拍板后生效**：仅做发布范围、补丁说明、上线清单、回滚预案、发布后验证与风险挂账的起草；**不构成发布授权，不执行发布 / 部署，不宣称「M2 归一完成」「M3 完成」「三端已适配」** |
| 依据 | `docs/restructure/qa/m2-closeout-gate-review.md` §3 / §4.1 / §4.2 / §4.4 / §5 / §6；`docs/restructure/qa/m2-closeout-playtest.md` §3 / §4.2 / §6；`docs/restructure/qa/m2-closeout-signoff.md`（用户「晨晨」2026.12.20 §4.4 豁免留痕逐字原文归档，quality-lead 汇编，本任务不改）；`docs/restructure/qa/release-approval-statement.md`（用户「晨晨」2026-12-23 对 `ae0be1c` 的 A/B 签字原文，PR #27 入库）；`docs/restructure/qa/m2-closeout-prerelease-gate.md` §1 / §2.1（canonical 五门复核）；`docs/restructure/qa/CHANGELOG.md` §1 / §2.6–§2.18 / §4.5 / §4.6 / §5.0 / §5.1；`docs/restructure/qa/m2c-delivery-report.md` §4；`git log` / `git diff --stat 8d26cce 2729008` / 各 merge 与分支 commit 提交说明的只读核验；`index.html`、`public/manifest.webmanifest`、`public/_headers`、`package.json`、`.github/workflows/deploy.yml`；`gh run view` / `gh api` / `curl` 只读线上复核 |
| git 基线 | **HEAD `2729008`**（= `origin/main`，PR #28 合并，2026-12-23 02:51:46 +0800；**线上与调试预览仍为 `ae0be1c` / `index-BTk-39VE.js`，尚未部署 `2729008`**）；本草案与 `m2-closeout-gate-review.md` 已由 PR #20 入库；本批工作区改动尚未提交 |
| 适用范围 | Phase 7 发布管理域：本轮 18 批 PR 的发布范围与版本建议、补丁说明、上线清单、回滚预案、发布后验证、风险与排期引用。**不涉及** G8 策略分层、`src/` 测试钩子、任何发布/部署执行动作 |
| 当前门控 | **CONCERNS**（`m2-closeout-gate-review.md` §4.1，建议性门控，不阻塞继续开发，**不得对外宣称「M2 归一完成」「M3 完成」「三端已适配」**）；**§4.4 豁免已留痕**（用户「晨晨」2026.12.20，见 `m2-closeout-signoff.md`）；**B1 人工 Playtest 签收已完成**（用户 2026-12-20 授权主理人按常见验收标准代拟 §4.2 并确认同意，S1/S6 改判 ADEQUATE 但为非原始逐项观察记录）；**「进 M3」已于 2026-12-20 拍板**；**发布签字仍须单独人工审批**（独立门）：2026-12-23 晨晨签字（`release-approval-statement.md`）**仅覆盖 `ae0be1c` 主基线，不外推至 `2729008` 或后续 HEAD**。PR #19 部署审批门与两次手动发布 run 只闭合「受控发布通道」，**不改变门控与 NO-GO 结论**；豁免留痕、B1 签收与前次签字均不产生 `2729008` 的 3.1-4 审批结论 |
| 交付性质 | 第一批优化仅写入白名单内文件（`public/_headers`、`src/components/ThreeJSChessBoard.tsx` DEV 门控、本草案与 `CHANGELOG.md` / `m3-final-qa-signoff.md` / `m3-ux-polish-plan.md` 状态同步）；其余为只读 `git` / `gh` / `curl` 核验与 `npx vite build` 自检；未改 `deploy.yml`、版本号 / tag、门控判定；未装依赖、未启停 dev server、未执行任何 git 写操作、未调用任何发布 / 部署工具（`gh workflow run` 未发起） |

---

## 1. 发布范围与版本建议

### 1.1 本轮 18 批 PR 变更摘要

> 口径：`8d26cce..2729008`，**37 个 commit**（18 个 merge commit + 19 个分支 commit，PR #19 含 2 个分支 commit），净变更 **62 文件 / 11815+ / 1114-**，当前 `main` 文件树 **223 blob**。分批内容取自各 merge / 分支 commit 提交说明与 `docs/restructure/qa/CHANGELOG.md` §2；「用户可见」列仅供补丁说明归类，**其中 `2729008` 的 UX 15 项尚未部署、未经签字**。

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
| #19 | `f3b6df8` | `.github/workflows/deploy.yml` 发布审批门（去 `on.push`、仅 `workflow_dispatch`、deploy job fail-closed）+ `public/manifest.webmanifest` 相对路径修复（iOS 主屏 404） | 部署通道 / PWA 修复（无新增玩法） |
| #20 | `3ab2e80` | 门控复核报告（226 行，CONCERNS）与发布清单草案（241 行，NO-GO）入库 | 文档（无玩家可见变化） |
| #21 | `30e2b17` | CHANGELOG 补 #16–#20 + 发布前 canonical 五门复核 | 文档（无玩家可见变化） |
| #22 | `fd5ba04` | B1 授权代签闭环 + §4.4 豁免留痕归档 | 文档（无玩家可见变化） |
| #23 | `429f2aa` | 归档用户「进 M3」拍板，3.1-2 留痕闭环 | 文档（无玩家可见变化） |
| #24 | `f963d85` | M3 首批：A12/G7 严格双端 harness + 主屏退出体验修复 | 体验修复 / 测试 |
| #25 | `31ea215` | CHANGELOG 续写 PR #21–#24 | 文档（无玩家可见变化） |
| #26 | `ae0be1c` | M3 理牌视觉优化 + B-NEW-1 夹具修复与门 2 复签（**当前线上主基线**） | 体验修复（理牌视觉） |
| #27 | `7253f11` | A/B 发布审批留痕与 M3 真机 7 项验收清单归档 | 文档（无玩家可见变化） |
| #28 | `2729008` | M3 UX 15 项与 GitHub AI 调研归档（**当前 `main`，未部署**） | 体验修复（对局反馈 / 移动端视觉） |

**质量门现状（引用既有实跑，本草案未重跑）**：`npm run lint` 0、`npm run build` 0、Vitest 10 文件 126 passed、coverage 94.26 / 94.02 / 93.24 / 94.26（阈值 80%）、Playwright 历史 58 passed / 1 skipped、M3 首批 23 passed / 0 skipped、M3 UX 15 项独立 spec **13 passed / 0 failed / 0 skipped**；1200 局 Playtest 复采非法动作 **102/102 → 0/0**。详见 `m2-closeout-gate-review.md` §2.5 / §4.1 与 `CHANGELOG.md` §5.0。以上数值均为**引用既有结论**（`46b2d47` / `ae0be1c` / `2729008` 各集成轮），**本草案未据此冒充新基线上的质量门复跑**。

### 1.2 版本建议（建议口径，**不得擅自定版**）

| 项 | 现状 / 建议 |
|---|---|
| 当前版本字段 | `package.json` 为 `"version": "1.0.0"`、`"private": true`；`git tag -l` 无 tag，仓库尚无发布标签体系 |
| 版本口径建议 | 建议把当前 HEAD `2729008`（含 M3 UX 15 项）标注为**「候选构建 / release candidate」**，用构建号或候选标签（如 `1.0.0+build.2729008`、`v1.0.1-rc.1`）标识，避免与既有 `1.0.0` 混淆；原草案以 `46b2d47` 为基线，此处仅为**口径建议同步**，**正式版本号、是否升 patch / minor、是否打 tag 均由用户拍板**；2026-12-23 签字原文第 5 条明确「维持 `package.json` 1.0.0、不打 tag、不回填 CHANGELOG 版本条目」 |
| 版本与门控关系 | 门控为 CONCERNS 且 go/no-go = NO-GO，**不建议**使用「正式版 / GA」口径对外；若按 §4.4 豁免放行，只能使用候选 / 调试口径并明令不得宣称「M2 归一完成」「M3 完成」「三端已适配」 |
| 本草案边界 | 只给口径建议，**未修改 `package.json`、未打 tag、未定版**；版本条目须在 CHANGELOG 补齐时一并留痕 |

### 1.3 与 CHANGELOG 的衔接

| 项 | 说明 | 状态 |
|---|---|---|
| 既有 CHANGELOG | `docs/restructure/qa/CHANGELOG.md` 首版覆盖 `8d26cce..d0e225b`（PR #11–#15），36 文件 / 4689+ / 1007-；§5.1 已声明「上线 / 热修 / 回滚等高影响动作未经用户单独审批不得执行」 | 已完成（既有文档） |
| **续写 #16–#20** | 已把 CHANGELOG 续写到 `8d26cce..3ab2e80`（10 批 PR / 47 文件 / 8158+ / 1043-），新增 §2.6–§2.10、§4.6 发布审批门与首次手动部署登记、§5.0 引用/实跑诚实性口径；PR #16 为该日志自身入库，#17 / #18 的 coverage 阈值、四工作包与 2 项 Critical 闭环均已补记 | **已完成**（纯文档续写） |
| **续写 #21–#28** | 本批已把 CHANGELOG 续写到 `8d26cce..2729008`（18 批 PR / 62 文件 / 11815+ / 1114-），补记 #25–#28、run `51118897913`、线上 hash `index-BTk-39VE.js`、`release-approval-statement.md` 签字范围与诚实性口径；**工作区未提交**，不回填版本条目 | **已完成**（本批纯文档续写） |
| 版本条目 | CHANGELOG 尚未写入任何发布版本号；**不得擅自定版或打 tag**，须用户拍板后再补 | **待用户**（定版）/ **待成员**（定版后回填） |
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
| M3 理牌视觉与退出体验（**仅 `ae0be1c` 已部署**） | 「理牌视觉更清爽；从主屏退出/返回大厅的提示与按钮反馈更明确」 | PR #24 / #26（`m3-final-qa-signoff.md` / `m3-standalone-exit-ux-report.md`） | 真机 7 项仍待验；不宣称「M3 完成」，Playwright 模拟 ≠ 真机 |
| M3 对局反馈与移动端视觉（**`2729008` 未部署、未签字**） | 「空选不再误报、点提示有明确反馈、联机超时说明更清楚、窄屏首页与引导条层级/安全区更规整」等 15 项优化（U1–U8 / M1–M7） | PR #28（`m3-ux-polish-plan.md` §5.3，`m3-ux-polish.spec.ts` 13/13） | U2/U3/U4/U5/U8/M5 未自动化须手测/真机；**不得在签字与部署前对外发布该段文案**，不宣称「三端已适配」 |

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

> 状态口径：`已完成` = 有本轮只读核验或既有报告留痕；`待用户` = 须用户本人签收 / 拍板 / 单独审批；`待成员` = 须主理人调度相应成员完成后复核。**当前 go/no-go 判定：NO-GO**（B1 人工签收已由用户授权代拟并确认完成，但属非原始逐项观察记录；§4.4 豁免已留痕；「进 M3」已于 2026-12-20 拍板；**发布签字仍须单独人工审批**：2026-12-23 签字仅覆盖 `ae0be1c`，不外推至 `2729008` 或后续 HEAD）。
>
> **状态标签次数统计**（全文标签出现次数，含本行；同一条目可含多种状态，故为标签次数而非条目数）：`已完成` **31** / `待用户` **28** / `待成员` **17**。变化来源：补登记 2026-12-23 对 `ae0be1c` 的签字与 run `51118897913`、第一批 `_headers` / DEV 钩子门控与 §5-8 发布后验证、§6.1 D-R14 / D-R15、§4.2 回滚序列补齐 #21–#28；3.1-1 / 3.1-2 完成态对齐（「进 M3」已拍板）；**3.1-4 对 `2729008` 及后续 HEAD 的发布签字仍须用户单独审批，为独立门**。

### 3.1 前置条件与门控

| # | 项 | 状态 | 依据与说明 |
|---|---|---|---|
| 3.1-1 | **B1 人工 Playtest 签收**：`m2-closeout-playtest.md` §4.2 8 字段签收表，尤其「easy 的失误是否孩子可识别」 | **已完成**（用户授权代拟 + 2026-12-20 确认同意） | 用户 2026-12-20 明确授权「按常见验收标准先填一版，我再看」，审阅后回「同意，请落实」；主理人据此把 §4.2a 草案转为正式 §4.2 签收表，S1/S6 由 MISSING 改判 ADEQUATE。**诚实性标注**：属用户授权代签 + 确认，非用户逐项亲笔填写的原始观察记录；设备/局数/残局逐道/孩子原话未逐项提供，按标准口径记录。「是否进 M3」已于 2026-12-20 由用户拍板「进 M3」（见 3.1-2）；本项完成**不产生 3.1-4 发布签字结论、不宣称「M2 归一完成」** |
| 3.1-2 | **用户拍板留痕**：是否准予宣称「M2 归一完成」、是否进 M3；若放行须**明令不得宣称完成** | **已完成**（2026-12-20 全部拍板） | 门控 §4.4 第 1 条；门控报告 §3.2 第 8 行；用户 2026.12.20 已明确「不得对外宣称『M2 归一完成』、发布签字另须单独人工审批」，授权代拟 §4.2 并确认同意；同日用户拍板「**进 M3**」（M3 首批主攻 B2 严格双端 harness），本项整体闭环。**进 M3 不等于宣称 M2 归一完成、不等于发布签字**；发布签字另属 3.1-4 独立门，不受本项影响 |
| 3.1-3 | **§4.4 四条豁免前提显式留痕** | **已完成**（用户「晨晨」2026.12.20 显式留痕，见 `docs/restructure/qa/m2-closeout-signoff.md`） | 逐字原文由 quality-lead 归档于 `docs/restructure/qa/m2-closeout-signoff.md`（本任务不改该文件、不代填），依据 `m2-closeout-gate-review.md` §4.4。四条要点：① 明令**不得对外宣称「M2 归一完成」**、发布签字另须单独人工审批；② 接受 B2–B5 挂账并逐项登记责任人与排期（**由 quality-lead 在 signoff 文档逐项登记，此处只引用、不重复展开**）；③ 接受 flaky 20s 抖动 + CI 隔离运行 + 按 §6 第 5 条隔离复跑，**不接受** `retries` / `test.skip` / 放宽断言 / 改 spec 凑绿；④ 接受 build 首次 EXIT=1 属沙箱守卫抖动、以原命令重跑 EXIT=0 为准，并由主理人在其上下文复核 canonical 命令。**该留痕不自动产生 3.1-4 发布签字结论，不改判 go/no-go** |
| 3.1-4 | **发布签字单独人工审批**（独立门，与「按 CONCERNS 放行继续开发」、与 B1 人工签收均互不替代） | **待用户**（针对 `2729008` 及后续 HEAD） | 门控 §4.4 第 1 条 / §3.3；`CHANGELOG.md` §5.1；**用户 2026-12-19 23:45 明确拍板「发布签字那一步单独审批，别被签收压了」**。**独立门，别被签收压了**：用户 2026.12.20 的 §4.4 豁免留痕（3.1-3）、B1 签收（3.1-1）、「进 M3」拍板（3.1-2）或 Phase 7 两道门的任何进展，均**不压缩、不替代、不自动产生**本项审批结论；须用户本人显式文字 + 日期 + 署名单独给出，见 §3.1 表后「独立门声明」。**2026-12-23 晨晨签字（`release-approval-statement.md`）仅以 `ae0be1c` 为主基线，已由 run `51118897913` 执行，明确「不外推至 `2729008`」或后续 HEAD，且维持 1.0.0 / 不打 tag / 不回填版本条目** |
| 3.1-5 | **Phase 7 门 1：本发布清单草案**交付并评审；草案签收生效仍须用户拍板 | **已完成**（起草）/ **待用户**（生效） | 本文件；`docs/restructure/qa/m2-closeout-release-checklist.md` |
| 3.1-6 | **Phase 7 门 2：严守真最终 QA 签字**（区别于已交付的门控复核报告） | **待成员** | `m2-closeout-gate-review.md` §4.1 为建议性判定，非最终 QA 签字；不冒充 |
| 3.1-7 | 门控口径如实登记：CONCERNS、不得宣称「M2 归一完成」、调试预览 ≠ 正式上线 | **已完成** | 本草案文档头 / §3.4 / §7 |
| 3.1-8 | CHANGELOG 补记 PR #16–#20，形成可核对的发布变更日志；**版本条目仍待用户定版后回填** | **已完成**（#16–#20 续写）/ **待用户**（版本定版） | §1.3；`CHANGELOG.md` §2.6–§2.10 / §4.6 / §5.0 |
| 3.1-9 | 版本号 / 标签定版（建议候选口径，见 §1.2） | **待用户** | `package.json` 仍为 `1.0.0`，无 tag |

> **独立门声明（用户 2026-12-19 23:45 拍板，防止被签收流程压缩）**：前置条件的串行链为
> `3.1-1 B1 人工签收` → `3.1-3 §4.4 豁免留痕` → `3.1-5 门 1` → `3.1-6 门 2 最终 QA 签字` → **`3.1-4 发布签字（独立门）`** → `workflow_dispatch` 手动部署。
> 前四项**无论是否全部完成，均不自动产生 3.1-4 的审批结论**；B1 签收完成、§4.4 豁免接受、Phase 7 两道门通过，都只是解除各自的阻塞，不构成发布签字，也不得据此改判 go/no-go。
> 3.1-4 必须由用户本人以**显式文字 + 日期 + 署名**单独给出，且在任何 `gh workflow run deploy.yml --ref main` 之前完成；`workflow_dispatch` 是受控且留痕的发布通道，**不替代发布签字**（与 §3.3-1 / D-R3 口径一致）。2026-12-23 晨晨对 `ae0be1c` 的 A/B 签字是该独立门的一次有效行使，其**范围仅限 `ae0be1c`**，不构成对 `2729008` 或后续 HEAD 的授权。

### 3.2 构建与验证命令（发布前复核口径）

> 环境：`export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`（node v22.23.4）。下表命令为**发布前应复核的 canonical 口径**，引用既有实跑结论，**本草案未重跑、未执行任何构建 / 部署**。

| # | 命令 / 项 | 既有证据 | 状态 |
|---|---|---|---|
| 3.2-1 | `npm run lint`（`tsc --noEmit`） | EXIT=0 | 已完成（既有实跑） |
| 3.2-2 | `npm run build`（`tsc && vite build`） | 首次 EXIT=1 属 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]` 沙箱守卫抖动（`dist/assets`，`count=53` / `threshold=50`），原命令重跑 **EXIT=0（16.54s）**；**复核留痕已具备**：`docs/restructure/qa/m2-closeout-prerelease-gate.md` §1 的 3.2-2 canonical 复跑 **EXIT=0（16.11s，147 modules transformed、40 个 `dist/assets/` 产物）**，日志 `/tmp/qa-prerelease-build-final.log`；§2.1 记录首跑 / 原命令重跑 `EXIT=1` 为 `count=50` turn 级删除配额所致、独立新调用中原样复跑 EXIT=0，**非代码回归**；主理人上下文 canonical build 复跑 EXIT=0 留痕按事实登记 | **已完成**（canonical 复核留痕，§4.4 第 4 条 / §5 R2 已具备证据）/ **待成员**：发布签字留痕时由主理人附一次自己上下文的 canonical 复跑记录（prerelease-gate §2.1 建议，不新增门、不改 go/no-go） |
| 3.2-3 | `npx vitest run` | 10 文件 / 126 passed，EXIT=0 | 已完成（既有实跑） |
| 3.2-4 | `npx vitest run --coverage` | 94.26 / 94.02 / 93.24 / 94.26，四维均高于 80% 阈值 | 已完成（既有实跑）；引用须注明分母为 `vitest.config.ts` 锁定的掼蛋引擎 5 文件（§5 R6） |
| 3.2-5 | `npx playwright test tests/guandan/m1-layout.spec.ts tests/e2e/m2c-interaction.spec.ts tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | 58 passed / 1 skipped (4.3m)，EXIT=0；1 skipped 为 `m2c-parity-harness.spec.ts:363` 显式 `[INCOMPLETE]`，非掩盖失败 | 已完成（既有实跑） |
| 3.2-6 | flaky 入口 20s 等待处置：CI 独立套件、无并行负载运行；失败按 §6 第 5 条以 `--workers=1` / `--grep` 隔离复跑定位 | 3 轮 41/41 ×3（123 passed）、历史两例隔离 2/2 | **待成员**：CI 隔离运行约定与隔离复跑 SOP（§6 P1） |
| 3.2-7 | `dist/` 残留 50+ 文件确认 / `vitest.config.ts.timestamp-*` 排除确认 | 已有 3 个瞬态产物，`git status --short` 为空（已被 `.gitignore` 忽略） | **待成员**：主理人于 commit / CI 前确认，QA 不自行删除（§5 R2 / R5） |
| 3.2-8 | 发布构建产物须重新生成并校验与目标 HEAD 一致，留构建号与校验记录 | 线上 / 调试预览均为 `ae0be1c` / `index-BTk-39VE.js`（run `51118897913`）；`2729008` 集成轮产物 `index-BgYq9AK6.js` 仅本地构建、未部署；本批 `npx vite build` 自检产物 `index-CPpm4TsG.js`（含 `public/_headers` 与 `__CHESS_DEBUG` DEV 门控，钩子 0 命中），但 `npm run build` 因并行编辑 `src/store/gameStore.ts` 的 TS6133 失败（白名单外，未改）。**两次 run 均为通道验证，不是质量门复跑，也不是发布签字** | **待成员**（须在发布签字后重新生成并校验，本草案不执行） |

### 3.3 PWA / 三端（Web / PWA / Electron）注意事项

| # | 端 / 项 | 注意事项 | 状态 |
|---|---|---|---|
| 3.3-1 | Web / CI 部署 | `.github/workflows/deploy.yml` 已由 PR #19 `598d56b` **去掉 `on.push`、仅留 `workflow_dispatch` 作为唯一受控发布通道**，`deploy` job 加 fail-closed `if: github.event_name == 'workflow_dispatch'`；此后**任何 `main` / `master` 变更（含回滚 revert）不再自动部署**，发布必须手动 `gh workflow run deploy.yml --ref main`（SOP 与「不要恢复 `on.push`」维护约束见 workflow 文件头注释；`github-pages` environment 的 `deployment_branch_policy` 为第二道防线）。两次实机手动发布 run：`50492012455`（`head_sha=3ab2e80`，通道验证）与 `51118897913`（`head_sha=ae0be1c`，对应 2026-12-23 A/B 签字主基线），均 `event=workflow_dispatch`、`conclusion=success`。**发布签字须单独人工审批**：dispatch 是受控且留痕的通道，不替代签字、不替代 §4.4 豁免留痕、不构成发布授权；签字范围仅限 `ae0be1c`，**不外推至 `2729008`**；审批门落地不改变 NO-GO 结论 | **已完成**（审批门与两次 run）/ **待用户**：对 `2729008` 及后续 HEAD 单独发布签字；本草案不触发部署 |
| 3.3-2 | PWA | `public/manifest.webmanifest` 已由 PR #19 `cf43b82` 把 `start_url` / `scope` / 4 个 `icons` 从绝对路径 `/` 改为相对 `./`（根因：GitHub Pages 项目站点在 `/chesskids-app/` 子路径，iOS「添加到主屏幕」后解析到域名根 404；Vite `base='./'` 只重写 `index.html` 资源引用、原样复制 `public/`，形成双轨错位）；仍为 `display: standalone`、`orientation: any`；`index.html` 有 `apple-mobile-web-app-capable`、`apple-mobile-web-app-status-bar-style=black-translucent`、`viewport-fit=cover`、`theme-color` 与 no-cache 头，`CHESSKIDS_DESKTOP_STRIP_*` 段在桌面构建中会被整段移除（改本地打包 `three`）。线上复核：项目路径 200、线上 manifest `start_url`/`scope`=`./`、图标 200、域名根 404（预期现象）；**缓存头缺口（E-03）**：线上 `index.html` 仍返回 `cache-control: max-age=600`，`index.html` 的 `<meta>` 不能覆盖 HTTP 头；本批新增 `public/_headers`（`/*.html` 与 `/manifest.webmanifest` 设 `no-cache, max-age=0, must-revalidate`，`/assets/*` 设 `public, max-age=31536000, immutable`）已随 `npx vite build` 复制到 `dist/_headers`，**尚未部署**，部署后须按 §5-8 复核 | **已完成**（修复 + 线上复核 + `_headers` 落地：`public/_headers` 本批已写入）/ **待成员**：发布前核对 manifest / 图标 / 缓存头与 `dist/` 产物一致 / **待用户**：真机 standalone 签收见 §5-1 |
| 3.3-3 | Electron（桌面） | `package.json` 提供 `desktop:build` / `desktop:smoke` / `desktop:package[:win|:mac|:linux]`；三端矩阵（Electron / iPad 真机 / WebKit）、弱网 / 微信内核、`desktop:smoke` 属门控 §6 **P2 长期「待验证」，不并入 M2 收口门控** | **待成员**（长期挂账，不作本轮发布前置） |
| 3.3-4 | 三端一致性口径 | 本轮 9 视口几何护栏与 58 passed 覆盖浏览器层，**不代表 PWA standalone / Electron / iPad 真机已验证**；补丁说明不得据此宣称「三端已适配」 | 已完成（如实标注）/ **待成员**（补证） |

### 3.4 调试预览链接与正式链接的关系

| 项 | 内容 | 状态 |
|---|---|---|
| 调试预览链接 | `https://guandan-debug-preview.app.workbuddy.host/?sharecode=MZJBE4YYCF`，基于 `46b2d47` 的 `dist/` 构建产物，用途为**调试 / 验收预览** | 已完成（已发布，事实登记） |
| **不等于正式上线** | 该链接**不是正式发布链接、不代表正式上线、不构成发布授权**；不得在社区 / 对外沟通中称为「正式版」「上线」 | 已完成（如实标注）/ **待用户**（对外口径审批） |
| 审批门首次手动发布 run | `50492012455`（`event=workflow_dispatch`、`head_sha=3ab2e80`、`conclusion=success`）使 GitHub Pages 项目站点 `https://hiwebtop2026.github.io/chesskids-app/` 可用并线上复核 200；**该次运行属部署审批门的实机 / 通道验证，不是经用户发布签字的正式上线**，不得据此宣称上线或改判 NO-GO | **已完成**（事实登记，只读核验）/ **待用户**（发布签字） |
| **2026-12-23 用户签字 + 第二次手动发布 run** | `docs/restructure/qa/release-approval-statement.md`：晨晨 2026-12-23 01:08（+0800）A/B 同签，明确「以 HEAD `ae0be1c` 为主基线发布至 `https://hiwebtop2026.github.io/chesskids-app/`」「维持 `package.json` 1.0.0、不打 tag、不回填 CHANGELOG 版本条目」「不宣称 M2 归一完成 / M3 完成 / 三端已适配」；随后 run `51118897913`（`event=workflow_dispatch`、`head_sha=ae0be1c`、`conclusion=success`）落地，线上 `index.html` 引用 `assets/index-BTk-39VE.js`。**签字范围仅限 `ae0be1c`，明确不外推至 `2729008` 或后续 HEAD**；`2729008` 的 UX 15 项尚未部署、未经签字 | **已完成**（`ae0be1c` 签字与 run 事实登记）/ **待用户**（`2729008` 及后续 HEAD 单独发布签字） |
| 正式链接 | 当前**无经审批的 `2729008` 正式发布链接**；`https://hiwebtop2026.github.io/chesskids-app/` 现运行 `ae0be1c`（经签字的 A/B 主基线），不得据此宣称已上线 `2729008`；本草案不生成、不发布、不调用任何部署工具；后续链接的确定与发布须用户在发布签字中单独批准 | **待用户** |
| 预览与门控关系 | 调试预览可用、审批门 run 成功均不影响门控 CONCERNS 判定，不能替代 B1 签收、§4.4 豁免留痕与 Phase 7 两道门 | 已完成（如实标注） |

---

## 4. 回滚预案

### 4.1 当前状态与回滚锚点

| 项 | 内容 |
|---|---|
| 远端 `main` | `2729008` = `origin/main` = 本地 HEAD（PR #28）；**线上仍为 `ae0be1c`**（PR #26，经 2026-12-23 签字与 run `51118897913` 部署）；本批工作区改动尚未提交 |
| 区间 | `8d26cce`（grafted 浅克隆边界 / PR #5 merge）..`2729008`，37 commit、18 个 merge commit、62 文件净变更（11815+ / 1114-） |
| 部署联动 | 审批门落地后 `.github/workflows/deploy.yml` 仅 `workflow_dispatch`：回滚 commit 推到 `main` **不会**自动部署；如需重新部署仍须手动 dispatch，且**发布签字须单独人工审批**。回滚前后仍须把 CI 行为纳入审批与审计（§3.3-1 / `CHANGELOG.md` §4.6） |
| 无 tag / 无版本标签 | `git tag -l` 为空，回滚锚点只能以 merge commit 与基线 `8d26cce` 表达；未定版、未打 tag |

### 4.2 可回滚的 merge commit 顺序（**逆序，由新到旧**）

> 回滚须**从最新往回逐个**处理，不得跳序；每一步均须用户单独审批回滚深度（例如仅回滚 #28，或退回当前线上主基线 `ae0be1c`，或整批回到 `8d26cce`）。**建议方式**：`git revert -m 1 <merge commit>` 生成 revert commit 并经 PR 评审合入，保留完整审计轨迹；**可回滚起点为远端 `main` = `2729008`，而非线上运行中的 `ae0be1c`**（线上若须回退，须单独针对 `ae0be1c` 审批并重新 dispatch）。

| 步 | merge commit | PR | 内容 | 回滚影响面 |
|---|---|---|---|---|
| 1 | `2729008` | #28 | M3 UX 15 项与 GitHub AI 调研归档 | **用户可见体验回退**（U1–U8 / M1–M7 与 `m3-ux-polish.spec.ts`）；当前尚未部署，回滚仅影响 main 树 |
| 2 | `7253f11` | #27 | A/B 发布审批留痕与 M3 真机 7 项清单归档 | 移除 `release-approval-statement.md` 等签字证据文档，发布证据链回退 |
| 3 | `ae0be1c` | #26 | M3 理牌视觉优化 + B-NEW-1 夹具修复与门 2 复签 | **高影响**：等于回退**当前线上主基线**；移除理牌视觉优化与门 2 复签证据，须单独批准 |
| 4 | `31ea215` | #25 | CHANGELOG 续写 PR #21–#24 | 移除变更日志增量记录 |
| 5 | `f963d85` | #24 | M3 首批：A12/G7 严格双端 harness + 主屏退出体验修复 | 移除 `m3-standalone-exit.spec.ts` 与退出 UX 修复，L3 双端 harness PASS 证据回退 |
| 6 | `429f2aa` | #23 | 归档用户「进 M3」拍板 | 移除 3.1-2 拍板留痕，证据链回退 |
| 7 | `fd5ba04` | #22 | B1 授权代签闭环 + §4.4 豁免留痕归档 | 移除 `m2-closeout-signoff.md` 与 §4.2 代签确认，证据链回退 |
| 8 | `30e2b17` | #21 | CHANGELOG 补 #16–#20 + 发布前 canonical 五门复核 | 移除 `m2-closeout-prerelease-gate.md` 与 canonical 复核留痕 |
| 9 | `3ab2e80` | #20 | 门控复核与发布清单草案入库 | 移除两份发布证据文档；不影响运行时，但发布证据链回退 |
| 10 | `f3b6df8` | #19 | 部署审批门 + PWA 相对路径修复 | **高影响**：将恢复 `on.push` 自动部署（绕过发布签字）并重新引入 iOS 主屏 404；原则上优先热修保留审批门，回滚须用户单独批准 |
| 11 | `46b2d47` | #18 | AI 出非法牌根治 | 回滚将**重新引入 2 项 Critical**（1200 局 102 次非法动作），仅在紧急止损时考虑，须先批准替代热修方案 |
| 12 | `812bd63` | #17 | M2 收口四工作包 | 删除组件交互 spec / 双端 harness / coverage 阈值 / Playtest 报告，质量门证据链回退 |
| 13 | `811b43a` | #16 | CHANGELOG 入库 | 移除变更日志文档（含本文引用的统计与审批门登记） |
| 14 | `d0e225b` | #15 | HANDOFF 归档 | 归档失效标注回退，须注意旧路径状态 |
| 15 | `a61ef61` | #14 | 横屏理牌根治 + iOS 全屏引导 | **用户可见体验回退**（横屏手牌坞 / standalone 引导） |
| 16 | `647de4f` | #13 | M2C 三项归一 + 理牌居中 | 规则 / AI / 提示口径回退，跨端一致性受损 |
| 17 | `7d0b631` | #12 | M2B 状态机归一 | 单机回合引擎回到 `commitTurn` 双轨 |
| 18 | `7da32a6` | #11 | M1 七项体验 + M2a 引擎根因 | 体验与结算语义大幅回退 |
| 基线 | `8d26cce` | (PR #5) | grafted 浅克隆边界 | 整批回滚的终点；其父历史本地不可见 |

### 4.3 触发条件、审批与审计

| 项 | 内容 |
|---|---|
| 触发条件 | ① 发布后发现 Critical / 规则一致性回归（如 AI 非法牌复现、结算错座 / 卡死）；② iOS standalone / 横屏全屏入口不可用导致主路径不可用（含 `cf43b82` 相对路径修复失效导致主屏 404 复现）；③ 构建产物与签字主基线（`ae0be1c` / `index-BTk-39VE.js`）或目标 HEAD（`2729008`）不一致、审批门被绕过或误 dispatch；④ 调试预览 / 审批门 run `50492012455` / `51118897913` 被误当 `2729008` 正式上线扩散；⑤ 玩家反馈集中在某一批 PR 且无快速热修方案 |
| 处置顺序 | 先止损（下线 / 切换预览口径）→ 定位到具体 merge commit → **用户单独批准回滚深度与方式** → 按 §4.2 逆序 `git revert -m 1` 并经 PR 评审 → 重跑 §3.2 全量质量门 → 回填审计与社区沟通 |
| 审批要求 | **回滚属高影响动作，须用户单独批准**；主理人 / 成员不得自行执行；热修走简化流程但**保留完整审计与回滚预案**；字符串 / 文案冻结后除热修不得再改（本轮 6 处结算文案 golden 不得回滚式改写） |
| **禁止事项** | **不得 `git reset --hard` / `git push --force` / 改写远端 `main` 历史 / 删文件**；不得用改 spec、`retries`、`test.skip`、放宽断言凑绿；不得绕过 PR 评审；本草案**未执行**任何回滚、git 写操作或部署调用 |
| 审计留痕 | 记录触发条件、时间、审批人、回滚深度、revert commit、质量门复核结果、对外沟通文案与社区反馈；回滚后按 §6 挂账口径重新评估门控，不得自动恢复为 PASS |

---

## 5. 发布后验证项

> 以下均为**发布签字与正式发布之后**的验证与观测口径；本草案不执行。状态以 `待用户` / `待成员` 为主；仅对已有可核对证据的部署通道 / 线上复核项标 `已完成（事实登记）`，**不把线上 HTTP 200 或自动化代理证据冒充真机验证，也不冒充质量门复跑**。

| # | 验证项 | 口径与命令 / 操作 | 状态 |
|---|---|---|---|
| 5-1 | **真机 iOS 横屏 / standalone** | iPhone Safari 与「添加到主屏幕」启动两种路径；验证 `apple-mobile-web-app-status-bar-style=black-translucent` 状态栏、`viewport-fit=cover` 安全区让位、`StandaloneGuide` 一次性引导、菜单「全屏游玩」入口、`webkit` Fullscreen 兜底；横屏与竖屏各走一局；**重点复核 `cf43b82` 相对路径修复后主屏启动不再落到域名根 404**（`start_url`/`scope`=`./` 已线上复核 200，但真机「添加到主屏幕」仍须真人签收） | **待用户**（真人真机）/ **待成员**（记录留痕） |
| 5-2 | **横屏一键理牌** | 在 `812×375` 等横屏视口点一键理牌：手牌坞不被撑出屏幕、操作区与跟牌提示可见、分组居中零重叠；`320×568` 允许横向滚动且开头不被裁；对照 `m1-layout.spec.ts` 9 视口几何护栏 | **待成员**（真机复核）/ **待用户**（体验签收） |
| 5-3 | **`?popup=gd-ai` / `?popup=gd-online` 入口** | 两入口 HTTP 200（`m2-closeout-playtest.md` §3 L4-1 已有证据）+ **真机 UI 实际进入对局**并各完成至少 1 局 27 张；注明实际生效 difficulty 来源（当前 auto 自适应，GDD §2.3 ⑥ 无手动切换入口） | **待用户**（真人试玩，与 B1 签收同批） |
| 5-4 | **质量门复核** | 按 §3.2 canonical 命令复跑 lint / build / `npx vitest run` / `--coverage` / Playwright 全套（含 `m3-ux-polish.spec.ts`）与四组红线；flaky 采用 CI 隔离运行，失败按 `m2c-acceptance-checklist.md` §6 第 5 条 `--workers=1` / `--grep` 隔离复跑定位，**不接受** `retries` / `test.skip` / 放宽断言 / 改 spec 凑绿。两次手动发布 run 的 `build` job success 只证明 CI 构建通道可用，**不替代本行质量门复跑** | **待成员**（严守真 / 工程侧） |
| 5-5 | **监控 / 反馈收集口径** | 仓库内未见可引用的发布后监控 / 遥测 / 崩溃上报接入（只读核验 `src/` / `server/` / `desktop/` / `package.json` 无相关依赖或配置），故**不虚构已接入能力**；建议先建立反馈渠道与 Bug 编号规则：逐条记录现象、复现步骤、设备 / 视口、严重度，勿与已闭环的 `BUG-GD-M2-CLOSEOUT-001/002` 混淆（门控 §3.2 第 6 行） | **待用户**（渠道与口径审批）/ **待成员**（登记与归集） |
| 5-6 | **社区沟通口径** | 补丁说明按 §2 使用玩家语言；仅称「体验修复与 AI 规则正确性修复」，**不得宣称「M2 归一完成」**、不得称正式版 / 上线，不得虚构功能；危机沟通、热修公告与回滚说明须用户单独审批 | **待用户** |
| 5-7 | **部署审批门与线上复核** | 只读核验：`.github/workflows/deploy.yml` 仅 `workflow_dispatch` + deploy job fail-closed `if`；`gh run view` / `gh api` 得 `50492012455`（`head_sha=3ab2e80`）与 `51118897913`（`head_sha=ae0be1c`）均 `event=workflow_dispatch`、`conclusion=success`；`curl` 项目路径 200、线上 manifest `start_url`/`scope`=`./`、3 个图标目标 200、域名根 404（预期）、线上 `index.html` 引用 `assets/index-BTk-39VE.js`。**两次 run 属通道验证，不替代发布签字、B1 签收或质量门复跑；`51118897913` 的签字仅覆盖 `ae0be1c`，不外推至 `2729008`**；已登记 Node.js 20 弃用告警，不改 workflow | **已完成**（事实登记 / 只读核验）/ **待用户**（`2729008` 及后续 HEAD 发布签字单独审批） |
| 5-8 | **缓存头与生产调试钩子（第一批优化部署后复核）** | 仅在后续获批部署后执行：① `curl -sSI https://hiwebtop2026.github.io/chesskids-app/index.html` 与 `/manifest.webmanifest` 应返回 `cache-control: no-cache, max-age=0, must-revalidate`（当前仍 `max-age=600`，因 `public/_headers` 尚未部署）；② `/assets/*` 应返回 `public, max-age=31536000, immutable`；③ `grep -rl '__CHESS_DEBUG\|__GD_TEST_HOOKS__\|getDebug' dist/` 应 0 命中（`inject` 唯一命中为 React DevTools 内部 `il.inject` 属正常）；④ 线上 `index.html` 的 hash 与签字 HEAD 的构建产物一致 | **待成员**（部署后只读复核）/ **待用户**（部署审批）；本草案不执行 |

---

## 6. 已知风险与缓解、挂账排期引用

### 6.1 发布域风险与缓解

| # | 风险 / 发现 | 状态 | 缓解 / 处置 |
|---|---|---|---|
| D-R1 | **门控 CONCERNS、B1 硬阻塞已由用户授权代签闭环**：`m2-closeout-playtest.md` §4.2 经用户 2026-12-20 授权主理人按常见验收标准代拟并确认同意（S1/S6 改判 ADEQUATE），但属**非原始逐项观察记录**（设备/局数/残局逐道/孩子原话未逐项提供）；§4.4 豁免已留痕（3.1-3 闭环）、「进 M3」已于 2026-12-20 拍板（3.1-2 闭环）；**对 `2729008` 及后续 HEAD 的发布签字仍未单独审批** | 部分闭环（NO-GO 保持） | 3.1-4 发布签字仍 `待用户`；不得因为质量门全绿、豁免已留痕、B1 代签、进 M3 或 `ae0be1c` 前次签字而放行 `2729008`；不宣称「M2 归一完成」「M3 完成」「三端已适配」 |
| D-R2 | **调试预览链接 / 审批门 run 被误认为正式上线**；GitHub Pages 项目站点现运行 `ae0be1c`（经 2026-12-23 签字），但**不是 `2729008`**，两次 run 均属通道验证 | 已登记 | §3.4 明确口径；对外文案经用户审批；**无经审批的 `2729008` 正式发布链接**，不改 NO-GO |
| D-R3 | **发布部署必须受人工审批门约束**：原 `.github/workflows/deploy.yml` 在 push `main` 时自动部署（回滚 / 任何 main 变更同样触发）与 `m2-closeout-gate-review.md` §4.4 的「发布签字须单独人工审批」冲突 | **审批门已落地**（PR #19 `598d56b`）：去 `on.push`、仅 `workflow_dispatch`、deploy job fail-closed；两次 run `50492012455` / `51118897913` 均 success；**对 `2729008` 及后续 HEAD 的发布签字仍须单独人工审批**，dispatch 不替代签字、不替代 §4.4 豁免留痕 | §3.3-1 / §4.1 / `CHANGELOG.md` §4.6 纳入审批与审计；本草案不触发部署；发布前确认目标站点与触发口径；维护约束「不要恢复 `on.push`」 |
| D-R4 | 无 tag、`package.json` 仍 `1.0.0`、CHANGELOG 尚无版本条目；**CHANGELOG 已续写至 #28（#16–#20 与 #21–#28 均已完成）** | 部分闭环 / 待办 | §1.3 / §3.1-8 / §3.1-9；2026-12-23 签字第 5 条明确维持 1.0.0 / 不打 tag / 不回填版本条目；版本条目须用户定版后回填，**不得擅自定版或打 tag** |
| D-R5 | 门控复核报告 `m2-closeout-gate-review.md` 与本草案**已由 PR #20 入库**（原为未跟踪文件），发布证据链的可追溯性缺口已闭合 | 已完成（入库）/ **待用户**（发布签字） | `d182a57` / PR #20；入库不等于放行，门控仍 CONCERNS |
| D-R6 | flaky 入口 20s 等待在并行负载下残余抖动（门控 §5 R1） | 环境抖动，脆弱点仍在 | CI 独立套件无并行负载运行；失败按 §6 第 5 条隔离复跑；不接受 retries / skip / 放宽断言 / 改 spec；若频度升高须新授权 |
| D-R7 | `npm run build` 首次 EXIT=1 属沙箱守卫抖动（门控 §5 R2） | 非代码回归 | 以原命令重跑 EXIT=0 为准；主理人在其上下文复核 canonical 命令；commit / CI 前确认 `dist/` 残留与 `vitest.config.ts.timestamp-*` 排除（R5） |
| D-R8 | A12/G7 双端快照、G8 四档梯度、C7④⑤ / A11 / 三端矩阵仍 INCOMPLETE（门控 §4.2 B2–B5） | 挂账 | 按 §6.2 排期引用，不擅自改判；补丁说明不写「四档分明」「三端已适配」 |
| D-R9 | coverage 94% 的分母是 `vitest.config.ts` 锁定的掼蛋引擎 5 文件（门控 §5 R6）；`-t` 命令显示的 `21 skipped` 易被误读（R7）；§2.1 组判 INCOMPLETE（R8） | 口径限制 | 引用时注明分母；不把过滤结果当全量证据；不因 41/41 几何全绿把 M1-4 / M1-5 改判 ADEQUATE |
| D-R10 | 回滚深度涉及 PR #18 时，会重新引入 2 项 Critical | 回滚风险 | §4.2 步 1 标注影响面；优先热修，回滚须用户单独批准并保留审计 |
| D-R11 | 无监控 / 遥测接入、无玩家反馈渠道登记 | 待办 | §5-5 只给口径不虚构能力；渠道与编号规则须用户审批 |
| D-R12 | **PWA 子路径错位导致 iOS「添加到主屏幕」404**（`cf43b82` 已修）；域名根 `hiwebtop2026.github.io/` 仍 404（项目站点无根页面，预期现象）；线上 manifest / 图标 200 **不等于真机 standalone 已验证** | 已修复 + 线上复核，真机待验 | §3.3-2 / §5-1 / §5-7；真机签收仍 `待用户`，不得据此宣称「三端已适配」 |
| D-R13 | 手动发布 run 的 annotations 提示 `actions/*` 仍指向 Node.js 20、被强制运行在 Node.js 24（弃用告警）；run `conclusion=success` | 已登记告警，非失败 | 只登记、不改 workflow / `package.json`；`CHANGELOG.md` §4.6 已备注；如需升级须新授权 |
| D-R14 | **E-03 缓存头缺口**：线上 `index.html` 仍 `cache-control: max-age=600`，发布/回滚后用户最长 10 分钟可能拿到旧 HTML 与旧 hash 资产；本批已新增 `public/_headers` 并随 `npx vite build` 复制到 `dist/_headers`，但**尚未部署**，验证见 §5-8 | 已修复代码 / 待部署复核 | `_headers` 生效以 GitHub Pages 实际部署为准；`index.html:17-19` 的 `<meta>` 保留作非 Pages 兜底，不据以宣称线上已生效 |
| D-R15 | **E-05 生产调试钩子已门控**：`src/components/ThreeJSChessBoard.tsx` 的 `window.__CHESS_DEBUG` 赋值与清理已用 `import.meta.env.DEV` 包裹；本批 `npx vite build` 自检 `dist/` 三标识 0 命中；但 `npm run build` 全量因并行成员编辑 `src/store/gameStore.ts` TS6133 失败（白名单外，未改） | 本批已落地 / 全量 build 待并行成员收口后复核 | 不计入质量门复跑；合并全部并行改动后须按 §3.2 canonical 命令重跑 `npm run build` 并复扫钩子 |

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

> 上表仅作**引用**，交付判据与责任人、排期一律以 `docs/restructure/qa/m2-closeout-gate-review.md` §6 原文为准；本草案不改判门控、不缩短排期、不把 P1/P2 挂账写成已完成。PR #19 部署审批门与 PR #20 文档入库**不构成对上述 P0/P1/P2 的改判**。用户 2026.12.20 的 §4.4 豁免留痕对应 P0 中「用户按 CONCERNS 放行的豁免留痕」（逐字原文与 B2–B5 责任人 / 排期见 `m2-closeout-signoff.md`），同日授权代拟并确认 `m2-closeout-playtest.md` §4.2 签收表、拍板「进 M3」，使 P0 的「人工 Playtest 签收与用户拍板留痕」按**授权代签 + 确认**口径闭环（非原始逐项观察记录）；**以上均不改写本表的排期判定、不改判 CONCERNS、不产生对 `2729008` 及后续 HEAD 的 3.1-4 发布签字结论**，发布清单 go/no-go 仍为 NO-GO。

---

## 7. 声明与署名

**本草案不构成发布授权，不执行发布。** 具体声明：

1. 本文为 Phase 7 发布管理域**草案**，**待用户签收与拍板后生效**；当前门控 **CONCERNS**，**不得对外宣称「M2 归一完成」「M3 完成」「三端已适配」**。用户「晨晨」**2026.12.20** 对 §4.4 四条豁免前提的显式留痕逐字归档于 `docs/restructure/qa/m2-closeout-signoff.md`（B2–B5 责任人与排期由 quality-lead 逐项登记）；同日用户**明确授权主理人按常见验收标准代拟 `m2-closeout-playtest.md` §4.2 的 8 字段签收表**，审阅后回「同意，请落实」，主理人据此把 §4.2a 草案转为正式签收表、S1/S6 改判 ADEQUATE——**属用户授权代签 + 确认，非用户逐项亲笔的原始观察记录**（设备/局数/残局逐道/孩子原话未逐项提供）；同日用户拍板「**进 M3**」（见 3.1-2）。上述各项均**不改判 CONCERNS、不改 go/no-go、不构成发布签字**。
2. **发布签字须单独人工审批**；按 CONCERNS 放行继续开发、§4.4 豁免留痕、发布签字、上线、热修、回滚为互不替代的动作，均须用户本人批准。**B1 人工签收的完成不压缩、不替代本条**（用户 2026-12-19 23:45 拍板「发布签字那一步单独审批，别被签收压了」，独立门声明见 §3.1 表后）。本次登记的 §4.4 豁免留痕与「进 M3」拍板同样**不压缩、不替代本条**；**2026-12-23 晨晨签字（`release-approval-statement.md`）仅以 `ae0be1c` 为主基线，已由 run `51118897913` 执行，明确不外推至 `2729008` 或后续 HEAD**，故 3.1-4 对 `2729008` 及后续 HEAD 仍为 `待用户`。
3. `https://guandan-debug-preview.app.workbuddy.host/?sharecode=MZJBE4YYCF` 为**调试预览链接，不等于正式上线**；手动发布 run `50492012455`（`3ab2e80`）与 `51118897913`（`ae0be1c`）使 GitHub Pages 项目站点可用，前者属**审批门通道验证**，后者对应 2026-12-23 对 `ae0be1c` 的 A/B 签字与调试预览重新部署，**均不代表 `2729008` 已上线**；当前**无经审批的 `2729008` 正式发布链接**。
4. 本任务**未执行**任何发布 / 部署工具调用（含未发起 `gh workflow run`）、`git` 写操作（commit / push / 建 PR / 删文件 / reset / force push）、未装依赖、未启停 dev server、未改 `deploy.yml` / `package.json` / `.gitignore` / 版本号 / tag / 门控判定，**未代用户发布签字**；§4.2 签收表的代拟与改判由用户 2026-12-20 明确授权并确认「同意，请落实」，非擅自代填。本批写入仅限白名单内文件（`public/_headers`、`src/components/ThreeJSChessBoard.tsx` DEV 门控、本草案与 `CHANGELOG.md` / `m3-final-qa-signoff.md` / `m3-ux-polish-plan.md` 状态同步），临时核验输出不入库，未定版、未打 tag、未回填 CHANGELOG 版本条目。主理人此前写入本文件的 3 处本地改动（3.1-4 标题与依据、§3.1 表后独立门声明、§7 第 2 条）**完整保留**。
5. 质量门为**建议性门控**；最终放行、版本定版、对外宣称与 go/no-go 判定一律由用户拍板。**部署审批门、两次手动发布 run、§4.4 豁免留痕、B1 代签、canonical build 复核留痕及 `ae0be1c` 前次签字均不改变 CONCERNS 判定，本草案的 go-live 结论仍为 NO-GO（待前置条件闭环）**。

---

*路远行 · 游戏发布与运营管理师 · 游戏开发工作室 · RELEASE-GD-M2-CLOSEOUT-CHECKLIST；草案基于 `46b2d47` 起草、同步到 `3ab2e80`、第一批时间线同步到 `2729008`（只读 `git` / `gh` / `curl` 核验与 `npx vite build` 自检），门控 CONCERNS、发布签字须单独人工审批（独立门，别被签收压了；2026-12-23 签字仅覆盖 `ae0be1c`，不外推至 `2729008`）、go/no-go = NO-GO，调试预览链接与两次审批门 run 均不等于 `2729008` 正式上线。本草案不构成发布授权、不执行发布。*
