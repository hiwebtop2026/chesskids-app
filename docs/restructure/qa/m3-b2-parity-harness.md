# M3 B2 严格双端 UI 状态快照 diff harness 验收报告

- 任务：`ENG-GD-M3-B2-HARNESS`（A12 / G7 的 L3 证据闭环）
- 基线：`fd5ba04`，`main` 与 `origin/main` 一致
- 结论：**L3 PASS**。原 `[INCOMPLETE]` skip 用例已替换为真实可跑用例，9 个用例全部 passed，skipped=0。
- 边界：本轮只补测试钩子 / 测试开关 / harness / 报告；未改 `src/engine/guandan/*` 算法，未改工作流 / vitest 配置 / 依赖，未做 git 写操作，未改产品默认行为。

## 1. 改动清单

| 文件 | 改动 | 说明 |
|---|---|---|
| `src/modules/GuandanGame.tsx` | 新增 DEV 门控测试钩子 `window.__GD_TEST_HOOKS__.local`；`?test=1` 时启用确定性 LCG 牌堆、首手固定座位 0、大师难度且忽略学习档案权重；`doPlay` 增加仅钩子使用的 `cardsOverride`；导出 `state` 与按座位 0 投影的 `uiState` | 普通 UI 路径行为不变；`onClick` 改为 `() => doPlay()` 避免事件对象被误当 override |
| `src/modules/GuandanOnlineGame.tsx` | 新增 DEV 门控测试钩子 `window.__GD_TEST_HOOKS__.online`；导出服务端下发的遮罩态 `state/uiState`、`mySeat`、`transport`、`roomCode`、`status`、`role`；`act()` 复用既有 `doPlay/doPass` | 服务端通道行为不变；联机端仍只持有服务端按座位遮罩后的状态 |
| `server/guandan.js` | 新增 `GD_TEST_SEED` / `GD_TEST_FIRST_SEAT` 开关：测试实例用与客户端同式 LCG 发牌、固定首手、固定 4 家名单；默认仍为 `crypto.randomInt` + `Math.random` | 开关显式设置才生效；`nextRound` 同样使用测试 RNG |
| `server/index.js` | 仅在 `GD_TEST_SEED` 存在时打印一行测试模式提示 | 不改默认启动行为 |
| `tests/e2e/m2c-parity-harness.spec.ts` | 替换 `[INCOMPLETE]` skip 为真实 L3 用例；`test.describe` 内自拉起/清理 `127.0.0.1:3001` ws 实例；双端执行 3 回合相同动作；全字段 diff + DOM 快照比对 | 未使用 `test.skip`、未配置 retries、未降低断言强度；仅把该用例超时设为 120s（容纳真实 AI 托管等待） |
| `docs/restructure/qa/m3-b2-parity-harness.md` | 本报告 | 新增文件 |

## 2. 钩子安全性

1. **编译期门控**：两个模块均使用 `const GD_TEST_HOOK_ENABLED = import.meta.env.DEV`，生产构建中 Vite 将 `import.meta.env.DEV` 替换为 `false`，钩子安装 effect 立即返回。
2. **无无条件全局暴露**：只有安装 effect 运行时才写 `window.__GD_TEST_HOOKS__`，卸载时删除对应子键；不存在模块顶层无条件挂载。
3. **生产构建核验**：`npm run build` 后对 `dist/assets` 执行
   `grep -R "__GD_TEST_HOOKS__\|gdTestLcg\|GD_TEST_HOOK_ENABLED" -n dist/assets`，输出为空。
4. **`?test=1` 的作用范围**：在 DEV 下启用确定性牌堆 / 首手 / 大师难度；它不是生产后门。`?test=1` 单独出现而 DEV=false 时不会安装钩子。
5. **服务端默认不变**：未设置 `GD_TEST_SEED` 时，`gdNewGame` 的第 6 参仍为 `() => crypto.randomInt(0, 2**30) / 2**30`，首手仍是 `Math.floor(Math.random()*4)`，AI 名字仍由原逻辑生成。

## 3. L3 用例实现要点

- 测试实例：`node server/index.js`，`PORT=3001 HOST=127.0.0.1 GD_TEST_SEED=66 GD_TEST_FIRST_SEAT=0`；`beforeAll` 探活 `/healthz`，端口占用直接失败，`afterAll` SIGTERM 清理并确认退出。
- 两客户端：
  - 单机：`/?popup=gd-ai&test=1&seed=66&ai=master`
  - 联机：`/?popup=gd-online&test=1`，UI 点击「3 个」「大师」「创建房间」「开始对局」，断言 `transport === 'server'` 且房间码匹配 6 位格式。
- 动作序列：从单机快照确定性推导 3 个 seat0 动作（单张 / 多张 / pass），通过钩子调用组件既有 `doPlay/doPass` 入口，同 ID 序列发给联机端；每回合等待双端 AI 托管回到 seat0 后取样。
- 全字段 diff：复用 harness 的 `SNAPSHOT_FIELDS`（19 个字段），逐回合对两端 `uiState` 做稳定序列化 diff，并显式断言 `hands / current / lastPlay / finished` 相等。
- UI 同步：每回合比对 `.gd-hand [aria-label]` 手牌序列、`.gd-seat-count` 剩余张数、`.gd-center-play .gd-freetext` 轮次提示，且两端牌桌均可见。
- 对齐策略：联机端天然只收到 `maskStateFor` 视角；单机钩子用同一个共享函数把完整状态投影到座位 0，因此比的是「两端 UI 可见的 GDGameState 投影」，不是把单机全量手牌硬塞进联机端。

## 4. 验收命令与真实结果

| 命令 | EXIT | 结果 |
|---|---|---|
| `npm run lint` | **0** | `tsc --noEmit` 通过 |
| `npm run build` | **0** | `tsc && vite build` 通过，产物生成完毕 |
| `npx playwright test tests/e2e/m2c-parity-harness.spec.ts --reporter=line` | **0** | **9 passed, 0 failed, 0 skipped**（1 worker） |

关键输出：

```text
[L3 turn#1] action=13 fields=19 diffs=0 dom=26张
[L3 turn#2] action=74 fields=19 diffs=0 dom=25张
[L3 turn#3] action=50,65,24,11 fields=19 diffs=0 dom=21张
[L3 PASS] seed=66 transport=server room=RX92A3 turns=3 fields=19 skipped=0
9 passed (1.2m)
```

清理核验：测试后 `curl http://127.0.0.1:3001/healthz` 返回 `000`（无残留监听）；dev server `127.0.0.1:3000` 未被启停或改端口。

## 5. L3 判定与证据边界

- **L3（A12 / G7）：PASS**。真实双端（单机组件 + 联机组件）、真实 ws 服务、真实动作入口、3 回合相同动作序列、19 字段逐字段 diff = 0、DOM 同步比对通过，原 skip 用例已真实 passed。
- **L1（§1–§3）**：仍是引擎层同源轨迹等价，证明入口守卫链与 `gdApplyTurn` 轨迹一致；其「真实差异登记」仍有效，不可替代 L3。
- **L2（C6）**：由 `tests/guandan/m2c-ai-decision-equivalence.spec.ts` 覆盖，只证明同 ctx 的 `aiDecide` 结果一致；本轮未改动、未借用其结论充数。
- **UI 可行性（§4）**：单机 DOM 注入可行性验证，非双端比对；保留为历史证据。
- **历史无服务阻塞取证（§5 前段）**：保留为留痕，annotation 已改为 `legacy-probe`，不再作为 A12 最终判定。

## 6. 已知限制 / 残留风险

1. 只覆盖服务端权威通道（`transport === 'server'`），不覆盖 PeerJS P2P 降级路径。
2. 只跑 3 个 seat0 回合，不跑整局到 `phase === 'over'`；进贡 / 打 A / 升级分支仍由 L1 与既有单测覆盖。
3. 单机端在 `?test=1` 下强制 master 并忽略学习档案权重，是为了与服务端 master 配置逐字段对齐；该覆盖只在 DEV 测试实例生效。
4. 两段比对均为座位 0 可见投影；对手手牌在联机端本来就不下发，未做「绕过遮罩比对全量手牌」。
5. 测试要求 3001 端口空闲；若有常驻 ws 服务，测试会明确失败而不复用/误杀。
6. 工作区存在其它成员并行改动：本任务开始时 `docs/restructure/qa/m2-closeout-release-checklist.md` 已被修改；测试运行期间出现未跟踪文件 `tests/e2e/m3-standalone-exit.spec.ts`。两者均非本任务产物，未触碰、未纳入本报告结论。
7. 未执行任何 `git add / commit / push / PR / deploy`；本轮全部改动保留在工作区供复核。
