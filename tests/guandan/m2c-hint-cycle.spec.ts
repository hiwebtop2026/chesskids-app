/**
 * QA-GD-M2C-IMPL：提示去重与循环（C8–C11）专项回归（Vitest / 引擎层）
 *
 * 背景：ENG-GD-M2C 删除 GuandanOnlineGame.tsx 本地 allBeats / bombCandidates 副本，
 * 两端改用 core.ts 导出版，并把循环 / 最小单张 / key 失效抽到 selection.ts 纯函数核，
 * useGdHint hook 只保留 1 个 useRef + useCallback。
 *
 * C8 口径（验收清单 §1.2 / §3.2 G3 / §4.4）：golden 一律以 core.ts:742 的 allBeats
 * 实现为准（min≤14 步长 1 + 按 id 去重），由独立手写枚举推演，**不得**以存档联机
 * 本地副本为基线。PAIR_SEQ 旧本地 8 项 → core 13 项且前缀不一致属「有解释的增强」
 * （旧副本步长 2 且无去重），不判回归、不得据此回退，本文件用专项 golden 锁定 13 项新契约。
 * bombCandidates 属被动去重（删本地 allBeats 后无调用者），此处把 ENG 的 26 条语句
 * 逐行等价证据固化为可执行断言。
 *
 * 防凑绿：所有候选序列 / 顺序 / id / kind / n / key 均硬编码或由独立推演给出，
 * 禁用 allBeats() / bombCandidates() 自身输出生成期望；不 skip、不放宽阈值。
 *
 * 运行：npx vitest run
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as core from '../../src/engine/guandan/core.ts';
import {
  allBeats, analyzePlay, bombCandidates, canBeat, cardVal, groupByR,
  type GCard, type PlayInfo,
} from '../../src/engine/guandan/core.ts';
import {
  advanceHintCycle, GD_HINT_INITIAL_CYCLE, hintBeatIds, hintCycleKey,
  nextHintSelection, smallestLeadIds, smallestLegalHintIds,
  type GdHintCycleState,
} from '../../src/engine/guandan/selection.ts';

const LEVEL = 2;
const c = (id: number, s: string, r: number, k?: number): GCard => ({ id, s, r, ...(k === undefined ? {} : { k }) });
const pair = (a: number, b: number, r: number): GCard[] => [c(a,'S',r), c(b,'H',r)];
const idList = (cs: GCard[][]): number[][] => cs.map((b) => b.map((x) => x.id));
const comboKey = (ids: number[]): string => [...ids].sort((a, b) => a - b).join(',');

afterEach(() => vi.restoreAllMocks());

/** 存档 GuandanOnlineGame.tsx 本地 bombCandidates 的 26 条语句逐字等价实现（仅差 export） */
function archiveLocalBombCandidates(hand: GCard[], level: number): { cards: GCard[]; kind: number; n: number; key: number }[] {
  const groups = groupByR(hand);
  const kings = hand.filter((c) => c.k !== undefined);
  const out: { cards: GCard[]; kind: number; n: number; key: number }[] = [];
  for (const g of groups.values()) {
    if (g.some((c) => c.k !== undefined)) continue;
    if (g.length >= 4) out.push({ cards: g.slice(0, 4), kind: 0, n: g.length, key: cardVal(g[0], level) });
  }
  for (const s of ['S', 'H', 'C', 'D']) {
    const sc = hand.filter((c) => c.s === s && c.k === undefined);
    const ranks = [...new Set(sc.map((c) => c.r))].filter((r) => r >= 3 && r <= 14).sort((a, b) => b - a);
    for (let i = 0; i + 4 < ranks.length; i++) {
      let len = 1;
      while (i + len < ranks.length && ranks[i + len] === ranks[i] - len) len++;
      if (len >= 5) {
        const want = ranks.slice(i, i + 5);
        const cards = want.map((r) => sc.find((x) => x.r === r)!);
        out.push({ cards, kind: 1, n: 5, key: want[0] });
        i += 4;
      }
    }
  }
  if (kings.length === 4) out.push({ cards: kings, kind: 2, n: 4, key: 0 });
  out.sort((a, b) => (a.kind !== b.kind ? a.kind - b.kind : (a.kind === 0 ? (a.n !== b.n ? a.n - b.n : a.key - b.key) : (a.kind === 1 ? a.key - b.key : 0))));
  return out;
}

// ================================================================
// 1. core.allBeats 一致性（C8①）— ≥6 组独立手写 golden
// ================================================================
interface GoldenCase { name: string; hand: GCard[]; prev: PlayInfo; golden: number[][] }
const BEAT_GOLDENS: GoldenCase[] = [
  {
    name: 'SINGLE：同型升序，key 相等者不入选',
    hand: [c(1,'S',9), c(2,'H',10), c(3,'C',12), c(4,'J',0,0)],
    prev: { type: 'SINGLE', key: 9, size: 1, cards: [] },
    golden: [[2],[3],[4]],
  },
  {
    name: 'PAIR：同型升序 + 4 炸兜底',
    hand: [...pair(10,11,8), ...pair(12,13,9), ...pair(14,15,10), c(20,'S',7),c(21,'H',7),c(22,'C',7),c(23,'D',7)],
    prev: { type: 'PAIR', key: 9, size: 2, cards: [] },
    golden: [[14,15],[20,21,22,23]],
  },
  {
    name: 'TRIPLE：同型升序',
    hand: [c(30,'S',4),c(31,'H',4),c(32,'C',4), c(33,'S',6),c(34,'H',6),c(35,'C',6), c(36,'S',9),c(37,'H',9),c(38,'C',9)],
    prev: { type: 'TRIPLE', key: 5, size: 3, cards: [] },
    golden: [[33,34,35],[36,37,38]],
  },
  {
    name: 'SINGLE + 4 炸/5 炸：同型升序后追加炸弹（按 n 再 key 升序）',
    hand: [c(40,'S',6),c(41,'H',6),c(42,'C',6),c(43,'D',6), c(44,'S',8),c(45,'H',8),c(46,'C',8),c(47,'D',8),c(48,'S',8), c(49,'C',9)],
    prev: { type: 'SINGLE', key: 3, size: 1, cards: [] },
    // 5 炸须返回完整 5 张（[44..48]）；旧 golden [44..47] 是 4 张截断的非法结果，已按 A-01/A-02 更正
    golden: [[40],[44],[49],[40,41,42,43],[44,45,46,47,48]],
  },
  {
    name: 'STRAIGHT：min≤14 步长 1 + 按 id 去重，3 组递增顺子',
    hand: [3,4,5,6,7,8,9,10].map((r,i) => c(60+i, ['S','H','C','D'][i%4], r)),
    prev: { type: 'STRAIGHT', key: 7, size: 5, cards: [] },
    golden: [[61,62,63,64,65],[62,63,64,65,66],[63,64,65,66,67]],
  },
  {
    name: 'BOMB 上家：4 炸→5 炸→同花顺→王炸 顺序',
    hand: [
      c(85,'S',9),c(86,'C',9),c(87,'D',9),c(88,'S',9),
      c(80,'S',8),c(81,'C',8),c(82,'D',8),c(83,'S',8),c(84,'C',8),
      c(93,'H',3),c(94,'H',4),c(95,'H',5),c(96,'H',6),c(97,'H',7),
      c(89,'J',0,0),c(90,'J',0,0),c(91,'J',0,1),c(92,'J',0,1),
    ],
    prev: { type: 'BOMB', key: 6, size: 4, cards: [] },
    // 5 炸须返回完整 5 张（[80..84]）；旧 golden [80..83] 是 4 张截断的非法结果，已按 A-01/A-02 更正
    golden: [[85,86,87,88],[80,81,82,83,84],[97,96,95,94,93],[89,90,91,92]],
  },
];

describe('C8① core.allBeats 一致性（golden 以 core.ts:742 为准）', () => {
  it('6 组小手牌：数量 + 顺序 + 每组 id 与独立手写 golden 一致，且每个候选 canBeat 为真', () => {
    expect(BEAT_GOLDENS.length).toBeGreaterThanOrEqual(6);
    for (const cs of BEAT_GOLDENS) {
      const actual = allBeats(cs.hand, cs.prev, LEVEL);
      expect(idList(actual), cs.name).toEqual(cs.golden);
      expect(hintBeatIds(cs.hand, cs.prev, LEVEL), cs.name).toEqual(cs.golden);
      for (const cand of actual) {
        const info = analyzePlay(cand, LEVEL);
        expect(info, cs.name).not.toBeNull();
        expect(canBeat(cs.prev, info!), cs.name).toBe(true);
        expect(new Set(cand.map((x) => x.id)).size, cs.name).toBe(cand.length);
        expect(cand.every((x) => cs.hand.some((h) => h.id === x.id)), cs.name).toBe(true);
      }
    }
  });
});

// ================================================================
// 2. PAIR_SEQ 专项 golden（C8②）— 锁定 core 版 13 项新契约
// ================================================================
/** 12 个连续点数的对子（3..14），其中 6/9/12 分别补成 4/5/6 张以生成 4炸/5炸/6炸，另加 4 张王 */
const PAIR_SEQ_HAND: GCard[] = [
  c(100,'S',3),c(101,'H',3), c(102,'C',4),c(103,'D',4), c(104,'S',5),c(105,'H',5),
  c(106,'C',6),c(107,'D',6),c(108,'C',6),c(109,'D',6),
  c(110,'S',7),c(111,'H',7), c(112,'C',8),c(113,'D',8),
  c(114,'S',9),c(115,'H',9),c(116,'S',9),c(117,'H',9),c(118,'C',9),
  c(119,'C',10),c(120,'D',10), c(121,'S',11),c(122,'H',11),
  c(123,'C',12),c(124,'D',12),c(125,'C',12),c(126,'D',12),c(127,'C',12),c(128,'D',12),
  c(129,'S',13),c(130,'H',13), c(131,'C',14),c(132,'D',14),
  c(133,'J',0,0),c(134,'J',0,0),c(135,'J',0,1),c(136,'J',0,1),
];
const PAIR_SEQ_PREV: PlayInfo = { type: 'PAIR_SEQ', key: 5, size: 6, cards: [] };

/** core 口径（min=6..14 步长 1 + 按 id 去重）独立手写推演的 9 组连对 + 4 组炸弹/王炸 = 13 项 */
const PAIR_SEQ_GOLDEN_13: number[][] = [
  [102,103,104,105,106,107],
  [104,105,106,107,110,111],
  [106,107,110,111,112,113],
  [110,111,112,113,114,115],
  [112,113,114,115,119,120],
  [114,115,119,120,121,122],
  [119,120,121,122,123,124],
  [121,122,123,124,129,130],
  [123,124,129,130,131,132],
  // 5 炸/6 炸须返回完整牌组（[114..118] / [123..128]）；旧 golden 截断为 4 张属非法结果，已按 A-01/A-02 更正
  [106,107,108,109],
  [114,115,116,117,118],
  [123,124,125,126,127,128],
  [133,134,135,136],
];
/** 存档联机本地副本口径（min=prev.key+2 步长 2、无去重）独立手写推演的 8 项，仅作有解释增强登记 */
const OLD_LOCAL_8: number[][] = [
  [104,105,106,107,110,111],
  [110,111,112,113,114,115],
  [114,115,119,120,121,122],
  [121,122,123,124,129,130],
  [106,107,108,109],
  [114,115,116,117],
  [123,124,125,126],
  [133,134,135,136],
];

describe('C8② PAIR_SEQ 专项 golden（有解释的增强登记）', () => {
  it('锁定 core 版 13 项：数量 + 顺序 + id 序列 + 无重复组合 + canBeat 全真', () => {
    expect(new Set(PAIR_SEQ_HAND.map((x) => x.id)).size).toBe(PAIR_SEQ_HAND.length);
    const actual = allBeats(PAIR_SEQ_HAND, PAIR_SEQ_PREV, LEVEL);
    expect(PAIR_SEQ_GOLDEN_13).toHaveLength(13);
    expect(idList(actual)).toEqual(PAIR_SEQ_GOLDEN_13);
    expect(hintBeatIds(PAIR_SEQ_HAND, PAIR_SEQ_PREV, LEVEL)).toEqual(PAIR_SEQ_GOLDEN_13);
    expect(new Set(PAIR_SEQ_GOLDEN_13.map(comboKey)).size).toBe(13); // 无重复 id 组合
    for (const cand of actual) {
      const info = analyzePlay(cand, LEVEL);
      expect(info).not.toBeNull();
      expect(canBeat(PAIR_SEQ_PREV, info!)).toBe(true);
    }
    // 前 9 项同型连对升序，后 4 项为炸弹/王炸
    expect(actual.slice(0, 9).map((x) => analyzePlay(x, LEVEL)!.type)).toEqual(Array(9).fill('PAIR_SEQ'));
    expect(actual.slice(0, 9).map((x) => analyzePlay(x, LEVEL)!.key)).toEqual([6,7,8,9,10,11,12,13,14]);
    expect(actual.slice(9).map((x) => analyzePlay(x, LEVEL)!.type)).toEqual(['BOMB','BOMB','BOMB','ROCKET']);
  });

  it('登记旧副本 8 项 → core 13 项、前缀不一致：属有解释增强（步长 2 且无去重），不判回归', () => {
    expect(OLD_LOCAL_8).toHaveLength(8);
    expect(OLD_LOCAL_8[0]).not.toEqual(PAIR_SEQ_GOLDEN_13[0]); // 前缀不一致
    const coreKeys = new Set(PAIR_SEQ_GOLDEN_13.map(comboKey));
    const oldKeys = new Set(OLD_LOCAL_8.map(comboKey));
    expect(oldKeys.size).toBe(8);
    // A-01/A-02：旧副本 5 炸/6 炸的 4 张截断属非法结果；core 版已更正为完整 5/6 张牌组（超集），
    // 故对这两项验证「被 core 完整牌组覆盖」，其余 6 项仍要求精确相等
    for (const k of oldKeys) {
      if (k === '114,115,116,117' || k === '123,124,125,126') {
        expect(PAIR_SEQ_GOLDEN_13.some((g) => comboKey(g).startsWith(k + ',')), `截断候选 ${k} 应被 core 完整牌组覆盖`).toBe(true);
      } else {
        expect(coreKeys.has(k), `旧副本候选 ${k} 应被 core 版覆盖`).toBe(true);
      }
    }
    expect(PAIR_SEQ_GOLDEN_13.length - OLD_LOCAL_8.length).toBe(5); // core 多出的 5 项增强
    // 旧副本步长 2 取到的 4 组连对正是 core 步长 1 的奇数位（第 2/4/6/8 项），非新契约基线
    expect(OLD_LOCAL_8.slice(0, 4)).toEqual([
      PAIR_SEQ_GOLDEN_13[1], PAIR_SEQ_GOLDEN_13[3], PAIR_SEQ_GOLDEN_13[5], PAIR_SEQ_GOLDEN_13[7],
    ]);
    expect(OLD_LOCAL_8[4]).toEqual(PAIR_SEQ_GOLDEN_13[9]); // 4 炸一致
    expect(OLD_LOCAL_8[7]).toEqual(PAIR_SEQ_GOLDEN_13[12]); // 王炸一致
    expect(PAIR_SEQ_GOLDEN_13[10]).toEqual([114,115,116,117,118]); // 5 炸完整
    expect(PAIR_SEQ_GOLDEN_13[11]).toEqual([123,124,125,126,127,128]); // 6 炸完整
  });
});

// ================================================================
// 3. core.bombCandidates 等价（被动去重闭环）
// ================================================================
const BOMB_HAND: GCard[] = [
  c(200,'H',8),c(201,'C',8),c(202,'D',8),c(203,'H',8),
  c(204,'H',10),c(205,'C',10),c(206,'D',10),c(207,'H',10),c(208,'C',10),
  c(215,'S',3),c(216,'S',4),c(217,'S',5),c(218,'S',6),c(219,'S',7),
  c(220,'J',0,0),c(221,'J',0,0),c(222,'J',0,1),c(223,'J',0,1),
];
const BOMB_GOLDEN = [
  { ids: [200,201,202,203], kind: 0, n: 4, key: 8 },
  { ids: [204,205,206,207], kind: 0, n: 5, key: 10 },
  { ids: [219,218,217,216,215], kind: 1, n: 5, key: 7 },
  { ids: [220,221,222,223], kind: 2, n: 4, key: 0 },
];
const compact = (arr: { cards: GCard[]; kind: number; n: number; key: number }[]) =>
  arr.map((b) => ({ ids: b.cards.map((x) => x.id), kind: b.kind, n: b.n, key: b.key }));

describe('core.bombCandidates 等价（被动去重闭环）', () => {
  it('与存档联机本地版（26 条语句逐字等价实现）比对 cards.id / kind / n / key 全字段与升序', () => {
    const coreOut = bombCandidates(BOMB_HAND, LEVEL);
    const localOut = archiveLocalBombCandidates(BOMB_HAND, LEVEL);
    expect(compact(coreOut)).toEqual(BOMB_GOLDEN);
    expect(compact(localOut)).toEqual(BOMB_GOLDEN);
    expect(compact(coreOut)).toEqual(compact(localOut));
    // 升序口径：4炸 → 5炸 → 同花顺 → 王炸
    expect(coreOut.map((b) => b.kind)).toEqual([0, 0, 1, 2]);
    expect(coreOut.slice(0, 2).map((b) => b.n)).toEqual([4, 5]);
    expect(coreOut[1].key).toBeGreaterThan(coreOut[0].key);
    expect(coreOut[2].n).toBe(5);
    expect(coreOut[3].kind).toBe(2);
    expect(new Set(coreOut.map((b) => comboKey(b.cards.map((x) => x.id)))).size).toBe(4);
  });
});

// ================================================================
// 4. 循环序列（C9）
// ================================================================
describe('C9 连续点击循环切换', () => {
  it('advanceHintCycle 按 (idx+1)%beats.length 推进、第 len 次回首项；空候选不改选中', () => {
    expect(GD_HINT_INITIAL_CYCLE).toEqual({ key: '', idx: -1, beats: [] });
    const beats = [[1],[2],[3]];
    let state: GdHintCycleState = { ...GD_HINT_INITIAL_CYCLE };
    const got: number[][] = [];
    const idxs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const r = advanceHintCycle(state, 'k:1', beats);
      state = r.state;
      got.push(r.selection!);
      idxs.push(state.idx);
    }
    expect(got).toEqual([[1],[2],[3],[1],[2]]);
    expect(idxs).toEqual([0,1,2,0,1]);
    expect(state.key).toBe('k:1');
    expect(state.beats).toEqual(beats);
    // key 变化时从 -1 起算，第一次给 beats[0]
    const reset = advanceHintCycle(state, 'k:2', beats);
    expect(reset.state.idx).toBe(0);
    expect(reset.selection).toEqual([1]);

    // 空候选不改选中：返回 null，idx / beats 不被污染
    const emptyState: GdHintCycleState = { key: 'k', idx: -1, beats: [] };
    const emptyAdv = advanceHintCycle(emptyState, 'k', []);
    expect(emptyAdv.selection).toBeNull();
    expect(emptyAdv.state).toEqual({ key: 'k', idx: -1, beats: [] });
    const noBeats = nextHintSelection({
      hand: [c(1,'S',9)], level: LEVEL,
      lastPlay: { player: 1, cards: [c(9,'S',10)] }, lastPlayBy: 1,
      cycle: { ...GD_HINT_INITIAL_CYCLE },
    });
    expect(noBeats.selection).toBeNull();
    expect(noBeats.cycle.key).toBe('1:9');
    expect(noBeats.cycle.idx).toBe(-1);
    expect(noBeats.cycle.beats).toEqual([]);
  });

  it('nextHintSelection 全流程序列 golden + 循环中不重算候选（vi.spyOn 计数 = 1）', () => {
    const spy = vi.spyOn(core, 'allBeats');
    const hand = [c(1,'S',9), c(2,'H',10), c(3,'C',12), c(4,'J',0,0)];
    const lastPlay = { player: 1, cards: [c(9,'S',9)] };
    let cycle: GdHintCycleState = { ...GD_HINT_INITIAL_CYCLE };
    const got: number[][] = [];
    for (let i = 0; i < 5; i++) {
      const r = nextHintSelection({ hand, level: LEVEL, lastPlay, lastPlayBy: 1, cycle });
      cycle = r.cycle;
      got.push(r.selection!);
      expect(cycle.key).toBe('1:9');
      expect(cycle.beats).toEqual([[2],[3],[4]]); // KEY 未变 → 复用缓存的 core.allBeats 候选
    }
    expect(got).toEqual([[2],[3],[4],[2],[3]]);
    expect(cycle.idx).toBe(1);
    expect(spy).toHaveBeenCalledTimes(1); // 5 次点击只重算 1 次候选

    // 传入另一副手牌但 key 不变 → 仍复用旧缓存（等价「循环中不重算」的行为证明）
    const cached = nextHintSelection({
      hand: [c(50,'S',14)], level: LEVEL, lastPlay, lastPlayBy: 1, cycle,
    });
    expect(cached.cycle.beats).toEqual([[2],[3],[4]]);
    expect(cached.selection).toEqual([4]);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

// ================================================================
// 5. key 失效重置（C10）
// ================================================================
describe('C10 key 失效重置', () => {
  it('hintCycleKey 格式 / key 变化重置 idx 与候选缓存 / key 不变复用递增', () => {
    expect(hintCycleKey(3, [c(11,'S',3), c(12,'H',3)])).toBe('3:11,12');
    expect(hintCycleKey(-1, [])).toBe('-1:');
    expect(hintCycleKey(1, [c(9,'S',9)])).toBe('1:9');
    const hand = [c(1,'S',9), c(2,'H',10), c(3,'C',12), c(4,'J',0,0)];
    const lastPlayA = { player: 1, cards: [c(9,'S',9)] };
    const lastPlayB = { player: 2, cards: [c(9,'S',9)] }; // 同牌面，换 lastPlayBy
    let cycle = nextHintSelection({ hand, level: LEVEL, lastPlay: lastPlayA, lastPlayBy: 1, cycle: { ...GD_HINT_INITIAL_CYCLE } }).cycle;
    cycle = nextHintSelection({ hand, level: LEVEL, lastPlay: lastPlayA, lastPlayBy: 1, cycle }).cycle;
    expect(cycle).toEqual({ key: '1:9', idx: 1, beats: [[2],[3],[4]] });

    const same = nextHintSelection({ hand, level: LEVEL, lastPlay: lastPlayA, lastPlayBy: 1, cycle });
    expect(same.cycle.key).toBe('1:9');
    expect(same.cycle.idx).toBe(2);
    expect(same.selection).toEqual([4]);

    const changed = nextHintSelection({ hand, level: LEVEL, lastPlay: lastPlayB, lastPlayBy: 2, cycle });
    expect(changed.cycle.key).toBe('2:9');
    expect(changed.cycle.idx).toBe(0);
    expect(changed.selection).toEqual([2]); // 新上家牌重算候选后给 beats[0]
    expect(changed.cycle.beats).toEqual([[2],[3],[4]]);
  });

  it('③ 同 lastPlayBy 换牌面也算失效；④ 有上家→自由出牌→有上家 三态往返 key 正确重建', () => {
    const hand = [c(1,'S',9), c(2,'H',10), c(3,'C',12), c(4,'J',0,0)];
    const playA = { player: 1, cards: [c(9,'S',9)] };
    const playA2 = { player: 1, cards: [c(19,'S',9)] }; // 同一人、同点数、不同 id
    let cycle = nextHintSelection({ hand, level: LEVEL, lastPlay: playA, lastPlayBy: 1, cycle: { ...GD_HINT_INITIAL_CYCLE } }).cycle;
    cycle = nextHintSelection({ hand, level: LEVEL, lastPlay: playA, lastPlayBy: 1, cycle }).cycle;
    expect(cycle.idx).toBe(1);

    // ③ 同一 lastPlayBy 但 cards.id 序列变化 → key 失效，idx 重置
    const changed = nextHintSelection({ hand, level: LEVEL, lastPlay: playA2, lastPlayBy: 1, cycle });
    expect(changed.cycle.key).toBe('1:19');
    expect(changed.cycle.idx).toBe(0);
    expect(changed.selection).toEqual([2]);

    // ④ 三态往返：自由出牌不动循环，回到同一 key 时复用缓存并继续 idx
    const beforeFree = changed.cycle;
    const free = nextHintSelection({ hand, level: LEVEL, lastPlay: null, lastPlayBy: -1, cycle: beforeFree });
    expect(free.cycle).toEqual(beforeFree);
    expect(free.selection).toEqual([1]); // 最小单张 r9(id=1)
    const back = nextHintSelection({ hand, level: LEVEL, lastPlay: playA2, lastPlayBy: 1, cycle: free.cycle });
    expect(back.cycle.key).toBe('1:19');
    expect(back.cycle.idx).toBe(1);
    expect(back.selection).toEqual([3]);
    // 若回来的上家牌 key 不同 → 重新构建 key 并从 beats[0] 开始
    const rebuild = nextHintSelection({ hand, level: LEVEL, lastPlay: playA, lastPlayBy: 1, cycle: free.cycle });
    expect(rebuild.cycle.key).toBe('1:9');
    expect(rebuild.cycle.idx).toBe(0);
    expect(rebuild.selection).toEqual([2]);
  });
});

// ================================================================
// 6. 自由出牌最小单张 / enabled（C11）
// ================================================================
const FREE_HAND: GCard[] = [c(1,'S',3), c(2,'H',3), c(3,'C',9), c(4,'D',12), c(5,'J',0,0)];

describe('C11 自由出牌最小单张与 enabled 门禁', () => {
  it('smallestLeadIds / smallestLegalHintIds：最小单张、最小能压、空手牌 []', () => {
    const minVal = Math.min(...FREE_HAND.map((x) => cardVal(x, LEVEL)));
    expect(FREE_HAND.map((x) => cardVal(x, LEVEL))).toEqual([3, 3, 9, 12, 17]); // 独立推演 golden
    expect(minVal).toBe(3);
    const ids = smallestLeadIds(FREE_HAND, LEVEL);
    expect(ids).toEqual([1]);
    expect(ids).toHaveLength(1);
    expect(FREE_HAND.some((x) => x.id === ids[0])).toBe(true);
    expect(cardVal(FREE_HAND.find((x) => x.id === ids[0])!, LEVEL)).toBe(minVal);
    expect(smallestLeadIds([], LEVEL)).toEqual([]);

    // smallestLegalHintIds：无上家 → 最小单张；有上家 → 最小能压（不进循环）
    expect(smallestLegalHintIds(FREE_HAND, LEVEL, null)).toEqual([1]);
    expect(smallestLegalHintIds(FREE_HAND, LEVEL, { player: 1, cards: [c(9,'S',9)] })).toEqual([4]);
    expect(smallestLegalHintIds(FREE_HAND, LEVEL, { player: 1, cards: [c(9,'J',0,1)] })).toEqual([]);
    expect(smallestLegalHintIds([], LEVEL, null)).toEqual([]);
  });

  it('自由出牌分支不触发 allBeats、不占循环 idx；enabled=false 不选牌且不动状态', () => {
    const spy = vi.spyOn(core, 'allBeats');
    const cycle: GdHintCycleState = { key: 'k:1', idx: 2, beats: [[1],[2],[3]] };
    const r = nextHintSelection({ hand: FREE_HAND, level: LEVEL, lastPlay: null, lastPlayBy: -1, cycle });
    expect(r.selection).toEqual([1]);
    expect(r.cycle).toEqual(cycle); // 循环状态原封不动
    expect(spy).not.toHaveBeenCalled();

    const disabled = nextHintSelection({
      hand: FREE_HAND, level: LEVEL, lastPlay: null, lastPlayBy: -1, cycle, enabled: false,
    });
    expect(disabled.selection).toBeNull();
    expect(disabled.cycle).toEqual(cycle);
    expect(spy).not.toHaveBeenCalled();

    // 有上家牌时才走 C9/C10 循环
    const following = nextHintSelection({
      hand: FREE_HAND, level: LEVEL, lastPlay: { player: 1, cards: [c(9,'S',9)] }, lastPlayBy: 1,
      cycle: { ...GD_HINT_INITIAL_CYCLE },
    });
    expect(following.cycle.key).toBe('1:9');
    expect(following.cycle.beats.length).toBeGreaterThan(0);
    expect(following.selection).not.toBeNull();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
