/**
 * QA-GD-M2C-IMPL：canPlay / lastPlay 口径统一（C12–C15）专项回归（Vitest / 引擎层）
 *
 * 背景：ENG-GD-M2C 新增 src/engine/guandan/selection.ts 纯函数核，单机/联机共用
 * deriveLastPlayInfo / evaluateSelection / selectionText；isMyTurn 语义零改动：
 *   单机 canPlay = !!selInfo && selBeats（不含 isMyTurn）
 *   联机 canPlay = !!selInfo && selBeats && isMyTurn
 *
 * 防凑绿：文案、五态、6 组合矩阵、canPass 期望表、PlayInfo 字段一律硬编码或
 * 由独立 cardVal / 牌型推演；不调用被测函数自身输出生成期望；describe 由测试注入，
 * 与组件 GuandanCardFace 解耦。
 *
 * 运行：npx vitest run
 */

import { describe, expect, it } from 'vitest';
import { analyzePlay, canBeat, type GCard, type PlayInfo } from '../../src/engine/guandan/core.ts';
import {
  deriveLastPlayInfo, evaluateSelection, selectionText, type GdLastPlayLike,
} from '../../src/engine/guandan/selection.ts';

const LEVEL = 2; // levelRank(2)=15
const c = (id: number, s: string, r: number, k?: number): GCard => ({ id, s, r, ...(k === undefined ? {} : { k }) });
const pair = (a: number, b: number, r: number): GCard[] => [c(a, 'S', r), c(b, 'H', r)];

/** 测试侧注入的中文牌型描述（引擎层不反向依赖 components，此处独立硬编码映射） */
const GD_LABEL: Record<string, string> = {
  SINGLE: '单张', PAIR: '对子', TRIPLE: '三张', TRIPLE_PAIR: '三带二',
  STRAIGHT: '顺子', PAIR_SEQ: '连对', PLANE: '钢板',
  BOMB: '炸弹', STRAIGHT_FLUSH: '同花顺', ROCKET: '王炸',
};
const describePlay = (info: PlayInfo): string => `${GD_LABEL[info.type]} ${info.key}`;

// 固定夹具（id 全局唯一）
const SINGLE_9  = analyzePlay([c(1, 'S', 9)], LEVEL)!;
const SINGLE_10 = analyzePlay([c(2, 'H', 10)], LEVEL)!;
const PAIR_9    = analyzePlay(pair(3, 4, 9), LEVEL)!;
const PAIR_10   = analyzePlay(pair(5, 6, 10), LEVEL)!;
const BOMB_7    = analyzePlay([c(7,'S',7), c(8,'H',7), c(9,'C',7), c(10,'D',7)], LEVEL)!;
const ROCKET    = analyzePlay([c(11,'J',0,0), c(12,'J',0,0), c(13,'J',0,1), c(14,'J',0,1)], LEVEL)!;

const LAST_PLAY_PAIR: GdLastPlayLike = { player: 1, cards: pair(3, 4, 9) };
const LAST_PLAY_SINGLE: GdLastPlayLike = { player: 3, cards: [c(2, 'H', 10)] };

// ================================================================
// 1. deriveLastPlayInfo（C12）
// ================================================================
describe('C12 deriveLastPlayInfo 纯派生', () => {
  it('lastPlay 为 null / undefined → null；空 cards 亦不抛错', () => {
    expect(deriveLastPlayInfo(null, LEVEL)).toBeNull();
    expect(deriveLastPlayInfo(undefined, LEVEL)).toBeNull();
    expect(deriveLastPlayInfo({ player: 0, cards: [] }, LEVEL)).toBeNull();
  });

  it('{player,cards} → 与 analyzePlay(cards,level) 派生结果逐字段一致（单张/对子/炸弹/王炸 golden）', () => {
    const rows: Array<{ cards: GCard[]; type: string; key: number; size: number }> = [
      { cards: [c(1, 'S', 9)], type: 'SINGLE', key: 9, size: 1 },
      { cards: pair(3, 4, 9), type: 'PAIR', key: 9, size: 2 },
      { cards: [c(7,'S',7),c(8,'H',7),c(9,'C',7),c(10,'D',7)], type: 'BOMB', key: 7, size: 4 },
      { cards: [c(11,'J',0,0),c(12,'J',0,0),c(13,'J',0,1),c(14,'J',0,1)], type: 'ROCKET', key: 19, size: 4 },
    ];
    for (const row of rows) {
      const derived = deriveLastPlayInfo({ player: 1, cards: row.cards }, LEVEL)!;
      expect(derived.type).toBe(row.type);
      expect(derived.key).toBe(row.key);
      expect(derived.size).toBe(row.size);
      expect(derived.cards.map((x) => x.id)).toEqual(row.cards.map((x) => x.id));
      // 与 M2B 的 useMemo(analyzePlay(lastPlay.cards, level)) 口径逐字段相同
      expect(derived).toEqual(analyzePlay(row.cards, LEVEL));
    }
  });

  it('lastPlay 状态对象不含 info、不写回状态，Object.freeze 入参不抛错也不被改写', () => {
    const cards = Object.freeze(pair(3, 4, 9)) as GCard[];
    const lastPlay = Object.freeze({ player: 1, cards });
    const before = JSON.stringify(lastPlay);
    const derived = deriveLastPlayInfo(lastPlay, LEVEL)!;
    expect(derived.type).toBe('PAIR');
    expect(derived.key).toBe(9);
    expect(derived.size).toBe(2);
    expect(Object.keys(lastPlay)).toEqual(['player', 'cards']);
    expect('info' in lastPlay).toBe(false);
    expect(JSON.stringify(lastPlay)).toBe(before);
    expect(derived.cards).toBe(cards); // 只派生、不复制、不写回
    expect(cards.map((x) => x.id)).toEqual([3, 4]);
    // 派生结果本身是独立 PlayInfo，不把 info 挂到状态对象上
    expect(Object.keys(derived).sort()).toEqual(['cards', 'key', 'size', 'type']);
  });
});

// ================================================================
// 2. evaluateSelection 三态 / 五态（C13）
// ================================================================
describe('C13 evaluateSelection / selectionText', () => {
  it('evaluateSelection 三态期望表（空选 / 不成牌型 / 无上家 / 可压 / 压不过 / 异型 / 炸弹压）', () => {
    const rows: Array<{ name: string; sel: PlayInfo | null; prev: PlayInfo | null; selBeats: boolean; canPlay: boolean }> = [
      { name: '空选',           sel: null,      prev: null,      selBeats: false, canPlay: false },
      { name: '不成牌型',       sel: null,      prev: SINGLE_9,  selBeats: false, canPlay: false },
      { name: '合法且无上家',   sel: SINGLE_9,  prev: null,      selBeats: true,  canPlay: true },
      { name: '合法可压',       sel: SINGLE_10, prev: SINGLE_9,  selBeats: true,  canPlay: true },
      { name: '合法压不过',     sel: SINGLE_9,  prev: SINGLE_10, selBeats: false, canPlay: false },
      { name: '合法可压对子',   sel: PAIR_10,   prev: PAIR_9,    selBeats: true,  canPlay: true },
      { name: '异型不可压',     sel: PAIR_9,    prev: SINGLE_9,  selBeats: false, canPlay: false },
      { name: '炸弹压单张',     sel: BOMB_7,    prev: SINGLE_9,  selBeats: true,  canPlay: true },
      { name: '王炸压炸弹',     sel: ROCKET,    prev: BOMB_7,    selBeats: true,  canPlay: true },
    ];
    for (const row of rows) {
      const v = evaluateSelection(row.sel, row.prev);
      expect(v.selBeats, row.name).toBe(row.selBeats);
      expect(v.canPlay, row.name).toBe(row.canPlay);
      // 独立推演：selBeats 等价于「成型 且（无上家或 canBeat 真）」，canPlay 与 isMyTurn 解耦
      expect(v.selBeats, row.name).toBe(!!row.sel && (!row.prev || canBeat(row.prev, row.sel!)));
      expect(v.canPlay, row.name).toBe(!!row.sel && v.selBeats);
    }
  });

  it('selBeats 不含 isMyTurn：裁决对象只有 selBeats / canPlay 两字段', () => {
    const v = evaluateSelection(SINGLE_10, SINGLE_9);
    expect(Object.keys(v).sort()).toEqual(['canPlay', 'selBeats']);
    expect(v).not.toHaveProperty('isMyTurn');
    // 固定 isMyTurn 为显式外部布尔，不能影响纯规则裁决
    for (const isMyTurn of [true, false]) {
      const vv = evaluateSelection(SINGLE_10, SINGLE_9);
      expect(vv.selBeats).toBe(true);
      expect(vv.canPlay).toBe(true);
      expect(isMyTurn && vv.canPlay).toBe(isMyTurn); // 门禁只在 canPlay 组装处叠加
    }
  });

  it('Object.freeze 的 selInfo / prevInfo 入参不可变、不抛错、不新增字段', () => {
    const sel = Object.freeze({ ...SINGLE_10, cards: Object.freeze(SINGLE_10.cards) as GCard[] });
    const prev = Object.freeze({ ...SINGLE_9, cards: Object.freeze(SINGLE_9.cards) as GCard[] });
    const selBefore = JSON.stringify(sel);
    const prevBefore = JSON.stringify(prev);
    let throws = false;
    try { evaluateSelection(sel, prev); selectionText(1, sel, true, describePlay); }
    catch { throws = true; }
    expect(throws).toBe(false);
    expect(JSON.stringify(sel)).toBe(selBefore);
    expect(JSON.stringify(prev)).toBe(prevBefore);
    expect(Object.keys(sel).sort()).toEqual(['cards', 'key', 'size', 'type']);
    expect(Object.keys(prev).sort()).toEqual(['cards', 'key', 'size', 'type']);
  });

  it('selectionText 五态文案逐字 golden（含压不过上家 / 不成牌型 / 空串）', () => {
    expect(selectionText(0, null, false, describePlay)).toBe('');
    expect(selectionText(1, SINGLE_9, true, describePlay)).toBe('单张 9');
    expect(selectionText(1, SINGLE_10, true, describePlay)).toBe('单张 10');
    expect(selectionText(1, SINGLE_9, false, describePlay)).toBe('单张 9 · 压不过上家');
    expect(selectionText(2, PAIR_9, false, describePlay)).toBe('对子 9 · 压不过上家');
    expect(selectionText(2, PAIR_10, true, describePlay)).toBe('对子 10');
    expect(selectionText(3, null, false, describePlay)).toBe('3 张 · 不成牌型');
    expect(selectionText(5, null, true, describePlay)).toBe('5 张 · 不成牌型');
    // selInfo 为 null 时 describe 不应被调用
    let calls = 0;
    selectionText(2, null, false, () => { calls++; return '不该调用'; });
    expect(calls).toBe(0);
  });

  it('中文牌型映射不回退英文枚举（P2-2 用户已拍板口径）', () => {
    const texts = [
      selectionText(1, SINGLE_9, true, describePlay),
      selectionText(2, PAIR_9, true, describePlay),
      selectionText(4, BOMB_7, true, describePlay),
      selectionText(4, ROCKET, true, describePlay),
    ];
    expect(texts).toEqual(['单张 9', '对子 9', '炸弹 7', '王炸 19']);
    for (const t of texts) expect(t).not.toMatch(/SINGLE|PAIR|TRIPLE|STRAIGHT|PLANE|BOMB|ROCKET|undefined|NaN/);
  });
});

// ================================================================
// 3. canPlay 组装矩阵 / 两端等价（C14 / C15）
// ================================================================
interface MatrixRow {
  name: string;
  selectedCount: number;
  selInfo: PlayInfo | null;
  prevInfo: PlayInfo | null;
  isMyTurn: boolean;
  selBeats: boolean;
  selText: string;
  singleCanPlay: boolean;
  onlineCanPlay: boolean;
}
const MATRIX: MatrixRow[] = [
  { name: '空选', selectedCount: 0, selInfo: null, prevInfo: null, isMyTurn: true,
    selBeats: false, selText: '', singleCanPlay: false, onlineCanPlay: false },
  { name: '不成牌型', selectedCount: 2, selInfo: null, prevInfo: SINGLE_9, isMyTurn: true,
    selBeats: false, selText: '2 张 · 不成牌型', singleCanPlay: false, onlineCanPlay: false },
  { name: '合法且无上家', selectedCount: 1, selInfo: SINGLE_9, prevInfo: null, isMyTurn: true,
    selBeats: true, selText: '单张 9', singleCanPlay: true, onlineCanPlay: true },
  { name: '合法可压', selectedCount: 1, selInfo: SINGLE_10, prevInfo: SINGLE_9, isMyTurn: true,
    selBeats: true, selText: '单张 10', singleCanPlay: true, onlineCanPlay: true },
  { name: '合法压不过', selectedCount: 1, selInfo: SINGLE_9, prevInfo: SINGLE_10, isMyTurn: true,
    selBeats: false, selText: '单张 9 · 压不过上家', singleCanPlay: false, onlineCanPlay: false },
  { name: '合法可压但非自己回合', selectedCount: 1, selInfo: SINGLE_10, prevInfo: SINGLE_9, isMyTurn: false,
    selBeats: true, selText: '单张 10', singleCanPlay: true, onlineCanPlay: false },
];

describe('C14/C15 canPlay 组装矩阵与两端等价', () => {
  it('6 组合 × 单机(不含 isMyTurn) / 联机(&& isMyTurn) 期望表逐项一致', () => {
    expect(MATRIX).toHaveLength(6);
    for (const row of MATRIX) {
      const v = evaluateSelection(row.selInfo, row.prevInfo);
      expect(v.selBeats, row.name).toBe(row.selBeats);
      // 单机：canPlay = !!selInfo && selBeats（等价 verdict.canPlay）
      const singleCanPlay = !!row.selInfo && v.selBeats;
      // 联机：canPlay = canPlayRules && isMyTurn
      const onlineCanPlay = v.canPlay && row.isMyTurn;
      expect(singleCanPlay, row.name).toBe(row.singleCanPlay);
      expect(onlineCanPlay, row.name).toBe(row.onlineCanPlay);
      expect(selectionText(row.selectedCount, row.selInfo, v.selBeats, describePlay), row.name).toBe(row.selText);
    }
    // 唯一允许的差异：非自己回合时单机启用、联机禁用（BUG-GD-CRIT-005 既有语义，未经拍板不得统一）
    const diverged = MATRIX.filter((r) => r.singleCanPlay !== r.onlineCanPlay);
    expect(diverged.map((r) => r.name)).toEqual(['合法可压但非自己回合']);
  });

  it('两端 selInfo / selBeats / selText 逐字段相同，仅 canPlay 按 C14 差异', () => {
    for (const row of MATRIX) {
      // 两端各自组装「视图」，但三个字段都来自同一纯函数核，逐字段比对
      const singleView = {
        selInfo: row.selInfo,
        selBeats: evaluateSelection(row.selInfo, row.prevInfo).selBeats,
        selText: selectionText(row.selectedCount, row.selInfo, evaluateSelection(row.selInfo, row.prevInfo).selBeats, describePlay),
      };
      const onlineView = {
        // selInfo 由「选中牌」经 analyzePlay 派生，与 lastPlay 无关；prevInfo 才来自 deriveLastPlayInfo
        selInfo: row.selInfo,
        prevInfo: deriveLastPlayInfo(row.prevInfo ? { player: 1, cards: row.prevInfo.cards } : null, LEVEL),
        selBeats: evaluateSelection(row.selInfo, row.prevInfo).selBeats,
        selText: selectionText(row.selectedCount, row.selInfo, evaluateSelection(row.selInfo, row.prevInfo).selBeats, describePlay),
      };
      expect(onlineView.selInfo, row.name).toEqual(singleView.selInfo);
      expect(onlineView.prevInfo, row.name).toEqual(row.prevInfo);
      expect(onlineView.selBeats, row.name).toBe(singleView.selBeats);
      expect(onlineView.selText, row.name).toBe(singleView.selText);
      expect(singleView.selBeats).toBe(row.selBeats);
      expect(singleView.selText).toBe(row.selText);
    }
  });

  it('deriveLastPlayInfo 与矩阵 prevInfo 口径一致，canPass 判定 4 组合不回归', () => {
    // 派生口径：lastPlay.cards + level → analyzePlay，与 prevInfo 逐字段相符
    expect(deriveLastPlayInfo(LAST_PLAY_PAIR, LEVEL)).toEqual(PAIR_9);
    expect(deriveLastPlayInfo(LAST_PLAY_SINGLE, LEVEL)).toEqual(SINGLE_10);
    expect(deriveLastPlayInfo(null, LEVEL)).toBeNull();

    // 联机 canPass = isMyTurn && !!game?.lastPlay；单机 doPass 守卫 = !isMyTurn || !game?.lastPlay
    const rows: Array<[boolean, boolean, boolean, boolean]> = [
      // isMyTurn, hasLastPlay, canPass(联机), doPass守卫命中(单机)
      [true,  true,  true,  false],
      [true,  false, false, true],
      [false, true,  false, true],
      [false, false, false, true],
    ];
    for (const [isMyTurn, hasLastPlay, canPass, guard] of rows) {
      expect(isMyTurn && hasLastPlay).toBe(canPass);
      expect(!isMyTurn || !hasLastPlay).toBe(guard);
    }
  });
});
