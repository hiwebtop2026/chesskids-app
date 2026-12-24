# 首轮全仓代码审查与全面优化方案（HEAD `2729008`）

>  five 路并行只读审查汇编：板块 A 核心引擎与架构（engineering-lead）、B 组件层与样式体系（eng-m3-exit-fix）、C 服务端与联机层（eng-m3-b2）、D 测试与质量体系（quality-lead）、E 发布与工程化一致性（release-ops-lead）。
> 性质：审查与优化实施规格；门控仍 CONCERNS / NO-GO，不替代发布签字，不触发部署。

---

## 1. P0 问题总表（11 项）

| 编号 | 板块 | 问题 | 证据（文件:行号） | 批次 |
|---|---|---|---|---|
| A-01 | A | `bombCandidates` 4 张截断且 `n` 写整组张数 → 5/6 炸被 `allBeats` 漏判 | `src/engine/guandan/core.ts:709-735,772` | **待拍板**（须更正 2 处错误 golden） |
| A-02 | A | `findSmallestBeat` 返回非法 4 张炸弹当「最小能压」 | `src/engine/guandan/core.ts:652-689`；`selection.ts:86-96` | **待拍板**（同上） |
| A-03 | A | `analyzePlay` 顺子/同花顺漏判「变牌补顶端」 | `src/engine/guandan/core.ts:483-511`（`:494` `hi` 上界） | 第一批 |
| A-04 | A | `analyzePlay` 含变牌三带二误判 null | `src/engine/guandan/core.ts:413-429` | 第一批 |
| A-05 | A | `findSmallestBeat` 不利用变牌凑对/三张 | `src/engine/guandan/core.ts:587-613` | 第一批 |
| A-06 | A | 围棋 9/13 路胜负判定恒判黑负（`184.5` 硬编码） | `src/engine/go.ts:10,21,166,213-214` | 第一批 |
| B-01 | B | 微信引导「我知道了」后房间入口永久丢失 | `src/components/WeChatGuide.tsx:143-147`；`src/App.tsx:276-281,595-600,720-724` | 第一批 |
| B-02 | B | 中国象棋「选择执子方」点取消反而直接开局执黑 | `src/modules/XiangqiAIGame.tsx:425-428` | 第一批 |
| C-01 | C | 僵尸房间回收条件 `!roomAlive` 恒假，内存/定时器无界增长 | `server/guandan.js:543-549,128-131,373-396` | 第一批 |
| C-02 | C | `server/save_server.py` 任意路径写入 + 全站 CORS（本机安全） | `server/save_server.py:8-35,46-55` | 第一批 |
| C-03 | C | 对局中房主掉线/退出后 `hostSeat` 永不迁移，下一局锁死 | `server/guandan.js:362-396,479-489,507-517` | 第一批 |
| D-QA-01 | D | 质量门无脚本化入口与 CI 强制门禁，红门可绕过合并与部署 | `package.json:9-23`；`.github/workflows/deploy.yml:39-58` | 第一批 |
| D-QA-02 | D | 无 `playwright.config.ts`，裸命令误收集 Vitest spec | 仓库根无配置；`vitest.config.ts:4-9,20` | 第一批 |
| E-01 | E | 5 个历史 Trae OPEN PR #1/#2/#3/#4/#6 误合并将抹除 M1–M3 全部成果 | `gh api pulls?state=all`；#1 `84 files +2246/-19097` 含删 `vitest.config.ts` | **待拍板**（git 写操作单独授权） |
| E-02 | E | 发布签字对象 `ae0be1c` 与当前 HEAD `2729008` 错配，未签字上线风险 | `release-approval-statement.md:1,11,13`；run `51118897913`；`dist/index.html:40` | **待拍板**（签字独立门，不外推） |

---

## 2. 主要 P1/P2 问题索引

| 板块 | 编号 | 摘要 | 批次 |
|---|---|---|---|
| A | A-07 | `validatePlay` 抽到 `src/engine/guandan/room.ts` 共享层（三端统一防御） | 第二批（触 L3 parity，需单独评审） |
| A | A-08 | `gameStore.ts` 四处裸 `setTimeout` 无取消/代次 token → 快速重开/撤销竞态 | 第一批 |
| A | A-09 | 象棋 AI Worker `onerror` 未兑现主线程回退 | 第一批 |
| A | A-11 | `guandanServerClient` 消息结构校验（peerjsLoader 部分由 C 板块统一处理） | 第一批 |
| A | A-12 | `guandanLearning` localStorage 缺结构校验、`recordGameResult` 原地改写入参 | 第一批 |
| A | A-19 | `progressStore.addXp` 跨级阈值错误、`generateAINames` 非均匀洗牌 | 第一批 |
| B | B-03 | 8 处原生 `window.alert`/`confirm` 阻塞与 standalone 视口副作用 | 第一批 |
| B | B-04 | 跨棋种 body class 多套并行，`goHome()` 兜底只覆盖掼蛋（D-02 同型复发风险） | 第一批 |
| B | B-05 | 非按钮元素承载 onClick、遮罩缺 Escape（排除 `.gd-table` 本体） | 第一批 |
| B | B-06 | 国际象棋联机沉浸按钮双态同图标、无 aria-label/aria-pressed | 第一批 |
| B | B-08 | `BoardFloatingWindow` 500ms timer/fallback 监听无 unmount 清理、缺 WebKit 全屏 | 第一批 |
| B | B-09/B-10 | `WeChatGuide` timer 清理、`UserProfile` XP 百分比未 clamp | 第一批 |
| C | C-04 | `GD_PLAY` 只校验 `id`，牌面 `s/r/k` 信任客户端伪造 | 第一批 |
| C | C-05/C-06 | 令牌重连覆盖在线 ws、旧 ws 仍可出牌；主动离开后 token 未失效仍被托管 | 第一批 |
| C | C-07 | `joinRoom` 5s 超时降级分支条件恒假；`createRoom` 未清旧 `roomCode` | 第一批 |
| C | C-08 | 降级 P2P 后 `GuandanServerClient` 仍自动重连并回放 `pending`（双活/孤儿房） | 第一批 |
| C | C-09 | `VITE_DISABLE_P2P=1` 对掼蛋完全无效 | 第一批 |
| C | C-12/C-13 | 无 Origin 校验/限速/默认 `0.0.0.0`、`GD_TEST_SEED` 无生产禁用、无限建房 | 第一批 |
| C | C-14/C-15/C-16 | `/healthz` 不含掼蛋房、shutdown 通知错配、`difficulty` 无白名单、未知 `GD_*` 静默 | 第一批 |
| C | C-10/C-11/C-17/C-18 | P2P 座位分配/校验/名字同步/倒计时守卫 | 第二批（需真机断网） |
| D | D-QA-04 | U7 弹层几何、U2–U5/U8 可 stub 断言、M7 键盘激活、9s 收起缺护栏 | 第一批（纯新增） |
| D | D-QA-05/D-QA-08/D-QA-09/D-QA-10 | 硬编码牌 ID/serial 放大、几何近似自证、固定等待/Fiber 残留、pageerror 护栏 | 第二批 |
| D | D-QA-03/D-QA-06 | coverage 分层、L1 守卫链共享化 | 第二批（触及门控口径） |
| E | E-03 | `index.html` 缓存 meta 被 Pages `max-age=600` 覆盖，发布/回滚资产错配 | 第一批（`public/_headers`） |
| E | E-05 | `ThreeJSChessBoard.tsx:1441` 生产泄漏 `window.__CHESS_DEBUG`，与「钩子 0」口径冲突 | 第一批 |
| E | E-06/E-07 | CHANGELOG 落后 PR #25–#28、门控/验收文档多处口径自相矛盾 | 第一批（只补事实，不改判定） |
| E | E-08 | 审批门缺签字 SHA 绑定与并发保护 | **待拍板**（发布门变更） |
| E | E-09/E-10/E-11/E-12/E-13 | PWA 更新回滚机制、CI Node/npm ci、元数据、构建版本标识、陈旧分支 | 第二批 |

---

## 3. 第一批文件白名单（五路零重叠）

| 成员 | 白名单文件 | 负责项 |
|---|---|---|
| engineering-lead | `src/engine/go.ts`、`src/engine/guandan/core.ts`、`src/store/gameStore.ts`、`src/store/progressStore.ts`、`src/utils/xiangqiAIAsync.ts`、`src/engine/guandanLearning.ts`、`src/engine/guandanAI.ts` | A-03/A-04/A-05/A-06/A-08/A-09/A-11(客户端消息校验部分)/A-12/A-19 |
| eng-m3-exit-fix | `src/App.tsx`、`src/components/WeChatGuide.tsx`、`src/components/BoardFloatingWindow.tsx`、`src/components/UserProfile.tsx`、`src/modules/XiangqiAIGame.tsx`、`src/modules/OnlineGame.tsx`、`src/modules/GuandanGame.tsx`、`src/styles/global.css` | B-01/B-02/B-03/B-04/B-05(排除 `.gd-table` 本体)/B-06/B-08/B-09/B-10 |
| eng-m3-b2 | `server/**`、`src/utils/guandanServerClient.ts`、`src/utils/peerjsLoader.ts`、`src/utils/netConfig.ts`、`src/modules/GuandanOnlineGame.tsx` | C-01…C-09、C-12…C-16、C-19 |
| release-ops-lead | `public/_headers`、`src/components/ThreeJSChessBoard.tsx`、`docs/restructure/qa/CHANGELOG.md`、`docs/restructure/qa/m2-closeout-release-checklist.md`、`docs/restructure/qa/m3-final-qa-signoff.md`、`docs/restructure/qa/m3-ux-polish-plan.md` | E-03/E-05/E-06/E-07、D-QA-07 文档部分 |
| quality-lead | `playwright.config.ts`、`package.json`、`.github/workflows/quality-gate.yml`、`tests/e2e/m3-ux-polish.spec.ts`、`docs/restructure/qa/m2-acceptance-checklist.md`、`docs/restructure/qa/m2c-acceptance-checklist.md`、`docs/restructure/qa/m2-closeout-playtest.md` | D-QA-01/D-QA-02/D-QA-04/D-QA-07 文档部分 |

---

## 4. 明确排除（红线与需单独拍板）

1. **不得改既有权衡与门控口径**：CONCERNS / NO-GO、发布签字独立门、`on: workflow_dispatch` 审批门、`package.json` 1.0.0、不打 tag、不回填 CHANGELOG 版本条目；对外不得宣称「M2 归一完成」「M3 完成」「三端已适配」。
2. **不得触发部署或外推签字**：`ae0be1c` 的签字不外推至 `2729008`，本轮不执行 `gh workflow run deploy.yml`。
3. **不得改既有测试断言凑绿**：除 A-01/A-02 的错误 golden 更正须用户单独批准外，全部 41/9/14/9/13/126 断言与 C16①/③/⑤、L3 19 字段口径一字不动。
4. **重大重构与真机先验排后**：A-01/A-02 黄金断言、A-07 共享守卫、A-10/E-04 CDN 架构、A-13 联机 store 重构、B-07/B-11/B-12/B-16 真机安全区与 CSS 双轨、C-10/C-11/C-17/C-18 P2P 全链路、D-QA-03/D-QA-06 门控分母、E-01 关闭历史 PR、E-08 审批门 SHA 绑定。
