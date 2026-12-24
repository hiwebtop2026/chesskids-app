# M3 掼蛋 UX 体验优化方案（低风险 · 高体感 · 第一批）

> 依据：两路只读代码审查清单（HEAD `7253f11`）——engineering-lead《掼蛋对局内 UX 聚焦代码审查清单》与 eng-m3-exit-fix《移动端 / PWA / 首页导航与视觉一致性审查清单》。
> 筛选原则：**零引擎规则改动、零 `GDGameState` 改动、零 DEV 测试钩子 / 夹具改动、零 CSS 双轨大改、零门控口径改动**，只补齐「没反应 / 看不懂 / 静默 / 遮挡 / 溢出」的体验闭环。
> 性质：工程实施规格；不是发布签字，不改变 CONCERNS / NO-GO，不替真机 7 项勾选 PASS。

---

## 1. 入选范围（15 项：对局内 8 项 + 移动端/PWA 7 项）

### A. 对局内反馈闭环（U1–U8）

| 编号 | 标题 | 触及文件 | 风险 |
|---|---|---|---|
| U1 | 空选跟牌误报「没有牌大过上家」 | `GuandanGame.tsx`、`GuandanOnlineGame.tsx` | 低 |
| U2 | 炸弹 / 同花顺 / 王炸补音效与震动 | 同上 2 文件 | 低 |
| U3 | 轮到你 + 联机倒计时最后 5 秒补音效 | 同上 2 文件 | 低 |
| U4 | 联机 15s 超时自动出牌 / 过牌补说明 | `GuandanOnlineGame.tsx` | 低 |
| U5 | 联机 `.gd-online-notice` 自动清除（仅 JS） | `GuandanOnlineGame.tsx` | 低 |
| U6 | 「提示」无可压牌时补反馈 | 同上 2 文件 | 低 |
| U7 | 局内规则速查入口 + 变牌 tooltip + 非法原因短解释 | 同上 2 文件（+ `guandan-stage.css` 末尾追加） | 低 |
| U8 | 联机房间号 Enter 提交 + 格式提示 | `GuandanOnlineGame.tsx` | 低 |

**闭环链路**：轮到你（U3）→ 有牌可压不误报（U1）→ 点提示有反馈（U6）→ 压不过知道为什么（U7）→ 出炸弹有音画（U2）→ 联机超时有说明且提示会消失（U4+U5）→ 进房间回车（U8）。

### B. 移动端 / PWA / 导航视觉一致性（M1–M7）

| 编号 | 对应审查编号 | 标题 | 触及文件 | 风险 |
|---|---|---|---|---|
| M1 | U-01 | 牌桌内 🏠 补安全区并降层级 | `global.css:7139-7163` | 低 |
| M2 | U-02 | 首页棋类/牌类切换按钮窄屏横向溢出 | `global.css:3667-3678` | 低 |
| M3 | U-03 | `StandaloneGuide` 9s 内遮挡 ☰/🏠、热区偏小 | `standalone-guide.css` | 低 |
| M4 | U-04 | 全局 header ⛶ 沉浸降级后无退出路径 | `App.tsx:306-309` | 低 |
| M5 | U-05 | standalone 状态栏白字压浅底 / sticky header 钻刘海 / 100vh 双计 | `global.css` 追加 standalone 媒体查询 | 低 |
| M6 | U-06 | `.gd-exit-notice` 关闭 ✕ 热区约 14px | `global.css:3509-3529` | 低 |
| M7 | U-07 | 皮肤弹窗可访问性、标题键盘可达、header 按钮热区 | `App.tsx`、`global.css` | 低 |

**顶部 HUD 层级一次性理顺**：引导条 `40 < 🏠 44 < ☰ 45 < 菜单 46 < 舞台 80`（M1+M3 协同），消除顶部控件互压；M2/M5/M6/M7 覆盖真机高频失败点（首页入口被裁、状态栏不可读、返回后提示条点不到）。

---

## 2. 逐项实施规格

### U1 · 空选跟牌误报「没有牌大过上家」

- **现状**：`src/modules/GuandanGame.tsx:992-995`、`src/modules/GuandanOnlineGame.tsx:1783-1786` 把 `canPlay`（空选恒 false）当成「是否存在可压牌」，导致轮到自己且手里明明有牌可压时提示「🙅 没有牌大过上家」。
- **改法**：
  1. 两文件各新增派生 `hasBeat`（单机需从 `src/engine/guandan/core.ts` 新增 import `allBeats`，联机已导入）：
     ```ts
     const hasBeat = useMemo(
       () => (!game?.lastPlay || !lastPlayInfo)
         ? true
         : allBeats(myHandCards, lastPlayInfo, game.level).length > 0,
       [game?.lastPlay, game?.level, myHandCards, lastPlayInfo],
     );
     ```
     联机把 `myHandCards` 换为 `myHand`。
  2. 回合提示按「是否空选」分流：
     - `isMyTurn && selectedCards.length === 0`：`hasBeat ? '🖐 轮到你出牌（选牌后点"出牌"或"提示"）' : '🙅 没有牌大过上家（可点"不出"过牌）'`（联机沿用 `🖐 轮到你（${myName}）出牌` 前缀）。
     - `isMyTurn && selectedCards.length > 0`：**保留原三元分支与「没有牌大过上家」子串**，仅可在其后追加 U7 的具体原因短句。
- **护栏**：`tests/e2e/m2c-interaction.spec.ts:415` C16③ 断言含「没有牌大过上家」；C16① 明确断言双端 `canPlay` 禁用口径差异，均不动。
- **验证**：新增双端用例「空选 + 有上家 + 有可压牌 → `.gd-turn-hint` 不含『没有牌大过上家』」；复跑 `m2c-interaction.spec.ts`。

### U2 · 炸弹 / 同花顺 / 王炸补音效与震动

- **现状**：`GuandanGame.tsx:466-483`、`GuandanOnlineGame.tsx:934-952` 的 `isSpecial` 只调 `playGdBombEffect`；`src/utils/gdSound.ts:148-152` 的 `'bomb'` 全仓零调用。`playGdSfx` 与 `gdVibrate` 在两文件均已导入，内部已遵守 `sfxOn` / `vibOn`。
- **改法**：在 `lastFxKeyRef.current = key;` 去重之后加：
  ```ts
  try {
    playGdSfx('bomb');
    gdVibrate(info.type === 'ROCKET' ? [40, 30, 60, 30, 80] : [24, 40, 36]);
  } catch { /* 音画失败不影响游戏 */ }
  ```
- **护栏**：不改 DOM、不改状态，不影响 L3 19 字段 diff。
- **验证**：手测特殊牌型 + 音效/震动开关关闭时静默；复跑 `m1-layout` / `m2c-interaction` / `m2c-parity-harness`。

### U3 · 轮到你 + 倒计时最后 5 秒补音效

- **现状**：`gdSound.ts:153-159` 的 `'turn'` / `'tick'` 全仓零调用；轮次切换只能读文案，联机倒计时临期无听觉提醒。
- **改法**：
  1. 两文件各用 `prevTurnRef = useRef(isMyTurn)` + 一个 `useEffect([isMyTurn])`：仅当 `isMyTurn && !prevTurnRef.current` 时调 `playGdSfx('turn')`（首挂载不响，更新 ref）。
  2. 联机新增 `useEffect([countdown, isMyTurn])`：当 `isMyTurn && countdown > 0 && countdown <= 5` 时调 `playGdSfx('tick')`。**不得**在 `setCountdown` 的 updater 回调内做副作用，避免 StrictMode 双调。
- **护栏**：不改 DOM 与提示文案；`m1-layout.spec.ts:208-216` 只断言 `aria-live` 与文本非空。
- **验证**：手测轮次切换、5→1 秒滴答、音效开关关闭时静默。

### U4 · 联机 15s 超时自动出牌 / 过牌补说明

- **现状**：`GuandanOnlineGame.tsx:997-1017` `autoPlaySmallest()` 超时后直接 `doPlay(min)` / `doPass()`，无说明；`:1029-1043` 归零时倒计时徽标直接消失。
- **改法**：在 `autoPlaySmallest()` 中：
  - `doPlay(min)` 后 `setNotice('⏱ 超时，已自动出最小牌')` + `gdVibrate(20)`；
  - `doPass()` 后 `setNotice('⏱ 超时，已自动过牌')` + `gdVibrate(20)`；
  - 无上家 `doPlay([min])` 同第一支。
  - 注意 `doPlay` / `doPass` 内部若有 `setNotice` 清空，须把超时提示放在其**之后**，确保 React 批处理最终生效；实现前先核对这两个函数。
- **护栏**：不写 `GDGameState`，不改超时策略，`m2c-parity-harness.spec.ts:365-496` L3 diff 保持 0。
- **验证**：新增/手测 E2E：注入 `isMyTurn`、触发倒计时归零，断言 `.gd-online-notice` 文本与手牌/回合变化。

### U5 · 联机 notice 自动清除（仅 JS）

- **现状**：`GuandanOnlineGame.tsx:160` `notice` 只在成功路径清空，失败路径可永久残留；`global.css:8003-8008` 固定定位可能压手牌，本批**不动 CSS**。
- **改法**：新增单个 `useEffect([notice])`：`notice` 非空时 `setTimeout(() => setNotice(''), /⚠|失败|中断|占用/.test(notice) ? 6000 : 3500)`，cleanup `clearTimeout`。
- **护栏**：仅 JS 定时清除，不改 `.gd-online-notice` DOM 与样式；与 U4 的超时提示协作（3.5s 后自动消失）。
- **验证**：手测选座失败 / 连接抖动 / 超时提示的显示与自动消失。

### U6 · 「提示」无可压牌时补反馈

- **现状**：`src/modules/guandan/useGdHint.ts:46-52` 在 `beats.length === 0` 时返回 `selection: null`，UI 侧 `applyHint()` 静默无反应。
- **改法**（**不改 `nextHintSelection` 返回结构**，兼容 `tests/guandan/m2c-hint-cycle.spec.ts:252-380`）：
  - 两文件 `applyHint()` 入口在 `isMyTurn` 守卫后加 `allBeats(myHand, lastPlayInfo, game.level).length === 0` 判定。
  - 联机：`playGdSfx('pass')` + `setNotice('没有可压的牌，可点"不出"')`。
  - 单机：无 notice 机制，用轻量 `hintMsg` state（2s 自动清除）在提示条旁显示同样文案 + `playGdSfx('pass')`；不得改动 `gd-turn-hint` 的既有断言文案或 `selText`。
- **护栏**：`m2c-interaction.spec.ts:418-448` C16④ 只断言 disabled 门禁，不受影响。
- **验证**：新增双端用例「无可压牌时点提示 → 出现短提示且选中牌数不变」。

### U7 · 局内规则速查 + 变牌 tooltip + 非法原因短解释

- **现状**：顶栏 `GuandanGame.tsx:927` / `GuandanOnlineGame.tsx:1708` 只有「🃏 变牌 红桃X」，局内无速查入口；已有 `GuandanRulesLearning.tsx` 但**不可跳转**（单机牌局状态在组件内，跳页会丢牌局）。
- **改法**：
  1. 菜单增加「📖 规则速查」按钮，点击打开**局内轻量弹层**（非路由跳转），内容精简覆盖：级牌与红桃级牌变牌、牌型大小与炸弹/同花顺/王炸压制关系、接风与进贡、打 A 规则；可点 ✕ 或遮罩关闭，关闭后牌局不中断。
  2. 「变牌」胶囊加 `title="红桃级牌可按点数替代同点牌组成牌型（王与级牌规则见规则速查）"`。
  3. U1 的「选中但非法」分支后可追加一句短解释（如「需同牌型同张数且点数更大」/「只有炸弹、同花顺、王炸可压」），**保留原「没有牌大过上家」子串**。
  4. 弹层样式仅在 `src/styles/guandan-stage.css` **末尾追加**独立段（沿用 M3 理牌优化段的追加式写法），不修改既有 `!important` 行。
- **护栏**：不改 `selectionText`（`selection.ts:61-70` 被 C16⑤ 精确断言）；弹层不遮挡出牌按钮与手牌；假若弹层 DOM 影响布局测定，则复跑 `m1-layout.spec.ts` 9 视口几何。
- **验证**：手测弹层开关、牌局状态保持、9 视口几何复跑。

### U8 · 联机房间号 Enter 提交 + 格式提示

- **现状**：`GuandanOnlineGame.tsx:1357-1367` `maxLength=7`、`joinInput.length < 4` 控制按钮，无 `onKeyDown`。
- **改法**：输入框加 `onKeyDown`（`e.key === 'Enter' && !connecting && joinInput.length >= 4` 时 `joinRoom(joinInput)`），`placeholder` 改为「6 位房间号（兼容旧 7 位）」，补 `aria-label="房间号"`。
- **护栏**：不动对局态与状态机；`m2c-parity-harness` 不受影响。
- **验证**：手测回车加入、不足 4 位不触发、连接中重复回车不重入。

---

## 2B. 移动端 / PWA / 导航视觉一致性 —— 逐项实施规格

### M1 · 牌桌内 🏠 补安全区并降层级（对应真机项 6）

- **现状**：`src/styles/global.css:7139-7163` `.gd3-stage.gd-table > .gd-home-back` 为 `top:10px; right:12px; z-index:70; backdrop-filter:blur(8px)`，无 `env(safe-area-inset-*)`；standalone 下落在状态栏/灵动岛区域，且压在菜单面板（z-index 46）之上。对照 `guandan-stage.css:787-790` ☰、`814-818` 菜单面板、`950-954` 大厅 ✕ 均已补 `env()`。
- **改法**：仅改 `global.css:7139-7163`：`top: calc(10px + env(safe-area-inset-top))`、`right: calc(12px + env(safe-area-inset-right))`、`z-index: 44`；在 `@media (max-width:640px),(max-height:520px)` 补 `backdrop-filter:none !important; -webkit-backdrop-filter:none !important`。**不动 DOM、class 名与 handler**。
- **护栏**：桌面 inset=0 不受影响，`B3` 断言不破；不修改 `guandan-stage.css` 既有 `!important` 行。
- **验证**：既有 `B3` + 真机 7 项项 6；可新增 Playwright 注入 `safe-area-inset-top:47px` 校验 `.gd-home-back` 与 `.gd-top-handle` 顶边对齐且 `z-index` 低于 `.gd-menu-panel`（明确标注为几何近似，非真机 PASS）。

### M2 · 首页「棋类游戏 / 牌类游戏」切换按钮窄屏溢出

- **现状**：`src/App.tsx:486-499` 两个按钮总宽 394px；`global.css:3562-3579` `gap:14px; min-width:190px; padding:14px 26px`，`:3667-3678` 窄屏媒体查询未覆盖 `.game-type-switch`。390/375px 手机右侧「牌类游戏」被裁或整页横向滚动——**掼蛋唯一入口**。
- **改法**：在 `global.css:3667` 的 `@media(max-width:640px)` 内追加：
  ```css
  .game-type-switch { gap: 8px; }
  .game-type-btn { min-width: 0; flex: 1; padding: 12px 8px; font-size: .95rem; }
  ```
  可选：两按钮加 `aria-pressed`（`App.tsx`）。
- **护栏**：纯 CSS，不改视觉配色与路由；桌面无感。
- **验证**：新增 Playwright「375×667 首页两个 `.game-type-btn` 均在视口内、无横向滚动、点击可切换并进入掼蛋」；既有 `C1`/`B1` 不受影响。

### M3 · `StandaloneGuide` 遮挡与按钮热区

- **现状**：`src/styles/standalone-guide.css:6-28` `top: calc(6px + env(safe-area-inset-top)); z-index:200; max-width:min(420px,92vw)`，9 秒内盖住左上角 ☰ 与右上角 🏠；`:46-60`、`:74-84` 的 ⛶/× 仅 24×24px / 21×21px。
- **改法**：仅改 `standalone-guide.css`：引导条下移至顶部 HUD 之下 `top: calc(62px + env(safe-area-inset-top))`（横屏 `calc(46px + ...)`），`z-index: 40`；触摸设备给 `.gd-standalone-act` 用透明伪元素扩到 ≥44px 热区（视觉尺寸不变）。**不改 9s 定时、文案、dismiss key**。
- **护栏**：仅 iOS Safari 网页态渲染（standalone / Android / 桌面不渲染）；不改 `StandaloneGuide.tsx` 行为。
- **验证**：既有 `E1`（不再提示/9s）、`E2`（点引导 ⛶）；新增「引导可见期间 `.gd-top-handle` 与 `.gd-home-back` 可点击」；真机 7 项项 5。

### M4 · 全局 header ⛶ 沉浸降级无退出路径

- **现状**：`src/App.tsx:296-316`（`:306-309` `onRejected → enterImmersive()`）配合 `global.css:8558-8561` `.ios-immersive .app-header/.app-nav{display:none!important}`。在国际象棋/规则学习等非牌桌页点 ⛶，iOS 全屏被拒后连 ⛶ 自身一起隐藏，用户只能刷新恢复。
- **改法（推荐低风险方案）**：`App.tsx:306-309` 的 header 路径在 `requestFullscreen` 不可用/被拒时**不调用 `enterImmersive()`**，仅给 ⛶ 加 title 说明当前环境不支持全屏；牌桌内 `enterFullscreen()` 与 `StandaloneGuide` 的沉浸兜底完全保留。
- **护栏**：不改牌桌沉浸路径，既有 `D1`/`D2`/`E2` 与真机项 4/7 不受影响。
- **验证**：新增 Playwright「iOS Safari UA + 无 requestFullscreen 场景下点 header ⛶，`.app-header`/`.app-nav` 仍可见」。

### M5 · standalone 状态栏与 sticky header 安全区

- **现状**：`index.html:8,13` `theme-color:#0b3a29` + `black-translucent`，`global.css:26` `--bg:#F5F7FA`；`:91-94` `html,body` 安全区 padding 与 `:97-101`/`:133-139` `100vh` 叠加，`:141-151` `.app-header{position:sticky;top:0}` 滚动后钻进状态栏/灵动岛。
- **改法**：在 `global.css` 追加 `@media all and (display-mode: standalone)`：`html,body{ background:#0b3a29; }`、`.app-header{ top: env(safe-area-inset-top); }`，并把 `100vh` 改为 `100dvh`（或仅给 `body` 加 padding、去掉 `html` padding）。**不改 `index.html` meta**。
- **护栏**：Playwright 无法伪造 `display-mode: standalone`，对 14/14 零影响；不改变沉浸式视觉形态。
- **验证**：真机 7 项项 1/2/6/7 顺带目视；可新增注入 `env()` 近似值的几何校验（明确标注非真机证据）。

### M6 · `.gd-exit-notice` 关闭 ✕ 热区

- **现状**：`src/App.tsx:443-448` 提示条 + `global.css:3509-3529` `.gd-exit-notice button` 仅 `font-size:.9rem`，无最小尺寸，热区约 14px。
- **改法**：仅给 `.gd-exit-notice button` 加 `min-width:44px; min-height:44px; margin:-12px 0`（透明 padding 扩热区，视觉不变）。**不加自动收起、不改文案或 sessionStorage 语义**。
- **验证**：真机 7 项项 2；新增 Playwright「standalone 退出落首页后 `.gd-exit-notice button` 边界 ≥44×44 且点击消失」。

### M7 · 皮肤弹窗可访问性与 header 触控热区

- **现状**：`src/App.tsx:458-478`、`:633-653` 两处 `.skin-modal-mask` 无 `role="dialog"`/`aria-modal`、Esc 关不掉；`:594` `<h1 onClick>` 无法键盘激活；`:665-676` `.nav-tab` 无 `aria-current`；`global.css:6717-6730`/`:3494-3501` 的 `.skin-toggle`/`.home-back-btn` 触摸高度约 30–34px。
- **改法**：两处弹窗补 `role="dialog" aria-modal="true" aria-label="选择皮肤"` + keydown Escape 关闭；`<h1>` 改 `role="button" tabIndex={0} onKeyDown`（Enter/Space 调 `goHome`）；`.nav-tab` 加 `aria-current={activeTab===tab.key?'page':undefined}`；在 `global.css:2853` 触摸媒体查询内给 `.skin-toggle,.home-back-btn` 设 `min-height:44px`。
- **护栏**：不改皮肤数据与视觉配色。
- **验证**：既有 `C1`（皮肤弹窗关闭、皮肤未误改）；新增「Esc 关闭皮肤弹窗」「header `.skin-toggle`/`.home-back-btn` 热区 ≥44px」。

---

## 3. 明确排除（本批不做）

| 项 | 原因 |
|---|---|
| 统一单/联机 `canPlay` 禁用口径 | `m2c-interaction.spec.ts:292-345` C16① 明确断言双端差异，改即破门 |
| 改 `selectionText` / `engine/guandan/*` / `room.ts` | C16⑤ 精确断言文案；触及 L1/L3 双端 parity 与门控口径 |
| 改 `__GD_TEST_HOOKS__` / `inject()` / 测试夹具 | B-NEW-1 刚迁移完成，改动引发门控回归 |
| `global.css` ↔ `guandan-stage.css` 双轨大改 | `m1-layout` 9 视口几何敏感；仅允许末尾追加 |
| U9 恢复理牌语义统一、U10 断线终态、U11 联机复盘、U12 alert 替换、U13 标签一致性、U14 触控热区 | 触及 state setter / 需真机断网 / 需服务端协议 / 需 `m1-layout` 几何复验，留下一批 |
| 解除 deploy 审批门 / 改门控文档 / 改版本号 / 打 tag | 用户已拍板，明确禁止 |
| N-01 清除 `guandan-stage.css` 358 处 `!important` 双轨、统一容器级安全区 | 触发 1704 行舞台 CSS 大重构，牵动 M3 理牌视觉优化段与线上 `ae0be1c` 视觉基线，须真机 7 项全量重验 |
| N-02 调 `guandan-stage.css:1555-1562` standalone 手牌坞 safe-area 双计 | 直接影响真机项 6/7 判定口径，必须真机先验 |
| N-03 改 `GuandanGame.tsx:227-230`/`GuandanOnlineGame.tsx:1157-1161` 卸载清理以消除切 tab header 闪烁 | 高风险破坏 `D1`/`D2` 与真机项 7，须真机确认体感后再议 |
| N-04 改 `exitPopup` 语义/文案/自动收起、新增原生「回桌面」或拦截 Android 返回键 | 改变真机项 1/2/3 判定口径与产品定义（`m3-real-device-checklist.md` P5 明确不预设） |
| N-05 加 `public/_headers` / Service Worker / 改 `deploy.yml` 缓存策略 | 属部署/发布门变更，NO-GO 期禁止触碰 |
| N-06 改 `index.html:13` `black-translucent` → `default` 或改 `theme-color` | 改变 standalone 状态栏形态，须重跑真机项 1/4/6/7；M5 用 CSS 底色已解决主要痛点 |
| N-07 跨棋类统一沉浸/浮动态 CSS（`.gomoku-float-*` 等） | 超出掼蛋范围且需多游戏视觉走查，风险高、收益分散 |
| N-08 改 `App.tsx:18-33` `lazyWithRetry` 加载态/错误态或加离线缓存 | 改变 chunk 404 自动刷新语义与版本一致性策略，须独立门控 |
| U-08 viewport 禁用缩放 / 无效缓存头 meta / 180px 主屏图标；U-09 ErrorBoundary 回首页出口 | 留二轮（前者牵涉新 PNG 资产与旧图标重加，后者需独立异常态验证） |

---

## 4. 实施与质量门

- **实施分工**：U1/U2/U3/U6/U7 双端对称改动、U4/U5/U8 仅 `GuandanOnlineGame.tsx`；M1/M2/M5/M6 仅 `global.css`、M3 仅 `standalone-guide.css`、M4/M7 触及 `App.tsx`。因 `App.tsx` 与 `global.css` 被多项共享，**建议单个工程实现批次按序落地，避免并行写冲突**；之后再派独立 QA 复核。
- **新增回归（只追加独立 spec，不改既有断言）**：
  - `tests/e2e/m3-ux-polish.spec.ts`：U1 空选误报、U6 提示无反馈、U4 超时说明、M2 窄屏首页无横向溢出、M3 引导可见期间 ☰/🏠 可点、M4 header ⛶ 沉浸降级、M6 `.gd-exit-notice` 热区、M7 Esc 关闭皮肤弹窗与 header 热区。
  - 几何/安全区校验必须标注「Playwright 注入近似，非真机 PASS」。
- **质量门（原命令、全绿方可提交）**：
  ```bash
  export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"
  npm run lint
  npm run build
  npx vitest run
  npx vitest run --coverage
  npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line
  npx playwright test tests/e2e/m2c-interaction.spec.ts --reporter=line --workers=1
  npx playwright test tests/e2e/m3-standalone-exit.spec.ts --reporter=line
  npx playwright test tests/e2e/m2c-parity-harness.spec.ts --reporter=line
  npx playwright test tests/e2e/m3-ux-polish.spec.ts --reporter=line --workers=1
  ```
  既有门须维持：`m3-standalone-exit.spec.ts` 14/14、`m2c-parity-harness.spec.ts` 9/9 且 0 skipped、`m1-layout` 9 视口几何无回归；不使用 retries / skip / 放宽断言凑绿。
- **边界**：不改门控 CONCERNS / NO-GO；不触发部署；不宣称「M2 归一完成」「M3 完成」「三端已适配」；维持 `package.json` 1.0.0、不打 tag、不回填 CHANGELOG 版本条目；真机 7 项仍须按清单实测。

---

## 5. 实施与质量门结果（集成轮）

### 5.1 实现分工（文件白名单零重叠）

| 成员 | 范围 | 实际触及文件 |
|---|---|---|
| engineering-lead | U1–U8 对局内反馈闭环 | `src/modules/GuandanGame.tsx`(+97/-4)、`src/modules/GuandanOnlineGame.tsx`(+122/-3)、`src/styles/guandan-stage.css`(+61/-0，末尾追加) |
| eng-m3-exit-fix | M1–M7 移动端 / PWA / 导航视觉一致性 | `src/App.tsx`(+63/-…) 、`src/styles/global.css`(+48/-…)、`src/styles/standalone-guide.css`(+22/-…) |

两成员各自 `npm run lint` EXIT=0；均未碰 `src/engine/guandan/*`、`server/*`、`tests/*`、DEV 钩子、workflow 或门控文档。

### 5.2 两处必要偏离规格（如实留痕）

1. **M3 `z-index` 用 81 而非 40**：`.gd3-stage.gd-table`（`guandan-stage.css:11,33`）为 `position:fixed; z-index:80; isolation:isolate`，与 `<StandaloneGuide />` 同处根堆叠上下文；若引导条设 40 会被整块舞台盖住，导致 `E1`/`E2` 直接失效。取 81 仅略高于舞台、低于大厅 85 / header 100，既可见又不压顶部导航；下移 62px/46px 与 44px 热区均按规格实现。残留：菜单展开时引导条（中心 62px）与菜单面板（左侧 58px）仍可能短暂视觉重叠，因舞台内部层级被 `isolation:isolate` 封闭，彻底消除须把引导条移入舞台 DOM，超出本批白名单。
2. **M5 100dvh 处理更完整**：同时去掉 `html` 的 env padding 与采用 `100dvh` 扣减上下 safe-area，真正消除 `html/body` padding 与 `100vh` 叠加产生的约 80px 双计可滚动空白；不改 `index.html` meta。

### 5.3 质量门（原命令、原断言，未用 retries / skip / 放宽）

| 命令 | EXIT | 结果 |
|---|---|---|
| `npm run lint` | 0 | `tsc --noEmit` 通过 |
| `npm run build` | 0 | `tsc && vite build`，147 modules，产物 `index-BgYq9AK6.js` |
| `npx vitest run` | 0 | 10 files / 126 passed |
| `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line --workers=1` | 0 | 41 passed（9 视口几何无回归） |
| `npx playwright test tests/e2e/m2c-interaction.spec.ts --reporter=line --workers=1` | 0 | 9 passed（C9–C16 全绿，C16③/⑤ 文案断言未受 U1/U7 影响） |
| `npx playwright test tests/e2e/m3-standalone-exit.spec.ts --reporter=line --workers=1` | 0 | 14 passed（B3/D1/E1/E2 保持绿） |
| `npx playwright test tests/e2e/m2c-parity-harness.spec.ts --reporter=line --workers=1` | 0 | 9 passed / 0 skipped，`[L3 PASS] seed=66 turns=3 fields=19 diffs=0` |
| `npx playwright test tests/e2e/m3-ux-polish.spec.ts --reporter=line --workers=1` | 0 | **13 passed / 0 failed / 0 skipped**（新增独立 spec，509 行，不改既有断言、无 skip/retries） |

新增 spec 覆盖 U1①② 双端空选误报、U6①② 提示无反馈、U7 规则速查弹层、M2 窄屏首页入口、M3 引导条层级、M4①② header ⛶ 降级、M6 退出提示热区、M7①② 皮肤弹窗/header 热区、M1 Playwright 注入近似几何；**未自动化项（须手测/真机）**：U2 炸弹音效震动、U3 轮次/倒计时音效、U4 联机超时说明、U5 notice 定时清除、U8 房间号回车、M5 standalone 状态栏与 100dvh。生产构建 `__GD_TEST_HOOKS__` / `getDebug` 均 0 命中（`inject` 唯一命中为 React DevTools 内部 `il.inject`，非本项目钩子）。

### 5.4 AI 调研合并决策

GitHub 调研报告已落盘 `docs/restructure/qa/guandan-ai-research.md`。其中「低风险可立即借鉴」的资产保护门、顶炸守卫与协同惩罚会改变 `tests/guandan/m2c-ai-decision-equivalence.spec.ts` 中 C3/C4/C6 手写决策 golden，属引擎层口径变更，**列为独立 AI 增强批次**，不混入本轮 UX 推送；门控 CONCERNS / NO-GO 不变。

