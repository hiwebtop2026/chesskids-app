# PR #8 合并前独立 Review — 掼蛋渲染与体验专项优化

| 项 | 内容 |
|---|---|
| 仓库 | `chesskids-app`（hiwebtop2026/chesskids-app） |
| PR | #8 `feat/guandan-render-ux` → `main` |
| 审查对象 commit | `9e12383cf437b7d8cc01f256643b7cee84b49e92`（base `56c60c8`） |
| 变更规模 | 8 文件，+1572 / −357（新增 `GuandanCardFace.tsx`、`GuandanResultPanel.tsx`、`gdSound.ts`；改 `GuandanGame.tsx`、`GuandanOnlineGame.tsx`、`guandan-stage.css`、`gdEffects.ts`、`main.tsx`） |
| 审查方式 | 只读静态审查 + 本地构建 + Playwright 多视口实测（含与 `main` 并行对照） |
| 结论 | **修改后合并**（阻塞 2 项：P0-1、P1-1） |

---

## 一、验证环境与实测数据

### 1.1 构建/静态检查

```
Node v22.23.4 / npm 10.9.9 / npm ci  →  75 packages
npm run lint   (tsc --noEmit, strict + noUnusedLocals) → 通过，0 error
npm run build  (tsc && vite build)                     → 通过，无 circular dependency 警告
```

- 严格模式下 `../engine/guandan/core.ts` 这种带 `.ts` 后缀的导入合法（`tsconfig.json` 已开 `allowImportingTsExtensions`），Vite 解析一致，不会产生第二份模块实例。
- Hooks 顺序安全：两个模块所有 Hooks 都在首个条件 `return` 之前（`GuandanGame.tsx:1418`、`GuandanOnlineGame.tsx:1492` 的 `if (!game)`），新增的 `useMemo/useState/useEffect` 全部在这个边界之上，无「Rendered more hooks」风险。

### 1.2 产物体积对比（`main` vs PR，均为生产构建；gz 为 Vite 构建报告的 gzip 估算，与下节实测传输量略有出入）

| 产物 | main | PR | 变化 |
|---|---|---|---|
| `index-*.css` | 203.48 kB / 36.74 gz | 178.38 kB / 32.03 gz | **−25.10 kB / −4.71 gz**（非掼蛋用户收益） |
| `guandan-stage-*.css` | 并入 index | 36.70 kB / 7.54 gz（独立 chunk） | 按需加载 |
| `GuandanGame-*.js` | 54.23 kB / 17.77 gz | 33.22 kB / 11.75 gz | −21.01 kB（规则/AI 下沉到共享 chunk，非单纯瘦身） |
| `GuandanOnlineGame-*.js` | 52.39 kB / 17.48 gz | 53.25 kB / 18.36 gz | +0.86 kB |
| 共享 `guandan-stage-*.js` | — | 26.10 kB / 9.83 gz | 新增共享 chunk |
| 掼蛋路径 JS 合计（未去重） | 106.62 kB | 112.57 kB | +5.95 kB（新功能：合成音效 + 结算面板 + 牌面组件） |

**单页实际传输量**（`vite preview` 生产产物，Playwright 读 `PerformanceResourceTiming.encodedBodySize`，gzip，不含 three.js）

| 进入页面 | main | PR | 变化 |
|---|---|---|---|
| 掼蛋人机（`?popup=gd-ai`） | JS 89.4 + CSS 35.9 = **125.3 kB** | JS 93.1 + CSS 38.6 = **131.8 kB** | +6.5 kB（新功能） |
| 掼蛋联机（`?popup=gd-online`） | JS 106.4 + CSS 35.9 = **142.3 kB**（额外拉 `GuandanGame` 17.8 kB） | JS 99.6 + CSS 38.6 = **138.2 kB** | **−4.1 kB**（不再拉单机模块） |
| 其它任何页面 | CSS 35.9 kB | CSS 32.0 kB | **−3.9 kB** |

结论：
- 联机路径的架构修复是真实可测的——main 打开联机页会额外下载整个单机模块（17.8 kB gzip），PR 之后只下载联机自身 + 共享的 `guandan-stage` chunk。
- 掼蛋两页 JS 只增加 3.7~6.5 kB（新功能：合成音效 + 结算面板 + 统一牌面），但不再重复打包规则代码。
- 收益主要在「非掼蛋用户」：全局 CSS 减少 3.9 kB gzip。掼蛋页自身 CSS 反而 +2.7 kB，属预期（样式确实变多）。

### 1.3 运行时实测（Playwright + 真实浏览器布局测量）

视口：1440×900、1280×720、1024×768、812×375、768×1024、414×896、390×844、375×667、320×568。
同时用 `main` 分支起 dev/preview 做同视口对照；为稳定测量四方位出牌区，测试中向 `.gd-play-*` **注入**一手假牌（仅改 DOM，不动 React 状态）。

---

## 二、问题清单（按严重程度排序）

### P0-1 南（我方）出牌区被手牌坞完全遮挡 —— 所有视口复现

**文件**
- `src/styles/guandan-stage.css:1231-1242`：`.gd3-stage .gd-hand` 改成 `position:absolute; bottom:0; z-index:24`
- `src/styles/guandan-stage.css:1404-1406`：让位空间加在 `.gd-seats` 的 `padding-bottom` 上
- `src/styles/guandan-stage.css:356`：`.gd-play-south` 只有 `min-height`，没有底部让位
- `src/modules/GuandanGame.tsx:1648`（结构：`.gd-play-south` 与 `.gd-hand` 是兄弟节点，且**在 `.gd-seats` 之外**）；`src/modules/GuandanOnlineGame.tsx:1729` 同样结构

**成因**：`.gd-seats` 的内边距让出了手牌坞高度，但 `.gd-play-south` 是 `.gd-seats` 之后的流式兄弟节点，落在 flex 列容器最底部，正好被 absolute 的手牌坞（z-index 24 > 出牌区 1）盖住。

**实测证据**（同视口注入一手牌后测量 `getBoundingClientRect` + `elementFromPoint`）

| 视口 | `.gd-play-south` | `.gd-hand` | 重叠 | 中心点命中元素 |
|---|---|---|---|---|
| 1440×900 | y=795 h=105 | y=788 h=112 | **105px（100%）** | `.gd-card-center`（手牌） |
| 812×375 | y=316.5 h=58.5 | y=285.8 h=89.2 | **58.5px（100%）** | `.gd-card.gd-red` |
| 390×844 | y=754 h=90 | y=659.4 h=184.6 | **90px（100%）** | `.gd-card-corner` |
| 768×1024 | y=919 h=105 | y=912 h=112 | **105px（100%）** | `.gd-card-center` |
| `main` 同视口对照 | 贴在手牌正上方 | `position: relative` | **0** | `.gd-play-cards-row`（可见） |

**影响**：玩家自己刚出的牌完全看不到，只有北/东/西三家可见；孩子无法核对「我出了什么、剩几张」，也让新版「出牌区牌型标签」在自己这一侧失效。属于核心对局视图回归。

**建议**（选一，改动都很小）
```css
/* 方案 A：给南出牌区补同样的让位 */
.gd3-stage .gd-play-south { margin-bottom: calc(var(--gd-hand-h, 112px) + 6px); }

/* 方案 B：把 .gd-play-south 与 .gd-hand 包进同一个底部容器，一起贴底 */
/* 方案 C：.gd-play-south { position: absolute; bottom: calc(var(--gd-hand-h, 112px) + 4px); } */
```
**回归点**：812×375 下 56px(south) + 41px(actions) + 89px(hand) ≈ 186px，剩余 189px 给牌桌，需复测北/西/东出牌区是否仍完整。

---

### P1-1 ≤640px 左右两侧席位名被压成 0 宽（完全不可见）

**文件**：`src/styles/guandan-stage.css:1431`（`.gd-seat{max-width:100%}`）、`:1432-1437`（`.gd-seat-name{max-width:6.4em; overflow:hidden; text-overflow:ellipsis; white-space:nowrap}`）、配合 `:744` 的 `.gd-side-col{width:30vw}`

**实测证据**

| 视口 | `.gd-seat-left/right` 宽度 | `.gd-seat-name` 宽度（PR） | 同视口 main |
|---|---|---|---|
| 390×844 | 105.3px | **0px** | 100.4px |
| 375×667 | ~101px | **0px** | 100.4px |
| 414×896 | ~112px | **0px** | — |
| 320×568 | ~96px | **0px** | — |
| 812×375 | 243.8px | 109.2px（正常） | 109.2px |

**影响**：手机竖屏只剩 ♦/♥ 图标 + 「22 张」，看不到「对手A / 对手B」。左右两边都是对手但无名字，孩子需要靠位置记忆区分，属于可用性回归（且与 PR 想解决的「手机可读性」目标相反）。

**建议**：`.gd-seat-name { flex: 1 1 auto; min-width: 3.5em; }`、`.gd-seat-count { flex: 0 0 auto; }`；或窄屏把席位列成两行（名字一行、张数一行）。顺带把 `.gd-rank`（段位）在小屏隐藏，避免挤占。

---

### P1-2 剩余张数环形指示在中等宽度换行成两行

**文件**：`src/styles/guandan-stage.css:1031-1034`（`.gd-seat-count` 是 `inline-flex`，但 `white-space: nowrap` 只写在 `:1438` 的 `≤640px` 里）

**实测**：812×375 与 768×1024 下 `.gd-seat-count` 高度 **38px（两行）**，顶部席位 22px（一行）——截图可见「27 / 张」折断。

**建议**：把 `white-space: nowrap` 提到 `:1031` 基础规则内。

---

### P2-1 结算「胜利」判定与打 A 规则冲突（单机 / 联机均存在）

**文件**
- `src/modules/GuandanGame.tsx:1437` `myTeamWin = finalOrder[0] === 0 || === 2`；`:1344` 胜利音效 + 烟花；`:1743` `gd-overlay-win-card`
- `src/modules/GuandanOnlineGame.tsx:1536` 同逻辑
- 引擎侧 `src/modules/GuandanGame.tsx:979-1005`（打 A 局：未双上会累计 `aStrikes`，连 3 把退回 2 级）

**影响**：打 A 局中我方拿到头游但未双上（例如「连续 3 把未过 A，退回 2 重新打」），`game.level` 从 14 回落 2，`delta = −12`，面板同时出现：胜利样式 + 胜利音效 + 烟花 + 金色徽章「回落 12 级」。庆祝与失败语义自相矛盾。
另外 `delta === 0 && win` 固定显示「保级」，在「双上打过 A 获胜」（14→14，`winnerTeam=0`）时也显示「保级」，应为「过 A / 获胜」。

**建议**：庆祝与配色改用 `game.winnerTeam === 0`（或 `delta >= 0 && 头游属我方`）判定；`delta` 分支前置「打 A 通过 / 退回重打」文案。旧版 `winnerTeam === 0` 的语义是对的，本次改动放松了它。

---

### P2-2 复盘条目把英文枚举直接打到界面

**文件**：`src/components/GuandanResultPanel.tsx:97`（`{m.type}`），数据源 `src/modules/GuandanGame.tsx:949`（`analyzePlay(...).type`，取值 `PAIR`/`STRAIGHT_FLUSH`/`ROCKET`…）

**影响**：结算面板「本局复盘」出现 `PAIR[♠A ♠K] → 剩 25 张`、`STRAIGHT_FLUSH[...]`。同一文件已导出 `GD_TYPE_LABEL` 却未使用。

**建议**：`{GD_TYPE_LABEL[m.type as PlayType] ?? m.type}`（一行）。

---

### P2-3 320px 小屏操作区文字换行 + 右侧席位超出屏幕

**实测（320×568）**：`一键理牌` 按钮被压成两行（高 56px，其余按钮 35-37px），`.gd-seat-right` 右边界 314px（贴边，张数环几乎顶到屏幕）；360×640 / 414×896 下单行正常。`main` 在 320px 未实测（旧版按钮与布局不同，不能直接对比）。

**文件**：`src/styles/guandan-stage.css:1443`（`flex-wrap: nowrap`）× `src/styles/global.css:7532`（`.gd-btn{min-width:72px}`）

**建议**：`@media (max-width: 360px)` 降 `min-width/padding`；或把「一键理牌 / 方案切换」收进 ☰ 菜单（菜单里已有等价入口），操作区只留 不出 / 提示 / 出牌。

---

### P2-4 双轨 CSS 已进入「!important 军备竞赛」，可维护性明显下降

**量化**
- `guandan-stage.css` 现有 **296** 个 `!important`（本次新增 **83** 个），`global.css` 仅 85 个；两份文件存在同名 `.gd-*` 规则（global.css 6939-7640 段约 200 行掼蛋样式被全量覆盖）。
- 同一属性在**同一文件内自我覆盖**：
  - `--gd-card-w` 共 5 处：`:35` clamp / `:732` 42px / `:750` 38px / `:761` 38px / `:1341` 53px。其中 `:761`（矮屏 38px）被 `:1341`（53px）后置覆盖 → 死代码。
  - `.gd-hand` 2 处（`:539` / `:1231`）、`.gd-actions` 3 处（`:450` / `:1200` / `:1443`）、`.gd-seats` 3 处（`:135` / `:1194` / `:1404`）、`.gd-topbar` 3 处（`:61` / `:1176` / `:1365`）、`.gd-play-area` 2 处（`:335` / `:1398`）。
  - `--gd-hand-h` 三套不同兜底值（104 / 90 / 130）——首帧可能跳动，且与 JS 实测值不一致时会出现一次位置闪动。
- `:552` 的 `--gd-step: max(9px, calc((100% - var(--gd-card-w)) / (var(--gd-n, 1) - 1)))` 写在 `.gd-hand` 上，而 `--gd-n` 只写在 `.gd-hand-row` 内联样式里 → 该声明恒为非法值（IACVT，等于未定义），真正生效的是 `:1249` 的 row 版本。属于「看起来在算、其实没算」的死代码。
- 文件末尾 `:1360-1454` 是一整段「收尾修正 / 补丁式」覆盖（override 前面的 override），后续任何改动都要先读懂 3 层覆盖。

**建议**：把 guandan-stage.css 收敛为唯一来源（删除 `global.css` 中 `.gd-dir`、`.gd-zones`、`.gd-zone*`、`.gd-table-name`、`.gd-play-card` 等已无 DOM 的规则——本次已从两个模块移除对应 DOM，但 global.css 里的 6939-7050 段仍在）；按「基础 → HUD → 牌桌/席位 → 出牌区 → 手牌 → 操作区 → 结算」重排，删掉末尾补丁段；`--gd-card-w / --gd-hand-h` 各只保留一处定义 + 每断点一处覆盖。

---

### P2-5 低端机 / 无障碍降级不完整

- `src/styles/guandan-stage.css:1367-1371` 新增 `.gd-partner-cards { backdrop-filter: blur(6px) }`，但未加入 `:1159-1169`「小屏/矮屏关闭毛玻璃」列表 → 低端机上仍有一层实时模糊。
- `:1146-1156` 的 `prefers-reduced-motion` 未覆盖本次新增的 `.gd-actions.gd-shake`、`.gd-sel-chip`、`.gd-overlay-win-card`、`.gd-down-badge`；Canvas 粒子（`playGdBombEffect` / `playGdWinEffect`）完全不看该系统设置。
- 选牌 27 次连点 × `gdVibrate(8)`（`GuandanGame.tsx:1402`、`GuandanOnlineGame.tsx:1241`）在中低端安卓上会拖慢点击响应，建议选牌不震动、仅出牌/炸弹震动。
- 结算/牌型提示没有 `aria-live`：轮次变化与「不成牌型/压不过上家」对读屏用户不可感知（`.gd-turn-hint` 建议 `aria-live="polite"`）。

---

### P3 代码质量与一致性问题

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| P3-1 | `src/utils/gdSound.ts:18,70-74` | `unlocked` 只写不读，`playGdSfx` 没有用它做门禁；`GuandanGame.tsx:807` 在挂载期（非用户手势）就调用 `playGdSfx('deal')` → 手势前创建 AudioContext | 用 `unlocked` 门禁播放，或在 unlock 前把音效排队丢弃 |
| P3-2 | `src/utils/gdSound.ts:148-169` | `bomb` / `turn` / `tick` 三个音效已实现但无人调用（PR 只用了 deal/select/play/pass/win/lose） | 接上「炸弹/轮到你/倒计时」，或删除 |
| P3-3 | `src/utils/gdSound.ts` | 与既有 `src/utils/sound.ts`（象棋音效）形成第二套实现、第二组开关（`gd_sfx` vs `xiangqi_*`） | 后续统一为一份音效服务，键名分域 |
| P3-4 | `GuandanGame.tsx:1056`、`GuandanOnlineGame.tsx:934` | 非法出牌复用 `playGdSfx('pass')`，语义错位（玩家会以为「过牌成功了」） | 新增 `'error'` 音（短促下行两音） |
| P3-5 | `GuandanGame.tsx:881` vs `GuandanOnlineGame.tsx:1258` | 单机 `canPlay` **不含** `isMyTurn`，联机**含** → 「出牌」按钮禁用时机不一致；单机等待对手时可点亮，点了 `doPlay` 首行静默 return，无任何反馈 | 统一为含 `isMyTurn`；预选场景下按钮显示「轮到你即可出牌」的次级态 |
| P3-6 | `GuandanGame.tsx:880` vs `GuandanOnlineGame.tsx:928-931/1253` | 同一「能否压上家」规则有三套写法：单机用 `game.lastPlay.info`，联机点击时**重算** `analyzePlay(lastPlay.cards)`，渲染层再 memo 一份 | 在 `core.ts` 抽 `beatable(lastPlayCards, cards, level)`，两边共用 |
| P3-7 | `GuandanOnlineGame.tsx:1838` | 联机结算 `moves={[]}` → 没有「复盘」区块（单机有） | 房主侧保留 move log 并随 STATE 下发，或明确文档化为后续需求 |
| P3-8 | `GuandanGame.tsx:1604`、`GuandanOnlineGame.tsx:1740` | 用 `key={invalidAt}` 强制重挂整个操作区来重放抖动动画，会连带重挂按钮、丢失键盘焦点 | 改用 `onAnimationEnd` 复位 class，或单独包一层动画容器 |
| P3-9 | `src/styles/global.css:7631` | 去掉 `isMyTurn` 守卫后卡牌可预选，但 `.gd-table.gd-watching .gd-card{cursor:default}` 仍在，鼠标看起来不可点 | 移除该 cursor 规则或改为 `cursor: pointer` |
| P3-10 | `GuandanResultPanel.tsx:44,83` | `RANK_TITLES[i]` 在 `order.length > 4` 时为 `undefined`（当前引擎恒 4 人，属健壮性） | `RANK_TITLES[i] ?? ` 第${i+1}名`` |
| P3-11 | `GuandanResultPanel.tsx:52` | `useMemo(() => moves.slice(-6), [moves])` 的依赖在单机是 `recordRef.current`（引用不变、原地 push），memo 实际不会刷新 | 传 `[...recordRef.current]` 或在 `phase==='over'` 时快照到 state |
| P3-12 | 全程 | 未改动但已确认的既有性能债：掼蛋页（dev 与 prod、main 与 PR 一致）仍会拉取 `three.module.js`（CDN，约 600 kB），与该玩法无关 | 单独 issue：把 `three` 的引用限制在 3D 棋盘模块图内 |
| P3-13 | `main.tsx:9-11` | 纯注释替换 import，注释说「30+KB」而实测 chunk 为 36.7 kB，数值需更新（小事） | 更新注释 |

---

## 三、逐项回应审查要点

### 1）React 组件边界与状态更新、memo/useMemo
- 边界清晰：`GuandanCardFace`（牌面）、`GuandanResultPanel`（结算）从两个巨型模块中抽出，单机/联机共用，两个模块里原本各自复制的「牌面 JSX + 对家明牌 JSX + 出牌区 JSX」收敛成一份（本次删除 357 行）。注：模块文件总行数仍是增长（`GuandanGame.tsx` 1647→1763、`GuandanOnlineGame.tsx` 1679→1852），增量主要是新交互，不是重复代码。
- `memo(GuandanCardFace)` 有效：`onToggle` 在两处都是 `useCallback`（`GuandanGame.tsx:1398`、`Online:1237`），其余为布尔/数值原始值，memo 不会被函数字面量击穿。
- `useMemo` 用在对的地方：`sortedHand`（原来每次渲染重排 27 张，`:1282`）、`groupedHand`（`:1294`）、`handRows`（`:1308`）、`selectedCards/selInfo`（`:870-884`）。派生链方向正确（state → memo → 渲染），无 state 冗余镜像。
- 一处弱 memo：`Online:806` `const myHand = game ? game.hands[mySeat] : []` —— `game` 为空时每次都新建 `[]`，使下游 3 个 memo 每次失效（仅在无对局时发生，可忽略）。
- 一处刻意的重挂：`key={invalidAt}`（见 P3-8），会牺牲按钮焦点与 DOM 复用。
- 未发现渲染期副作用；`finalOrder` 是纯 IIFE，`seatCount` 返回 JSX 但无状态写入。
- 新增状态（`dealing / thinkingSeat / invalidAt / sfxOn / vibOn`）都是 UI 局部态，没有污染对局状态机（引擎状态仍只在 `game` 内），边界得当。

### 2）CSS 双轨与 !important / 布局变量
- 新导入方向正确：`guandan-stage.css` 由掼蛋模块自行 import，`global.css` 不再承载掼蛋舞台样式；非掼蛋用户省 25.1 kB CSS。
- 但覆盖关系恶化：296 个 `!important`（新增 83）、同一属性 3 层自我覆盖、`--gd-card-w` 5 处定义含 1 处死值、`--gd-step` 一处恒无效声明、末尾 95 行「补丁段」。详见 **P2-4**。
- 布局变量方向本身是对的（`--gd-card-w` 统一牌宽、`--gd-step` 由可用宽推导、`--gd-hand-h` 由 JS 实测），问题是「变量 + 后置覆盖」混用，导致读代码必须模拟级联。

### 3）手牌自适应 / 横竖屏 / iPad / 微信内置浏览器

| 场景 | 实测结果 | 风险 |
|---|---|---|
| 1440×900 | 27 张单行，牌宽 67px，无横向溢出 | 正常（但见 P0-1） |
| 1280×720 | 单行，无溢出 | 正常 |
| 1024×768 / 768×1024 (iPad) | 单行，牌宽 47.6 / 44.3px，步长 26.8px，角标可读 | 正常 |
| 812×375（横屏手机，作者基准） | 单行，`--gd-card-w:53px`，手牌坞 89px | 正常（P0-1 / P1-2 除外） |
| 390×844 | **3 行 × 9 张**，手牌坞 185px（占屏 22%） | 可读性↑，但纵向占用大；`375×667`/`320×568` 下压缩牌桌明显 |
| 375×667 / 320×568 | 3 行 185px + 操作区 43 + 南出牌区 56 ≈ 284px | 320 下按钮换行（P2-3） |
| iPad 分屏/旋转 | ResizeObserver 正确回写 `--gd-hand-h`；`matchMedia` 监听行数切换 | 正常 |

- 选中抬起（`--gd-lift:-26px`）与 `overflow:hidden` 的冲突已实测排除：手牌坞 `min-height` 留有 8-33px 余量，抬起最高 21.6px 未裁切（各视口 `handTop - cardTop` 均为负值 = 未被裁）。
- 微信内置浏览器（无法在本环境实测，仅静态判断）：`translate/scale` 独立变换属性需 Chrome 104+，X5/WKWebView 旧内核会忽略，但 `gd3-deal` / `gd3-play-in` 同时只动 `opacity`，最坏情况是「只有淡入」而不是「牌消失」，可接受；`aspect-ratio`、`conic-gradient`、`-webkit-mask` 均为既有用法，非本次新增风险。

### 4）单机 / 联机一致性与 `engine/guandan/core` 导入
- 依赖方向正确且无环：`engine/guandan/core.ts`、`room.ts`、`guandanAI.ts` 只互相依赖引擎内部，不 import `modules/` 或 `components/`；`components/GuandanCardFace.tsx`、`GuandanResultPanel.tsx` → `engine/guandan/core`，符合分层。
- `GD_ZONES` 已从单机模块移除并在两个模块中删除使用；全仓已无 TS/TSX 引用（仅 `global.css` 残留无 DOM 的死样式），删除干净。
- 包体：单机 chunk 54.23→33.22 kB，联机不再携带单机 AI；无循环依赖警告。
- 行为不一致仍有三处：`canPlay` 是否含 `isMyTurn`（P3-5）、`lastPlay` 用 `info` 还是重算（P3-6）、联机无复盘（P3-7）。
- `main.tsx` 移除全局 CSS 的安全性：全仓仅 `GuandanGame.tsx:11`、`GuandanOnlineGame.tsx:17` 引用该 CSS，而这两个模块正是唯一使用 `.gd-table/.gd3-stage/.gd-hand/.gd-card` 的地方（`GuandanRulesLearning` 用的 `.gd-rules*` 仍在 `global.css`）；入口只有一个 `index.html`，`?popup=` 分支直接渲染同一组件，样式不缺。

### 5）音效 / 震动、结算面板、预选牌、牌型反馈的边界
- 音效全部为 WebAudio 合成，零素材、零体积；开关持久化键 `gd_sfx/gd_vibrate` 与象棋隔离。
- 边界问题：音频解锁门禁未生效（P3-1）、三个音效未接线（P3-2）、非法出牌复用 pass 音（P3-4）、选牌高频道震动（P2-5）。
- 结算面板：名次补齐逻辑（双下按剩余张数补 3/4 名）与引擎 `:958-962` 的排序一致；`max-height:88vh + overflow-y:auto` 对矮屏友好。语义问题见 P2-1、P2-2、P3-10、P3-11。
- 预选牌：`toggleCard` 去掉 `isMyTurn` 后配合 `doPlay` 内 `isMyTurn` 守门，逻辑自洽；手牌变多（发牌/进贡）时清空预选的 effect（`GuandanGame.tsx:1330`、`Online:861`）能避免残留 id 误选，考虑得当。
- 牌型反馈：胶囊文案覆盖「不成牌型 / 压不过上家 / 牌型 × 张数」三类，`aria` 缺失（P2-5）。胶囊与「轮到你」提示实测有 1px 级相邻（`chip.bottom=712` vs `hint.top=711`），未重叠，但余量极小，窄屏（`bottom: 100%+22px`）建议再留 4-6px。

### 6）无障碍与低端机
见 **P2-5**：毛玻璃降级遗漏 `.gd-partner-cards`、reduced-motion 未覆盖新增动画与 Canvas 粒子、缺 `aria-live`、键盘 Tab 需穿越 27 张牌且焦点环会被 `overflow:hidden` 裁切（建议 `:focus-visible` 自绘描边）。

---

## 四、回归检查清单（P0/P1 修复后按序执行）

**A. 布局（必须多视口 + 旋转）**
1. 南出牌区在 1440×900 / 1280×720 / 1024×768 / 812×375 / 768×1024 / 390×844 / 375×667 / 320×568 八档均可见、不被手牌坞与操作区遮挡。
2. 手牌 27→26→20→10→5→1→0 张时行数、步长、角标可读性；选中抬起/留缝不被 `overflow:hidden` 裁切。
3. 平铺 ↔ 理牌分组（方案 1-4）来回切换：`ref` 测量、`--gd-hand-h`、发牌动画是否正常；grouped 无 `.gd-hand-row` 时不塌陷。
4. 旋转屏幕（含 iPad 分屏）后 `--gd-hand-h` 与操作区位置即时刷新。
5. 左右席位名、段位、张数在 320/375/390/414/812/768 下都不折行、不溢出、不消失（P1-1/P1-2）。
6. 320×568 操作区四个按钮单行不换行、不超出屏宽（P2-3）。

**B. 交互**
7. 发牌 1.1s 内点击被吞且无反馈（可接受）→ 结束后可立即选牌出牌；理牌分组模式下「无 `.gd-dealing` 但点击仍被吞」是否有感知问题。
8. 预选牌：等对手时选牌 → 轮到自己 → 出牌；出牌后预选清空；进贡 +1 张后预选清空。
9. 非法出牌：抖动 + 音效 + 保留选中；连续两次非法都能重放动画。
10. 牌型胶囊文案（单张/对子/三张/三带二/顺子/连对/钢板/炸弹×N/同花顺×N/天王炸×N + 压不过上家/不成牌型）。
11. 提示（💡）选牌后胶囊同步更新；一键理牌后选中态保持。

**C. 结算**
12. 正常升级 1/2/3 级、双下升 3、对方双下、打 A 双上获胜（14→14，`winnerTeam=0`）、打 A 连 3 把退回 2（14→2）、对方双上打过 A（14→2）。
13. 名次榜 4 行齐全（双下提前结束按剩余张数补 3/4 名）；本方高亮正确。
14. 复盘 ≤6 条、牌型显示中文（P2-2 修复后）、`seatNames` 与联机昵称一致。
15. 胜利音效/烟花各局仅触发一次；快速连点「开始下一局」不残留 Canvas、不重复播放。

**D. 联机**
16. 房主/客机双端、AI 补位（1+3/2+2/3+1）、PeerJS 断线重连后手牌与选中态。
17. 倒计时自动出牌与 `dealing` 1s 禁点是否互相踩踏。
18. 房主「开始下一局」/ 非房主提示文案；房间码复制；`?popup=gd-online` 独立窗口样式完整。
19. 联机结算面板无复盘区块是否符合预期（P3-7）。

**E. 样式入口 / 降级**
20. 规则页 → 对局 → 返回首页 → 再进对局，样式不丢不残留。
21. 从首页首次进入掼蛋：CSS 独立 chunk 首次加载是否有可见的无样式闪烁（建议弱网 3G 模拟一次）。
22. 系统「减少动态效果」开启时：手牌/出牌区/席位动画静默，Canvas 特效是否仍需手动关闭。
23. iOS（无 `navigator.vibrate`）不报错；微信内首次进入对局首音是否被浏览器策略拦掉。

---

## 五、合并建议

**结论：修改后合并（Request changes）**

- **必须修（阻塞）**：P0-1（南出牌区被手牌坞完全遮挡，所有视口，核心视图回归）、P1-1（手机竖屏对手名消失）。
- **建议同批修（成本极低）**：P1-2（一行 `white-space`）、P2-2（一行 `GD_TYPE_LABEL` 映射）、P2-1（`winnerTeam` 判定，约 3 行）。
- **可后续**：P2-3 / P2-4 / P2-5 / P3-*。其中 P2-4（CSS 双轨收敛、删 `global.css` 死样式）建议单开一次「掼蛋样式归一」任务，否则后续每次改掼蛋 UI 都要继续叠加 `!important`。

**这个 PR 值得肯定的部分**
1. 单机/联机共用 `GuandanCardFace` / `GuandanResultPanel`，把原本两份几乎相同的牌面、对家明牌、出牌区与结算 JSX 合并为一份（删除 357 行），后续改牌面只需改一处。
2. 联机模块改为从 `engine/guandan/core.ts` / `room.ts` 取规则，切断「联机反向 import 单机」的架构反依赖，单机 AI 不再进入联机包（chunk 54.23→33.22 kB），分层与包体双收益。
3. 掼蛋 CSS 从全局入口改为模块内按需导入，非掼蛋用户首屏 CSS −25.1 kB（gzip −4.7 kB），且已验证无入口/路由丢失样式。
4. 手牌压叠改为纯 CSS 变量驱动（`--gd-card-w/--gd-step/--gd-rot/--gd-arc/--gd-lift`），JS 不再写内联 `marginLeft`，方向正确。
5. 窄屏 3 行手牌把「27 张挤成一条无法辨认的牌带」变成可读牌面，确实解决了 `main` 上手机端最痛的问题。

**审查局限**
- 联机链路（PeerJS + ws 3001 + 房主仲裁）未做运行时验证，仅静态审查；相关结论请在合并前用真实双端房间再走一遍 D 组清单。
- 微信内置浏览器（X5/WKWebView）无可用真机，相关结论为静态推断。
- 未修改任何代码，工作区已恢复为审查前的干净状态（分支 `trae/agent-4843d706c1ea1279`，与 `main` 一致）。
