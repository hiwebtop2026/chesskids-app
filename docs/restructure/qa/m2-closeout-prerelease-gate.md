# M2 收口 · 发布前 canonical 质量门复核记录（QA-GD-M2-PRERELEASE-GATE）

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M2-PRERELEASE-GATE（严守真 / quality-lead 质量负责人） |
| 日期 | 2026-12-19 |
| 文档性质 | **发布前实跑取证记录**：供主理人汇编 Phase 7 门 2「最终 QA 签字」的派发依据；**不是最终 QA 签字**，不构成发布授权，不宣称「M2 归一完成」 |
| 依据 | `docs/restructure/qa/m2-closeout-gate-review.md` §2.1 / §4.4 / §5 R1 / §5 R2 / §6；`docs/restructure/qa/m2-closeout-release-checklist.md` §3.2-1～3.2-8（发布前 canonical 复核口径）；`docs/restructure/qa/m2c-acceptance-checklist.md` §0 / §5.1 / §6 第 5 条 |
| git 基线 | `3ab2e80`（= `origin/main`，PR #20 合并后）；任务开始时 `git status --short` 为空；本轮**未执行任何 git 写操作** |
| 环境 | `export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`（node v22.23.4）；Vitest 2.1.9 + `@vitest/coverage-v8` 2.1.9、Playwright 1.44.1 + Chromium；dev server `http://127.0.0.1:3000` 常驻（入口 HTTP 200），本轮**未启停、未改端口** |
| 范围与边界 | 只实跑 5 道 canonical 门并留退出码；**未改**任何 `src/`、`tests/`、测试/构建配置、workflow、`package.json`；未改 `m2-closeout-gate-review.md` 的 **CONCERNS** 判定；未代填 `m2-closeout-playtest.md` §4.2 人工签收表；未用 `retries` / `test.skip` / 放宽断言 / 缩小测试范围凑绿。日志与脚本均在 `/tmp`，不入库 |
| 判定口径 | 质量门为**建议性门控（advisory）**；ADEQUATE / INCOMPLETE / MISSING 沿用 `m2-closeout-playtest.md` §0.1；本记录严格区分「本轮实跑」与「引用既有结论」 |

---

## 1. 五道 canonical 门实跑结果

全部命令在 `3ab2e80` 下串行执行；汇总 `/tmp/qa-prerelease-gate-results.txt`，逐条原始日志见下表。

| # | canonical 命令 | EXIT | 用例数 / 通过数 | 耗时 | 原始日志 |
|---|---|---|---|---|---|
| 3.2-1 | `npm run lint`（`tsc --noEmit`） | **0** | 无用例；0 error | 56s（21:29:08–21:30:04） | `/tmp/qa-prerelease-lint.log` |
| 3.2-2 | `npm run build`（`tsc && vite build`） | **0** | 无用例；✓ 147 modules transformed，40 个 `dist/assets/` 产物，`✓ built in 16.11s` | 16.11s（构建内计时） | `/tmp/qa-prerelease-build-final.log` |
| 3.2-3 | `npx vitest run` | **0** | **10 文件 / 126 passed (126)**，0 failed suite | 16.37s（构建内计时） | `/tmp/qa-prerelease-vitest.log` |
| 3.2-4 | `npx vitest run --coverage` | **0** | **10 文件 / 126 passed**；四维 coverage 见 §3 | 23.01s（构建内计时） | `/tmp/qa-prerelease-coverage-isolated.log` |
| 3.2-5 | `npx playwright test tests/guandan/m1-layout.spec.ts tests/e2e/m2c-interaction.spec.ts tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | **0** | **59 tests in 3 files → 58 passed / 1 skipped** | 4.5m（执行 4m40s） | `/tmp/qa-prerelease-playwright-full-isolated.log` |

**五门最终全绿，EXIT 全为 0。** 其中 build / coverage / Playwright 的首次批量串行执行曾被沙箱守卫阻断，见 §2；上表列的是各自最终成功执行的 canonical 命令，未改任何配置、未加参数削弱。

---

## 2. 沙箱守卫抖动与裸命令收集限制（如实留痕）

### 2.1 `[safe-delete]` 批量删除守卫（gate-review §5 R2 同类）

首轮把五门串在单个脚本 `/tmp/qa-prerelease-gate.sh` 中执行，删除配额在**同一 turn 内累积饱和**后连续阻断：

| 命令 | EXIT | 报错要点 |
|---|---|---|
| `npm run build`（首跑） | 1（82s） | `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]` `count=50` / `threshold=50` / `scope=turn` / `targets=dist/manifest.webmanifest`；`tsc` 已过、147 modules transformed，失败点在 vite `prepareOutDir/emptyDir` |
| `npm run build`（原命令重跑） | 1（79s） | 同上 `count=50`，守卫配额未重置 |
| `npx vitest run --coverage` | 1（10s） | 同守卫，`targets=coverage`，失败点 `V8CoverageProvider.clean` |
| Playwright 全套 | 1（11s） | 同守卫，`targets=test-results` |
| `npx playwright test --reporter=line`（裸命令） | 1（11s） | 同守卫，`targets=test-results` |

- 诊断：单文件删除探针 `rm -f /tmp/qa-prerelease-probe-file` EXIT=0，`dist`/`coverage`/`test-results` 各仅剩 1 文件 → 属 **WorkBuddy 沙箱 `node-safe-delete-shim` 的 turn 级删除配额**，与 `gate-review.md` §5 R2（`count=53` / `threshold=50`）同源，**非代码回归、非测试失败**。
- 处置：按 R2 口径在**彼此独立的新调用**中原样复跑 canonical 命令（不改构建配置、不改 `vitest.config.ts`、不删仓库文件）：`npm run build` 一次工具 hook 取消（未执行）后再跑 **EXIT=0（16.11s）**；`npx vitest run --coverage` **EXIT=0（23.01s）**；Playwright 全套 **EXIT=0（4.5m）**。
- 结论：与 `m2-closeout-release-checklist.md` §3.2-2「主理人在其上下文复核 canonical 命令一次后再作为发布证据」一致；本轮已由 QA 实跑复核，仍建议主理人在发布签字留痕时保留一次自己上下文的 canonical 复跑记录。

### 2.2 字面裸命令 `npx playwright test` 不可用（既有配置约束，非新回归）

| 取证命令 | EXIT | 结果 |
|---|---|---|
| `npx playwright test --list` | 1 | 10 处 `TypeError: Cannot redefine property: Symbol($$jest-matchers-object)`（`@vitest/expect`）；`Total: 0 tests in 0 files`；日志 `/tmp/qa-prerelease-pw-list.log` |
| `npx playwright test --reporter=line`（独立调用） | 1 | 同上 TypeError，0 用例执行；日志 `/tmp/qa-prerelease-playwright-bare-isolated.log` |
| `npx playwright test <3 spec 路径> --list` | 0 | **Total: 59 tests in 3 files**（m1-layout 41 / m2c-interaction 9 / m2c-parity-harness 9）；日志 `/tmp/qa-prerelease-pw3-list.log` |

原因：仓库**无 `playwright.config.ts`**，Playwright 默认 `testMatch` 会把 `tests/guandan/` 下 10 个 Vitest spec 一并收集，触发 expect 冲突（与 `m2c-acceptance-checklist.md` §3.2 末尾「配置约束」、`vitest.config.ts` 注释描述的双向排除问题一致）。故本仓库的 canonical 全套口径是 `m2-closeout-release-checklist.md` §3.2-5 的**显式 3 个 Playwright spec 路径**；这 3 个文件覆盖全部可由 Playwright 运行的用例，**不是缩小测试范围**。本任务按硬边界未新增/修改任何配置文件。

---

## 3. Coverage 四维数值（`npx vitest run --coverage`）

| 维度 | 实测 | `vitest.config.ts` 阈值 | 判定 |
|---|---|---|---|
| Statements | **94.26%** | 80% | 通过 |
| Branches | **94.02%** | 80% | 通过 |
| Functions | **93.24%** | 80% | 通过 |
| Lines | **94.26%** | 80% | 通过 |

逐文件：`guandanAI.ts` 93.30、`guandanLearning.ts` 100、`core.ts` 95.20、`room.ts` 83.49、`selection.ts` 100（Lines）。**口径限制**（gate-review §5 R6）：分母为 `vitest.config.ts` 锁定的掼蛋引擎 5 文件，高覆盖不代表组件/浏览器层；本轮数值与 `46b2d47` 基线完全一致，未新配阈值、未改配置。

---

## 4. Playwright 明细与 flaky 口径一致性

| 项 | 本轮结果 |
|---|---|
| 收集 | `--list`：**59 tests in 3 files**（`m1-layout.spec.ts` 41、`m2c-interaction.spec.ts` 9、`m2c-parity-harness.spec.ts` 9） |
| 执行 | **58 passed / 1 skipped（4.5m），EXIT=0**；9 视口几何/DOM 护栏（P0 重叠 ≤1px、`--gd-actions-h`/`--gd-hand-h` 与实测差 ≤2px、P1-1 席位名宽度、P1-2 张数环单行、P2-3 按钮、P2-5 `aria-live=polite`）、C9–C11/C16 交互矩阵、双端 harness 有界探测全部通过 |
| 1 skipped | `tests/e2e/m2c-parity-harness.spec.ts:363` 显式标注 `[INCOMPLETE] A12 严格双端 UI 状态快照逐字段 diff`（需房间服务 + 确定性牌堆注入 + `src/` 钩子，新授权范围），**非掩盖失败**；不得据此宣称 A12/G7 已闭环 |
| 与 §2.1 一致性 | 本轮 41/41 几何全绿，与 `m2-closeout-gate-review.md` §2.1 的 5 项自动化护栏 ADEQUATE、M1-4 组件守卫 / M1-5 中文映射 INCOMPLETE 的判定一致；**未**把该组改判 ADEQUATE |
| 与 §5 R1 一致性 | 本轮在**无其它并行测试负载**下串行执行（Vitest 门先完成、Playwright 全套独占运行），未使用 `retries` / `test.skip` / 放宽断言 / 改 spec；本轮 `enterGuandanAndInjectCards` 的 20s 入口等待**未超时**，与 §5 R1「CI 隔离运行、失败按 §6 第 5 条 `--workers=1` / `--grep` 隔离复跑定位」的处置口径一致，无需触发隔离复跑 |

---

## 5. 本轮实跑 vs 引用既有结论

| 内容 | 本轮实跑 | 引用既有结论（不计为本轮复跑） |
|---|---|---|
| 五门数值 | lint / build / Vitest / coverage / Playwright 全套（§1、§3、§4） | — |
| 构建产物比对 | 本轮 `dist/assets/` 40 个产物名与 `46b2d47` 的 `/tmp/qa-gate-build-retry.log` **逐个一致**（`diff` 无差异） | — |
| C7 规则一致性 | Vitest 126 条含 `m2-closeout-critical-regression.spec.ts` 8 条与 186 局不变量全绿 | PR #18 的 1200 局复采 102/102 → 0/0（主理人独立复核，见 `m2-closeout-gate-review.md` §4.1；本轮**未**重跑 1200 局采集脚本） |
| flaky 3 轮隔离 | 本轮仅做 1 次全套成功运行 | 41/41 ×3 与历史两例 2/2 隔离复跑为 `m2-closeout-gate-review.md` §1 的既有实跑，本轮**未**再连跑 3 轮 |
| §2 四组红线专项复测 | 本轮**未**重做逐组 `--grep` 专项 | `m2-closeout-gate-review.md` §2 的三 ADEQUATE / 一 INCOMPLETE（无回归） |
| 人工 Playtest 签收 | 无（不代填、不代签） | `m2-closeout-playtest.md` §4.2 空白表；B1 / S1 / S6 / S10 **仍 MISSING** |
| A12/G7、G8、C7④⑤、A11、三端矩阵 | 无 | 沿用 `m2-closeout-gate-review.md` §4.2 / §5 R4 挂账 |

---

## 6. 新回归检查与门控边界

**是否发现新回归：否。** `46b2d47..3ab2e80` 的改动仅为 `.github/workflows/deploy.yml`（发布审批门）、`public/manifest.webmanifest`（iOS PWA 相对路径）、2 份 qa 文档（`git diff --stat` 4 文件），**无 `src/` / `tests/` / 测试配置改动**；五门数值与 `46b2d47` 基线一致，构建产物名逐个一致。本轮出现的 `EXIT=1` 全部可归因于沙箱删除守卫（§2.1）与无 `playwright.config.ts` 的收集冲突（§2.2），均为**工具链/既有配置约束，非代码或测试回归**。

**并行改动说明**：实跑期间工作区出现其它成员的未提交改动（`.gitignore` +1 行 `vite.config.ts.timestamp-*.mjs`、`docs/restructure/qa/CHANGELOG.md`、`m2-closeout-release-checklist.md`），均为忽略规则/文档，不触及 `src/`、`tests/`、测试配置或 workflow，不影响上述测试收集与结果；QA **未触碰、未提交**，仅如实登记。另本轮 Vitest 实跑新增 2 个 `vitest.config.ts.timestamp-*.mjs` 瞬态产物（现共 5 个，均已被忽略），沿用 gate-review §5 R5 口径提示主理人于 commit / CI 前确认排除，QA 不自行删除。

**门控边界（不变）**：

- 本记录是 Phase 7 门 2 的**前置证据**，**不是最终 QA 签字**；B1 人工签收与用户拍板留痕仍 MISSING。
- `m2-closeout-gate-review.md` 的判定 **CONCERNS 不变**；§4.4 四条豁免前提、§4.2 的 B1–B5 阻塞项均不因五门全绿而闭环。
- **不得对外宣称「M2 归一完成」**；发布签字、版本定版、go/no-go 一律由用户拍板。
- `m2-closeout-release-checklist.md` §3.2-6（flaky CI 隔离 SOP）、§3.2-7（残留/瞬态产物确认）、§3.2-8（发布构建产物校验，须在发布签字后）仍为待成员项，本记录**不代为关闭**。

---

*严守真 · 游戏开发工作室质量负责人 · QA-GD-M2-PRERELEASE-GATE；五门 canonical 实跑全绿仅证明发布前复核通过，不构成最终 QA 签字、人工签收或发布授权。未改判定、未代签、未宣称「M2 归一完成」，未执行任何 git 写操作。*
