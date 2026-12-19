# M2a「引擎根因修复」交付报告 — 主理人汇编

| 项 | 内容 |
|---|---|
| 汇编人 | 游承峰（游戏开发工作室主理人） |
| 日期 | 2026-12-19 |
| 里程碑 | M2a — M2「核心归一」前置：先修引擎 bug，再逐项推进（用户拍板路线） |
| 参与专家 | 程基岩（ENG-GD-M2A 技术）、严守真（QA-GD-M2A / QA-GD-M2A-GATE 质量） |
| git 基线 | `927cb8f`（M1 体验救急已提交），本轮 commit 前的 HEAD |
| 质量门判定 | **PASS**（静态 + 单测 + 9 视口浏览器实测，四层全绿，2026-12-19 复核） |

---

## 1. 本轮完成内容

### 1.1 程基岩 — `room.ts` 两处根因修复（`src/engine/guandan/room.ts`，+5/-2）

| 位置 | 问题 | 修复 |
|---|---|---|
| `validateGDState:91` | 「只剩 1 活人且已登记 ≥3 人出完」就直接 `phase='over'`，会在最后一名玩家仍持牌时**提前结束**，拦截最后一手出牌，导致非 duo 的结算与打 A 分支不可达 | 收紧为 `&& st.hands[alive[0]]?.length === 0`，即仅最后活人也无牌才提前结束；否则让其出完最后一手，由 `gdApplyTurn` 的「四人出完」结算块正常结算 |
| `gdApplyTurn:189` | 非结算分支 `return { ...st, hands, ... }` 展开 `...st` 后**未写回局部 `finished`**（`:124` 的 push 丢失），玩家出完牌要等下一次 `gdApplyTurn` 由校验器补登记 | 补写 `finished`，使状态即时自洽、不再依赖下一帧补登记 |

**用户价值**：修复前「前两名非同队」路径永远到不了 `room.ts:151-169` 结算块，`打 A 未过` 与 `连续 3 把退回 2` 两条规则在引擎层形同虚设（文案只存在于组件自算路径）。修复后分支可达、结算语义归一，单机与联机共享同一套引擎口径。

### 1.2 严守真 — 测试演进与新增回归（`tests/guandan/`）

- `room-a-strike.spec.ts`（改，50 行 +29/-29）：删除「锁定不可达现状」的旧取证注释与断言，改为**修复后正确行为**断言——打 A 未过第 1 把产出文案且 `aStrikes=1`；`aStrikes=2` 未过触发「连续 3 把未过 A，退回 2」，`level=2`、`aStrikes=0`。明确标注「测试演进，非凑绿」。场景 ③④ duo 早结算路径不受影响，保持原样。
- `room-finished.spec.ts`（新增，4 用例）：专项回归 `finished` 立即写回、打 A 分支可达性、核心结算不受损（双上过 A / 普通局升 2 级）。
- `m1-layout.spec.ts`（未改）：9 视口几何回归作为 UI 未受损的独立护栏。

### 1.3 测试框架隔离（配置侧）

- `vitest.config.ts`（新增）：`include: ['tests/guandan/*.spec.ts']`，`exclude` 三项 —— `m1-layout.spec.ts`（Playwright 与 Vitest 同名 `*.spec.ts` 会互串，报 "You have two different versions of @playwright/test"）、`**/._*`（macOS 外置卷 AppleDouble 资源叉二进制，esbuild 报 `Unexpected "\x00"`）、`**/node_modules/**`、`**/dist/**`。
- `.gitignore`：新增 `._*`，与 vitest exclude 形成双保险。

---

## 2. 主理人验证结果（四层门控，严守真 QA-GD-M2A-GATE 实跑取证）

| 验证项 | 命令 | 结果 |
|---|---|---|
| 类型检查 | `npm run lint` | ✅ EXIT=0，tsc 零错误 |
| 构建 | `npm run build` | ✅ EXIT=0，142 modules transformed，8.73s |
| Vitest 全量单测 | `npx vitest run` | ✅ EXIT=0，**3 文件 / 18 测试全绿、0 failed suite**（core-smoke 9 + room-a-strike 5 + room-finished 4） |
| Playwright 9 视口几何回归 | `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line` | ✅ EXIT=0，**41/41 全绿**（2.3m / 2 workers，dev server 3000 = 200） |

**实跑中发现的最后一个阻塞（已清除）**：`npx vitest run` 曾报 `1 failed | 3 passed (4)`，失败源为 `tests/guandan/._m1-layout.spec.ts`（4096 字节 AppleDouble 二进制被 glob 收集）。经确认属**测试/配置问题，非业务回归**：vitest exclude 补 `'**/._*'`、精确删除该垃圾文件后重跑，18 个测试一个不少，且不再误收集 Playwright spec。未改任何失败断言凑绿，未触碰 `room.ts` 修复。

**结论**：M2a 引擎修复经单测覆盖、UI 几何回归 41/41 证明未破坏 M1 的 P0 遮挡修复，静态与动态验证全绿。

---

## 3. 质量门判定：PASS

- ✅ 两处根因修复落在正确位置，改动面 +5/-2，符合「先修引擎 bug」的最小范围
- ✅ 测试从「锁死 bug 现状」演进为「断言修复后正确行为」，并新增专项回归
- ✅ lint / build / 18 Vitest / 41 Playwright 四层全绿
- ✅ 配置隔离落地，全量 `npx vitest run` 不再产生污染性失败信号
- ✅ `git status --short` 恒为预期 6 项，build 与 Playwright 产物已被 ignore 覆盖，工作区无污染

---

## 4. 已知风险与缓解（跨成员一致性检查）

| 风险 | 来源 | 缓解 |
|---|---|---|
| `vitest.config.ts` 为 untracked 新文件，必须纳入本次 commit，否则 CI 全量 vitest 会重新误收集 | 严守真 | **已纳入本次 commit** |
| `/Volumes/MACDATA` 外置/mac 卷会反复生成 `._*` 资源叉；其它直接 glob 的脚本仍可能踩到 | 严守真 | `.gitignore` + vitest exclude 双保险；建议 CI 在 Linux runner 执行以根除 |
| Playwright 41 用例单轮 2.3m，**未做多轮 flaky 稳定性验证** | 严守真 | M2b 前连跑 3 轮确认无抖动，避免污染 CI 信号 |
| 本轮仅自动化回归，**未做手工 Playtest 签收**（新玩家体验 / 难度曲线） | 严守真 | M2 收口时补一次 Playtest |
| 打 A 引擎层 team1 双上过 A 时 `winnerTeam` 仍为 null，客机坐 1/3 席判定可能与直觉相反 | M1 遗留 / 程基岩 | 既有问题，本轮未扩大范围；M2 核心归一时统一核对 |
| 组件层 `levelBeforeRef.current !== 14` 守卫的 win=false 语义，引擎单测覆盖不到 | 严守真 | 需组件测试或人工对局双端核对 |

---

## 5. 下一步（M2 核心归一剩余项）

依据 `docs/restructure/README.md` §4 与用户「M2a 先修引擎 bug，再逐项推进」的拍板：

1. 单机改用 `gdApplyTurn`、删 `commitTurn`，消除出牌时机/结算割裂（**状态机归一时接受直接替换，不留对照开关**）。
2. 删内联 AI、统一 `aiDecide`；提示函数去重；统一 `canPlay` / `lastPlay`（依赖 D2 AI 算法取舍决策）。
3. M2 收口时补 Playtest 与 Playwright 多轮稳定性验证，再进 M3「结构根治」。

---

## 6. 版本库处置说明

本次 commit 纳入 6 项：`.gitignore`、`src/engine/guandan/room.ts`、`tests/guandan/room-a-strike.spec.ts`、`tests/guandan/room-finished.spec.ts`、`vitest.config.ts`、`docs/restructure/qa/m2a-delivery-report.md`（本报告）。

**`docs/restructure/HANDOFF.md` 不纳入 commit**：它是 02:48 沙箱 broker 故障期的临时交接文档，其中「当前工作区未 commit 的改动」仍停留在 M1 期（4 源码文件 + 3 spec），与现况（HEAD=`927cb8f`、M2a 修复、6 项状态）完全不符；故障已解除、续接使命完成。纳入版本库会让后续会话按过时状态行动，属实际误导风险。以 `m1-delivery-report.md` 与本报告为唯一有效交付依据。

> **后续处置（2026-12-19 17:30 补记）**：上段是 M2a 当时的决策记录，但该文件后来仍随 PR #11 进入了远端 `main`。现已移至 `docs/restructure/archive/HANDOFF.md` 并加上「历史归档 · 已失效」标注；请以归档标注与本系列交付报告为准，不再引用该文中的任何状态与指令。

---

*主理人签名：游承峰 · 游戏开发工作室 · Full 评审门控；本次 commit 依据用户「先实跑测试，全绿了再 commit」的明确授权执行。*
