# M1「体验救急」验收清单（QA-GD-M1）

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M1（依据 `guandan-qa-plan.md` / `PR-REVIEW.md` §1.2 §1.3） |
| 责任人 | 严守真（quality-lead） |
| 日期 | 2026-12-19 |
| 基线 | `77f7d7d`（源码由程基岩并行修复，QA 不碰 `src/`） |
| 平台 | Web/PWA + Electron + iPad（三端并重） |
| 强度 | Full；用户已授权完整 M1 |
| 入口 | `?popup=gd-ai`（单机，`App.tsx:336` → `GuandanGame`）；`?popup=gd-online`（联机，`:338`） |
| 9 视口 | 1440×900、1280×720、1024×768、812×375、768×1024、414×896、390×844、375×667、320×568 |

## 0. 判定口径

- **几何断言**＝Playwright `getBoundingClientRect` + `document.elementFromPoint`，以 `requestAnimationFrame` 后采样为准（《QA 方案》§5 flaky 控制）。
- **DOM 断言**＝元素存在/尺寸/类名/文案，配合 RTL 语义。
- **视觉检查**＝截图肉眼复核（PR §四回归清单），用于语义/文案/动效类不可纯几何量化的项。
- 所有 P0/P1 项**必须实测**，静态代码修复证据（`guandan-stage.css:1459-1473`）不得单独作为通过依据。

## 1. 可测验收标准（逐项）

### P0 — 南出牌区被手牌坞遮挡（BUG-GD-P0-001 / BLK-002）
| 项 | 内容 |
|---|---|
| 验收方法 | 几何断言：进入 `?popup=gd-ai`，注入一手假牌到 `.gd-play-south` 后读取 south 与 `.gd-hand` 的 rect；计算重叠高度；对 south 中心点做 `elementFromPoint`。 |
| 通过阈值 | ① 重叠高度 **= 0px**（south 底 ≤ hand 顶）；② south 中心命中元素为 south 自身或其后代（`.gd-play-cards-row` / 牌面），**不得命中 `.gd-hand` 后代**；③ `--gd-hand-h` 与实测 hand 高度差 ≤ 2px；④ **ENG-GD-M1 新要求**：`.gd-table` inline style 须写入 `--gd-actions-h`（`GuandanGame.tsx:1334` / `Online:859`，ResizeObserver），且为正像素值、与实测 `.gd-actions` 高度差 ≤ 2px——不得仅靠 CSS 兜底 56px 碰巧通过；CSS 兜底已由 46px 提到 56px（`guandan-stage.css:1473`）。 |
| 对应视口 | 全部 9 档；重点 1440×900、812×375、390×844、768×1024（PR 四档 100% 遮挡）。 |
| 附加 / 风险 | R2 空间预算：812×375 下 south+actions+hand ≈ 186px，北/西/东出牌区仍完整可见；`.gd-actions` 的 `bottom` 有 `+4px` 偏移，预留带顶部与操作区允许 ≤4px 轻微挤压但不遮挡出牌区；单机+联机双模块均通过。 |

### P1-1 — ≤640px 左右席位名 0 宽（BUG-GD-CRIT-003）
| 项 | 内容 |
|---|---|
| 验收方法 | DOM 断言：`.gd-seat-left` / `.gd-seat-right` 下 `.gd-seat-name` 的 `getBoundingClientRect().width` 与 `innerText`。 |
| 通过阈值 | 宽度 **> 0px**（PR 实测 0px）；文本非空且包含「对手A/对手B」；无整词省略（关键名字不被 ellipsis 截断）。ENG-GD-M1 实现：`guandan-stage.css:1435-1443` 席位名 `flex:1 1 auto; min-width:3.5em`、count `flex:0 0 auto`、窄屏 `.gd-rank{display:none}`。 |
| 对应视口 | ≤640px：414×896、390×844、375×667、320×568（812×375 宽度 812 属正常对照，不强制）。 |

### P1-2 — 张数环折成两行（BUG-GD-MAJ-007）
| 项 | 内容 |
|---|---|
| 验收方法 | DOM 断言：`.gd-seat-count` 的 `getBoundingClientRect().height` 与 `getClientRects().length`。 |
| 通过阈值 | 高度 **< 24px**（单行基线约 22px，PR 实测折行 38px）；`getClientRects().length = 1`；文本不被拆为「27 / 张」。 |
| 对应视口 | 全部 9 档；重点 812×375、768×1024（PR 实测折行档）。 |

### P2-1 — 结算胜利语义与打 A 冲突（BUG-GD-CRIT-004，单机已修 / 联机残留）
| 项 | 内容 |
|---|---|
| 验收方法 | 引擎状态断言（`tests/guandan/room-a-strike.spec.ts` 调 `gdApplyTurn`，room.ts:99）+ 组件 DOM + 视觉：构造打 A「头游但回落」局面（levelBefore=14、头游属我方但未双上、delta<0），检查引擎 `winnerTeam=null`、组件 `win=false`、结算面板无胜利样式/徽章/音效；再查双上过 A（14→14）文案。几何脚本无法驱动牌局到该状态，引擎层已自动化，UI 守卫须组件测试或人工对局。 |
| 通过阈值 | 回落（delta<0）**不得**出现胜利配色/胜利徽章/胜利音效，改用中性文案「退回X重打」（`GuandanResultPanel.tsx:63`）；`winnerTeam` 判定为准；双上过 A（14→14）显示「过 A·获胜」（`:66`）而非「保级」。ENG-GD-M1 已给 FX 与 `myTeamWin` 加 `levelBeforeRef.current !== 14` 守卫（单机 `:1356/:1455`、联机 `:910/:1552`）。 |
| 对应视口 | 1280×720（桌面主视图），390×844（移动复核）。单机与联机**均须**通过。 |
| 风险（报主理人单独立项） | ENG-GD-M1 保守未改引擎：`room.ts:149-168` 的 `winnerTeam` 仅 team 0 双上过 A 才置 0；联机客机坐 1/3 席时打 A 判定可能与直觉相反。双端用例命中时须单独立项，不并入 M1。 |

### P2-2 — 复盘条目英文枚举上屏（BUG-GD-MIN-016，已修待回归）
| 项 | 内容 |
|---|---|
| 验收方法 | DOM 断言 + 视觉检查：结算面板「本局复盘」条目文本匹配 `GD_TYPE_LABEL` 中文映射。 |
| 通过阈值 | 不含 `PAIR` / `STRAIGHT_FLUSH` / `ROCKET` 等裸英文枚举；中文牌型标签非空。 |
| 对应视口 | 1280×720、390×844。 |

### P2-3 — 320px 操作区按钮换行（BUG-GD-MAJ-008）
| 项 | 内容 |
|---|---|
| 验收方法 | 几何断言：`.gd-actions` 内各 `.gd-btn` 的 rect 高度极差；`.gd-seat-right` 右边界与视口宽差。 |
| 通过阈值 | 320×568 下按钮高度**一致**（极差 ≤ 6px，PR 实测 56px vs 35-37px）；每行按钮 `getClientRects().length = 1`；`.gd-seat-right` 右边界 ≤ 320px（不贴边溢出）；主按钮最小高度 ≥ 44px 优先，≥ 48px 目标（儿童 UX）。ENG-GD-M1 新增 `@media(max-width:360px)` 把 `.gd-btn` min-width 降到 56px、padding 8px（`guandan-stage.css:1461-1464`），专测「一键理牌」单行。 |
| 对应视口 | 320×568（案发档）；360×640、414×896 作不回归对照。 |

### P2-5 — 低端机 / 无障碍降级（BUG-GD-MAJ-010 / 012）
| 项 | 内容 |
|---|---|
| 验收方法 | DOM 断言 + 视觉检查：轮次提示容器 `aria-live="polite"`；`prefers-reduced-motion: reduce` 下动画静默；小屏 `.gd-partner-cards` 毛玻璃关闭；选牌 `gdVibrate(8)` 连点去重。 |
| 通过阈值 | 存在 `aria-live` 且文案随轮次更新；reduce 模式无位移/缩放/粒子动画；主按钮触控热区 ≥ 48×48px；27 次连点不产生 27 次振动。ENG-GD-M1 已给 `.gd-turn-hint` 两模块加 `aria-live="polite"`（`GuandanGame.tsx:1626`），`.gd-partner-cards` 进小屏关毛玻璃列表；脚本已加 DOM 断言。 |
| 对应视口 | 390×844、320×568（触屏）；桌面 1280×720 复核 reduce 模式。 |

## 2. 自动化映射

`tests/guandan/m1-layout.spec.ts` 覆盖：9 视口 ×（P0 几何 + P0 预留带变量 `--gd-actions-h`/`--gd-hand-h` + P1-1 + P1-2 + P2-5 aria-live）；320×568 额外 P2-3；`beforeEach` 统一导航 `?popup=gd-ai`。
`tests/guandan/core-smoke.spec.ts`（Vitest）覆盖引擎 `analyzePlay` / `canBeat` 基础用例，作为规则层烟测。
`tests/guandan/room-a-strike.spec.ts`（Vitest）固化 P2-1 引擎层打 A 语义：头游未双上 `winnerTeam=null`、连 3 次退回 2、双上过 A `winnerTeam=0`、对方双上 `winnerTeam=null`（客机 1/3 席存疑现状锁定，报主理人决策）。
P2-1（打 A 胜负语义）/ P2-2（复盘中文映射）属结算语义类，几何脚本无法驱动到该状态：引擎层已由 room-a-strike 覆盖；「UI 不庆祝」的 `levelBeforeRef !== 14` 组件守卫与 P2-2 复盘中文映射须组件测试或人工对局验证。P2-5 的 reduce 动效/触控尺寸/振动去重同属人工项，仅 aria-live 已 DOM 自动化。

**运行命令**（需先装依赖，见 §4）：
```bash
npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line
npx vitest run tests/guandan/core-smoke.spec.ts
```
本机 Vite dev 固定 `127.0.0.1:3000`（`vite.config.ts:48-51`）；脚本 `test.use({ baseURL: 'http://127.0.0.1:3000' })`，需先 `npm run dev` 常驻（或由 CI `webServer` 托管）。

## 3. 质量门判定规则

沿用《QA 方案》§4.1：

| 判定 | 条件 |
|---|---|
| **PASS** | Blocker/Critical 全关闭；9 视口 P0 几何回归全绿；引擎单测与规则一致性 100% 通过且覆盖率达标；三端烟雾 `loadFailed=0`/`consoleErrors=0`；UX 指标（方案 §4.2）全达标。 |
| **CONCERNS** | 无 Blocker，但 ≥1 Critical 未闭环，或 P0/P1 修复仅静态证据无实测，或非关键视口/低端机项待验证；可继续开发，不得对外宣称重构完成。 |
| **FAIL** | 存在任一 Blocker；或 P0 几何回归任一视口失败；或规则一致性失败；或三端任一端启动/加载失败。 |

**当前阶段建议：CONCERNS。** 理由：依赖尚未装完、脚本未实跑；P0/P1/P2 修复为代码层证据，未经 9 视口 Playwright 实测；联机胜负语义（BUG-GD-CRIT-004）、`--gd-actions-h` 未定义（BLK-002）仍有残留；无自动化回归基线。依赖装好后须由主理人实跑 §4 清单再复判。

## 4. 依赖装好后主理人验证事项

1. `npm i -D @playwright/test vitest` + `npx playwright install chromium webkit`（当前 `package.json` 无测试依赖）。
2. 常驻 `npm run dev`，执行 §2 两条命令；若脚本未含 webServer，可另建 `playwright.config.ts`（QA 未在本次授权内创建）。
3. 逐视口核对 P0 几何输出（重叠=0、命中出牌区）；任一视口失败即 **FAIL** 并回退程基岩修 CSS。
4. 补跑单机+联机 `?popup=gd-ai` / `?popup=gd-online`，人工核对 P2-1/P2-2/P2-5。
5. `npm run desktop:smoke` 与 iPad/WebKit 抽测；全绿且 Critical 闭环后方可升 PASS。
