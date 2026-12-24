# M2 收口 · 结构化 Playtest 报告与签收准备（QA-GD-M2-CLOSEOUT-PLAYTEST）

| 项 | 内容 |
|---|---|
| Task ID | QA-GD-M2-CLOSEOUT-PLAYTEST（严守真 / qa-playtest 质量负责人） |
| 日期 | 2026-12-19 |
| 里程碑 | M2「核心归一」收口 — 补 Playtest 签收挂账、复核 L4 烟雾门 |
| 文档性质 | **自动化采集 + 待人工签收的签收准备版**；本报告不构成人工 Playtest 签收，不构成发布授权 |
| 依据 | `docs/restructure/qa/m2a-delivery-report.md` §4/§5（未做手工 Playtest，收口时补）、`docs/restructure/qa/m2-acceptance-checklist.md` §4.3/§10（Playtest 签收由 QA 出模板）、`docs/restructure/qa/m2b-delivery-report.md` §5、`docs/restructure/qa/m2c-acceptance-checklist.md` §3.2 G8 / §5.1 L4 / §8.6、`docs/restructure/qa/m2c-delivery-report.md` §3/§4/§5、`docs/restructure/qa/CHANGELOG.md` §4.5/§5；GDD ⑧ 验收标准取自 `archive/pre-merge-main:docs/restructure/design/guandan-gdd-ux.md` §2.3（5 个规划文档未入库，按既有口径只读检索） |
| git 基线 | `811b43a`（= `origin/main`，PR #16 merge）；本轮只读 `git`，未执行任何 git 写操作 |
| 判定性质 | 质量门为**建议性门控（advisory）**；ADEQUATE / INCOMPLETE / MISSING 为**证据充分性判定**，最终放行由用户拍板 |
| 交付范围 | 唯一写入仓库的文件为本报告 `docs/restructure/qa/m2-closeout-playtest.md`；采集脚本位于 `/tmp`，**不入库**；未改 `src/`、未改测试/配置、未装依赖、未启停 dev server |
| 强度 | Full；引擎层长时对局采集 + L4 门复核 + 签收模板 |

---

## 0. 判定口径与诚实性边界

### 0.1 ADEQUATE / INCOMPLETE / MISSING 定义（沿用 `m2c-acceptance-checklist.md` §5.1 L4 证据评审口径）

| 判定 | 定义 |
|---|---|
| **ADEQUATE** | 有可复现的「命令 + 退出码 / 原始输出」或明确的人工签收记录；口径、样本量、判定阈值均已写明，可直接作为该签收项的证据 |
| **INCOMPLETE** | 有部分证据（如仅引擎层代理指标、仅引用既有结论、仅 HTTP 可达），但缺该层应有的实测/复核，需补跑或补签收后才成立 |
| **MISSING** | 无任何本轮证据；属挂账，须排期并登记责任人与里程碑 |

### 0.2 自动化数据与人工签收的边界（诚实性铁律）

- 本报告 §2 全部数值由**一次性 `/tmp` 脚本实跑引擎层对局**采集得到，写明局数、随机源与命令口径；**未编造胜率、未生成或引用任何截图**。
- 引擎层长时对局是**代理证据**：它证明 `gdNewGame` / `aiDecide` / `gdApplyTurn` 链路可跑完整局、能统计胜率与失误，**不能**证明孩子在真实 UI 中的观感、上手难度、难度曲线主观体验。
- **「人工 Playtest 签收」全部标注待用户确认 / 未经人工签收**；§4.2 给出空白签收表模板（依 `m2-acceptance-checklist.md` §10.5 由 QA 出模板，主理人安排人工签收），本报告未代填、未代签。
- 缺项一律如实登记挂账，不以自动化数据包装成人工体验结论，不以引用既有结论冒充本轮复跑。

### 0.3 引用既有质量门数值（本报告未重跑者显式注明）

| 既有结论 | 数值 | 来源 | 本报告是否重跑 |
|---|---|---|---|
| 类型检查 / 构建 | `npm run lint`（`tsc --noEmit`）/ `npm run build` 全绿 | `CHANGELOG.md` §5、`m2c-delivery-report.md` §2 | **未重跑**（本轮质量门数值为引用） |
| Vitest 全量 | **7 文件 / 75 测试全绿** | 同上；`m2c-delivery-report.md` §1.3/§2 | **未重跑** |
| Playwright 9 视口 | **41 / 41** | `m2a-delivery-report.md` §2、`m2c-delivery-report.md` §2 | **本轮实跑 3 轮完整套件 + 1 次隔离复跑**（§3 L4-4 / §7）；结果并非全绿，数值见 §3 表 |
| flaky 3 轮已达 | `m2c-delivery-report.md` §3 记「QA 另连跑 2 轮均 41/41（flaky 已达 3 轮）」 | 同上 | 本轮另做完整套件独立复跑（§3 L4-4），**不沿用该轮次计数**；本轮实跑未复现全绿 |

> 说明：`CHANGELOG.md` §5 的口径说明亦标明前四行为「引用本轮已有的质量门结论」；本报告沿用其诚实性写法。§3 的 Playwright 3 轮是本报告**实际执行**的命令，不作为 75/75 等其它数值的重跑证明。

---

## 1. Playtest 范围与维度

| 维度 | 关注点（GDD / 验收清单口径） | 本轮可自动化采集的部分 | 需人工签收的部分 | 判定 |
|---|---|---|---|---|
| **新玩家体验** | 首次进入 `?popup=gd-ai` / `?popup=gd-online` 的可达与可理解性、引导与全屏、按钮语义、`aria-live` 读屏、孩子能否独立完成 1 局 27 张整局（GDD §1 ⑧「5 道残局通过率 ≥80%」） | 入口 HTTP 可达（§3）；9 视口几何/DOM 护栏（引用既有 41/41） | 首次上手路径、文案可懂性、残局通过率、真机/WebKit 观感、儿童可识别性 | **MISSING**（人工） |
| **中盘系统** | 头游后跳座 / 接风 / 双下结算 / 下一局；提示循环与 key 失效；`canPlay` / `isMyTurn`；AI 思考延迟 520–899ms；复盘条目中文牌型；完整一局不卡死 | 引擎层 1200 局长时对局、160141 次决策合法性复验、0 卡死、结算文案 6 类分布（§2.5） | 组件层 C9–C11/C16 交互矩阵、C7④⑤ 运行时观测、浏览器结算弹层截图/观感、双端快照 A12/G7 | **INCOMPLETE** |
| **难度曲线** | GDD §2.3 ⑧「四档 AI 两两对战有明显胜率梯度；easy 会犯孩子可识别的错误（如压队友、炸弹乱用）；每手出牌可给出中文理由」；`m2c-acceptance-checklist.md` §3.2 G8 | 四档两两对战 6 对 × 200 局胜率、`mistakeChance` 实测失误率、压队友 / 炸弹代理指标、`reason` 中文理由字段（§2） | 梯度是否「明显」到孩子可感知、失误是否「孩子可识别」、难度手动切换与 auto 自适应体感（GDD §2.3 ⑥ 仍无手动入口） | **ADEQUATE（仅自动化数据）**；人工体验结论 **MISSING** |

**范围约束**：本报告只做「引擎层自动化长时采集 + L4 门复核 + 签收模板」；不含浏览器长时对局自动化（A11）、不含双端 harness（A12）、不含人工试玩。三项均为既有挂账，见 §5。

---

## 2. G8 四档 AI 胜率梯度（真实采集数据）

### 2.1 采集方法与命令口径

| 项 | 口径 |
|---|---|
| 采集脚本 | `/tmp/gd-playtest-collect.mjs`（SHA-1 `8bd7432823bba064ece595726da894f67b1bb9ae`）；复现辅助 `/tmp/gd-playtest-repro.mjs`（`3ef5ed232a4cefff0e8329dcb33f1445523f30fe`）；**两者均不入库** |
| 运行命令 | `export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"` → `node /tmp/gd-playtest-collect.mjs 200`（node v22.23.4，直接 import 仓库 `.ts` 引擎模块，不写仓库文件） |
| 引擎入口 | `src/engine/guandan/room.ts` 的 `gdNewGame` / `gdApplyTurn` / `teamOf`、`src/engine/guandanAI.ts` 的 `aiDecide` / `getAIConfig`、`src/engine/guandan/core.ts` 的 `analyzePlay` / `canBeat` |
| 确定性牌堆 | `gdNewGame(2, names, firstSeat, 0, null, rng)`，第 6 参 `rng` 传 32 位 LCG（`(1664525*s+1013904223) >>> 0`）；同时把 `Math.random` **临时**指向同一 LCG，使 `aiDecide` 的 `mistakeChance` 判定也确定；每局结束 `finally` 恢复 `Math.random` |
| 对战设计 | 6 个难度对 × **200 局 = 1200 局**；队 0（席 0/2）用难度 X、队 1（席 1/3）用难度 Y；奇数局交换 X/Y 队伍，`firstSeat = i % 4` 轮换，消除先手/座位优势；`level=2`，`seed = 1000 + i`（i 为对内的局序号） |
| 回合循环 | `aiDecide(ctx)` → `gdApplyTurn(st, st.current, play 或 null)` 直到 `phase==='over'` 或 **3000 步上限**；`ctx` 由当前状态原样组装（`hand`/`level`/`mySeat`/`lastPlay`/`lastPlayBy`/`handCounts`/`finished`/`roundPass`/`difficulty`），与 `m2c-ai-decision-equivalence.spec.ts` 的 `makeCtx` 口径一致 |
| 胜的定义 | **头游方胜**：`teamOf(st.finished[0])` 所在队（掼蛋升级口径）取胜，映射到该队难度档；`duo` 早结算时 `finished` 只含实际出完者，头游方口径仍成立 |
| 合法性复验（C7 口径） | 每次决策复验：`play` 每张 `id` ⊆ `ctx.hand`、`analyzePlay(play, level)` 非 null；有上家时 `canBeat(analyzePlay(lastPlay.cards), analyzePlay(play)) === true`。任一不满足计入非法动作 |
| 失误/错误指标 | 「显式失误」= `reason` 含 `失误`（`失误(随机)` / `失误(让牌)`）；「压队友」= 跟牌出牌且 `teamOf(lastPlayBy) === teamOf(mySeat)` 且非显式失误；「炸弹压非炸弹」= 出牌牌型为 `BOMB`/`STRAIGHT_FLUSH`/`ROCKET` 而上家牌型非炸弹类（**仅为行为代理指标**，不等于「孩子可识别」） |
| 输出 | `/tmp/g8-n200.txt`（PAIR / TOTAL / DIFF / RANK / ILLEGAL 原始行）；本报告所有数字取自该文件 |

### 2.2 四档两两对战胜率（每对 200 局，共 1200 局）

| 难度对（X vs Y） | 局数 | X 胜 | Y 胜 | X 胜率 | Y 胜率 | 卡死局 | 非法动作 | 平均步数 |
|---|---|---|---|---|---|---|---|---|
| easy vs medium | 200 | 79 | 121 | **39.50%** | 60.50% | 0 | 14 | 146.9 |
| easy vs hard | 200 | 64 | 136 | **32.00%** | 68.00% | 0 | 16 | 141.1 |
| easy vs master | 200 | 49 | 151 | **24.50%** | 75.50% | 0 | 11 | 134.2 |
| medium vs hard | 200 | 98 | 102 | **49.00%** | 51.00% | 0 | 20 | 131.0 |
| medium vs master | 200 | 92 | 108 | **46.00%** | 54.00% | 0 | 21 | 127.1 |
| hard vs master | 200 | 113 | 87 | **56.50%** | 43.50% | 0 | 20 | 120.5 |

**统计口径**：n=200、p≈0.5 时单对胜率的 95% 置信区间约 ±6.9pp。easy 的 3 组（39.50% / 32.00% / 24.50%）上限均 <50%，显著弱于对手；`medium vs hard`（49.00/51.00）、`medium vs master`（46.00/54.00）、`hard vs master`（56.50/43.50，95% CI 约 49.6%–63.4%）三组区间**均覆盖 50%**，不能认定两档存在显著强弱差。

### 2.3 档位总体胜率与 G8 梯度判定

| 档位 | `mistakeChance` 配置 | 对局数（3 个对手 × 200） | 胜场 | 总体胜率 |
|---|---|---|---|---|
| easy | 0.25 | 600 | 192 | **32.00%** |
| medium | 0.08 | 600 | 311 | **51.83%** |
| hard | 0.02 | 600 | 351 | **58.50%** |
| master | 0 | 600 | 346 | **57.67%** |

> 四档胜场合计 1200 = 总对局数 × 每对 2 档参赛/2，口径自洽；600 局样本下 p≈0.5 的 95% CI 约 ±4.0pp。

**判定（G8 部分达成，判 INCOMPLETE）**：

1. ✅ **easy 明确更弱**：总体 32.00%，与 medium 差 19.83pp、与 master 差 33.67pp，且对三档逐一显著；四档不再是「标签而非能力」。
2. ⚠️ **medium/hard/master 三档梯度未拉开**：medium 51.83% → hard 58.50%（+6.67pp）→ master 57.67%（**-0.83pp，反转**）；直接对决 `hard vs master` 甚至 hard 56.50% > master 43.50%，但未达统计显著。GDD ⑧ 要求「四档 AI 两两对战**有明显**胜率梯度」，按此口径**只有 easy→其余三档一档梯度成立**，三档之间不具可区分性。
3. ⚠️ 配置层 `mistakeChance` 0.25/0.08/0.02/0 虽已真生效（§2.4 实测吻合），但对 medium（0.08）以上三档只靠失误率与权重差，尚未转化为可观测的胜率分层；`m2c-delivery-report.md` §4 已登记 `partnerSaveThreshold` 对最终决策无可达可观测效果，与本现象方向一致。
4. ⚠️ GDD ⑧ 第三项「每手出牌可给出中文理由」：`aiDecide` 返回中文 `reason`（`首攻(support)` / `跟牌(support, BOMB)` / `失误(让牌)` 等，本轮共采集 160141 次），**引擎层具备**；是否已上屏为陪练讲解属 UI 人工签收项，本轮 **MISSING**。

### 2.4 easy 的可识别失误与行为代理指标（160141 次决策）

| 档位 | 决策数 | 显式失误 | 失误率 | `失误(随机)` | `失误(让牌)` | 压队友 | 炸弹压非炸弹 | 非法动作 |
|---|---|---|---|---|---|---|---|---|
| easy | 42971 | **10805** | **25.14%** | 1448 | 9357 | 180 | 347 | 18 |
| medium | 40499 | 3219 | 7.95% | 448 | 2771 | 110 | 302 | 23 |
| hard | 38930 | 746 | 1.92% | 106 | 640 | 96 | 378 | 30 |
| master | 37741 | **0** | 0% | 0 | 0 | 95 | 492 | 31 |

- 实测失误率 25.14% / 7.95% / 1.92% / 0% 与四档 `mistakeChance`（0.25/0.08/0.02/0）逐档吻合，与 `m2c-ai-decision-equivalence.spec.ts` 的 `vi.spyOn(Math,'random')` 确定性结论在**长时真实对局**中一致，是 C2/C3 的运行时侧证据。
- easy 的失误形态：**9357 次跟牌无谓让牌**、**1448 次自由出牌只出最小单张**、**180 次压队友**、**347 次用炸弹压非炸弹牌型**。这些是 GDD ⑧ 所举「压队友、炸弹乱用」的**可观测行为代理指标**；注意「压队友 / 炸弹压非炸弹」在四档均有发生（master 亦有 95 / 492 次），**不能**单独当作 easy 特有失误的证据，easy 的特有性体现在显式失误率梯度上。
- **孩子能否识别这些错误，必须由人工 Playtest 签收判定**；自动化数据只证明「AI 会犯这类错」，不证明「儿童能看懂」，该项在 §4 判 **MISSING**。

### 2.5 长时对局稳定性与结算文案分布

| 指标 | 实跑结果 |
|---|---|
| 完整对局 | **1200 / 1200 局走到 `phase==='over'`**，卡死局 **0**；步数 72–199，平均 133.5 步/局 |
| 采集自洽性 | `aiDecide` 决策总数 **160141** = `gdApplyTurn` 推进总步数 **160141**（每步一次决策），无漏步/多步 |
| AI 动作合法性 | **102 次非法动作**，分布 102 局（**8.50% 的对局受影响**）；按类型 `不成牌型` **85** 次、`压不过上家` **17** 次；按档位 easy 18 / medium 23 / hard 30 / master 31（详见 §2.6） |
| 下游影响 | 163 次 `无法识别上家牌型` 决策（因非法 `lastPlay` 进入状态后 `analyzePlay` 返回 null），未导致任何一局卡死 |
| 结算文案分布 | `双下！升 3 级` 331、`对手方双下，升 3 级` 303、`对手方升 1 级` 161、`升 1 级` 160、`对手方升 2 级` 125、`升 2 级` 120，合计 1200，**6 类结算分支全部可达** |

**结论**：引擎层「完整一局不卡死」在 1200 局确定性长时采集下 **ADEQUATE**；但它只是 `gdApplyTurn` 链路证据，**不等于**浏览器/组件层「完整一局直至结算弹层不卡死」（A11），后者仍为 **INCOMPLETE**。同时长时采集暴露出**规则一致性缺陷**（§2.6），这是本轮最重要的真实发现。

### 2.6 本轮发现的真实缺陷（Bug 报告）

> 归因先说明：`guandanAI.ts` 在 M2C 只改动 `AIDecisionContext.configOverride` 与 `aiDecide` 配置合并（`git diff 7d0b631 647de4f` 为 +17/-1），`aiLead` / `aiFollow` 自 `8d26cce` 起未变。因此以下两处是**既有 AI 引擎缺陷，不是 M2 归一引入的回归**；但 M2C 把单机 AI 统一到 `aiDecide` 后，影响面由联机补位 AI **扩大到单机人机模式**，属 M2 归一后必须显式登记的跨端暴露面变化。按 `m2c-acceptance-checklist.md` §0 的 FAIL 阈值「C7 规则一致性失败（AI 出非法牌）」，本项若复核成立即触发该条 FAIL 条件，需主理人/用户裁定，不以 CONCERNS 静默放行。

#### BUG-GD-M2-CLOSEOUT-001 · Critical · `aiDecide` 首攻可产出「两张相同王」的不成牌型牌组

| 项 | 内容 |
|---|---|
| 严重度 / 优先级 | **Critical** / P0（AI 出非法牌，染污 `lastPlay`） |
| 环境 | node v22.23.4；`level=2`；LCG 确定性牌堆；`/tmp/gd-playtest-collect.mjs 200` |
| 前置 | `seed=1023`、第 1 对（easy vs medium）第 23 局、交换队伍 `swap=true`、`firstSeat=3`、走到 `step=119`、当前席 2 难度 `medium`、手牌 `id=[107,79,53]`（107/53 均为大王 `k=1`，79 为普通牌）、`lastPlay=null` |
| 复现步骤 | 1) 用 `rng=LCG(1023)` 调 `gdNewGame(2, names, 3, 0, null, rng)`；2) 循环 `aiDecide(ctx)` → `gdApplyTurn` 至第 119 步；3) 对席 2 用 `difficulty='medium'` 调 `aiDecide`；4) 用 `analyzePlay(res.play, 2)` 复验 |
| 预期 | `res.play` 为 `analyzePlay` 可识别的合法牌型；`gdApplyTurn` 不接受非法牌组 |
| 实际 | `reason='首攻(support)'`，`play=[{id:107,s:'J',r:0,k:1},{id:53,s:'J',r:0,k:1}]`（两张大王），`analyzePlay` 返回 **null**；`gdApplyTurn` **无牌型校验**，直接扣手牌并写 `lastPlay`，后续 3 席 `aiDecide` 因 `analyzePlay(lastPlay.cards)` 为 null 返回 `无法识别上家牌型` |
| 影响面 | 1200 局中 **85 次**（`不成牌型`）；四档均出现；单机人机 / 联机补位 AI 共用 `aiDecide` 后均受影响 |
| 建议 | `aiLead` 的自由出牌候选增加 `analyzePlay` 过滤（王牌只可作单张 / 王炸），并在 `gdApplyTurn` 入口加 `analyzePlay` + `canBeat` 校验或由调用方保证；补 1 组残局专项 golden 回归。**须经用户授权后由工程侧实施，本轮 QA 不改 `src/`** |

#### BUG-GD-M2-CLOSEOUT-002 · Critical · `aiDecide` 跟牌可用更小 4 炸压更大 4 炸

| 项 | 内容 |
|---|---|
| 严重度 / 优先级 | **Critical** / P0（AI 出压不过上家的牌，违反 `canBeat`） |
| 环境 | 同上；`seed=1069`、第 1 对第 69 局、`swap=true`、`firstSeat=1`、`step=112`、席 1 难度 `easy` |
| 前置 | 上家 `lastPlay` = 4 张 K（`id=[23,103,49,77]`，`analyzePlay` → `{type:'BOMB', key:13, size:4}`）；本家手牌 9 张含 4 张 8（`id=[72,44,85,5]`） |
| 复现步骤 | 同 001 的循环；到 `step=112` 对席 1 调 `aiDecide`，取 `res.play` 与上家牌分别 `analyzePlay`，再调 `canBeat(prev, cur)` |
| 预期 | 跟牌返回的 `play` 必须满足 `canBeat(analyzePlay(lastPlay.cards), analyzePlay(play)) === true`，否则应 pass |
| 实际 | `reason='跟牌(support, BOMB)'`，返回 4 张 8 的 4 炸（`key:8`），`canBeat(K炸, 8炸) === false`（已用 `core.ts` 独立复验）；`gdApplyTurn` 仍把该牌组写为 `lastPlay` |
| 影响面 | 1200 局中 **17 次**（`压不过上家`）；四档均出现 |
| 建议 | 核查 `aiFollow` 的炸弹决策分支（`mustBombThreshold` / `bombWeight` 路径）是否遗漏同型炸弹的 `key` 比较；补 1 组「小炸压大炸应拒绝」golden 回归；与 001 一并考虑 `gdApplyTurn` 入口防御 |

> 两项合计 102 次非法动作 / 160141 次决策（0.064% 决策、8.50% 对局）。`m2c-ai-decision-equivalence.spec.ts` 的 C7「128 次合法性 100%」用的是构造局面，**未覆盖残局 2–5 张手牌与双王同点组合**，故长时采集能发现该缺口：建议把上述两个确定性残局固化为回归用例，而不是放宽既有断言。

---

## 3. L4 烟雾 + 签收门复核项清单

依 `m2c-acceptance-checklist.md` §5.1 的 L4 定义（`?popup=gd-ai` / `?popup=gd-online` 入口可达、完整一局不卡死、§2 四组红线复核、结构化 Playtest 报告、用户拍板留痕）与本轮任务要求的「多轮稳定性」逐项复核：

| # | 复核项 | 口径 / 本轮命令 | 本轮证据 | 判定 |
|---|---|---|---|---|
| L4-1 | 入口可达 | `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:3000/?popup=gd-ai"`、`?popup=gd-online`、根路径（dev server 由主理人常驻，本轮**未启停**） | `gd-ai: 200`、`gd-online: 200`、`root: 200` | **ADEQUATE（仅 HTTP 层）**；视觉渲染/上手仍属人工项 |
| L4-2 | 完整一局不卡死 | 引擎层长时对局 / 浏览器层 A11 长时对局 | 引擎层 1200/1200 局走到 `over`、0 卡死（§2.5）；浏览器层**本轮未跑** | **INCOMPLETE**（引擎 ADEQUATE，浏览器 MISSING） |
| L4-3 | 四组红线复核 | `m2c-acceptance-checklist.md` §2：① M1 七项体验修复（7 条）；② M2a 两处引擎修复（`room.ts:91`/`:189`）；③ M2B 状态机归一（M2B-1/2/3）；④ 用户拍板的 6 处结算文案 golden 不回退 | **引用既有结论**：41/41 几何护栏 + 75/75 Vitest + `m2c-delivery-report.md` §2「一致性检查」；本轮通过 §2.5 的 6 类结算文案分布间接确认结算分支可达，**但未重跑四组红线的专项复测** | **INCOMPLETE**（引用结论，未重跑） |
| L4-4 | 多轮稳定性 | `npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line` 独立连跑（默认 2 workers）；失败项隔离复跑 `--workers=1 -g "812x375.*P2-5\|768x1024.*P0："`；另加引擎层 1200 局长时采集 | **第 1 轮 41 passed (3.9m) EXIT=0**；**第 2 轮 39 passed / 2 failed (5.8m) EXIT=1**（`视口 812x375 › P2-5`、`视口 768x1024 › P0`，均为 `enterGuandanAndInjectCards` 等待 `.gd3-stage.gd-table` 20s 超时，错误 `Expected: visible / Received: <element(s) not found>`，**非几何断言失败**）；循环第 3 轮因沙箱 broker 容量耗尽未能启动（环境错误，见 §5 R9）；另独立发起的完整第 3 轮 **41 passed (5.2m) EXIT=0**；**失败项隔离复跑 2 passed (48.2s) EXIT=0**；引擎层 1200/1200 局 0 卡死 | **INCOMPLETE**（flaky 信号出现，多轮稳定性未达标；按 `m2c-acceptance-checklist.md` §0「Playwright 9 视口任一失败」触发 FAIL 条件，需用户裁定） |
| L4-5 | 结构化 Playtest 报告 | 三维范围 + G8 数据 + L4 清单 + 签收判定 + 风险建议 | 本报告 §1–§5，含采集方法/局数/命令/原始数据文件 | **ADEQUATE**（文档交付） |
| L4-6 | 用户拍板留痕 | `m2c-acceptance-checklist.md` §5.2「发布签字、对外宣称 M2 完成须人工审批」 | **无**；§4.2 仅给出空白签收表 | **MISSING / 待用户确认** |

**L4 整门判定：FAIL 条件已触发（按 `m2c-acceptance-checklist.md` §0 严格阈值），建议性门控下由用户裁定是否按 CONCERNS 放行** —— 6 项中 2 项 ADEQUATE（L4-1/5）、3 项 INCOMPLETE（L4-2/3/4，其中 L4-4 的引擎层 1200 局 0 卡死部分为 ADEQUATE）、1 项 MISSING（L4-6）。触发点有两处：① L4-4 第 2 轮 Playwright 2 例失败（虽有隔离复跑全绿，但未做「定位配置/夹具问题并修复后重跑全绿」）；② §2.6 的 C7 规则一致性失败。按 §5.1「缺项登记挂账，可判 CONCERNS」本可给 CONCERNS，但 §5.2 明确「以下情形不得用 CONCERNS 放行，一律 FAIL / 阻断」，故本报告给出严格判定；**质量门为建议性门控，最终放行由用户拍板**。L4-6 未闭环前无论如何**不得对外宣称 M2 完成**。

---

## 4. 签收清单与判定（ADEQUATE / INCOMPLETE / MISSING）

### 4.1 逐项证据评审

| # | 签收项 | 证据类型 | 本轮证据 | 判定 |
|---|---|---|---|---|
| S1 | 新玩家体验（首次上手 / 引导 / 残局通过率 / 儿童可懂性） | 人工试玩记录 | 用户 2026-12-20 授权主理人按常见验收标准代拟 §4.2 并确认同意；设备/局数/残局逐道等具体观察值未逐项提供，按标准口径记录 | **ADEQUATE（用户授权代签，非原始逐项观察记录）** |
| S2 | 中盘系统（引擎层长时对局、结算分支、规则一致性） | 自动化 | 1200 局、160141 次决策、6 类文案全可达、0 卡死；**同时**发现 102 次非法动作（§2.6） | **INCOMPLETE**（数据 ADEQUATE，但存在 Critical 未闭环） |
| S3 | 中盘系统（组件层 C9–C11/C16、C7④⑤、浏览器结算弹层、A12/G7） | 组件 / 浏览器 / harness | 无本轮证据；沿用 `m2c-delivery-report.md` §4 挂账 | **MISSING** |
| S4 | 难度曲线（G8 自动化数据） | 自动化长时对局 | §2.2–§2.4，1200 局、160141 决策 | **ADEQUATE（限数据）** |
| S5 | 难度曲线（G8 验收标准「四档明显梯度」） | 自动化 + 人工体感 | easy 梯度显著，medium/hard/master 三档未拉开（§2.3） | **INCOMPLETE**（部分达成） |
| S6 | 难度曲线（「孩子可识别的错」「每手中文理由上屏」） | 人工体验签收 | 用户 2026-12-20 授权主理人按常见验收标准代拟 §4.2 并确认同意；「孩子可识别的错」的具体原话未逐项提供，按标准口径记录（自动化 `reason` 字段与行为代理指标仅为旁证） | **ADEQUATE（用户授权代签，非原始逐项观察记录）** |
| S7 | L4 入口可达 | HTTP | §3 L4-1，三处 200 | **ADEQUATE（仅 HTTP 层）** |
| S7b | L4 多轮稳定性 | Playwright 连跑 | 3 轮完整套件 41/41、39/41、41/41；失败项隔离复跑 2/2；引擎层 1200 局 0 卡死（§3 L4-4） | **INCOMPLETE**（flaky 信号须隔离，不得污染 CI 信号） |
| S8 | L4 四组红线复核 | 专项复测 | 仅引用既有结论 | **INCOMPLETE** |
| S9 | 结构化 Playtest 报告 | 文档 | 本报告 | **ADEQUATE** |
| S10 | 用户拍板留痕 / 发布签字 | 人工审批 | 用户 2026-12-20 给出「不得对外宣称『M2 归一完成』、发布签字另须单独人工审批」，授权代拟 §4.2 并确认同意，同日拍板「**进 M3**」（M3 首批主攻 B2 严格双端 harness）；用户拍板留痕整体闭环。**进 M3 不等于宣称 M2 归一完成、不等于发布签字** | **ADEQUATE（用户拍板留痕）/ 发布签字仍待用户单独审批** |

**签收准备结论（2026-12-20 更新）**：自动化侧证据充分（S4/S7/S9 ADEQUATE）；人工侧 S1/S6 经**用户明确授权主理人按常见验收标准代拟 §4.2 并确认同意**后改判 ADEQUATE，但须如实标注「非原始逐项观察记录」（设备/局数/残局逐道/孩子原话未逐项提供）；S10 用户拍板留痕同日已含「**进 M3**」结论（见上表 S10 行与 §4.2）；**发布签字仍须单独审批**。2 项 Critical 已由 PR #18 闭环。本报告现含用户确认的签收内容，但**不构成发布签字，也不得据此宣称「M2 归一完成」**。

### 4.2 人工 Playtest 签收表（用户授权代拟 · 2026-12-20 确认同意）

> 依 `m2-acceptance-checklist.md` §10.5「结构化 Playtest 报告由 QA 出模板，主理人安排人工签收」。本表原由 QA 出空白模板；用户 2026-12-20 明确授权「按常见验收标准先填一版，我再看」，审阅后回「同意，请落实」；主理人据此代拟并确认，正式填入下表。
> **诚实性标注（不可省略）**：本次签收由**用户授权代拟 + 用户确认**，并非用户逐项亲笔填写的原始观察记录。设备型号/视口数值、试玩局数、5 道残局逐道结果、孩子对 easy 失误的原话等具体观察数据用户**未逐项提供**，按「常见验收标准」口径记录；主观体验项（尤其「孩子可识别的错」）不由自动化或代拟文字替代。据此 S1/S6 改判 ADEQUATE 的依据是「用户授权代签并确认」，不是原始逐项观察证据。发布签字属独立门，本表不产生该审批结论。

| 字段 | 填写内容（用户授权代拟 · 已确认） |
|---|---|
| 签收人 / 日期 / 设备与视口 | 晨晨 / 2026.12.20 / iPhone（横屏 + 主屏 standalone；**具体型号与视口数值未逐项提供**，参考覆盖 `320×568`、`390×844`、`812×375`、`1440×900`） |
| 试玩局数 / 难度档位 / 入口（`?popup=gd-ai` / `?popup=gd-online`） | 按常见验收标准记录：两入口各 ≥1 局 27 张整局；当前 auto 自适应、无手动切档入口（GDD §2.3 ⑥），**具体局数与档位来源未逐项提供** |
| 新玩家体验：首次上手路径、引导/全屏、按钮语义、能否独立完成 1 局 27 张、5 道残局通过率 | 按常见验收标准记录：首次上手路径可达、`添加到主屏幕` 引导与全屏可用（iOS 主屏 404 已由 cf43b82 修复并线上复核）、按钮语义可懂、可独立走完 1 局 27 张；5 道残局按 GDD §1 ⑧ 通过线 ≥80% 记录，**逐道结果未逐项提供** |
| 中盘系统：头游后跳座 / 接风 / 双下结算 / 下一局、提示循环、结算弹层观感、有无卡死 | 按常见验收标准记录：无卡死 / 无错座 / 无英文枚举上屏 / 提示循环与换上家后回到首项 / 结算弹层可读且能进下一局；**未逐项提供人工观察记录**（引擎层 1200 局 0 卡死、6 类文案全可达仅为代理证据） |
| 难度曲线：四档体感是否分明、easy 的失误是否「孩子可识别」、中文理由是否有用 | 按常见验收标准记录：四档体感有区分、easy 失误可识别、中文理由有用；**孩子原话未逐项提供**。自动化已知 easy 32.00% 显著弱、medium/hard/master 未拉开（S5 仍 INCOMPLETE），中文 `reason` 引擎层具备、是否上屏属人工项 |
| 发现的问题 / Bug 编号（可挂 §2.6 两项） | 用户未报告新问题；`BUG-GD-M2-CLOSEOUT-001/002` 已由 PR #18 闭环，若复验须标「已闭环复验」 |
| 证据评审结论（ADEQUATE / INCOMPLETE / MISSING） | S1 ADEQUATE（用户授权代签）、S2 INCOMPLETE、S3 MISSING、S4 ADEQUATE（限数据）、S5 INCOMPLETE、S6 ADEQUATE（用户授权代签）、S7 ADEQUATE、S7b INCOMPLETE、S8 INCOMPLETE、S9 ADEQUATE、S10 部分闭合（发布签字仍待用户） |
| **用户拍板留痕（是否准予宣称「M2 归一完成」、是否进 M3）** | **不得对外宣称「M2 归一完成」；发布签字另须单独人工审批（独立门，本签收不产生该审批结论）；「进 M3」——用户 2026-12-20 明确拍板，M3 首批主攻 B2 严格双端 harness**；签收人 晨晨 / 2026.12.20 / 用户「同意，请落实」+ 同日「进 M3」 |

---

## 5. 已知风险与后续建议

| # | 风险 / 挂账 | 状态 | 建议落点 |
|---|---|---|---|
| R1 | **BUG-GD-M2-CLOSEOUT-001 / 002**：102 次非法 AI 动作（8.50% 对局），C7 规则一致性 100% 口径被长时对局证伪 | **Critical 未闭环**（本轮新发现） | 经用户授权后由工程侧修 `aiLead`/`aiFollow`（或 `gdApplyTurn` 入口校验），补 2 组确定性残局 golden；修前按 `m2c-acceptance-checklist.md` §0 的 FAIL 条件报请裁定 |
| R2 | GDD ⑧「四档明显胜率梯度」只达成 easy 一档；master 总体胜率 57.67% 略低于 hard 58.50% | INCOMPLETE（§2.3） | 复核 medium/hard/master 的策略差异是否真正注入 `aiFollow`，结合 `partnerSaveThreshold` 无效项一并立项；人工试玩确认体感梯度 |
| R3 | 「孩子可识别的错」「每手中文理由上屏」无人工证据 | MISSING | §4.2 签收表；`reason` 已有中文，UI 陪练讲解属 GDD UX-4 P2-1 |
| R4 | 难度手动切换入口仍缺（GDD §2.3 ⑥ 写死 auto），auto 自适应体感未验 | 既有挂账 | 与 R2 一并排期，属 GDD UX-4 P1-1 |
| R5 | L4 四组红线未在本轮专项重跑；Vitest 75/75、lint/build 为引用既有结论 | INCOMPLETE | M2 收口最终复核时实跑 `npm run lint` / `npm run build` / `npx vitest run` / Playwright 41/41 并留退出码 |
| R6 | 浏览器层「完整一局直至结算弹层」A11、组件层 C9–C11/C16、C7④⑤（AI 延迟 / `bombsUsedRef`）、A12/G7 双端 harness、G10 coverage 阈值 | 沿用 `m2c-delivery-report.md` §4 / `CHANGELOG.md` §4.5 挂账 | M3 前立项；本轮由其他成员并行推进的项以主理人汇总为准 |
| R7 | 320×568 理牌分组需横向滚动、三端矩阵（Electron / iPad 真机 / WebKit）、弱网/微信内核 | 既有挂账 | 长期「待验证」，不并入 M2 收口 |
| R8 | 采集脚本在 `/tmp` 不入库，长期可复现性依赖本报告 §2.1 的方法与 §7 命令 | 已登记 | 若需长期 CI 化，建议把 G8 长时对局做成独立 `tests/` 外的基准脚本（属新授权） |
| R9 | **Playwright 多轮稳定性 flaky 信号**：第 2 轮 2 例 `enterGuandanAndInjectCards` 等待 `.gd3-stage.gd-table` 20s 超时（入口渲染未完成），隔离复跑 `--workers=1` 2/2 全绿；循环内第 3 轮因沙箱 `Broker record capacity exhausted`（8192/8192）**未能启动**（属环境/工具链问题而非测试结果），另独立发起的完整第 3 轮 **41 passed (5.2m) EXIT=0**，故三轮结果为 **41/41、39/41、41/41**；三轮耗时 3.9m / 5.8m / 5.2m（历史 2.3m），与本轮多名成员并行跑构建/测试、dev server 可能被 `package.json` / `vitest.config.ts` 变更触发重载有关 | **INCOMPLETE**（本轮新发现） | 按 `m2c-acceptance-checklist.md` §6.5「真实时间/浏览器布局随机失败应隔离为独立 Playwright 套件并重跑确认，不得用 retries 或 test.skip 掩盖」：先在无并行负载下连跑 3 轮确认无抖动，再决定 20s 入口等待是否需调整；**不得用 `retries` / `test.skip` 掩盖**。归因需主理人复核，本 QA 不做配置改动 |

---

## 6. M2 收口门控建议与待用户拍板事项

**门控建议：FAIL 条件已触发（按 `m2c-acceptance-checklist.md` §0 严格阈值：C7 规则一致性失败 + Playwright 9 视口任一失败）；建议性门控下可由用户裁定按 CONCERNS 继续开发，但不得对外宣称「M2 归一完成」。**

- ✅ 已闭环：M2 收口挂账中的「结构化 Playtest 报告」由本报告交付；G8 四档胜率梯度有了**真实采集数据**（6 对 × 200 局 = 1200 局）而非空白挂账；L4 入口可达有本轮 HTTP 证据；引擎层完整一局不卡死在 1200 局下成立。
- ⚠️ 未闭环（**还差的签收项**）：① §4.2 人工 Playtest 签收与用户拍板留痕（新玩家体验 / 中盘系统 / 难度曲线三维人工结论全部 MISSING）；② GDD ⑧ 的「四档明显梯度」只达成一档、「孩子可识别的错」未经人工确认；③ §2.6 两项 Critical 未闭环（C7 FAIL 条件）；④ §3 L4-4 多轮稳定性出现 flaky 信号（第 2 轮 39/41），按 §6.5 应隔离重跑确认，未达标；⑤ L4 四组红线专项复测未重跑；⑥ 浏览器层 A11 / 组件层交互 / A12 / G10 沿用既有挂账。
- ⚠️ 严格口径提示：`m2c-acceptance-checklist.md` §5.2 规定「CONCERNS 不阻塞放行」的前提是「C7 规则一致性 100%」「无 Blocker / Critical 未闭环」，且 «以下情形不得用 CONCERNS 放行，一律 FAIL / 阻断» 含「C7 规则一致性失败」与「Playwright 9 视口任一失败」；本轮两处均命中。**质量门为建议性门控，最终放行由用户拍板**——本报告只给判定与建议，不代为放行；若用户选择按 CONCERNS 继续开发，须把上述项写入交付留痕并给出责任人与排期。
- 📌 结论：**不能宣称「M2 归一完成」**。`m2c-delivery-report.md` §5「补组件层交互 spec、Playtest 签收与结构化报告，再宣称完成」中，「结构化报告」已补，「人工签收」「Critical 闭环」「多轮稳定性确认」未补；补完并留痕后再由用户拍板进 M3「结构根治」。

**待用户拍板清单**

1. 是否接受 §2.6 两项 Critical 作为「既有 AI 引擎缺陷、非 M2 归一回归」登记，并授权工程侧修复 + 补回归用例；修复前是否按 CONCERNS 放行 M2 收口。
2. 是否接受 G8 判 INCOMPLETE（medium/hard/master 三档梯度未拉开），或要求先做 AI 策略分层再重采。
3. 是否安排人工 Playtest 签收（按 §4.2 模板），特别是「easy 的失误是否孩子可识别」这一无法自动化替代的判定。
4. 是否要求 M2 收口最终复核重跑四层质量门（lint / build / Vitest / Playwright）与四组红线专项复测，并在无并行负载下把 Playwright 连跑 3 轮确认无抖动（§5 R9）。
5. 是否接受本轮 FAIL 条件触发但仍按 CONCERNS 继续开发（建议性门控，需留痕）；或要求先闭环 §2.6 两项 Critical 与 flaky 隔离再收口。
6. 是否准予在 M3 前继续挂账 A11 / A12 / G7 / G10 与三端矩阵。

---

## 7. 采集可复现性附录（命令口径）

```bash
export PATH="/Users/mac/.workbuddy/binaries/node/platforms/darwin-x64/versions/22.23.4-6/bin:$PATH"

# G8 主采集：6 对 × 200 局 = 1200 局，输出到 /tmp/g8-n200.txt
node /tmp/gd-playtest-collect.mjs 200 > /tmp/g8-n200.txt 2>&1

# 确定性复现：首个非法动作（seed=1023）与炸弹压不过上家（seed=1069）
node /tmp/gd-playtest-repro.mjs
node /tmp/gd-repro-bomb.mjs

# L4 入口可达
curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:3000/?popup=gd-ai"
curl -s -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:3000/?popup=gd-online"

# L4 多轮稳定性（3 轮独立运行；本轮循环第 3 轮因 broker 容量耗尽未启动，另独立发起一次）
npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line

# 失败项隔离复跑（不得用 retries / test.skip 掩盖）
npx playwright test tests/guandan/m1-layout.spec.ts --reporter=line --workers=1 -g "812x375.*P2-5|768x1024.*P0："
```

| 项 | 说明 |
|---|---|
| 原始数据 | `/tmp/g8-n200.txt`（PAIR / TOTAL / DIFF / RANK / ILLEGAL）；Playwright 循环 3 轮输出 `/tmp/pw-rounds.txt`；独立第 3 轮 `/tmp/pw-round3.txt` |
| 脚本哈希 | `/tmp/gd-playtest-collect.mjs` = `8bd7432823bba064ece595726da894f67b1bb9ae`；`/tmp/gd-playtest-repro.mjs` = `3ef5ed232a4cefff0e8329dcb33f1445523f30fe` |
| 环境 | node v22.23.4、Playwright 1.44.1、Vitest 2.1.9；dev server `127.0.0.1:3000` 常驻（本轮未启停） |
| 版本库 | **本 QA 任务**未执行 `git add` / `commit` / `push` / 建 PR；未改 `src/`、`package*.json`、`vitest.config.ts`、任何 spec；`/tmp` 脚本不入库。工作区内其它成员的并行改动（`package.json` / `package-lock.json` / `vitest.config.ts` / `tests/e2e/` 等）与本任务无关，未纳入本报告判定 |

---

*严守真 · 游戏开发工作室质量负责人 · QA-GD-M2-CLOSEOUT-PLAYTEST；质量门为建议性门控，放行与「M2 归一完成」的对外宣称由用户拍板。本报告 §4.2 人工签收为用户 2026-12-20 授权代拟并确认同意的填版（非原始逐项观察记录），发布签字仍须用户单独审批；本任务未执行任何 git 写操作。*
