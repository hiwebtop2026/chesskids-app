# 发布签字与调试预览重新部署 · 审批模板

| 项 | 内容 |
|---|---|
| 文档类型 | **空白审批模板**（待填写、待签字；本文件不构成任何授权、不构成发布签字、不触发部署） |
| 适用对象 | 本项目 `hiwebtop2026/chesskids-app` 的「发布签字（正式上线）」与「调试预览重新部署」两项独立审批 |
| 依据 | `m2-closeout-gate-review.md` §4.1 / §4.4；`m2-closeout-release-checklist.md` §3.1-4 / §3.3-1 / §3.4 / 表后「独立门声明」；`m2-closeout-signoff.md`（用户「晨晨」2026.12.20 豁免留痕）；`m3-final-qa-signoff.md` §8（门 2 复签 PASS） |
| 当前门控 | **CONCERNS**（原门控复核判定未改判）；go/no-go = **NO-GO**；Phase 7 门 2 最终 QA **复签 PASS**（建议性门控，仅针对本次最终 QA 复核，≠ 发布放行） |
| 独立门原则 | 用户 2026-12-19 23:45 拍板「**发布签字那一步单独审批，别被签收压了**」。B1 代签、§4.4 豁免留痕、进 M3 拍板、门 2 复签 PASS、质量门全绿，均**只解除各自阻塞，不压缩、不替代、不自动产生**发布签字结论 |
| 事实核验基线 | 只读核验于 HEAD `ae0be1c`（2026-12-23 01:02:13 +0800，PR #26 merge），`main` = `origin/main`，工作区干净 |

---

## 1. 待审事实快照（只读核验，供审批人核对）

### 1.1 代码与部署状态

| 项 | 现状 | 证据 |
|---|---|---|
| 当前 `main` HEAD | `ae0be1c`（PR #26 merge，含理牌视觉优化 + B-NEW-1 修复 + 门 2 复签报告） | `git log -1` |
| 线上 GitHub Pages 最近部署 | run `50492012455`，`workflow_dispatch`，`head_sha=3ab2e80`（2026-12-19），`conclusion=success`；**不含 M3 修复与理牌优化** | `gh api actions/runs` |
| 线上项目路径 | `https://hiwebtop2026.github.io/chesskids-app/` HTTP 200（仍是 `3ab2e80` 产物） | `curl` 只读 |
| 既有调试预览链接 | `https://guandan-debug-preview.app.workbuddy.host/?sharecode=MZJBE4YYCF`（基于 `46b2d47`，**旧产物**） | `m2-closeout-release-checklist.md` §3.4 |
| 部署审批门 | `.github/workflows/deploy.yml` 仅 `workflow_dispatch`，`deploy` job fail-closed；PR #21–#26 合并**均未触发自动部署** | `598d56b`；`deploy.yml` 最后改动仍为该 commit |
| 版本 / tag | `package.json` 仍 `1.0.0`，**无 tag**，未定版；CHANGELOG 当前覆盖至 PR #24（#25/#26 未补） | `git tag -l`；`CHANGELOG.md` |

### 1.2 质量门（主理人独立复核，2026-12-22）

| 验证项 | 结果 |
|---|---|
| `npm run lint` | EXIT=0 |
| `npm run build` | 首跑遇沙箱 `node-safe-delete-shim` 守卫抖动 EXIT=1，原命令重跑 EXIT=0（按 §4.4 第 4 条口径） |
| `npx vitest run` | 10 文件 / 126 passed，EXIT=0 |
| `npx vitest run --coverage` | 94.26 / 94.02 / 93.24 / 94.26（四维阈值 80% 全过） |
| Playwright 全套 4 spec | **73 passed / 0 failed / 0 skipped / 0 did not run**，EXIT=0 |
| 理牌 4 视口真实截图 | 主理人逐张查看达标；m1-layout 41 passed |
| 生产 dist 钩子泄漏 | `__GD_TEST_HOOKS__` / `gdTestLcg` / `GD_TEST_HOOK_ENABLED` 均 **0 命中** |

### 1.3 残留 CONCERNS（不因质量门全绿或门 2 复签 PASS 消除）

| # | 残留项 | 说明 |
|---|---|---|
| B-CONC-1 | 真机 7 项未验 | 主屏图标启动、`window.close` 行为、PWA standalone 返回桌面、iPadOS 双状态退出、StandaloneGuide 自动收起、牌桌内 🏠 刘海屏遮挡、返回后 tab/皮肤可点；Playwright 模拟 ≠ 真机 |
| B-CONC-2 | B2 harness 边界 | 仅 server 权威通道、仅 3 个 seat0 回合、无整局到 `over`、无 P2P 降级 |
| B-CONC-3 | CSS 双轨未根治 | `global.css` 82 处 / `guandan-stage.css` 315 处 `!important` 覆盖结构未归一 |
| B-CONC-4 | 既有挂账 | B3 G8 四档梯度、B4 M1-4/M1-5 补证、B5 C7④⑤/A11/三端矩阵/弱网、flaky CI SOP；A1 并行负载渲染时序抖动 |
| 公示口径 | 不得宣称「M2 归一完成」或「M3 完成」；B1 人工 Playtest 签收属用户授权代签 + 确认，非逐项亲笔原始观察记录 | `m2-closeout-signoff.md`；`m3-final-qa-signoff.md` §8.4 |

---

## 2. 审批项 A · 发布签字（独立门，正式上线授权）

> **本项与审批项 B 互相独立，不可合并成一次勾选代替。** 须由审批人本人以**显式文字 + 日期 + 署名**单独给出；任何复制、默认勾选或由他人代填均无效。

**A. 审批结论（请在下方填写，勿留空）**

```
审批结论（正式上线）：[ 同意 / 不同意 / 暂缓 ]
批准目标站点：[ https://hiwebtop2026.github.io/chesskids-app/ / 其它：________ ]
批准部署基线：[ ae0be1c / 其它 commit：________ ]
版本 / tag 口径：[ 维持 1.0.0 不打 tag / 定版为：________ ]
对外文案口径：[ 允许「调试预览 / 测试版」 / 允许「正式上线」（须先确认 1.3 残留接受） ]
```

**A. 逐条确认（请逐项明确「接受 / 不接受」，不接受则中止发布）**

| # | 确认事项 | 审批人填写 |
|---|---|---|
| A-1 | 已知悉并接受：当前门控仍 **CONCERNS**、go/no-go 仍 **NO-GO**；本次签字是**独立审批**，不因 B1 代签、§4.4 豁免留痕、进 M3、门 2 复签 PASS 或质量门全绿而自动产生 | ______ |
| A-2 | 已知悉并接受 1.3 的四项残留 CONCERNS（真机 7 项未验、B2 server-only/3 回合、CSS 双轨、B3/B4/B5 挂账），同意在**该残留下发布**并承担真机验收后续责任 | ______ |
| A-3 | 已知悉并承诺：对外**不得宣称「M2 归一完成」或「M3 完成」**；不得宣称「三端已适配」；调试预览链接与 `workflow_dispatch` 通道验证均不等于正式上线 | ______ |
| A-4 | 已知悉：发布签字后仍须手动 `workflow_dispatch` 触发部署（`workflow_dispatch` 不替代本签字，也不恢复 `on.push`）；上线后若触发 §6 回滚条件，回滚须另行单独批准 | ______ |
| A-5 | 知悉版本号 / tag / CHANGELOG 版本条目尚未定版，本次签字是否同时授权定版（是 / 否，若「是」请写明版本号与 tag 名）：______ | ______ |

**A. 签字栏（须本人手写或显式文字，含日期与署名）**

```
发布签字：____________________________
日期：________________________________
署名：________________________________
（示例格式，仅示意勿代填：本人已知悉并接受…… 签收人 / 日期：XXX 2026.12.XX）
```

---

## 3. 审批项 B · 调试预览重新部署（不等于正式上线）

> **本项仅授权把当前 `ae0be1c` 产物重新发布到调试预览 / 受控站点，用于验收最新 M3 修复与理牌效果；不构成正式上线、不替代审批项 A、不改判 CONCERNS / NO-GO。** 若目标是 GitHub Pages 的 `workflow_dispatch`，按既有口径**仍须先完成审批项 A**；若仅更新独立调试预览托管链接，则单独填写本项即可。

**B. 审批结论（请在下方填写，勿留空）**

```
审批结论（调试预览重新部署）：[ 同意 / 不同意 / 暂缓 ]
目标：[ 仅调试预览链接（非 GitHub Pages 正式站点） / GitHub Pages 项目站点（须先完成 A） ]
部署基线：[ ae0be1c / 其它 commit：________ ]
产物要求：[ 重新 npm run build 生成 dist 并校验与 HEAD 一致 / 其它：________ ]
旧主屏图标处置：[ 已告知需删除旧图标重新「添加到主屏幕」 / 暂不处理 ]
```

**B. 逐条确认（请逐项明确「接受 / 不接受」）**

| # | 确认事项 | 审批人填写 |
|---|---|---|
| B-1 | 已知悉：现有调试预览链接基于 `46b2d47`、线上 GitHub Pages 基于 `3ab2e80`，均**不含 M3 退出 UX 修复、B2 harness、理牌视觉优化**；本次重新部署仅为更新至 `ae0be1c` 供调试验收 | ______ |
| B-2 | 已知悉：重新部署**不等于正式上线**，不得对外宣称上线或「M2/M3 完成」，不改变门控 CONCERNS 与 go/no-go NO-GO | ______ |
| B-3 | 已知悉：若部署到 GitHub Pages，manifest 已修为相对路径 `./`，但 iOS 主屏图标的启动 URL 在创建时固化，**旧图标必须删除后重新「添加到主屏幕」**才能进入项目子路径 | ______ |
| B-4 | 已知悉：真机 7 项（见 B-CONC-1）仍待验，调试预览可用于辅助验收但 Playwright 模拟不可替代真机 | ______ |

**B. 签字栏（须本人显式文字，含日期与署名）**

```
调试预览部署审批：______________________
日期：________________________________
署名：________________________________
```

---

## 4. 审批通过后执行动作（本模板不执行，须收到对应签字后由主理人执行）

| 触发条件 | 动作 | 留痕要求 |
|---|---|---|
| 仅 B 签字（调试预览） | 重新 `npm run build` 生成 `dist/`，校验产物与 `ae0be1c` 一致，发布调试预览并回传链接 | 登记 commit、run/链接、质检退出码 |
| A 签字 + B 签字（GitHub Pages） | 确认 `dist/` 与 `ae0be1c` 一致后，手动 `gh workflow run deploy.yml --repo hiwebtop2026/chesskids-app --ref main`，只读复核 `gh run view` 与线上 HTTP / manifest / 图标 | 登记 run ID、head_sha、线上复核结果；不改 `deploy.yml`、不恢复 `on.push` |
| A 中授权定版 | 按 A-5 写明的版本号 / tag 定版并回填 CHANGELOG 版本条目 | 未授权则保持 `1.0.0`、无 tag |

---

## 5. 边界声明

1. 本文件为**空白审批模板**，**未签字、未授权、未触发任何部署**；`workflow_dispatch` 是受控且留痕的通道，**不替代发布签字**。
2. 审批项 A（发布签字）与审批项 B（调试预览重新部署）**互相独立**，须分别显式文字 + 日期 + 署名；二者均不改变 `m2-closeout-gate-review.md` §4.1 的 **CONCERNS** 与 `m2-closeout-release-checklist.md` 的 **go/no-go = NO-GO**。
3. 本次未执行任何发布 / 部署工具调用、`git` 写操作（commit / push / 建 PR）、未改 `package.json` / workflow / 质量门文档，未定版、未打 tag。
4. 审批人签字并回传后，主理人按 §4 执行；如签字内容与本模板口径有出入，以**审批人本人显式文字**为准并如实留痕，不擅自推断或代填。

---

*模板版本：v1 · 基于只读核验 HEAD `ae0be1c` 起草；供用户「发布签字」与「调试预览重新部署」两项独立审批使用。*
