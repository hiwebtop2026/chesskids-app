# M3「主屏图标启动后关闭/退出体验」测试诊断报告

| 项 | 值 |
| --- | --- |
| 任务号 | QA-GD-M3-EXIT-UX（P1） |
| 报告性质 | **M3 用户体验修复的测试诊断**，非最终 QA 签字、不触发发布、不宣称 M2 归一完成 |
| 执行人 | 严守真（质量负责人） |
| 仓库 / 分支 | `/Volumes/MACDATA/wbworkspace/chesskids-app`，`docs/m3-entry-signoff` @ `e9985a1`（main=`fd5ba04` 未动） |
| 执行时间 | 2026-12-19（会话内） |
| 自动化 | `tests/e2e/m3-standalone-exit.spec.ts`（290 行，14 用例）；Playwright 1.44.1 + Chromium，dev server `127.0.0.1:3000`（由主理人拉起，我没启停） |
| 质量门判定 | **FAIL（advisory）** —— 2 个自动化红灯（D-01 / D-02），另有 1 个语义缺口须真机确认（D-03） |

---

## 1. 结论摘要

用户反馈「程序添加到桌面图标后，有些界面关闭退出有问题」，定位到 **3 类问题**：

1. **D-02（严重 / 阻塞级 UX）**：在**站内导航**进入掼蛋、且已处于沉浸态时，菜单「🚪 退出游戏」走 `onExit=goHome` SPA 分支，**不调用 `exitFullscreen()`**；组件卸载只清理 `gd-float-active`，`document.body` 上的 `ios-immersive` 残留。回到首页后 `.app-header{display:none!important}` 仍生效，🏠 首页 / 🎨 皮肤 / ⛶ 全屏按钮全部不可见，用户看到的"首页"没有导航能力。Playwright 实测复现（iOS Safari UA 模拟）。
2. **D-01（一般）**：掼蛋默认 `floating=true` → `body.gd-float-active` 隐藏 `.app-header`，**🏠 首页返回按钮在牌桌内根本不可见**；用户只能依赖菜单「退出游戏」。自动化红灯。
3. **D-03（一般，须真机确认）**：主屏图标（standalone）不是脚本打开的窗口，`window.close()` 在 PWA 中通常无效；`exitPopup()` 150ms 后 `location.replace()` 只是**原地跳到去 popup 参数的首页**，不是"关闭游戏回到桌面"。当前代码没有任何 `isStandaloneMode()` 分支，也没有对应文案。桌面 Chromium 实测只能证明"发生了 replace"，**不能证明真机 PWA 的关闭行为**。

同时**纠正主理人读码诊断中的两条静态推断**（以当前工作区实际调用链为准）：

- 站内 `gd-ai` / `gd-online` 的 `onExit` **不是 absent**：`src/App.tsx:389/391` 明确传 `onExit={goHome}`。因此菜单「退出游戏」在站内走的是 `goHome()`，**不是** `setFloating(false)+exitFullscreen()` 的 else 分支；else 分支只在组件脱离 App 单独使用（如测试 harness）时可达。
- 联机大厅 ✕（`{onExit && ...}`）在**站内 gd-online 也是渲染的**，因为 `onExit=goHome`；只有组件未收到 `onExit` 时才不渲染。自动化 B2 已实测通过。

另有 2 项非缺陷观察：popup 入口的 `.gd-popup-root` 在移动端视口计算高度为 0（`.gd-online`/`.gd-table` 为 fixed 定位，内容仍可见）；联机 popup 呈 520px 中栏 + 两侧白底，不是真正"整页牌桌"。二者不阻塞退出，建议后续视觉走查。

---

## 2. 证据分级（严格三分，不得混用）

| 级别 | 含义 | 本报告中的使用 |
| --- | --- | --- |
| **Playwright 实测** | 真实浏览器 DOM 点击 + 断言，桌面 Chromium；UA / viewport / `navigator.standalone` 注入属**模拟**，不是真机 | A1–A2、B1–B3、C1–C2、D1–D3、E1–E4（详见 §8） |
| **代码静态推断** | 读源码得出、未在本会话运行验证 | 根因定位、D-03 的 standalone 语义、D-04 双状态风险 |
| **须真机确认** | 自动化无法覆盖，必须 iOS/Android 真机 | PWA 主屏启动、window.close 真实行为、返回桌面、iPadOS 真全屏、系统返回键、StandaloneGuide 9s 自动收起 |

> **明确不宣称**：Playwright 模拟环境等同 iOS/Android 真机；本报告不是 M2 收口判定，不改动 `m2-closeout-*` 文档，不代填任何人工签收。

---

## 3. 测试矩阵

| 维度 | 组合 | 覆盖方式 | 证据级别 | 结果 |
| --- | --- | --- | --- | --- |
| 启动形态 | standalone（PWA 主屏图标） | `addInitScript` 注入 `navigator.standalone=true` + iOS Safari UA（**只能模拟识别逻辑，不能模拟真实启动**） | Playwright 实测（模拟）+ 须真机确认 | 引导被正确抑制；退出仍原地跳首页，语义缺口见 D-03 |
| 启动形态 | 普通 Safari 网页态 | iOS Safari UA + 390×844 + isMobile/hasTouch | Playwright 实测（模拟）+ 须真机确认 | 引导在牌桌内出现，关闭/不再提示可用 |
| 启动形态 | Android / 桌面网页态 | Android Chrome UA、桌面 Chromium 1280×800 | Playwright 实测 | 引导不出现；退出路径一致 |
| 入口 | popup `?popup=gd-ai` / `?popup=gd-online` | URL 参数直达 | Playwright 实测 | A1/A2 通过；D2 通过（整页重载兜底） |
| 入口 | 站内导航（首页 → 牌类 → 掼蛋 → tab） | 真实 DOM 点击 | Playwright 实测 | B1/B2 通过；B3 红灯（D-01） |
| 终端 | iOS Safari（模拟） | UA 模拟 | Playwright 实测（模拟）+ 须真机确认 | D-02 复现；真全屏/webkit 行为未覆盖 |
| 终端 | Android（模拟）/ 桌面 Chromium | UA + viewport 模拟 / 原生 | Playwright 实测 | 见 §4 |
| 全屏态 | 沉浸 class（`.ios-immersive`） | 用户手势 / 工具层调用 | Playwright 实测 + 代码静态推断 | D-02 复现；D-03/D-04 须真机 |

---

## 4. 逐界面关闭/退出路径判定

| # | 界面 / 控件 | 入口 × 环境 | 判定 | 证据级别 | 实测现象 / 根因 | 严重度 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 掼蛋菜单「🚪 退出游戏」 | popup=gd-ai，桌面 Chromium | **PASS** | Playwright 实测 | `window.close()` 对非脚本打开的窗口无效，150ms 后 `location.replace` 去掉 `popup`，落到首页。`src/App.tsx:327-332` | — |
| 2 | 掼蛋菜单「🚪 退出游戏」 | 站内 gd-ai，桌面 Chromium | **PASS（功能）** | Playwright 实测 | `onExit=goHome`（`src/App.tsx:389`）→ 回首页，URL 不变 | — |
| 3 | 掼蛋菜单「🚪 退出游戏」 | 站内 gd-ai + 沉浸态，iOS UA | **FAIL（D-02）** | Playwright 实测（模拟） | 退出后 `.app-home` 出现但 `ios-immersive` 仍为 true，`.app-header` 仍 `display:none`。根因：菜单分支 `if (onExit) onExit(); else { setFloating(false); exitFullscreen(); }`（`src/modules/GuandanGame.tsx:867-869`；联机 `GuandanOnlineGame.tsx:1647-1648`）在 `onExit` 存在时跳过清理；卸载 cleanup 只移除 `gd-float-active`（`GuandanGame.tsx:216-218` / `GuandanOnlineGame.tsx:1127-1129`）；CSS `src/styles/global.css:8505` | 阻塞（UX） |
| 4 | 联机大厅 ✕（首屏 / 房间 / 已加入） | popup=gd-online，桌面 Chromium | **PASS** | Playwright 实测 | `onExit=exitPopup` → 去 popup + 回首页（`GuandanOnlineGame.tsx:1251/1380/1440`） | — |
| 5 | 联机大厅 ✕ | 站内 gd-online，桌面 Chromium | **PASS** | Playwright 实测 | `onExit=goHome` 时按钮**确实渲染**且可点，回首页（纠正静态推断） | — |
| 6 | 皮肤弹窗「关闭」 | 首页，桌面 Chromium | **PASS** | Playwright 实测 | 遮罩消失、皮肤未被误改（`src/App.tsx:603-620`） | — |
| 7 | 历史面板「关闭」 | 站内 gd-ai，桌面 Chromium | **PASS** | Playwright 实测 | `.gd-history-card` 消失（`GuandanGame.tsx:1035-1068`，按钮 1064 行） | — |
| 8 | 首页返回按钮 🏠 | 掼蛋浮动态 | **FAIL（D-01）** | Playwright 实测 | 按钮在 DOM 中但 `hidden`（`body.gd-float-active` → `global.css:7052` `.app-header{display:none!important}`；`floating` 默认 true，`GuandanGame.tsx:147`） | 一般 |
| 9 | 全屏 / 沉浸退出（工具层） | 浏览器 import 调用 | **PASS** | Playwright 实测 | `exitFullscreen()` 正确移除 `ios-immersive`（`src/utils/fullscreen.ts:64-75`） | — |
| 10 | 全屏 + 沉浸同时激活时一次点击退出 | iPadOS webkit 真全屏 | **须真机确认（D-04）** | 代码静态推断 | `App.tsx:281-306` 的 `toggleFullscreen()` 先判 `isImmersive()` 就 `return`，不会退出已在的真全屏；`enterFullscreen()` 在 iOS 会先加沉浸再尝试 webkit 真全屏（`fullscreen.ts:31-45`）。另：牌桌浮动态 header 本就隐藏 | 一般 |
| 11 | StandaloneGuide「关闭 / 不再提示」 | 牌桌内，iOS Safari UA | **PASS（模拟）** | Playwright 实测（模拟） | `×` 写 `gd-standalone-guide-dismissed=1`，刷新并重进牌桌不再出现（`StandaloneGuide.tsx:32-36,74`）；9s 自动收起未自动化 | — |
| 12 | StandaloneGuide「⛶」 | 牌桌内，iOS Safari UA | **PASS（模拟）** | Playwright 实测（模拟） | 点击后 `ios-immersive` 生效（`StandaloneGuide.tsx:54-58` + `fullscreen.ts:31-45`） | — |
| 13 | 主屏图标点「退出游戏」是否回桌面 | iOS/Android standalone 真机 | **须真机确认（D-03）** | 代码静态推断 | `App.tsx:327-332` 无 standalone 分支；桌面 Chromium 实测只证明 `replace` 发生，真机 `window.close()` 行为未知 | 一般 |

---

## 5. FAIL 清单（含复现步骤、根因、严重度）

### D-02｜ SPA 退出残留沉浸 class，首页导航消失（严重 / 阻塞级 UX）

- **证据级别**：Playwright 实测（iOS Safari UA 模拟，非真机）
- **复现步骤**
  1. 以 iOS Safari UA + 390×844 打开 `http://127.0.0.1:3000/`；
  2. 首页点「🃏 牌类游戏」→「掼蛋」→ 底部 tab「人机对战」；
  3. 牌桌内确认 `document.body` 含 `ios-immersive`（进入对局即沉浸）；
  4. 点左上角 ☰ →「🚪 退出游戏」；
  5. 观察：`.app-home` 已出现，但 `document.body.className === 'ios-immersive'`，`.app-header` 计算样式 `display:none`，🏠/🎨/⛶ 均不可见。
- **根因**：`src/App.tsx:389` 传入 `onExit=goHome`；`GuandanGame.tsx:867-869`（联机 `GuandanOnlineGame.tsx:1647-1648`）在 `onExit` 存在时**不执行** `setFloating(false); exitFullscreen();`；卸载 cleanup（`GuandanGame.tsx:216-218`）只移除 `gd-float-active`；`global.css:8505-8507` 用 `.ios-immersive .app-header{display:none!important}` 隐藏导航。
- **对照**：popup 路径（`D2`）经 `location.replace` 整页重载，浏览器重置 body class，**不残留**。所以问题只在站内 SPA 路径。
- **严重度**：阻塞（用户退出后失去导航，需刷新才能恢复）。

### D-01｜ 掼蛋浮动态首页返回按钮不可见（一般）

- **证据级别**：Playwright 实测
- **复现**：首页 → 牌类 → 掼蛋 → 人机对战 → 观察顶部 `.home-back-btn`：DOM 存在但 `hidden`。
- **根因**：`floating` 默认 `true`（`GuandanGame.tsx:147`）→ effect 加 `body.gd-float-active`（`216-218`）→ `global.css:7052` 隐藏 `.app-header`。
- **严重度**：一般（有菜单退出兜底，但用户不知道"回首页"入口在哪）。

### D-03｜ standalone 退出语义与用户预期不符（一般，须真机确认）

- **证据级别**：代码静态推断 + Playwright 实测（桌面部分）
- **现象/推断**：`exitPopup()` 无条件 `window.close()` + 150ms `location.replace(url)` 去 `popup`；PWA 主屏启动不是脚本打开的窗口，`window.close()` 大概率无效，结果是"原地回到首页"，而非"关闭游戏回桌面"。
- **严重度**：一般（不阻断功能，但正是用户反馈的核心体验落差）。

### 非缺陷但需登记的环境/测试项

- 首轮 12 用例 5 红中，`A2`（零高度 `.gd-popup-root`）、当时的 `D1`（首页没有 `.fullscreen-btn`，选择器错误）、`E1/E2`（引导只挂在模块视图，首页不挂载）为**测试夹具/选择器问题**，已修正；`B3` 是真实缺陷 D-01。修正后 `D1` 重写为沉浸态退出用例并稳定复现 D-02。未通过重试、skip 或放宽断言掩盖。
- `E4` / `E3` 曾在全量运行中偶发红，单独复跑均 PASS；与主理人提示的 eng-m3-b2 并行写入 HMR 时段吻合，登记为**并行写入干扰**，不作为产品缺陷。最终稳定轮次中 E3/E4 均通过。

---

## 6. 优化建议（只给方向，不代改代码）

| 编号 | 对应根因 | 修复方向 |
| --- | --- | --- |
| R1 | D-02 | 把"退出"收敛为**单一可复用出口**：无论 `onExit` 是否存在，退出前统一执行 `setFloating(false)` + `exitFullscreen()`（清 `gd-float-active` / `ios-immersive`），再执行导航语义。可在 `GuandanGame` / `GuandanOnlineGame` 内部封装 `handleExit()`，避免 `if/else` 两套行为。 |
| R2 | D-02 | 在 `App.tsx` 的 `goHome()` 里加兜底：`exitFullscreen()` + 移除 `ios-immersive`（幂等），保证任何来源的"回首页"都恢复导航壳；这是最小改动、覆盖最广的兜底。 |
| R3 | D-01 | 浮动态保留一个可见的"退出/返回"入口（例如牌桌菜单常驻，或顶部浮层 mini 返回键），不要依赖被 CSS 隐藏的 `.app-header`。 |
| R4 | D-03 | 在 `exitPopup()` 里按 `isStandaloneMode()` 分支：standalone 下给明确文案（如"已返回首页"，或产品定义的"退出到桌面"路径），普通 popup 才尝试 `window.close()`；统一先 `location.replace` 去 `popup` 参数，不再依赖 150ms 竞态。 |
| R5 | D-03 | 菜单项按 `isStandaloneMode()` 改文案与语义：standalone 下把「🚪 退出游戏」改为「🏠 返回首页」等，避免承诺"关闭"却只做跳转。 |
| R6 | 大厅 ✕ | 保留 `✕` 在站内渲染（当前已正确），但给两种场景不同 `aria-label` / 文案：popup 为"关闭窗口/退出联机"，站内为"返回首页"；并接入 R1 的统一出口。 |
| R7 | D-04 | 全屏退出做**状态机而非优先 return**：`toggleFullscreen()` 先记录 `immersive` / `fullscreen` 两个状态，逐个清理；`enterFullscreen()` 在 iOS 叠加真全屏时登记"双状态"标记，退出时成对移除。 |
| R8 | 引导 | `StandaloneGuide` 在 standalone 下不显示（当前已正确）；补真机验证：主屏图标首次启动、9s 自动收起、`gd-standalone-guide-dismissed` 跨 Safari 网页态 / standalone 是否隔离。 |

> 以上建议**不包含任何 src/ server/ 配置改动**，由主理人派发给工程侧执行。

---

## 7. 修复后验收标准（逐项 PASS 定义）

| 项 | 自动化验收（Playwright） | 真机验收（iOS / Android） |
| --- | --- | --- |
| 站内 gd-ai 菜单退出 | 退出后 `.app-home` 可见，`ios-immersive` 与 `gd-float-active` 均不在 `body`，`.app-header` 可见可点 | iPhone Safari 网页态进掼蛋 → 菜单退出 → 顶部导航可见、可再进任意 tab |
| popup gd-ai 退出 | A1 保持 PASS：`popup` 参数被移除、落首页、无残留 class | 主屏图标启动的 popup 页点退出：明确落到产品定义目标（首页/桌面），无白屏/无卡死 |
| 联机大厅 ✕ | A2 / B2 保持 PASS：popup 与站内均可点、目标一致 | 真机创建/加入房间后点 ✕，连接与房间状态正确释放 |
| 首页返回按钮 | B3 转绿：牌桌内 `.home-back-btn` 可见且点击回首页 | 真机牌桌内可见"返回首页"入口并能返回 |
| 皮肤 / 历史关闭 | C1 / C2 保持 PASS | 真机点关闭遮罩消失、无穿透点击 |
| 全屏 / 沉浸退出 | D3 保持 PASS；新增 UI 层用例：沉浸态点退出后 class 清零 | iPhone Safari 点「⛶」与菜单退出后地址栏/工具栏恢复；iPadOS 真全屏一次点击可完全退出 |
| StandaloneGuide | E1 / E2 保持 PASS | 主屏图标启动不出现引导；网页态首次出现、9s 收起、「不再提示」刷新后不出现 |
| standalone 语义 | E3 保持 PASS（模拟） | **必须真机**：主屏图标启动 → 点退出 → 观察是回首页还是回桌面，与产品文案一致 |

---

## 8. 自动化执行结果（真实退出码，未凑绿）

命令：

```
export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"
npx playwright test tests/e2e/m3-standalone-exit.spec.ts --reporter=line
```

**最终稳定轮次：14 用例，12 passed / 2 failed，`PLAYWRIGHT_EXIT=1`。**

红灯仅两项真实缺陷：

- `B3`（`spec:104`）首页返回按钮不可见 → D-01
- `D1`（`spec:145`）站内退出残留 `ios-immersive` → D-02

其他轮次留痕（均保留原始日志判断依据）：

| 轮次 | 用例数 | 结果 | 说明 |
| --- | --- | --- | --- |
| 第 1 轮 | 12 | 7 pass / 5 fail | 5 红中 4 项为夹具错误（零高度容器、引导挂载位置、selector），1 项为 D-01；已逐项修正 |
| 第 2 轮 | 14 | 11 pass / 3 fail | E4 全量红、单跑 PASS，判为并行写入干扰 |
| 第 3 轮 | 14 | 11 pass / 3 fail | E3 全量红、单跑 PASS；D2 前置条件不稳定 |
| 第 4 轮 | 14 | 11 pass / 3 fail | D2 零高度容器断言问题，改为断言 `.gd-table` |
| **最终轮** | **14** | **12 pass / 2 fail，exit=1** | 仅 D-01 / D-02 真缺陷 |

**没有**使用 `retries`、`test.skip`、放宽断言或删除失败用例来凑绿；单跑仅用于区分"并行写入干扰 / 前置条件缺陷"与产品缺陷，结论已如实登记。

---

## 9. 须真机确认清单（自动化不可代替）

1. iOS Safari「添加到主屏幕」后从主屏图标启动，`window.close()` 的真实行为（是否被忽略 / 是否关闭整个 PWA）。
2. 点「退出游戏」后用户预期是"回首页"还是"回桌面"，产品需给出明确定义与文案。
3. Android Chrome「添加到主屏幕」standalone 的同类行为与系统返回键交互。
4. iPadOS Safari `webkitRequestFullscreen` 真全屏 + `ios-immersive` 双状态叠加时，一次退出是否完全清除（D-04）。
5. `StandaloneGuide` 9s 自动收起、手动关闭、`gd-standalone-guide-dismissed` 在网页态与 standalone 之间是否隔离。
6. 真机键盘/系统手势返回与页面内"退出"的一致性。

---

## 10. 边界与留痕

- **未**修改 `src/`、`server/`、任何配置 / workflow / `package.json`；**未**触碰 eng-m3-b2 正在编辑的文件。
- **未**做任何 git 写操作（commit / push / PR / 部署）；工作区中 `M server/*`、`M src/modules/GuandanGame.tsx`、`M src/modules/GuandanOnlineGame.tsx`、`M tests/e2e/m2c-parity-harness.spec.ts` 与 `?? docs/restructure/qa/m3-b2-parity-harness.md` 均属他人并行改动。
- **未**改动 `m2-closeout-*` 系列文档判定，**未**代填人工签收，**未**宣称 M2 归一完成。
- 本判定为 advisory；是否放行由用户决定。

---

## 11. 修复与复验（ENG-GD-M3-EXIT-FIX）

> 本节由工程侧（程基岩）在 QA 诊断归档（§1–§10 **原样保留**）之后追加。性质仍为 **advisory 技术复验**，不是发布签字，不宣称「M2 归一完成」，不触发任何部署。

### 11.1 改动文件清单

| 文件 | 改动 |
| --- | --- |
| `src/App.tsx` | `goHome()` 加幂等兜底（清 `gd-float-active` + `exitFullscreen()`）；`toggleFullscreen()` 改成成对清理（不再「沉浸优先 return」）；`exitPopup()` 按 `isStandaloneMode()` 分支、去掉 150ms 竞态并写「已返回首页」提示；掼蛋对局不再重复渲染 header 的 `.home-back-btn`；首页消费一次性退出提示 |
| `src/modules/GuandanGame.tsx` | 退出收敛为单一 `handleExit()`（先清状态再 `onExit?.()`）；牌桌内新增可见 `.gd-home-back`；卸载 cleanup 成对清理浮动态/沉浸/真全屏；沉浸态 `useLayoutEffect` 即时生效；standalone 菜单文案改「🏠 返回首页」。**DEV 钩子 `__GD_TEST_HOOKS__` 与 `doPlay`/`act` 签名未动** |
| `src/modules/GuandanOnlineGame.tsx` | 同上；大厅 ✕ 全部改走 `handleExit()`、`aria-label` 按场景分支。DEV 钩子同样未动 |
| `src/utils/fullscreen.ts` | `exitFullscreen()` 明确为幂等、无条件移除 `ios-immersive`，并注释「统一退出出口」契约 |
| `src/styles/global.css` | `.gd-home-back` 定位（ specificity 压过 `guandan-stage.css` 的 `.gd3-stage.gd-table > *`）与移动端尺寸；`.app.gd-popup-root` 显式高度；`.gd-exit-notice` 提示条 |
| 未改 | `tests/e2e/m3-standalone-exit.spec.ts`（B3/D1 断言一字未动，未 skip/放宽）、`tests/e2e/m2c-parity-harness.spec.ts`、`server/*`、`src/engine/guandan/*`、任何 `m2-closeout-*` 文档 |

### 11.2 根因 → 修复对应

| 编号 | 根因 | 修复 |
| --- | --- | --- |
| D-02 | `onExit=goHome` 分支跳过 `setFloating(false)+exitFullscreen()`，卸载只清 `gd-float-active`，`ios-immersive` 残留隐藏首页导航 | 组件内 `handleExit()` 统一先清状态；`goHome()` 再加兜底；卸载成对清理；`exitFullscreen()` 无条件清 class。三道防线任一生效即可恢复 header |
| D-01 | `floating` 默认 true → `body.gd-float-active` 隐藏 `.app-header`，🏠 不可见 | 保留浮动态全屏牌桌，在牌桌内新增常驻可见的 `.home-back-btn`（`.gd-home-back`），并让 App 在掼蛋对局时不再重复渲染同名按钮，避免双 locator |
| D-03 / R4 | `exitPopup()` 无条件 `window.close()` + 150ms replace，standalone 语义误导 | standalone 分支不调 `window.close()`，立即 `location.replace` 去 `popup`，并落首页一次性提示「🏠 已返回首页」；普通窗口仍先尝试关闭后立即 replace，去掉竞态 |
| D-04 / R7 | `toggleFullscreen()` 见 `isImmersive()` 就 return，iPadOS 真全屏 + 沉浸双状态可能只清一半 | 改为先检测 `immersive || fullscreen`，一次 `exitFullscreen()` 成对清零；`exitFullscreen()` 本身幂等 |
| 前置稳定性 | 原 400ms 定时器导致「刚进牌桌就退出」时沉浸 class 尚未加上，UI 用例前置偶发红 | 两个掼蛋组件用 `useLayoutEffect` 即时进入沉浸（无需手势），400ms 定时器只保留真全屏尝试 |

### 11.3 质量门（统一 `export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"`，原命令原样重跑）

| 命令 | 真实 EXIT | 结果 |
| --- | --- | --- |
| `npm run lint` | **0** | `tsc --noEmit` 通过 |
| `npm run build` | **0** | `tsc && vite build`，147 modules transformed，产物正常（沙箱守卫抖动未出现，一次通过） |
| `npx playwright test tests/e2e/m3-standalone-exit.spec.ts --reporter=line` | **0** | **14 passed / 0 failed / 0 skipped**（B3、D1 转绿） |
| `npx playwright test tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | **0** | **9 passed / 0 skipped**，L3 三回合 `diffs=0`，B2 钩子与 harness 未被破坏 |

复验过程中的中间轮次（如实留痕，未用重试凑绿）：首次修复后 `M3_EXIT=1`（D2 因新返回键被 `guandan-stage.css` 的 `> * { position:relative }` 覆盖、点到了返回键；A1 因 `.gd-popup-root` 被 `min-height:0 !important` 判零高度）→ 修 CSS specificity / `!important` 后 `M3_EXIT=1`（D1 前置因 400ms 定时竞态偶发 false）→ 改 `useLayoutEffect` 后最终 **14/14、EXIT=0**。测试断言全程未改。

### 11.4 B3 / D1 转绿证据（最终轮 line reporter）

- `[5/14] B3 首页返回按钮 🏠：掼蛋浮动态应可见并可点击` → PASS：牌桌内唯一 `.home-back-btn` 可见，点击后 `.app-home` 可见。
- `[8/14] D1 站内 gd-ai 沉浸态菜单退出后应清除 ios-immersive 并恢复首页导航` → PASS：进入牌桌 `ios-immersive=true`，菜单 `🚪/🏠` 退出后 `ios-immersive=false` 且 `.app-header` 可见。
- 对照项 A1/A2/B1/B2/C1/C2/D2/D3/E1–E4 全部保持 PASS；`14 passed (1.5m)`。

### 11.5 真机仍待确认（Playwright 模拟不得替代，沿用 §9 并新增 2 项）

1. 主屏图标启动后 `window.close()` 真实行为，以及「退出」应回首页还是回桌面（D-03）。
2. standalone 下新增的「🏠 已返回首页」提示文案是否符合产品定义、是否会与系统返回手势冲突。
3. Android standalone 的同类行为与系统返回键交互。
4. iPadOS `webkitRequestFullscreen` + `ios-immersive` 双状态一次退出是否完全清除（D-04）。
5. `StandaloneGuide` 9s 自动收起、`gd-standalone-guide-dismissed` 网页态 / standalone 是否隔离。
6. 真机牌桌内新增 `.gd-home-back` 是否在各种刘海屏 / 窄屏下不遮挡手牌与顶部信息条。
7. 真机从牌桌内 🏠 返回后，底部 tab 与皮肤按钮是否即时恢复可点。

### 11.6 边界

- 未做 **任何** git 写操作（commit / push / PR / reset / checkout）；未触发部署；未代填人工签收；未改 `m2-closeout-*` 判定；未改产品玩法逻辑与引擎算法。
- B2 harness 的 DEV 钩子、9 passed 结论独立成立，本轮仅验证「未被破坏」，不代表重做 B2 判定。
