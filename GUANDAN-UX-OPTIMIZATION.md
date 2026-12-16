# 掼蛋（Guandan）渲染与体验专项优化清单

> 范围：仅掼蛋。客户端 `src/modules/GuandanGame.tsx`（人机）、`src/modules/GuandanOnlineGame.tsx`（联机）、`src/components/GuandanJoker.tsx`、`src/utils/gdEffects.ts`、`src/styles/guandan-stage.css`、`src/styles/global.css` 中掼蛋段（6936–8064）。`server/guandan.js` 仅用于理解对局流程，**不动服务端**；不动 `renders/`、`scripts/`、`CHANGELOG-xiangqi.md`，不做路由改造。
> 本文件只做分析与方案，**未改动任何业务代码**。

---

## 0. 结论摘要（先看这 6 条）

| 编号 | 问题 | 一句话证据 | 优先级 |
|---|---|---|---|
| A | 27 张手牌在手机/iPad 上**一屏看不全**，要横向滚动；内联重叠量是死代码 | `GuandanGame.tsx:1574` 内联 `marginLeft` 被 CSS `!important`（`guandan-stage.css:608/692/709`）覆盖，实际压叠固定 −18/−25/−30px，与牌数无关 | **P0** |
| B | 选完牌**不给牌型反馈**，出牌失败静默无响应 | 仅 `GuandanGame.tsx:1493-1504` 通用文案 + `doPlay` 里 `if (!info) return;`（1026-1027） | **P0** |
| C | 等对手时**不能预选牌**（`toggleCard` 直接 return） | `GuandanGame.tsx:1297-1300`、`GuandanOnlineGame.tsx:1107-1110` | **P0** |
| D | 掼蛋**完全没有音效与震动**，公共音效库还是象棋古筝主题 | 两个掼蛋模块 grep `sound|playSfx` 均 0 命中；`public/audio` 只有 4 首象棋 BGM | **P0** |
| E | “最新一手”高亮被覆盖层中和，出牌区无任何入场动画 | `global.css:7394` 的 `.gd-play-hand.gd-latest` 被 `guandan-stage.css:362-371` 同特异性 reset 掉（后加载） | **P0** |
| F | 掼蛋样式 32.5KB 全局注入 + 旧版 1130 行与新覆盖层 963 行/**221 处 !important** 双轨并存 | `main.tsx:9`；`global.css:6936-8064` | **P1/P2** |

对标说明：腾讯《大掼蛋》公开渠道（应用商店/QQ 游戏页）只有玩法与“界面焕新”类描述，没有可核验的渲染规格，因此第 2 节把“参考效果”写成**同类高品质掼蛋产品的通用可观察基线**，每条都落成可验收的视觉/交互状态，避免空泛对标。

---

## 1. 现状盘点（渲染通路）

### 1.1 文件与职责

| 文件 | 行数 | 职责 | 备注 |
|---|---|---|---|
| `src/modules/GuandanGame.tsx` | 1647 | 人机对战：**AI 引擎（94-660）+ 状态机（872-1021）+ 牌局记录（32-71）+ 视图（1263-1647）** 单文件混装 | 导出 `aiPlay`(489)、`GD_ZONES`(75)、`NAMES`(655)，被联机模块反向 import |
| `src/modules/GuandanOnlineGame.tsx` | 1679 | 联机：PeerJS/服务器双通道 + 同一套 gd3 视图 | 从 `./GuandanGame` import 常量与工具（13-16），联机包体会带上单机 AI |
| `src/modules/GuandanRulesLearning.tsx` | 64 | 规则页 | 无渲染负担 |
| `src/engine/guandan/core.ts` / `room.ts` | 798 / 300 | 牌型判定、状态推进（客户端/服务端共用） | 渲染无关 |
| `src/components/GuandanJoker.tsx` | 46 | 大小王 SVG（固定 46×50，第 17 行） | 尺寸与牌面脱钩 |
| `src/utils/gdEffects.ts` | 245 | 炸弹/同花顺/王炸 Canvas 粒子 | 唯一“重特效”来源 |
| `src/styles/guandan-stage.css` | 963 | gd3 全屏舞台覆盖层（221 处 `!important`） | 全局引入 |
| `src/styles/global.css` | 8935 | 掼蛋旧版基础样式 6936-8064（约 1130 行） | 与新层双轨 |

### 1.2 牌桌布局（gd3 全屏舞台）

`GuandanGame.tsx:1313-1314` 根节点 `gd-table gd3-stage`，`position:fixed; inset:0`（`guandan-stage.css:8-34`），纵向结构：

```
HUD（打X / 变牌 / 我方张数 / 对方张数）  min-height 58px   ← css:62-97
进贡条（可选）                                          ← css:122-132
牌桌区 .gd-seats（flex:1）
  ├ 北：座位 + 对家明牌 + 出牌区
  ├ 西/东两列（width: clamp(110px,18vw,250px)）+ 中央“跟牌/自由出牌”
  └ 南：出牌区（在操作区之上）
操作区 .gd-actions（不出/提示/出牌/理牌）                 ← css:434-508
手牌坞 .gd-hand（27 张单行压叠，min-height 132px，max-height 46vh）
```

- 三个装饰层仍在 DOM 里但被隐藏：`GD_ZONES` 8 个分区、4 个方位水印、桌垫铭牌（`GuandanGame.tsx:1316-1331`），CSS 直接 `display:none`（`guandan-stage.css:57-59`）。
- 中央是**文字**（`GuandanGame.tsx:1454-1458`）：`自由出牌 / 跟牌：X`，没有牌型、倍数、剩余张数。

### 1.3 手牌排列（核心问题）

- 单行 flat：`style={{ marginLeft: i > 0 ? -Math.min(34, 300 / sortedHand.length) : 0 }}`（`GuandanGame.tsx:1574`，联机 `1635`）。
- 但 CSS 对该属性下了 `!important`：`.gd-card { margin-left:-18px !important }`（`601-620`）、≤640px 改 −25（`692`）、≤400px 改 −30（`709`）。**内联计算被覆盖 → 死代码**，压叠量与牌数无关。
- 容器 `justify-content:center + overflow-x:auto`（`522-538`）：溢出时居中会两侧裁剪，最左几张在部分浏览器不可滚动到。

按当前规则实算 27 张：

| 视口 | 生效牌宽 | 压叠步长 | 27 张总宽 | 可用宽 | 结果 |
|---|---|---|---|---|---|
| 320 | 42 | 12 | 354 | ~308 | 溢出 46px |
| 390 | 46 | 21 | 592 | ~374 | **溢出 218px ≈ 10 张要滚动** |
| 768 (iPad 竖) | 48 | 30 | 828 | ~737 | 溢出 91px ≈ 3 张 |
| 1440 | 66.2 | 48.2 | 1319 | ~1382 | 勉强放下 |

- **没有扇形/弧形**：`guandan-stage.css` 里对牌的唯一 rotate 是右下角点数翻转（`660`），手牌无任何角度/纵向弧线。
- 理牌分组模式（`1531-1566`）改成“组内纵向叠牌 + 换行排布”（`550-567`），27 张时靠 `overflow-y:auto`（`544`）滚动，等于另一种“看不全”。

### 1.4 动画资产（全部）

| 场景 | 现状 |
|---|---|
| 发牌 | 仅 `.gd-card { animation: gd3-deal 0.3s }`（`617`，keyframes `947-950`）：27 张**同一时刻**淡入上浮，无牌堆、无逐张、无音效；切“理牌方案”会重挂载 → **27 张全量重播** |
| 摸牌/进贡 | 无（108 张一次性发完，进贡只有文字条 `guandan-stage.css:122`） |
| 出牌 | 无飞行动画：手牌直接消失，出牌区 `renderRoundPlays` 瞬间挂载（`GuandanGame.tsx:1263-1289`）；`.gd-latest` 高亮被中和（见 E） |
| 不出 | 仅 `gd-pass-tag` 静态标签（`guandan-stage.css:228`） |
| 轮次提示 | `.gd-seat.gd-active::after` 脉冲环（`234-250`） |
| 炸弹/同花顺/王炸 | `gdEffects.ts` Canvas 粒子（1.1–2.2s），无低端降级、不读 `prefers-reduced-motion` |
| 结算 | 纯文字弹层（`1631-1640`；联机 `1655-1672`），无名次动画、无升级动效 |
| 减少动效 | CSS 有 `@media (prefers-reduced-motion)`（`959-963`），但只关 3 个动画，Canvas 特效照跑 |

### 1.5 牌面与花色表现

- 牌面 = 文本：左上/右下 `rankName + SUIT_SYMBOL`、中央大花色；王用 `GuandanJoker.tsx` SVG（固定 46×50）。
- 每张牌渲染 3 组信息节点 + 级牌 tag + 变牌 tag（`1537-1554`）：27 张 ≈ 160+ DOM 节点。
- **右下角点数在压叠时基本被完全遮住**，属无效渲染。
- 级牌/变牌只有角标 `级`/`变` 与淡金底（`633-637`），无微光/描边动效；王炸、同花顺的牌面在出牌区是普通小牌。
- 出牌区两套牌面：人机用 `.gd-mini-card`（`1273-1283`），联机用文字 chip `.gd-play-card`（`1399-1402`，`global.css:7358`）→ **同一款游戏两种出牌区视觉**。

### 1.6 音效与操作反馈

- 音效：**0**。`src/utils/sound.ts` 是象棋主题（BGM 为古筝，键名 `xiangqi_*`，15-20/29-30），直接复用会串味。
- 震动：无 `navigator.vibrate`。
- 选中：`translateY(-20px)` + 金边（`621-630`），无“选中留缝”（牌被右侧牌压住），触摸端 `:hover` 会黏连（`622`）。
- 非法出牌：无 toast、无 shake，按钮只是 `disabled`（`1510`）。
- 等对手：`gd-watching` 只关掉 hover（`global.css:7630`），牌不可点（见 C）。

### 1.7 横竖屏与低端设备

- 用 `100dvh` + `env(safe-area-inset-*)`（`8-34`），方向自适应用三处断点：`max-width 640/400`（`689-711`）、`max-height 520`（`718-730`）、竖屏（`712-716`）。
- 竖屏手机：顶部 58 + 进贡条 + 北座位 44 + 南出牌区 56 + 操作区 ~60 + 手牌 132 ≈ 已占满，`.gd-seats` 被压扁（`flex:1; min-height:0`），桌面绒布与中央信息几乎不可见。
- 5 处 `backdrop-filter`（`76/175/756/777/806`）**均无 `-webkit-` 前缀**（仅旧层 `.gd-top-handle`/`.gd-menu-panel` 有，`global.css:7092/7130`）→ iPad Safari < 18 上毛玻璃静默失效，同时这类大面积滤镜是低端 Android 的主要掉帧源。
- 无设备分级/精简模式；无 `contain`/`will-change`；`gdEffects` 的 canvas 按 dpr≤2 铺满全屏（`gdEffects.ts:31-42`）。

### 1.8 性能与工程

- 全项目 **0 处 `useMemo` / `React.memo`**。联机倒计时每秒 `setCountdown`（`860-883`）→ 整个牌桌重渲染，`sortedHand` 重排（`1375`）、`groupHand` 重算（`1594`）、27 张牌重算 className。
- `guandan-stage.css` 在 `main.tsx:9` 全局引入 → 围棋/象棋用户也解析这 32.5KB。
- 联机模块 import `GuandanGame` 只为拿 `GD_ZONES`/`findSeq`（`GuandanOnlineGame.tsx:13-16`）→ 单机 AI（`aiPlay` 489-660）+ 学习档案（539 行）被打进共享 chunk。
- 旧版掼蛋样式 1130 行 + 覆盖层 963 行/221 `!important`：任何一次改动都要判断“哪层生效”，E 就是被这个结构坑出来的。

### 1.9 无障碍

- 牌是 `<button>` 但无 `aria-pressed`/`aria-label`（`guandan-stage.css` 内 `:focus-visible` 0 处），读屏只能念出“A ♠ 级”；无 `aria-live` 播报轮次。
- `index.html:11` `maximum-scale=1.0, user-scalable=no` 禁止缩放。
- 字号偏小：出牌区 10.5px（`373`）、席位 13.5px、角标 9-10px，对 6–12 岁目标用户偏紧。

---

## 2. 对标基线（可验收的“参考效果”）

1. **手牌一屏全见**：27 张单行自适应，最窄也保留 ≥14px 可读台阶；轻微扇形/阶梯弧；选中牌抬起并在原位留缝，不遮挡邻牌。
2. **发牌有节奏**：牌堆 → 四家逐张落位，错峰 25-40ms，每张一声“啪”，结束后 200ms 停顿进入出牌。
3. **出牌有轨迹**：手牌原位缩小飞向出牌区（FLIP），出牌区保留最近一手金色描边 + “顺子 5 张 / 炸弹 ×4”角标；一圈结束整体淡出。
4. **牌面像真牌**：中央大花色 + 四角点数；级牌（红桃级牌=万能牌）金边微光；大小王专属插画。
5. **反馈闭环**：选牌即显示牌型与是否可压；非法出牌抖动 + 提示；配发牌/选牌/出牌/不出/炸弹/倒计时/胜负音效与震动。
6. **操作不串行**：等对手时也能理牌、预选牌；支持拖拽连选。
7. **对手可视化**：始终显示剩余张数（环形进度）+ 报牌数 + 思考气泡/倒计时环。
8. **结算有仪式感**：名次榜、升级 1/2/3 级动画、双下/抗贡徽章、金色粒子收尾。
9. **低端可降级**：弱机自动关毛玻璃、减粒子、跳过发牌动画，帧率仍 ≥50fps。

---

## 3. 优化清单

> 每项：现状（文件:行）→ 参考效果 → 实现思路 → 预期收益 → 风险。改动量估算用 S/M/L（S≈半天内、M≈1-2 天、L≈3 天+）。

### P0（体验断点，先做）

#### P0-1 手牌自适应单行排布（27 张一屏全见）· 改动量 S

- **现状**：`GuandanGame.tsx:1574` / `GuandanOnlineGame.tsx:1635` 的内联重叠量被 `guandan-stage.css:608/692/709` 的 `!important` 覆盖 → 实际固定 −18/−25/−30px；390px 屏需 592px、可用 374px，**约 10 张要横向滚动**；`522-538` 的 `justify-content:center + overflow-x:auto` 还会裁左侧。
- **参考效果**：基线 1 —— 任何宽度下 27 张一行放满且每张左上角点数可读。
- **实现思路**：
  1. 删除内联 `marginLeft` 与三条媒体查询里的 `margin-left`，改由 `--gd-step` 驱动：`.gd-card + .gd-card { margin-left: calc(var(--gd-step) - var(--gd-card-w)) }`。
  2. 在 `.gd-hand` 上用 `ResizeObserver` 量容器宽，`step = clamp(14, (W - cardW) / (count - 1), cardW - 28)`，写入 `style={{ '--gd-step': step + 'px' }}`（同时把 `cardW` 从 CSS 变量统一成 `--gd-card-w = clamp(44px, 4.2vw, 66px)`）。
  3. 容器改 `justify-content:flex-start` + `margin-inline:auto`（或 `safe center`）避免溢出裁左；`overflow-x:hidden`。
  4. 保留“理牌分组”模式，但组内叠步同样走变量（`565-567` 的 −18px 也要参数化）。
- **收益**：消除掼蛋最高频的操作摩擦（找不到/点不到牌），顺带删掉 4 处互相打架的覆盖；DOM 结构与逻辑不变。
- **风险**：低。回归点：27/10/5/1 张、理牌 4 方案、横竖屏、iPad 竖屏 768。

#### P0-2 选牌即时牌型识别与可出性反馈 · 改动量 S

- **现状**：`GuandanGame.tsx:1302` 只算布尔 `canPlay`；提示文案是通用句（`1493-1504`）；点击“出牌”非法时静默 `return`（`1026-1027`）。
- **参考效果**：基线 5 —— 选中即以“顺子 5 张 / 三带二 / 炸弹 ×4”浮层显示牌型与倍数，不可压时直接提示原因。
- **实现思路**：
  - `const selInfo = useMemo(() => analyzePlay(selectedCards, level), [selected, level])`（`core.ts` 已有实现，零新逻辑）；
  - 操作区 `gd-turn-hint` 升级为三段式：轮次状态 / 选中牌型胶囊 / 不可压原因（“你选的是对子，上家是顺子”）；
  - 出牌按钮旁加 `gd-btn-play` 内的张数徽标；非法时按钮 `aria-disabled` + 点击触发 shake 动画（12px/0.24s），不静默。
- **收益**：少儿与新手最大的“看不懂能不能出”痛点；纯前端、无对局逻辑改动。
- **风险**：低。注意 `analyzePlay` 每次选牌只算 1 次（选中集合 ≤27 张），开销可忽略。

#### P0-3 等待对手期间允许理牌与预选 · 改动量 S

- **现状**：`GuandanGame.tsx:1297-1300`、联机 `1107-1110`：`if (!isMyTurn) return;` 直接拦掉点牌。
- **参考效果**：基线 6 —— 轮到别人时也能整理、选中，轮到自己直接出。
- **实现思路**：去掉 `toggleCard` 的 turn 守卫（`doPlay` 已有 `if (!isMyTurn) return` 守门，`1025`）；选中态与轮次解耦后，在提示区显示“已选 3 张，轮到你即可出”。同时把 `gd-watching` 只保留 hover 视觉抑制，不再阻断点击（`global.css:7630`）。
- **收益**：把“等待 4 家过牌 → 才开始选牌”的串行改为并行，一局可省 10-20 秒体感。
- **风险**：低-中（需确认 `commitTurn` 无隐式假设；`doPlay`/`doPass` 守门已存在）。

#### P0-4 掼蛋专属音效与触感反馈 · 改动量 M

- **现状**：两个掼蛋模块**零音效、零震动**（grep `sound|playSfx` 0 命中）；`public/audio` 只有象棋 BGM；`sound.ts` 的 BGM/键名是象棋主题（`sound.ts:15-20, 29-30`），不可直接用。
- **参考效果**：基线 5 —— 发牌/选牌/出牌/不出/炸弹/倒计时/胜负各有短音，炸弹震动。
- **实现思路**：
  1. 新建 `src/utils/gdSound.ts`（**WebAudio 合成，零音频资产**，复用 `sound.ts` 的 `tone/knock` 写法）：`deal`（短咔，14 连发错峰）、`select`、`play`、`pass`（下行双音）、`bomb`（低频冲击 + 噪声）、`tick`、`win`/`lose`。
  2. 开关持久化到独立键 `gd_sfx`/`gd_bgm`，不污染 `xiangqi_*`；挂 `document` 首次 `pointerdown` 解锁（同 `unlockAudio` 模式）。
  3. 震动：出炸弹 `navigator.vibrate?.([0, 30, 40, 60])`，选牌 `10ms`（Android 有效、iOS 自动忽略）。
  4. 顶部 ☰ 菜单加“音效/震动”两个开关（`GuandanOnlineGame.tsx:1443-1474` 已有网格位）。
- **收益**：反馈从“纯视觉”变“视听触”三重，沉浸感与操作确认显著提升；纯合成无网络/包体成本（<4KB）。
- **风险**：低。回归点：首次手势解锁、页面隐藏暂停、开关持久化。

#### P0-5 修复“最新一手”高亮 + 出牌区入场动画 · 改动量 S

- **现状**：`global.css:7394` 给了 `.gd-play-hand.gd-latest` 金色描边/发光，但 `guandan-stage.css:362-371` 以同特异性把 `border/background/box-shadow` 重置为 none，且该文件后加载 → **高亮完全失效**，最新一手与旧手无差别；出牌区无入场动画。
- **参考效果**：基线 3 —— 最近一手有金色描边 + 轻微上浮，出牌瞬间 120ms 弹入。
- **实现思路**：在 `guandan-stage.css` 内重写 `.gd-play-hand.gd-latest { border-color: rgba(232,196,119,.55); background: rgba(232,196,119,.06) }`，新增 `@keyframes gd3-play-in { from { opacity:0; transform: translateY(10px) scale(.92) } }` 挂在 `.gd-play-hand`（0.18s），并在 `prefers-reduced-motion` 里禁用。
- **收益**：一眼看清“谁刚出、出在哪个方位”，是四方牌桌最基础的可用信息。
- **风险**：极低。

### P1（观感对齐高品质产品）

#### P1-1 手牌扇形/阶梯弧 + 选中留缝 · M

- **现状**：完全平铺（见 1.3）；选中只 `translateY(-20px)`（`623-630`），仍被右侧牌压住，看不出选了几张。
- **参考效果**：基线 1。
- **实现思路**：
  - 每张牌 `transform: rotate(calc((i - mid) * var(--gd-fan)))`，`--gd-fan` 在 27 张时取 0.35deg、≤13 张取 0.9deg；配合 `translateY(calc(abs(i-mid)^2 * 0.35px))` 形成浅弧（用 CSS `--i`/`--n` 变量在 JSX 注入，避免 27 个内联对象）。
  - 选中态：`translateY(-26px) + margin-left` 追加 6px（`margin-inline-end` 撑开）→ 相邻牌右移，形成“抽牌”缝隙；取消选中时收回（transition 已有 `0.18s`）。
  - 触摸端把 `:hover` 规则收进 `@media (hover:hover)`，避免点击后残留抬起。
- **收益**：与参考产品观感差距最大的一处；同时提升“选了几张”的可读性。
- **风险**：中（transform 叠加会影响 z-index 与点击命中区，需在 27 张/分组模式各验一次）。

#### P1-2 发牌动画：牌堆 → 逐张错峰落位 · M

- **现状**：`guandan-stage.css:617` 单一 `gd3-deal`，27 张同帧；切理牌方案会 27 张全量重播（`1531-1561` 分组重挂载）。
- **参考效果**：基线 2。
- **实现思路**：
  - 发牌阶段（新局后 ~1.2s）在 `.gd-hand` 上打 `gd-dealing` 类，牌加 `animation-delay: calc(var(--i) * 32ms)`；配 `gdSound.deal()` 错峰音。
  - 牌从桌心向左下飞出：`@keyframes gd3-deal { from { transform: translate(calc(50vw - 50%), -42vh) scale(.6); opacity:0 } }`（纯 transform，不触发布局）。
  - 理牌切换时移除发牌类（或 `animation: none`）→ 消除“每次理牌 27 张重播”的抖动。
  - 低端降级：`gd-lite` 类下直接无延迟淡入。
- **收益**：开局 1 秒是掼蛋的“情绪起点”，当前几乎空白；顺带修掉理牌重播。
- **风险**：低-中（动画期间禁止点击出牌，加 `pointer-events:none` 0.9s）。

#### P1-3 出牌飞行动画（FLIP）· M

- **现状**：手牌瞬时消失，出牌区瞬时出现（`1263-1289`），无空间连续性。
- **参考效果**：基线 3。
- **实现思路**：出牌时先量被选牌的 `getBoundingClientRect()` 与目标出牌区位置，克隆一个 `position:fixed` 的牌飞过去（`transform` + 180-240ms），飞行结束再提交状态；或更轻的做法：出牌区 `.gd-play-hand` 用 `scale(0.9)→1` + `translateY` 从出牌者方向进入（南=上、北=下、东=左、西=右）。
- **收益**：明确“牌从我这飞到那里”，减少出牌后的视线搜索。
- **风险**：中（需要与 `commitTurn` 时序解耦，先用状态驱动、动画只做视觉层，避免动到规则）；建议先做轻量方向入场版。

#### P1-4 牌面重绘：真实比例 + 精简 DOM + 级牌/王专属视觉 · M

- **现状**：`GuandanJoker.tsx:17` 固定 `width=46 height=50`，靠 `guandan-stage.css:671` 的 `svg{width:72%}` 兜；每张牌 3 组节点 + 2 个 tag（`1537-1554`），其中**右下角点数码叠时始终被遮住仍渲染**；级牌/变牌只有静态金边（`633-637`）。
- **参考效果**：基线 4。
- **实现思路**：
  1. 抽 `components/GuandanCardFace.tsx`（props：card、level、size: 'hand'|'mini'|'play'），人机与联机共用，消除两套牌面（见 P1-5）。
  2. 手牌尺寸下 **不渲染右下角节点**（或用 `@container`/尺寸类条件渲染），27 张省 27 个节点；`--gd-card-w` 缩到 ≤52px 时只保留左上角 + 中央花色。
  3. 王图 `<svg viewBox="0 0 120 130" style={{width:'100%',height:'auto'}}>`，随牌宽缩放。
  4. 万能牌（红桃级牌）：`box-shadow` 双环 + 8s 缓慢 `filter: drop-shadow` 呼吸；牌型角标 `×4` 用独立小徽章。
- **收益**：牌面是掼蛋信息密度最高的物件，当前“文字牌”观感与参考产品差距最直观；顺带减 DOM 与重绘。
- **风险**：中（牌面视觉改动需要视觉确认，但不动判定逻辑）。

#### P1-5 统一出牌区牌面（人机 mini-card vs 联机文字 chip）· S

- **现状**：`GuandanGame.tsx:1273-1283` 用 `.gd-mini-card`；`GuandanOnlineGame.tsx:1399-1402` 用 `.gd-play-card`（`global.css:7358-7367` 纯文字 chip）。同一游戏两种观感。
- **参考效果**：基线 3 —— 出牌区是真实小牌 + 牌型名 + 张数。
- **实现思路**：统一走 `GuandanCardFace size="play"`（26-34px 小牌，牌间 2px 重叠），牌型名从 `analyzePlay` 取名（`core.ts` 已提供 `label`），右侧显示“×N / 倍数”。
- **收益**：一致性与可读性；联机玩家不再看到“A♠ B♥”文字串。
- **风险**：低。

#### P1-6 席位信息增强（剩余张数常显 + 思考气泡 + 倒计时环）· M

- **现状**：只有 `counts[p] <= 10` 才显示张数（`1399/1429/1463`），其余时间只能看 topbar 团队合计；AI 无“思考中”，联机只有顶部数字倒计时（`1487`）。
- **参考效果**：基线 7。
- **实现思路**：席位内嵌 32px 环形进度（`conic-gradient` 按 `counts[p]/27`），张数常显；轮到该家时头像出现 1.2s 循环“…”气泡；联机把 15s 倒计时改成席位上的环形倒计时（`stroke-dashoffset` 动画，由 CSS 变量驱动，**避免每秒 React 重渲染**）。
- **收益**：四方牌局最关键的“谁快出完了”信息常驻；把倒计时从文字升级为视线内提示。
- **风险**：低。

#### P1-7 结算/升级动效 · M

- **现状**：纯文字弹层（`1631-1640`；联机 `1655-1672`），只有“开始下一局”。
- **参考效果**：基线 8。
- **实现思路**：结算卡内容改为 4 行名次榜（头像 + 头游/二游/末游徽章）+ 升级条（`1级/2级/3级` 逐级点亮）+ 双下/抗贡徽章；入场用 `gd3-rise`（已有）+ 金色粒子（复用 `gdEffects` 的 `burst`，从结算卡中心散开 1.2s）。
- **收益**：把“赢了但没感觉”变成可感知的成就反馈（对少儿留存尤其重要）。
- **风险**：低。

#### P1-8 精简装饰层与 GPU 开销 · S

- **现状**：`gd-zones`（8 节点）/`gd-dir`（4）/`gd-table-name` 仍渲染但 `display:none`（`guandan-stage.css:57-59`，数据源 `GuandanGame.tsx:75-84`）；三层全屏渐变 + `::after` 暗角（`27-53`）+ 大椭圆（`318-331`）+ 5 处 `backdrop-filter` 且**无 `-webkit-` 前缀**（`76/175/756/777/806`）。
- **参考效果**：基线 9。
- **实现思路**：① 直接删掉三个隐藏装饰层的 JSX 与 `GD_ZONES` 导出（联机 `1417-1428` 同步）；② 给 `backdrop-filter` 补 `-webkit-`，并把 `.gd-topbar` 的 blur 降到 4px；③ 在 `@media (max-width:640px)` 与 `gd-lite` 下取消毛玻璃，改用纯色 `rgba`；④ 大椭圆与暗角合并到同一 `::after` 的 `radial-gradient`，减少一个合成层。
- **收益**：低端 Android/iPad 掉帧的主因之一；少 12 个 DOM 与 1 个合成层。
- **风险**：低（视觉需过一眼）。

#### P1-9 降低长时间对局的“空转等待” · S

- **现状**：人机固定 `setTimeout(..., 900)`（`GuandanGame.tsx:1239`）无提示；联机每秒 `setInterval` 改 state（`860-883`）触发全桌重渲染。
- **参考效果**：基线 7 —— 有“思考中”可视化，节奏稳定。
- **实现思路**：人机把固定 900ms 改为 520-880ms 抖动 + 席位“思考中”气泡；联机倒计时改为 `requestAnimationFrame` 写 CSS 变量（`--cd`），只在归零时 setState（见 P1-6）。
- **收益**：等待不再像卡死；同时把每秒一次的全桌重渲染降为 0 次。
- **风险**：低。

### P2（性能与工程收敛）

#### P2-1 掼蛋样式改为按需加载 · S

- **现状**：`main.tsx:9` 全局 `import './styles/guandan-stage.css'`（32.5KB）→ 所有玩法首屏都要解析。
- **思路**：把该 import 移入 `GuandanGame.tsx` / `GuandanOnlineGame.tsx` 顶部（或 `src/modules/index.ts` 的掼蛋分支），Vite 会把它拆成异步 chunk CSS，仅进掼蛋时加载。
- **收益**：非掼蛋用户首屏少 32.5KB CSS 解析（约 2-4ms 移动端 + 网络省 32KB）。
- **风险**：低（注意样式顺序：抽离后 `guandan-stage.css` 仍在 `global.css` 之后注入，覆盖关系不变；需验证一次）。

#### P2-2 收敛双轨样式（旧版 1130 行 vs 覆盖层 221 处 `!important`）· L

- **现状**：`global.css:6936-8064` 是掼蛋旧版基础样式，`guandan-stage.css` 全量覆盖；P0-5 的“高亮失效”就是两者同特异性相撞的产物。
- **思路**：分三步：① 先删已 `display:none`/无引用的块（zones、dir、table-name、gd-last-play 等）；② 把仍被 gd3 复用的基础（`.gd-seat`/`.gd-play-area`/`.gd-card` 结构）合并进 `guandan-stage.css` 并去掉 `!important`；③ 每步跑一次全量视觉回归（人机 + 联机 + 4 个断点）。
- **收益**：可维护性质变；后续任何掼蛋样式改动的排查成本从“两层找覆盖”降到一层。
- **风险**：中-高（纯 CSS，但覆盖面广，必须分 3 个小 PR，逐段删并对比截图）。

#### P2-3 渲染热点加 memo 与 useMemo · S

- **现状**：全项目 0 处 `useMemo`/`React.memo`；联机每秒重算 `sortedHand`（`1375`）、`groupHand`（`1594`）、27 张 className；选中集合用数组 `includes`（`1109`）。
- **思路**：`GuandanCardFace`/`GuandanHandRow` 上 `React.memo`；`sortedHand = useMemo(..., [myHand, level])`、分组 `useMemo(..., [myHand, level, sortScheme])`；`selected` 转 `Set` 传入；出牌区 `renderRoundPlays` 用 `useCallback` 化。
- **收益**：计时器/对手出牌时的重渲染从“全桌 27 牌”降到“仅变化的一张”；1 秒级抖动消失。
- **风险**：低（注意 memo 依赖别漏 `selected`）。

#### P2-4 解开联机 ↔ 单机的模块耦合 · S

- **现状**：`GuandanOnlineGame.tsx:13-16` 从 `./GuandanGame` import `GD_ZONES/findSeq/...` → 单机 AI（`aiPlay` 定义于 `GuandanGame.tsx:489`）与学习档案一起进入联机 chunk。
- **思路**：把 `GD_ZONES`/`NAMES`/`SEAT_NAMES_SHORT`/`findSeq` 等纯常量与纯函数下沉到 `src/engine/guandan/core.ts`（只移动导出，不改逻辑），联机改从 core import。
- **收益**：联机首包少下 ~800-1200 行 JS（AI + 学习档案）；也顺带解掉“改联机要读单机文件”的认知成本。
- **风险**：低（纯搬运；注意 `GuandanGame.tsx` 里的 `export * from core` 已存在，避免重名导出）。

#### P2-5 特效层可中断 + 低端降级 + 尊重减少动效 · S

- **现状**：`gdEffects.ts:31-42` 全屏 canvas、dpr≤2；`44-104` RAF 循环最长 2.2s，粒子可涨到 ~700；组件卸载不取消 RAF；不读 `prefers-reduced-motion`。
- **思路**：`playGdBombEffect` 返回 `cancel()`；模块内维护 `active` 集合，`useEffect` cleanup 里统一取消；`matchMedia('(prefers-reduced-motion: reduce)')` 或 `navigator.hardwareConcurrency <= 4` 时改用 1/3 粒子 + 缩短到 900ms；canvas 尺寸按容器而非全屏（出牌区中心）。
- **收益**：低端机炸弹爆发时不再掉到 20fps；无内存/RAF 泄漏。
- **风险**：低。

#### P2-6 无障碍与少儿可读性 · M

- **现状**：牌 `<button>` 无 `aria-pressed`/`aria-label`；`guandan-stage.css` 无 `:focus-visible`；`index.html:11` 禁止缩放；无 `aria-live`；最小字号 9-10.5px。
- **思路**：牌加 `aria-label="黑桃A，级牌"` + `aria-pressed={selected}`；补 `:focus-visible` 金色外环；轮次变化用 `aria-live="polite"` 播报；移除 `maximum-scale/user-scalable`；把 9-10px 角标提到 ≥11px（角标可用纯色描边代替缩字号）。
- **收益**：读屏/键盘可玩；字号对齐 6–12 岁用户。
- **风险**：低。

#### P2-7 拆分 `GuandanGame.tsx`（1647 行）· L

- **现状**：AI 引擎（94-660）、状态机（872-1021）、历史持久化（32-71）、视图（1263-1647）同文件。
- **思路**：拆为 `engine/guandan/ai.local.ts`（AI 函数）、`engine/guandan/match.ts`（`commitTurn`/结算）、`modules/guandan/GuandanTable.tsx`（视图）；`GuandanGame.tsx` 只做装配。
- **收益**：可测试性与 review 成本；也是 P2-4 的前置。
- **风险**：中（纯搬运，但 1600 行移动易漏依赖；建议在 P2-4 之后、有回归脚本时再做）。

---

## 4. 建议落地顺序

1. **第一批（1 个 PR，纯前端，当天可验）**：P0-1 手牌自适应 → P0-5 高亮/入场 → P0-2 牌型反馈 → P0-3 预选。四条都在同一渲染路径上，回归一次全走。
2. **第二批**：P0-4 音效震动 + P1-8 装饰层/毛玻璃 + P1-9 等待节奏（都属“氛围层”）。
3. **第三批**：P1-1 扇形留缝 → P1-2 发牌 → P1-3 出牌飞行（动画三连，需逐项视觉确认）。
4. **第四批**：P1-4/P1-5 牌面组件统一 → P1-6 席位信息 → P1-7 结算。
5. **最后**：P2-1 → P2-3 → P2-4 → P2-2 → P2-5 → P2-6（P2-7 视人力）。

## 5. 验证与回归点

- **手牌可见性矩阵**：320/375/390/768/1024/1440 × 横竖屏，各验 27/13/5/1 张 + 理牌 4 方案（关键判据：最后一张牌右边缘 ≤ 容器右边缘，且可点到）。
- **对局回归**：开局发牌 → 进贡/抗贡 → 头游接风 → 双下结算 → 打 A；联机再验 P2P/服务器两条通道。
- **性能基线**：Chrome DevTools Performance 录 1 局（27 张手牌）：目标主线程单帧 ≤ 8ms、无每秒抖动；低端降级模式帧率 ≥50fps。
- **兼容**：iPad Safari 15/16（毛玻璃前缀）、微信内置浏览器（沉浸模式 + 安全区）、Android Go 2GB。
- **静态检查**：`npm run lint`（即 `tsc --noEmit`）必须为 0；样式改动不引入新的 `!important`。

## 6. 明确不做

- 不引入 3D 牌桌（Three.js 走 CDN，校园网易白屏；2D 牌面信息密度更高）。
- 不改 `server/guandan.js` 与 `engine/guandan/room.ts` 的规则/时序。
- 不做路由改造、不动 `renders/`、`scripts/`、`CHANGELOG-xiangqi.md`。
- 不为“未来可能的多玩法牌面”预建抽象层；`GuandanCardFace` 只在掼蛋内部复用。

## 7. 关键代码位置索引

| 主题 | 位置 |
|---|---|
| 舞台根节点 / 结构 | `GuandanGame.tsx:1313-1590`、`guandan-stage.css:8-34` |
| 出牌区渲染（人机/联机） | `GuandanGame.tsx:1263-1289`、`GuandanOnlineGame.tsx:1389-1408` |
| 手牌平铺 / 内联重叠 | `GuandanGame.tsx:1568-1590`（1574）、`GuandanOnlineGame.tsx:1628-1651`（1635） |
| 手牌牌宽与压叠 CSS | `guandan-stage.css:599-620 / 689-711` |
| 手牌坞容器 | `guandan-stage.css:522-538` |
| 理牌分组模式 | `GuandanGame.tsx:1531-1566`、`guandan-stage.css:539-596` |
| 选中态 | `guandan-stage.css:621-630`、`toggleCard` `1297-1300` |
| 可出性判定 | `GuandanGame.tsx:851-859 / 1302` |
| 出牌弹层特效 | `GuandanGame.tsx:1080-1097`、`gdEffects.ts:160-244` |
| 席位/中央信息 | `GuandanGame.tsx:1394-1490` |
| 结算弹层 | `GuandanGame.tsx:1631-1640`、`GuandanOnlineGame.tsx:1655-1672` |
| 倒计时 / AI 节奏 | `GuandanOnlineGame.tsx:859-883`、`GuandanGame.tsx:1188-1240` |
| 旧版掼蛋样式 | `global.css:6936-8064`（`.gd-latest` 7394、`.gd-play-card` 7358） |
| 全局样式引入 | `main.tsx:8-9` |

---

# 落地记录（本轮实现与验收）

> 按 812×375 参考规格拆解 + 原清单优先级落地。只改掼蛋相关代码，未碰 `renders/`、`scripts/`、`CHANGELOG-xiangqi.md`，未改服务端与规则引擎。

## A. 规格对齐结果

| 指标 | 参考规格 | 改造前 | 现在 | 说明 |
|---|---|---|---|---|
| 横屏手牌牌宽 | 53×89 pt | 40（横屏断点） | **53** | `--gd-card-w` 统一驱动，横屏 53 / 竖屏 38 |
| 横屏 27 张步长 | 45（85%） | 18（45%） | **28** | 812px 宽放 27 张必然压缩；牌数 ≤14 时封顶 45（85%） |
| 横屏 可见率 | 85% | 45% | **53%（27 张）/ 85%（≤14 张）** | 步长 = min(牌宽×0.85, 可容纳步长) |
| 角标遮挡 | 不可遮挡 | 被下一张压掉 | **0 张遮挡** | 大王/小王角标改横向短标（大/小），去掉竖排 + ★ |
| 对局可视区 | 全幅桌布，控件悬浮 | 245/375 = 65% 被分区占用（对局区 35%） | **76%** | HUD/操作区/手牌全部浮到桌布上，牌桌占满整屏 |
| 竖屏 27 张 | — | 单行溢出/需横滚 | **3 行 × 9 张，步长 32（84%）** | 每行 ≤9 张，竖屏 390 下 0 遮挡，对局区 78% |

## B. 改动清单

| 文件 | 类型 | 内容 |
|---|---|---|
| `src/components/GuandanCardFace.tsx` | 新增 | 统一牌面组件（hand / mini 两态）：手牌不再渲染被压叠遮住的右下角，大小王角标改「大/小」，`memo` 化 + CSS 变量驱动扇形/弧线/留缝 |
| `src/components/GuandanResultPanel.tsx` | 新增 | 独立结算面板：名次榜（头游→末游、本方高亮）、升级/回落级数与徽章、ELO / 当前连胜 / 最高连胜、本局最近 6 手复盘 |
| `src/utils/gdSound.ts` | 新增 | WebAudio 合成音效（发牌/选牌/出牌/不出/炸弹/轮到你/倒计时/胜负），零版权素材；震动 `navigator.vibrate`；开关持久化在 `gd_sfx` / `gd_vibrate` |
| `src/utils/gdEffects.ts` | 修改 | 新增 `playGdWinEffect()`：结算胜利金色烟花（1.8s） |
| `src/modules/GuandanGame.tsx` | 修改 | 手牌自适应两/三行 + 扇形 + 选中留缝；牌型即时胶囊；等对手可预选；发牌错峰动画与音效；非法出牌抖动；AI 思考指示（520–880ms 抖动）；席位张数常显 + 环形进度；出牌区牌型标签；结算改用独立面板；删除 8 个隐藏装饰节点与 `GD_ZONES`；`useMemo` 排序/分组 |
| `src/modules/GuandanOnlineGame.tsx` | 修改 | 同上视觉/交互改造；**改为直接从 `engine/guandan/core` 导入**，不再 `import` 单机模块（联机 chunk 不再打包单机 AI + 学习档案）；15s 倒计时期间重渲染只重算必要节点 |
| `src/styles/guandan-stage.css` | 修改 | 悬浮布局（HUD / 操作区 / 手牌坞 absolute + `--gd-hand-h` 实测）；`--gd-step` 自适应步长（85% 上限）；发牌 `gd3-deal`（独立 `translate/scale`，不覆盖扇形 transform）；出牌区入场 + 最新一手金色描边；“对家明牌”改浮层；竖屏 HUD 右对齐避让 ☰；席位胶囊省略号；`-webkit-backdrop-filter` 补齐 + 小屏关毛玻璃；结算面板与复盘样式 |
| `src/main.tsx` | 修改 | 移除全局 `guandan-stage.css` 引入，改由两个掼蛋模块按需引入（Vite 拆成 `guandan-stage-*.css` 异步 chunk） |

## C. 验收结果

命令：`npm run lint`（tsc --noEmit）通过；`npm run build` 通过（`index.js` 220.98 kB / gzip 73.8 kB，掼蛋样式已成独立异步 CSS）。

Playwright（812×375 与 390×844，真实 Chrome）：

```
PASS  landscape812x375 手牌全见且不越界   n=27 53px step=28 bottom=372.1/375
PASS  landscape812x375 角标不被下一张压掉  遮挡=0
PASS  landscape812x375 牌宽=53pt          实测 53
PASS  landscape812x375 对局可视区占比     76%（HUD 33px 浮层 / 操作区 41px / 手牌 89px）
PASS  landscape812x375 选牌即时牌型提示    "单张 1 张 · 压不过上家"
PASS  landscape812x375 出牌区牌型标签      "顺子 5 张"
PASS  landscape812x375 最新一手金色高亮    border=rgba(232,196,119,.55)
PASS  landscape812x375 对手回合可预选      等待态选中 1 张
PASS  landscape812x375 无控制台报错        0
PASS  iphone390 手牌全见且不越界          3 行 × 9 张，step=32（84%），bottom=837/844
PASS  iphone390 角标不被下一张压掉        遮挡=0/0/0
PASS  iphone390 对局可视区占比            78%（手牌 185px）
PASS  iphone390 选牌/牌型标签/最新一手/预选/报错  全部通过
PASS  iphone390 结算面板                  "双下！升 3 级" 过 5 · 升 3 级 / 名次 4 / ELO 1016 · 连胜 1 · 最高连胜 1 / 复盘 6 条（另一次整局为负方：「对方双下，升 3 级」ELO 984 · 连胜 0，同样完整）
```

整局自动对局（提示→出牌→不出循环到 `phase=over`）验证了结算面板与升级、连胜、复盘的完整数据链路；联机大厅 `?popup=gd-online` 冒烟通过（引擎解耦未破坏联机）。

截图：

- 横屏：[landscape812x375-final.png](computer:///workspace/chesskids-app-9u8lmg47/screenshots/landscape812x375-final.png)、[选中态](computer:///workspace/chesskids-app-9u8lmg47/screenshots/landscape812x375-final-select.png)
- 竖屏：[iphone390-final.png](computer:///workspace/chesskids-app-9u8lmg47/screenshots/iphone390-final.png)、[选中态](computer:///workspace/chesskids-app-9u8lmg47/screenshots/iphone390-final-select.png)
- 结算：[iphone390-5-result.png](computer:///workspace/chesskids-app-9u8lmg47/screenshots/iphone390-5-result.png)

## D. 本轮未做（保持范围）

- 加倍阶段（涉及引擎与 server 协议，按要求不做）。
- 联机复盘：服务端不下发历史，`moves` 传空数组，面板自动隐藏复盘区（人机有 `GDMatchRecord.moves`）。
- P2-2 双轨样式收敛（旧版 1130 行 + 221 处 `!important`）：本轮只在新层覆盖并修掉冲突点（出牌区 `max-width/transform`、大小王角标竖排），整体收敛仍需分 3 个小 PR + 视觉回归。
- P2-5 特效可中断/低端降级、P2-6 无障碍（`aria-live`、`user-scalable`）、P2-7 拆分 1647 行模块。
