# GitHub 掼蛋开源方案与 AI 对局能力调研报告

> 调研日期：2026-12-22 / 23；执行：eng-m3-b2（只读）。
> 来源：`gh api search/repositories`、`gh api repos/.../contents|readme|git/trees`、WebSearch / WebFetch（arXiv）。
> 本仓库 AI 实际入口为 `src/engine/guandanAI.ts`（不在 `src/engine/guandan/` 目录内），下文改造位置按真实路径写。
> 性质：技术调研与下一批候选规格；**未修改任何 `src/` 代码，不改变门控 CONCERNS / NO-GO**。

---

## 1. 仓库清单（均经 `gh api` 核实存在）

| 仓库（URL） | Star / 最近推送 | 技术栈 | AI 方法 | 完整规则引擎 | 许可证 | README 与代码可信度 |
|---|---|---|---|---|---|---|
| [Calix-L/DanKS](https://github.com/Calix-L/DanKS) | 852 / 2026-12-15 | Python 3.11+, PyTorch, NumPy, C++ 扩展, Go 服务 | 结构化残手召回 + PPO 自博弈；V3Pro 资产保护 / 等价规则 / 有界残局搜索；[arXiv:2612.18124](https://arxiv.org/abs/2612.18124) | 是（`guandan` 规则引擎 + KSPlay 服务 V1/V2） | Apache-2.0（KSCB 数据集 CC BY-NC 4.0） | **高**：README 链接的 `versions/v3pro/...`、`versions/v3/...` 均存在；**不含训练权重** |
| [submit-paper/Danzero_plus](https://github.com/submit-paper/Danzero_plus) | 73 / 2024-01-18 | Python 3.6–3.8, TF1.15/PyTorch, ZMQ, Docker | DMC + PPO（DanZero+ 论文配套），567 维手工状态特征 | 是 | 无 LICENSE | **中**：README 极简，但 `actor_n/actor.py`、`learner_n/agents/dqn/guandan_agent.py`、`actor_torch/q_network.ckpt`（5.37MB）实存 |
| [AltmanD/guandan_mcc](https://github.com/AltmanD/guandan_mcc) | 108 / 2022-11-17 | Python 3.8, TF1.15, ZMQ | DanZero 原始分布式 DMC 自博弈 | 是 | Apache-2.0 | **中**：结构一致；老 TF1 栈 |
| [dashidhy/DanLM](https://github.com/dashidhy/DanLM) | 43 / 2026-12-14 | Python 3.12, PyTorch, ONNX | TinyLM/因果 Transformer + 自博弈 RL + NTP，零领域特征 | 是（含 16 个首届大赛基线 bot） | NOASSERTION | **中**：`ckpts/DanLM_v1/dansformer_v1_best_eval.pt`（47.4MB）实存；README 自述「~100% vibe coding，可能含严重 bug」 |
| [lrx0716/FableDan](https://github.com/lrx0716/FableDan) | 17 / 2026-06-16 | Python, PyTorch/NumPy | DanLM 变体训练框架（Botzone） | 是（`fabledan/engine.py`, `combos.py`） | NOASSERTION | **中高**：训练/推理/评测脚本齐备，无现成强权重 |
| [XiyaoWang0519/Borel](https://github.com/XiyaoWang0519/Borel) | 2 / 2026-12-22 | C++20 规则引擎 + Python/PyTorch + 浏览器桌 | 纯自博弈 PPO + History Transformer；辅助头预测下一动作/未知牌归属/局终；有可下载权重 | 是（`cpp/`, `oracle/`, `train/`, `eval/`, `play/`） | MIT | **高**：README 给出 `u33728.slim.pt` 下载与启动命令；Sketch 6.9M 参数 |
| [LSTM-Kirigaya/NUAA-guandan](https://github.com/LSTM-Kirigaya/NUAA-guandan) | 46 / 2022-03-04 | Python, PyTorch, 多进程 | 模仿学习（coach 初始化）+ DQN/RL + race 评估 | 是 | MIT | **中**：README 承认 `agent1` 未完成、仅支持 Windows |
| [746505972/guandan](https://github.com/746505972/guandan) | 64 / 2026-08-02 | Python, FastAPI, Vue, Streamlit | A2C Actor/Critic + 合法性 mask | 是（`rule.py`, `give_cards.py`） | MIT | **高**：README 含 3000 局 vs 随机 bot 胜率表 |
| [ckfhwph4pw-art/guandan-assistant](https://github.com/ckfhwph4pw-art/guandan-assistant) | 4 / 2026-09-03 | **Vite + React18 + TS + zustand**（与本仓库同栈） | 蒙特卡洛（CRN + 两阶段 + PASS 约束）+ 对手画像 + 六因子启发式 + 可选浏览器 ONNX | 是（`src/engine/*`，191 测试） | MIT | **高**：`montecarlo.ts`/`advisor.ts`/`opponentModel.ts`/`partnerPolicy.test.ts` 与 README 一一对应 |
| [mimaima699-ux/Guandan-Poker-Platform](https://github.com/mimaima699-ux/Guandan-Poker-Platform) | 5 / 2026-09-22 | **TS + React + Vite + Zustand + Node ws + Electron** | 四档无状态启发式 AI（记牌/手牌拆解/专家档 MC rollout）+ 可选 Ollama LLM 顾问 | 是（`packages/core` 全规则） | MIT | **高**：`ai/bot.ts`、`counting.ts`、`rollout.ts`、vitest 与 head-to-head sim 齐全 |
| [dengweiqh/guandan-windows](https://github.com/dengweiqh/guandan-windows) | 6 / 2026-04-26 | **React18 + TS + Vite + Zustand + Socket.IO + Electron** | 四档策略参数化 + 残局/对手建模/炸弹经济学/A 关卡特化 + Web Worker | 是 | Apache-2.0 | **高**：`src/lib/ai-master-override.ts`、`ai-strategy-master.ts`、`aiWorker.ts` 实存 |
| [Mereithhh/guandan-lab](https://github.com/Mereithhh/guandan-lab) | 18 / 2026-11-16 | TypeScript/Next.js + SQLite + Docker | 三风格确定性规则 Agent + 可选兼容 OpenAI 模型；`observe()` 严格只见公开信息 | 是（2022 竞技规则 + 32 项一致性检查） | Apache-2.0 | **高**：`docs/ARCHITECTURE.md` 明确可见信息边界与 176 项测试 |
| [Choysang/rlcard-guandan](https://github.com/Choysang/rlcard-guandan) | 6 / 2026-07-21 | Python + React/Flask GUI | 环境 + base1–8 + DanZero/DMC/DanZero+/PerfectDan/LLM agent | 是（双副/进贡/抗贡/接风/升级） | MIT | **高**：`q_network.ckpt` 与 `danzero_plus/`、`perfectdan/` 实存，适合离线评测基准 |
| [QinlinChen/guandan-ai](https://github.com/QinlinChen/guandan-ai) | 9 / 2020-01-07 | Python C/S | 启发式规则 AI（优先级/进贡/还贡/残局喂牌） | 客户端完整，服务端在另一项目 | 无 | **中**：`client/ai_client.py` 与 README 一致 |
| [Yewei-Liu/Guan-Dan](https://github.com/Yewei-Liu/Guan-Dan) | 0 / 2025-07-15 | Python 3.8, PyTorch, Hydra | 人类策略热身 + MCTS（课程作业） | 不完整 | 无 | **低**：无完整规则引擎与评测 |

> 另有 `ChinaZZH/GuanDan`（129★ Java 服务）、`shuilongzhu/ai-guandan`（25★ Go 后台）、`AltmanD/Guandan`（10★ 随机/基础 agent），AI 参考价值低，不列入深度拆解。

---

## 2. AI 能力深度拆解（4 个最值得借鉴）

### 2.1 Calix-L/DanKS —— 残手结构与资产保护（最高理论价值，V3Pro 前四模块为纯确定性代码）

- 论文 [CardKS: Residual Key-Structure Modeling for Long-Horizon Decisions](https://arxiv.org/abs/2612.18124)（2026-12-11，Kingsoft AI Product Center）核心观察：**一次动作不仅赢下当前一轮，还重组剩余手牌的可出组合**；对每个合法动作计算残手，做有界 DFS + 乐观上界剪枝求合法完整覆盖，线性结构价值评估「剩余组负担 / 保留组合资产 / 上下文控制潜力」，召回紧凑 Top-K，再由候选条件化 Actor-Critic + PPO 学习。
- 关键代码：
  - `versions/v3/DanKS/retrieval/partitioner.py`：`GROUP_PRIORITY_BASE`（天王炸 180 / 同花顺 130 / 普通炸 90 / 钢板 40 / 连对 34 / 三带二 28 / 顺子 24 / 三张 18 / 对子 10 / 单张 4）+ 炸弹张数加成，残手完整覆盖搜索。
  - `versions/v3/DanKS/retrieval/scoring.py`：`ScoreWeights` 惩罚 `bomb_spend=360`、`control_spend=620`、`teammate_overcall=520`、`break_group=30`，奖励 `pass_pressure=120`、`retake=6`；`BREAK_BASE_BY_KIND` 量化拆炸弹/同花顺/顺子代价。
  - `versions/v3pro/DanKSPro/safety.py`：**Asset Safe Gate**，`asset_cost = (消耗红桃级牌数, 破坏的自然炸弹数)`；同型同强度候选间做 Pareto 支配屏蔽，遇到「一手出完」或「对手剩 ≤2 张」直接放弃屏蔽（安全否决）。
  - `versions/v3pro/DanKSPro/rules.py`：等价出牌规则——三带二仅在同一物理三张且残手分区等价时换成更小对子；保守选择最小够用跟炸。
  - `versions/v3/DanKS/retrieval/tempo.py`、`card_memory.py`：公开张数推导 `opponent_short_pressure`（1 张=1.0、2 张=0.82、≤5=0.56、≤8=0.28，按相对座位距离加权）、`must_block`、`partner_follow_help`、`my_retake_count`；记牌从公开历史统计每家出牌/过牌/炸弹数。
  - `versions/v3/DanKS/training/team_belief.py`：队友/对手响应类别信念。
  - `versions/v3pro/USAGE.md` 明确决策链 `retrieval → asset mask → frozen V3 → equivalent-play rules → verified endgame refinement`；残局搜索 ≤16 张全桌剩牌；**明确写明「预算是节点数而非墙上时钟，本源码不是合格低延迟服务包」**，训练权重不发布。
- 为什么强于当前 `guandanAI.ts`：`evaluateHandStrength` 只看炸弹/大牌静态分，`pickSmartBeat` 只做「不拆对/不含关键牌」局部启发式，**不计算出牌后的残手可出结构、不量化拆顺/拆炸机会成本、没有公开记牌/短牌压力**。

### 2.2 ckfhwph4pw-art/guandan-assistant —— 同技术栈的记牌/配合/蒙特卡洛

- `src/engine/advisor.ts`：六因子线性权重 `control .20 / tempo .08 / risk .10 / endgame .12 / coop .30 / suppress .20`；`coop` 明确「队友领出时不压队友（-10），放过（+8）」；`suppress=clamp(6-超出点数,0,6)` 强制最小代价压制；中局用炸 -8、残局 ≤6 张用炸 +6。注释记录把权重从 tempo/endgame 腾挪给 coop 的实测原因（曾推荐「压队友致胜牌」）。
- `src/engine/montecarlo.ts`：**公共随机数 CRN**（所有候选共享 N 个补全场景，消除候选间采样噪声）、**逻辑约束采样**（PASS 推理：某家在需压牌时 PASS ⇒ 不持有能压的牌）、两阶段粗评 N1=30 → Top-6 精评、95% CI 重叠标「统计不可分」、`requestIdleCallback` 分时。
- `src/engine/opponentModel.ts`：增量画像（passRate / bombUsageRate / leadRatio / beatPlays / endgameSurge）。
- `src/engine/partnerPolicy.test.ts`：把队友配合写成行为测试（队友控场必 PASS；敌家控场用最小非炸压回），可直接照搬测试形态。
- 与本仓库同栈（React18+TS+Vite+zustand），且「合法候选由引擎枚举、绝不靠模型猜牌」原则与 C7 合法性门禁完全一致。

### 2.3 mimaima699-ux/Guandan-Poker-Platform —— 无状态对齐 + 记牌顶炸判定

- `packages/core/src/ai/counting.ts`：`countHidden(myHand, played)` 用两副牌总量反推散落牌；`bombIsTop(size, bombKey, hidden, level)` 判断我的炸是否「无人能再压」；`wouldWin(shape, hidden, level)` 判定稳赢牌权。
- `packages/core/src/ai/bot.ts`：**无状态设计，所有决策从 `GameView`（与真人可见信息一致）现场推导**，单机 / 联机托管 / 断线重连行为完全一致，契合 A12/G7 L3 双端逐字段 parity 目标。给出进贡（最大非配牌）/还贡（≤10 中最小且最孤立）策略。
- `packages/core/src/ai/rollout.ts`：`sampleOpponents` 从不现身牌池按各座剩余张数采样暗牌；`cheapBeat` 仅用最小单/对/三保证合法。
- 当前 `decideBomb` 用 `minOppCount <= mustBombThreshold` 粗阈值决定炸不炸，**不判断这张炸是不是全桌顶炸**；引入 `bombIsTop` 可避免把无人能压的核心资产浪费在中局。

### 2.4 submit-paper/Danzero_plus + Choysang/rlcard-guandan —— 特征工程与评测基准（非直接部署）

- `submit-paper/Danzero_plus/actor_n/game.py`：`observation_space=(567,)`，含下家/对家/上家剩余张数 one-hot（各 28 维）、手牌/级牌/历史动作序列（长度 20）。[DanZero 论文（arXiv:2210.17087）](https://ar5iv.org/abs/2210.17087) 报告 160 CPU + 1 GPU 训练 30 天，对 10 名人类平均胜率 60%，并证明去掉 wildcard 特征会掉分——佐证级牌/百搭信息必须显式入特征。
- `Choysang/rlcard-guandan` 把 DanZero 权重 `q_network.ckpt`、DanZero+、PerfectDan、base1–8 与重复发牌评测放在同一环境，适合**离线 A/B 评测与特征消融基准**，不塞进浏览器。

---

## 3. 面向本仓库的分层可迁移方案

### 低风险 · 可立即借鉴（纯确定性、无新状态、同步 O(候选)）

| 借鉴点 | 来源 | `src/engine/guandanAI.ts` 改造位置 | 性能 |
|---|---|---|---|
| **资产保护门**：同型同强度候选间优先少用红桃级牌、少拆自然炸弹；一手出完或对手 ≤2 张时关闭屏蔽 | DanKS `safety.py` / `scoring.py` `BREAK_BASE_BY_KIND` | 新增 `assetSafeFilter(cands, hand, level)`，挂在 `aiLead` 返回前与 `pickSmartBeat` 过滤后；`aiDecide` 出口仍用 `analyzePlay`/`canBeat` 复验 | 候选数 × 13 点数，<0.2ms/步 |
| **顶炸/稳赢牌权守卫**：只有 `bombIsTop` 为真或对手临门必须拦时才烧顶炸 | mimaima `counting.ts` | `decideBomb` 入口前增加判定；`aiFollow` 已走 `bombBeatInfo`，只改策略排序不动合法性 | O(108) |
| **显式协同惩罚与最小代价压制**：队友控场优先 PASS（除非能一手出完）；压对手取超出点数最小者 | guandan-assistant `advisor.ts` coop/suppress；QinlinChen `ending_strategy` | `aiFollow` 的 `isMyTeamLast` 分支提前返回 + `pickSmartBeat` 在 `pressure=false` 时按 `surplus` 排序；队友剩 1/2 张时 `aiLead` 喂单/对 | 常数 |

**必须补的回归测试**（因会改变 `m2c-ai-decision-equivalence.spec.ts` 中 C3/C4/C6 手写 golden，须独立门控评审，不并入 UX 批次）：
- `tests/guandan/m2-closeout-critical-regression.spec.ts` 加金残局（双王、4 炸大小、红桃级牌拆炸/保炸、队友 1 张喂牌），期望值独立硬编码并用 `analyzePlay`/`canBeat` C7 复验；
- 同步复核 `tests/guandan/m2c-ai-decision-equivalence.spec.ts` C2–C7 的 golden 口径，决定是否更新并登记门控影响；
- `npx vitest run` 全量；
- `npx playwright test tests/e2e/m2c-parity-harness.spec.ts --reporter=line`（A12/G7 L3 19 字段双端 diff 仍须 0、9 passed / 0 skipped）；
- 1200 局复采脚本/不变量（非法动作仍为 0）。

### 中风险 · 需补上下文与测试

| 借鉴点 | 来源 | 改造位置 | 风险与必须补的测试 |
|---|---|---|---|
| **公开记牌 + PASS 约束**：从 `GDGameState.roundPlays` 增量维护「已现身牌/每家过牌/炸弹暴露」 | DanKS `card_memory.py`、guandan-assistant `montecarlo.ts` | `AIDecisionContext` 增加可选 `playedHistory?`/`remainingByRank?`；由 `GuandanGame.tsx`、`GuandanOnlineGame.tsx`、`server/guandan.js` 三处一起喂入 | 三端必须喂完全相同的公开历史，否则 L3 parity 立刻分叉；补「遮罩态不得泄露手牌」单测 + L3 3 回合 diff + L2 ctx 等价 |
| **节奏/短牌压力特征**：`opponent_short_pressure`、`must_block`、`partner_follow_help` | DanKS `tempo.py` | `evaluateHandStrength`/`determineAIRole`/`decideBomb` 引入公开张数与相对座位权重 | 改变四档强度梯度，需固定种子胜率 A/B（对旧版 ≥50% 且不退化）；不得引入 `Math.random` 新分支，否则 master 确定性破功 |
| **有界 MC rollout（仅专家档）**：CRN + Top-K 预筛 + 严格节点预算 | guandan-assistant `montecarlo.ts`、mimaima `rollout.ts` | 独立 `src/engine/guandan/mcAdvisor.ts`，保持 `aiDecide` 同步默认路径；启用须 Web Worker / `requestIdleCallback` | 浏览器端同步决策不能阻塞 UI；双端必须同种子同预算同采样顺序，否则 L3 diff 非零；先离线评测再决定是否上线 |

### 高风险 · 不建议本轮引入

1. **DanKS V3/V3Pro PPO 权重与残局精确搜索**：权重未公开；`USAGE.md` 自述节点预算非 wall-clock，非低延迟服务包；残局搜索（≤16 张、128 暗牌分配）不适合浏览器同步决策。
2. **DanLM 47MB ckpt / Borel 6.9M–92.2M Transformer / FableDan 训练栈**：体积与 Python/PyTorch/C++ 服务链路远超当前浏览器同步引擎；DanLM README 自带「~100% vibe coding」免责；DanLM/FableDan 许可证 NOASSERTION，合规成本高。
3. **DanZero+ TF1.15/PyTorch 老栈直接移植**：仅作离线基准/特征参考，5.37MB ckpt 需 TF/PyTorch 运行时，不能即插即用。
4. **LLM 出牌顾问（Ollama / OpenAI-compatible）**：异步外部依赖，延迟/成本/不可确定性会破坏 L3 parity 与离线可玩性。
5. **CFR / AP-MCTS**：未发现可运行、规则与本仓库对齐的 Guandan CFR 实现；`Yewei-Liu/Guan-Dan` 的 MCTS 是无许可证课程作业，不可借鉴为生产代码。

---

## 4. 结论与批次划分

最值得作为下一批 AI 增强的 1–3 个候选：
1. **DanKS V3Pro `safety.py` 资产保护门 + `scoring.py` 拆牌代价 + `rules.py` 等价出牌**（Apache-2.0、纯确定性、无需权重）——收益/风险比最高，直接补当前 `guandanAI.ts` 最大短板。
2. **guandan-assistant 协同权重与记牌约束思想**（`advisor.ts` coop/suppress/tempo、`montecarlo.ts` CRN+PASS 推理、`partnerPolicy.test.ts` 测试形态）——同 TS 栈，把「不压队友/最小代价压制」从经验分支升级为可测试策略。
3. **mimaima `counting.ts` 的 `bombIsTop`/`wouldWin` + QinlinChen `ending_strategy` 队友 1/2 张喂牌**——极小改动即可减少中局浪费顶炸、提升送队友冲线能力。

**批次决策**：本轮先交付 UX 15 项与本报告；AI 低风险增强会改变 `m2c-ai-decision-equivalence.spec.ts` 中 C3/C4/C6 手写决策 golden，须作为独立引擎批次连同 golden 口径复核与门控评审一起推进，**不混入 UX 批次**。

只在论文/宣传里有、或仓库有码但**不可直接借鉴**：DanKS 训练权重与私有部署、Guandan CFR（无实码）、Yewei-Liu MCTS（课程作业无规则引擎/无许可）、LLM 顾问、Borel/DanLM/FableDan 大模型。DanZero/DanZero+/PerfectDan 的**离线评测与特征工程**可借鉴，模型本身只建议作为服务端评测基线，不进前端。
