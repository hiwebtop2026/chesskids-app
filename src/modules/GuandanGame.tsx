import { useState, useRef, useCallback, useEffect, useLayoutEffect, useMemo, type CSSProperties } from 'react';
import { enterFullscreen, enterImmersive, exitFullscreen } from '../utils/fullscreen';
import { requestStandaloneGuide, isStandaloneMode } from '../utils/standalone';
import { openGameWindow } from '../utils/gameWindow';
import { playGdBombEffect, playGdWinEffect } from '../utils/gdEffects';
import { GuandanCardFace, describePlay } from '../components/GuandanCardFace';
import { GuandanResultPanel } from '../components/GuandanResultPanel';
import { GuandanTributeGate } from '../components/GuandanTributeGate';
import {
  playGdSfx, gdVibrate, unlockGdAudio,
  isGdSfxOn, setGdSfxOn, isGdVibrateOn, setGdVibrateOn,
} from '../utils/gdSound';
import '../styles/guandan-stage.css';
import {
  getLearningProfile, recordGameResult,
  resolveAutoAiDifficulty, GD_DIFFICULTY_RANK,
  type GDAIDifficulty,
  type GuandanLearningProfile,
} from '../engine/guandanLearning';

/**
 * 掼蛋 · 人机对战（经典规则，四人两两组队）
 * - 两副牌 108 张，每人 27 张
 * - 牌型：单张/对子/三张/三带二/顺子/连对/钢板/炸弹/同花顺/天王炸
 * - 从 2 打起逐级升级，打 A 双上获胜
 * - 双下进贡还贡
 */

// ================================================================
// 纯规则统一从共享引擎导入（单机 / 联机 / 服务端 / AI 共用同一份实现）
import {
  type GCard, type PlayType,
  SUIT_SYMBOL, rankName, cardVal, groupHand,
  analyzePlay, allBeats,
} from '../engine/guandan/core.ts';
export * from '../engine/guandan/core.ts';
// M2 状态机归一：单机与联机共用 room.ts 的唯一状态类型 / 唯一回合引擎 / 唯一开局函数。
import {
  type GDGameState, type GDTributeInfo, gdApplyTurn, gdNewGame, nextAliveSeat, maskStateFor, gdTributePreview, gdHasTeamFinished,
  gdSetTributeReturn,
} from '../engine/guandan/room.ts';
// M2 核心归一：唯一 AI 决策入口 + 唯一选牌口径 + 共享提示 hook
import { aiDecide, getAIConfig } from '../engine/guandanAI';
import { buildAIDecisionContext } from '../engine/guandan/buildAIDecisionContext';
import { deriveLastPlayInfo, evaluateSelection, selectionText } from '../engine/guandan/selection.ts';
import { useGdHint } from './guandan/useGdHint';


// ================================================================
// 牌局记录器：逐步出牌记录 + localStorage 最近 10 局 + 导出 JSON
// ================================================================
export interface GDMove {
  round: number;          // 轮次（roundId）
  player: number;         // 座位 0~3
  action: 'play' | 'pass';
  type?: string;          // 牌型名
  cards?: string[];       // 牌面（rank+suit 字符串）
  countAfter: number;     // 出牌后剩余手牌数
  /** AI 决策理由与职业战术口诀标签（仅 AI 手，供复盘展示） */
  reason?: string;
  tactics?: string[];
}
export interface GDMatchRecord {
  id: string;
  ts: number;
  level: number;
  result: 'win' | 'loss';
  resultText: string;
  headOrder: number[];    // 头游顺序（座位）
  moves: GDMove[];
}
const GD_HISTORY_KEY = 'gd-match-history';
export function loadGDHistory(): GDMatchRecord[] {
  try {
    const raw = localStorage.getItem(GD_HISTORY_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function saveGDHistory(rec: GDMatchRecord): GDMatchRecord[] {
  const list = loadGDHistory();
  list.unshift(rec);
  const trimmed = list.slice(0, 10);
  try { localStorage.setItem(GD_HISTORY_KEY, JSON.stringify(trimmed)); } catch { /* 忽略 */ }
  return trimmed;
}
function moveCardText(c: GCard): string {
  if (c.k !== undefined) return c.k === 1 ? '大王' : '小王';
  return `${rankName(c.r)}${SUIT_SYMBOL[c.s]}`;
}

/**
 * AI 思考延迟：统一由 getAIConfig().thinkDelay（500~1200ms）归一化到 520~899ms，
 * 既保留「难度越高思考越快」的梯度，又与既有 E2E 冻结定时器区间（520~899ms）完全兼容。
 */
function aiThinkDelayMs(difficulty: GDAIDifficulty): number {
  const thinkDelay = getAIConfig(difficulty).thinkDelay;
  const base = 520 + Math.round(((thinkDelay - 500) / 700) * 300);
  return Math.min(899, Math.max(520, base + Math.floor(Math.random() * 80)));
}

// 唯一 AI 决策入口为 engine/guandanAI.ts 的 aiDecide（M2 / D2：四档 + evalParams 注入），
// 原单机内联 aiPlay / evaluateHandStrength / aiLead / shouldBomb / aiSmartBeat 已删除。
// ================================================================
// 组件
// ================================================================
/**
 * M2 状态机归一：单机不再自造 GameState，直接使用 room.ts 的 GDGameState。
 * 唯一差异是旧状态把牌型分析结果 `info` 塞进 lastPlay；现在改为由
 * `lastPlay.cards + level` 经 analyzePlay 派生（见 lastPlayInfo），
 * 状态本身保持可序列化、与联机/服务端完全同构。
 */
type GameState = GDGameState;

const NAMES = ['你', '对手A', '队友', '对手B'];
const SEAT_NAMES_SHORT = ['南', '西', '北', '东'];
// 座位：0=玩家(南) 2=队友(北) 1=右对手 3=左对手（对家组队 0-2 / 1-3）

// ================================================================
// 测试专用钩子（DEV 编译期门控；生产构建 import.meta.env.DEV=false，整段不生效）
// ?test=1 额外启用确定性牌堆 / 首手 / 大师难度，供 L3 双端 harness 使用。
// ================================================================
declare global {
  interface Window { __GD_TEST_HOOKS__?: Record<string, any> }
}

const GD_TEST_HOOK_ENABLED = import.meta.env.DEV;

type GdLocalTestConfig = { enabled: boolean; seed: number; firstSeat: number; master: boolean };
function gdLocalTestConfig(): GdLocalTestConfig {
  if (!GD_TEST_HOOK_ENABLED) return { enabled: false, seed: 66, firstSeat: 0, master: false };
  try {
    const p = new URLSearchParams(window.location.search);
    if (!p.has('test')) return { enabled: false, seed: 66, firstSeat: 0, master: false };
    const seed = Number(p.get('seed'));
    return {
      enabled: true,
      seed: Number.isFinite(seed) ? seed : 66,
      firstSeat: 0,
      master: p.get('ai') === 'master',
    };
  } catch {
    return { enabled: false, seed: 66, firstSeat: 0, master: false };
  }
}

function gdTestLcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 2 ** 32; };
}

function gdClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function GuandanGame({ onExit }: { onExit?: () => void }) {
  const [game, setGame] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [sortMode, setSortMode] = useState<'rank' | 'grouped'>('rank');
  const [sortScheme, setSortScheme] = useState(0); // 0~3 四套理牌方案循环切换
  // 浮动窗口全屏模式（默认开启，脱离浏览器布局限制）+ 左上角 ☰ 折叠菜单
  const [floating, setFloating] = useState(true);
  const tableRef = useRef<HTMLDivElement | null>(null);
  const lastFxKeyRef = useRef('');
  const [menuOpen, setMenuOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enteredFsRef = useRef(false);
  // 一键理牌恢复：保存理牌前手牌原始顺序快照
  const preSortRef = useRef<GCard[] | null>(null);
  // 牌局记录器：本局逐步出牌记录 + 历史面板
  const [showHistory, setShowHistory] = useState(false);
  const [historyList, setHistoryList] = useState<GDMatchRecord[]>(() => loadGDHistory());
  const recordRef = useRef<GDMove[]>([]);
  /**
   * 进贡/还贡环节门控：新一局带进贡计划时（tributeInfo 非空）先展示进贡/还贡明细，
   * 玩家点击确认完成该环节前，禁止本人出牌（isMyTurn=false）、禁止 AI 调度、禁止提示。
   */
  const [tributeGate, setTributeGate] = useState<GDTributeInfo | null>(null);
  // U6 单机轻量提示（提示无可压牌时 2s 自动消失）+ U7 局内规则速查弹层
  const [hintMsg, setHintMsg] = useState('');
  const hintMsgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showRules, setShowRules] = useState(false);

  // ===== 音效 / 震动 / 发牌动画 / 对手思考中 / 非法出牌抖动 =====
  const [sfxOn, setSfxOn] = useState(() => isGdSfxOn());
  const [vibOn, setVibOn] = useState(() => isGdVibrateOn());
  const [dealing, setDealing] = useState(false);
  const [thinkingSeat, setThinkingSeat] = useState<number | null>(null);
  const [invalidAt, setInvalidAt] = useState(0);
  const dealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastHandLenRef = useRef(0);
  const winFxRef = useRef(false);
  const levelBeforeRef = useRef(2);

  // ===== AI 难度与自适应学习 =====
  const testHook = gdLocalTestConfig();
  const [aiDifficulty, setAiDifficulty] = useState<GDAIDifficulty | 'auto'>(() => (testHook.master ? 'master' : 'auto'));
  const [learningProfile, setLearningProfile] = useState<GuandanLearningProfile | null>(null);
  const firstPlayTypeRef = useRef<PlayType | null>(null);
  const bombsUsedRef = useRef(0);

  // 加载学习档案（?test=1 测试实例隔离学习档案，保证双端同源确定性）
  useEffect(() => {
    if (testHook.enabled) { setLearningProfile(null); return; }
    setLearningProfile(getLearningProfile());
  }, [testHook.enabled]);

  // 解析当前实际 AI 难度（?test=1 强制 master；auto 模式下根据 ELO 动态匹配）
  const actualDifficulty: GDAIDifficulty = (() => {
    if (testHook.enabled) return 'master';
    if (aiDifficulty !== 'auto') return aiDifficulty;
    if (!learningProfile) return 'medium';
    return resolveAutoAiDifficulty(learningProfile.playerElo, learningProfile.winStreak);
  })();

  // 挂载即进入浮动全屏容器；首次交互（用户手势）尝试隐藏浏览器窗口（桌面全屏 / iOS 沉浸兜底）
  useEffect(() => {
    setFloating(true);
    const t = setTimeout(() => {
      if (!enteredFsRef.current) {
        enteredFsRef.current = true;
        try { enterFullscreen(); } catch { /* 忽略 */ }
      }
    }, 400);
    return () => clearTimeout(t);
  }, []);

  const requestFullscreenOnGesture = useCallback(() => {
    if (enteredFsRef.current) return;
    enteredFsRef.current = true;
    try { enterFullscreen(); } catch { /* 忽略 */ }
  }, []);

  // 沉浸态即时生效（无需手势，也不等 400ms 的 fullscreen 定时器）：
  // 退出路径从此有稳定的前置状态，避免「刚进牌桌就退出」时 class 尚未加上。
  useLayoutEffect(() => {
    try { enterImmersive(); } catch { /* 忽略 */ }
  }, []);

  // 首次用户手势解锁掼蛋音频（浏览器自动播放策略）
  useEffect(() => {
    const unlock = () => unlockGdAudio();
    document.addEventListener('pointerdown', unlock, { once: true });
    return () => document.removeEventListener('pointerdown', unlock);
  }, []);

  // 浮动全屏时隐藏页面上下红色导航栏（header/nav），只显示棋盘容器
  useEffect(() => {
    if (floating) document.body.classList.add('gd-float-active');
    else document.body.classList.remove('gd-float-active');
  }, [floating]);

  // 卸载时成对清理：浮动态 + 沉浸态 + 真全屏都不允许跨界面残留（D-02 / D-04）
  useEffect(() => () => {
    document.body.classList.remove('gd-float-active');
    try { exitFullscreen(); } catch { /* 忽略 */ }
  }, []);

  // B-05：牌局记录 / 规则速查弹层支持 Escape 关闭（不改 DOM 结构与既有文案）
  useEffect(() => {
    if (!showHistory && !showRules) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowHistory(false);
        setShowRules(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showHistory, showRules]);

  // 退出单一出口：先清状态，再执行导航语义（onExit 存在与否行为一致）
  const handleExit = useCallback(() => {
    setMenuOpen(false);
    setFloating(false);
    document.body.classList.remove('gd-float-active');
    try { exitFullscreen(); } catch { /* 忽略 */ }
    onExit?.();
  }, [onExit]);

  // standalone 下不再承诺「关闭游戏」，文案改为「返回首页」
  const exitLabel = isStandaloneMode() ? '🏠 返回首页' : '🚪 退出游戏';

  const startNew = useCallback((prevLevel?: number, keepStrikes = 0, tributePlan: { from: number; to: number }[] | null = null, firstSeat?: number) => {
    // 新一局：清空逐步记录与理牌快照
    recordRef.current = [];
    preSortRef.current = null;
    setSortMode('rank');
    levelBeforeRef.current = prevLevel ?? 2;
    const lv = prevLevel ?? 2;
    // 先手：首局随机（可传 firstSeat 覆盖）；有进贡计划时由 gdNewGame 按标准规则计算
    // （抗贡→头游先出；单贡→末游先出；双贡→进贡牌大者先出，同点→向头游进贡者先出）。
    // 发牌 + 进贡/还贡/抗贡统一交给 room.ts 的 gdNewGame。
    const testCfg = gdLocalTestConfig();
    const first = testCfg.enabled
      ? testCfg.firstSeat
      : (firstSeat !== undefined ? firstSeat : (prevLevel === undefined ? Math.floor(Math.random() * 4) : 0));
    const next = gdNewGame(lv, NAMES, first, keepStrikes, tributePlan, testCfg.enabled ? gdTestLcg(testCfg.seed) : undefined);
    setGame(next);
    // 有进贡/还贡环节 → 先弹出入贡明细，确认后才允许出牌（抗贡同样展示确认）
    setTributeGate(next.tributeInfo ?? null);
    setSelected([]);
    // 发牌动画（1.1s 后结束，期间不响应点牌）+ 发牌音效
    setDealing(true);
    playGdSfx('deal');
    if (dealTimerRef.current) clearTimeout(dealTimerRef.current);
    dealTimerRef.current = setTimeout(() => setDealing(false), 1100);
  }, []);

  useEffect(() => {
    startNew();
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (dealTimerRef.current) clearTimeout(dealTimerRef.current);
      if (hintMsgTimerRef.current) clearTimeout(hintMsgTimerRef.current);
    };
  }, [startNew]);

  const me = game ? game.hands[0] : [];

  // 轮到玩家？
  // 严格判断是否轮到自己：必须是游戏中、是当前座位、未出完、手牌不为空
  const isMyTurn = game !== null
    && game.phase === 'playing'
    && !tributeGate
    && game.current === 0
    && !game.finished.includes(0)
    && game.hands[0].length > 0;

  /**
   * M2 归一：状态里只存 lastPlay.cards（与联机同构），牌型分析结果按
   * cards + level 派生。提示 / 选牌校验 / AI 跟牌统一读这一份派生值，
   * 派生入口与联机同为 selection.ts 的 deriveLastPlayInfo。
   */
  const lastPlayInfo = useMemo(
    () => deriveLastPlayInfo(game?.lastPlay, game?.level ?? 2),
    [game?.lastPlay, game?.level],
  );

  // U3 轮到我时补听觉提示（边沿触发，首挂载不响；音效开关由 playGdSfx 内部遵守）
  const prevTurnRef = useRef(isMyTurn);
  useEffect(() => {
    if (isMyTurn && !prevTurnRef.current) {
      try { playGdSfx('turn'); } catch { /* 音效失败不影响游戏 */ }
    }
    prevTurnRef.current = isMyTurn;
  }, [isMyTurn]);

  // 提示 / 连续点击循环：纯逻辑在 selection.ts，共享 hook 只做 refs + React 绑定
  const { applyHint: applyHintBase } = useGdHint({
    hand: game?.hands[0] ?? [],
    level: game?.level ?? 2,
    lastPlay: game?.lastPlay ?? null,
    lastPlayBy: game?.lastPlayBy ?? -1,
    enabled: isMyTurn,
    onSelect: setSelected,
  });

  // 选中牌 → 即时牌型识别（选牌即给“这是什么牌型 / 能不能压”）
  const myHandCards = game ? game.hands[0] : [];
  // U1 手牌里是否真的存在可压过上家的牌（与 canPlay 区分：canPlay 空选恒 false）
  const hasBeat = useMemo(
    () => (!game?.lastPlay || !lastPlayInfo)
      ? true
      : allBeats(myHandCards, lastPlayInfo, game.level).length > 0,
    [game?.lastPlay, game?.level, myHandCards, lastPlayInfo],
  );
  // U7 选中但非法时的短原因（保留既有「没有牌大过上家」子串）
  const illegalReason = useMemo(() => {
    if (!lastPlayInfo) return '';
    if (lastPlayInfo.type === 'BOMB' || lastPlayInfo.type === 'STRAIGHT_FLUSH' || lastPlayInfo.type === 'ROCKET') {
      return '（只有更大的炸弹、同花顺或王炸可压）';
    }
    return '（需同牌型同张数且点数更大）';
  }, [lastPlayInfo]);
  // U6 提示无可压牌时补反馈；不改 useGdHint / nextHintSelection 返回结构
  const applyHint = () => {
    if (!isMyTurn) return;
    if (game?.lastPlay && lastPlayInfo && allBeats(myHandCards, lastPlayInfo, game.level).length === 0) {
      try { playGdSfx('pass'); } catch { /* 音效失败不影响游戏 */ }
      setHintMsg('没有可压的牌，可点"不出"');
      if (hintMsgTimerRef.current) clearTimeout(hintMsgTimerRef.current);
      hintMsgTimerRef.current = setTimeout(() => setHintMsg(''), 2000);
      return;
    }
    applyHintBase();
  };
  const selectedCards = useMemo(
    () => myHandCards.filter((c) => selected.includes(c.id)),
    [myHandCards, selected],
  );
  const selInfo = useMemo(
    () => (game && selectedCards.length > 0 ? analyzePlay(selectedCards, game.level) : null),
    [selectedCards, game?.level],
  );
  // 唯一选牌口径；单机既有语义：canPlay 不含 isMyTurn（轮次门禁在 doPlay 守卫与按钮 disabled）
  const { selBeats, canPlay } = evaluateSelection(selInfo, lastPlayInfo);
  const selText = selectionText(selectedCards.length, selInfo, selBeats, describePlay);

  /**
   * M2 状态机归一（LocalAdapter 薄层）：删除原 150 行内联 commitTurn reducer，
   * 回合推进 / 接风 / 结算 / 打 A / 进贡一律由 room.ts 的 gdApplyTurn 决定，
   * 与联机、服务端完全一致。这里只保留 UI 侧唯一的副作用：牌局逐步记录。
   */
  const dispatchTurn = useCallback((player: number, play: GCard[] | null, meta?: { reason?: string; tactics?: string[] }) => {
    const st = game;
    if (!st || st.phase !== 'playing') return;
    // 与旧 commitTurn 的安全分支一致：已出完的座位不产生牌局记录，
    // 但仍交给 gdApplyTurn 推进到下一位活人（避免死锁）。
    if (!st.finished.includes(player)) {
      if (play) {
        const countAfter = st.hands[player].filter((c) => !play.some((p) => p.id === c.id)).length;
        recordRef.current.push({
          round: st.roundId, player, action: 'play',
          type: analyzePlay(play, st.level)?.type,
          cards: play.map(moveCardText), countAfter,
          ...(meta?.reason ? { reason: meta.reason } : {}),
          ...(meta?.tactics && meta.tactics.length ? { tactics: [...meta.tactics] } : {}),
        });
      } else {
        recordRef.current.push({
          round: st.roundId, player, action: 'pass', countAfter: st.hands[player].length,
          ...(meta?.reason ? { reason: meta.reason } : {}),
          ...(meta?.tactics && meta.tactics.length ? { tactics: [...meta.tactics] } : {}),
        });
      }
    }
    setGame((prev) => (prev ? gdApplyTurn(prev, player, play) : prev));
  }, [game]);

  // 玩家出牌
  // cardsOverride 仅供 DEV 测试钩子传入确定性动作；普通 UI 路径完全不变。
  const doPlay = useCallback((cardsOverride?: GCard[]) => {
    if (!isMyTurn) return;
    const cards = cardsOverride ?? selectedCards;
    if (!cardsOverride) {
      // 非法出牌不再静默：抖动 + 音效，并保留选中让玩家调整
      if (!selInfo || !selBeats || cards.length === 0) {
        setInvalidAt(Date.now());
        playGdSfx('pass');
        return;
      }
      playGdSfx('play');
      gdVibrate(12);
    }
    setSelected([]);
    dispatchTurn(0, cards);
  }, [isMyTurn, selInfo, selBeats, selectedCards, dispatchTurn]);

  const doPass = useCallback(() => {
    if (!isMyTurn || !game?.lastPlay) return;
    setSelected([]);
    playGdSfx('pass');
    dispatchTurn(0, null);
  }, [game, dispatchTurn, isMyTurn]);

  // DEV 测试钩子：只暴露组件当前状态的可序列化快照 + 既有动作入口，不新增产品逻辑。
  useEffect(() => {
    if (!GD_TEST_HOOK_ENABLED) return;
    const api = {
      getSnapshot: () => {
        const st = game;
        return {
          state: st ? gdClone(st) : null,
          // 联机端收到的是按座位遮罩的视角；单机端用同一个共享函数投影到座位 0，
          // 使两端“UI 可见状态”逐字段可比（含手牌 / handCounts / current / lastPlay / finished）。
          uiState: st ? gdClone(maskStateFor(st, 0)) : null,
          seat: 0,
          transport: 'local',
          roomCode: '',
        };
      },
      act: (action: { type: 'play'; ids: number[] } | { type: 'pass' }) => {
        if (!game) return false;
        if (action.type === 'pass') {
          if (!game.lastPlay) return false;
          doPass();
          return true;
        }
        const cards = action.ids
          .map((id) => game.hands[0].find((c) => c.id === id))
          .filter((c): c is GCard => !!c);
        if (cards.length === 0 || cards.length !== action.ids.length) return false;
        doPlay(cards);
        return true;
      },
      // DEV-only 稳定调试接口：按名称读取组件状态，替代测试里按 Fiber hook 序号取值，
      // 使 C9–C16 夹具对后续 hook 链增删免疫；生产构建整段被摇树，不进入 dist。
      getDebug: () => ({
        state: game ? gdClone(game) : null,
        selected: [...selected],
        record: recordRef.current.map((m) => ({
          round: m.round, player: m.player, action: m.action, type: m.type,
        })),
      }),
      // DEV-only 局面注入：与测试原先的 queue.dispatch 等价（同一 rng 重建 gdNewGame），
      // 只调既有 setState，不改玩法逻辑、不改回合引擎。
      inject: ({ patch, selected: ids, names, rng }: {
        patch: Record<string, unknown>; selected: number[]; names: string[]; rng: number;
      }) => {
        const base = gdNewGame(2, names, 1, 0, null, () => rng);
        setGame({ ...base, ...patch } as GDGameState);
        setSelected(ids);
        return true;
      },
    };
    window.__GD_TEST_HOOKS__ = { ...(window.__GD_TEST_HOOKS__ || {}), local: api };
    return () => {
      if (window.__GD_TEST_HOOKS__) delete window.__GD_TEST_HOOKS__.local;
    };
  }, [game, selected, doPlay, doPass]);

  // 一键理牌：首次点击保存原始顺序快照（供"恢复"还原），再点切换理牌方案
  const doOneKeySort = useCallback(() => {
    if (sortMode === 'rank') {
      if (game) preSortRef.current = game.hands[0].map((c) => ({ ...c }));
      setSortMode('grouped');
      setSortScheme(0);
    } else {
      setSortScheme((s) => (s + 1) % 4);
    }
  }, [sortMode, game]);

  // 恢复一键理牌：还原理牌前手牌原始顺序
  const restoreSort = useCallback(() => {
    if (game && preSortRef.current && preSortRef.current.length === game.hands[0].length) {
      setGame((prev) => (prev ? { ...prev, hands: [preSortRef.current!.map((c) => ({ ...c })), prev.hands[1], prev.hands[2], prev.hands[3]] } : prev));
    }
    setSortMode('rank');
    setMenuOpen(false);
  }, [game]);

  // 导出牌局记录：下载 JSON
  const exportHistory = useCallback(() => {
    try {
      const list = loadGDHistory();
      if (list.length === 0) return;
      const d = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const name = `guandan-match-history-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`;
      const blob = new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch { /* 忽略 */ }
  }, []);

  // ===== 出牌视觉特效：炸弹 / 同花顺 / 王炸（随机效果，天王炸最炫） =====
  useEffect(() => {
    if (!game || game.phase !== 'playing') return;
    const plays = game.roundPlays;
    if (!plays || plays.length === 0) return;
    const last = plays[plays.length - 1];
    if (!last || !last.cards || last.cards.length === 0) return;
    const info = analyzePlay(last.cards, game.level);
    if (!info) return;
    const isSpecial = info.type === 'BOMB' || info.type === 'STRAIGHT_FLUSH' || info.type === 'ROCKET';
    if (!isSpecial) return;
    const key = `${game.roundId}:${plays.length}:${last.player || ''}`;
    if (lastFxKeyRef.current === key) return;
    lastFxKeyRef.current = key;
    if (tableRef.current) {
      try { playGdBombEffect(tableRef.current, info.type, last.cards); } catch { /* 特效失败不影响游戏 */ }
    }
    // U2 炸弹 / 同花顺 / 王炸补音效与震动（与视觉特效同 key 去重）
    try {
      playGdSfx('bomb');
      gdVibrate(info.type === 'ROCKET' ? [40, 30, 60, 30, 80] : [24, 40, 36]);
    } catch { /* 音画失败不影响游戏 */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.roundPlays, game?.phase]);

  // ===== 游戏结束 → 记录学习 =====
  const gameOverRecordedRef = useRef(false);
  useEffect(() => {
    if (!game || game.phase !== 'over') {
      gameOverRecordedRef.current = false;
      return;
    }
    if (gameOverRecordedRef.current) return;
    gameOverRecordedRef.current = true;

    // 牌局记录器：保存本局完整记录（含结果与逐步出牌）到 localStorage
    try {
      // 结果判定：头游在我队（0/2）= 我方赢（掼蛋规则：头游方必升级）；
      // 不能用 winnerTeam（该字段仅在打 A 双上时非 null，普通局恒 null → 全部误记 loss）
      const head = game.finished.length > 0 && (game.finished[0] === 0 || game.finished[0] === 2);
      const rec: GDMatchRecord = {
        id: `gd-${Date.now()}`,
        ts: Date.now(),
        level: game.level,
        result: head ? 'win' : 'loss',
        resultText: game.resultText,
        headOrder: [...game.finished],
        moves: [...recordRef.current],
      };
      setHistoryList(saveGDHistory(rec));
    } catch { /* 忽略 */ }

    if (!learningProfile) return;

    const myTeamWon = game.finished.length > 0 && (game.finished[0] === 0 || game.finished[0] === 2);
    const result = myTeamWon ? 'win' : 'loss';

    // 自己的名次
    const myRank = game.finished.indexOf(0) + 1;
    const partnerRank = game.finished.indexOf(2) + 1;

    // 手牌强度（估算：用最终手牌数反推，这里取平均值）
    const handStrength = 50; // 简化：实际应该记录初始手牌强度

    // 记录首攻牌型
    const firstPlay = firstPlayTypeRef.current;

    // 更新学习档案
    const newProfile = recordGameResult(learningProfile, result, actualDifficulty, {
      handStrength,
      bombsUsed: bombsUsedRef.current,
      partnerRank,
      myRank,
      firstPlayType: firstPlay || undefined,
    });
    setLearningProfile(newProfile);
  }, [game, learningProfile, actualDifficulty]);

  // ============ 状态一致性自动校正 ============
  // 终极防御：任何状态变更后，如果 current 指向已出完/无牌玩家，自动推进到下一位活人
  useEffect(() => {
    if (!game || game.phase !== 'playing') return;
    // 快速校验：current 必须是活人且有牌
    if (!game.finished.includes(game.current) && game.hands[game.current]?.length > 0) return;
    // 发现不一致 → 自动修复
    setGame((prev) => {
      if (!prev || prev.phase !== 'playing') return prev;
      let changed = false;
      const finished = [...prev.finished];
      // 1. 手牌为空但不在 finished → 强制加入
      for (let p = 0; p < 4; p++) {
        if (prev.hands[p].length === 0 && !finished.includes(p)) {
          finished.push(p);
          changed = true;
        }
      }
      // 2. 手牌不为空但在 finished → 移除
      const cleaned = finished.filter((p) => prev.hands[p].length === 0);
      if (cleaned.length !== finished.length) changed = true;
      // 3. current 指向已出完/无牌玩家 → 推进
      let current = prev.current;
      if (cleaned.includes(current) || prev.hands[current]?.length === 0) {
        let s = ((current + 1) % 4 + 4) % 4;
        for (let i = 0; i < 4; i++) {
          const p = (s + i) % 4;
          if (!cleaned.includes(p) && prev.hands[p].length > 0) { current = p; changed = true; break; }
        }
      }
      if (!changed) return prev;
      return { ...prev, finished: cleaned, current, turnStart: current };
    });
  }, [game?.current, game?.finished, game?.hands, game?.phase]);

  // AI 回合
  useEffect(() => {
    // 先清掉上一轮排定的 AI 定时器（进贡/还贡门控、结算态、轮次切换时都不得残留旧定时器）
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (!game || game.phase !== 'playing' || game.current === 0 || tributeGate) return;
    // 防御：任一方两人已出完（头游+二游 / 头游+三游 / 二游+三游）却仍 playing（异常态）→ 停止 AI 出牌，
    // 对手绝不能再出（正常流程 gdApplyTurn 已结算，此处兜底防死循环/残留）
    if (gdHasTeamFinished(game.finished)) return;
    const p = game.current;
    // 防御：若 current 指向已出完（finished）的座位，直接推进到下一活人，避免死锁
    if (game.finished.includes(p)) {
      const next = nextAliveSeat(p + 1, game.finished);
      if (next !== p) {
        setGame((prev) => {
          if (!prev) return prev;
          // 只在 current 仍然指向该已出完玩家时推进，避免竞态
          if (prev.current !== p) return prev;
          return { ...prev, current: next, turnStart: next };
        });
      }
      return;
    }
    timerRef.current = setTimeout(() => {
      // M4：三端统一 buildAIDecisionContext 组装（含历史/记牌/进贡上下文/capability），
      // 学习档案 evalParams 仅覆盖评估权重，不动难度梯度、失误概率与能力位。
      const decision = aiDecide(buildAIDecisionContext(game, p, {
        difficulty: actualDifficulty,
        // 测试实例隔离学习档案，走四档原生配置，保双端同源确定性。
        configOverride: testHook.enabled ? undefined : learningProfile?.evalParams,
        proTactics: true,
      }));
      // 统计 AI 使用炸弹次数（用于学习档案）
      if (decision.play && decision.play.length >= 4) {
        const ranks = new Set(decision.play.map(c => c.k !== undefined ? 99 : c.r));
        if (ranks.size === 1) bombsUsedRef.current++;
      }
      dispatchTurn(p, decision.play, { reason: decision.reason, tactics: decision.tactics });
    }, aiThinkDelayMs(actualDifficulty));
    return () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [game, dispatchTurn, lastPlayInfo, actualDifficulty, learningProfile?.evalParams, tributeGate]);

  // 对手思考中提示（AI 回合期间）；进贡/还贡环节未确认时不显示思考态
  useEffect(() => {
    if (!game || game.phase !== 'playing' || game.current === 0 || tributeGate) { setThinkingSeat(null); return; }
    setThinkingSeat(game.current);
    return () => setThinkingSeat(null);
  }, [game?.current, game?.phase, tributeGate]);

  // 由“排序后的手牌”派生（memo，避免每次渲染重排 27 张）
  const sortedHand = useMemo(() => {
    const lv = game ? game.level : 2;
    return [...me].sort((a, b) => {
      const va = cardVal(a, lv);
      const vb = cardVal(b, lv);
      if (va !== vb) return vb - va;
      if (a.k !== undefined && b.k !== undefined) return b.k! - a.k!;
      return a.s < b.s ? -1 : 1;
    });
  }, [me, game?.level]);

  // 理牌分组（memo：仅手牌/级别/方案变化时重算）
  const groupedHand = useMemo(
    () => (game ? groupHand(me, game.level, sortScheme) : []),
    [me, game?.level, sortScheme],
  );

  // 窄屏（竖屏手机）：手牌拆两行，步长翻倍 → 角标不再被下一张压掉
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // 窄屏：每行最多 9 张 → 步长可达牌宽 85%（参考图可见率），角标不再被压
  const handRows = useMemo(() => {
    if (!narrow || sortedHand.length <= 9) return [sortedHand];
    const rowCount = Math.ceil(sortedHand.length / 9);
    const per = Math.ceil(sortedHand.length / rowCount);
    const rows: GCard[][] = [];
    for (let i = 0; i < sortedHand.length; i += per) rows.push(sortedHand.slice(i, i + per));
    return rows;
  }, [sortedHand, narrow]);

  // 手牌坞实测高度 → 写进 --gd-hand-h，让悬浮操作区始终贴在牌面上方
  const [handEl, setHandEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const table = tableRef.current;
    if (!handEl || !table) return;
    const apply = () => table.style.setProperty('--gd-hand-h', `${Math.round(handEl.getBoundingClientRect().height)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(handEl);
    return () => ro.disconnect();
  }, [handEl]);

  // 悬浮操作区实测高度 → --gd-actions-h；.gd-table 底部按「手牌 + 操作区」让位，避免南出牌区被压
  const [actionsEl, setActionsEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const table = tableRef.current;
    if (!actionsEl || !table) return;
    const apply = () => table.style.setProperty('--gd-actions-h', `${Math.round(actionsEl.getBoundingClientRect().height)}px`);
    apply();
    const ro = new ResizeObserver(apply);
    ro.observe(actionsEl);
    return () => ro.disconnect();
  }, [actionsEl]);

  // 新一局/进贡后手牌变多 → 清空上一次的预选，避免残留 id 选错牌
  useEffect(() => {
    const len = me.length;
    if (len > lastHandLenRef.current) setSelected([]);
    lastHandLenRef.current = len;
  }, [me.length]);

  // 结算：胜利烟花 + 音效（每局只触发一次）
  useEffect(() => {
    if (!game || game.phase !== 'over') { winFxRef.current = false; return; }
    if (winFxRef.current) return;
    winFxRef.current = true;
    // 打 A 局只有双上过 A（winnerTeam===0）才算胜；普通局按头游所属队判定，避免「打 A 未过」仍放烟花
    const myWin = game.winnerTeam != null
      ? game.winnerTeam === 0
      : levelBeforeRef.current !== 14 && game.finished.length > 0 && (game.finished[0] === 0 || game.finished[0] === 2);
    if (myWin) playGdSfx('win'); else playGdSfx('lose');
    if (myWin && tableRef.current) {
      try { playGdWinEffect(tableRef.current); } catch { /* 特效失败不影响结算 */ }
    }
  }, [game?.phase, game?.finished]);

  const levelName = game ? rankName(game.level) : '-';

  // 各家剩余牌数
  const counts = game ? game.hands.map((h) => h.length) : [0, 0, 0, 0];
  const myTeamCount = game ? counts[0] + counts[2] : 0;
  const oppTeamCount = game ? counts[1] + counts[3] : 0;

  // 出牌区只显示每位玩家当前轮（roundId 匹配）最近一手；上一轮记录即使残留也不显示，一圈结束整体清空
  const roundPlaysOf = (p: number) => {
    if (!game || game.roundPlays.length === 0) return [];
    const mine = game.roundPlays.filter((pl) => pl.player === p && pl.roundId === game.roundId);
    return mine.length > 0 ? [mine[mine.length - 1]] : [];
  };
  const renderRoundPlays = (p: number) => {
    if (!game) return null;
    const plays = roundPlaysOf(p);
    if (plays.length === 0) return null;
    return (
      <div className="gd-play-area">
        {plays.map((pl) => {
          const isLatest = game.lastPlayBy === pl.player && !game.roundEnded;
          const info = analyzePlay(pl.cards, game.level);
          return (
            <div
              key={`${pl.player}-${pl.cards[0]?.id ?? 0}-${pl.cards.length}`}
              className={`gd-play-hand ${isLatest ? 'gd-latest' : ''}`}
            >
              <span className="gd-play-hand-name">{NAMES[pl.player]}</span>
              <div className="gd-play-cards-row">
                {pl.cards.map((c) => (
                  <GuandanCardFace key={c.id} card={c} level={game.level} size="mini" />
                ))}
              </div>
              {info && <span className="gd-play-type">{describePlay(info)}</span>}
            </div>
          );
        })}
      </div>
    );
  };

  // 点击理牌分组名称：整组选中（已全选则取消）
  const selectGroup = (cards: GCard[]) => {
    const ids = cards.map((c) => c.id);
    const all = ids.every((id) => selected.includes(id));
    setSelected((prev) => (all ? prev.filter((id) => !ids.includes(id)) : ids));
    if (!all) { playGdSfx('select'); gdVibrate(8); }
  };

  // 选牌不再受轮次限制：等对手时也能理牌/预选，轮到自己直接出（doPlay 已有 isMyTurn 守门）
  const toggleCard = useCallback((id: number) => {
    if (dealing) return;
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    playGdSfx('select');
    gdVibrate(8);
  }, [dealing]);

  const toggleSfx = () => {
    const next = !sfxOn;
    setSfxOn(next);
    setGdSfxOn(next);
  };
  const toggleVib = () => {
    const next = !vibOn;
    setVibOn(next);
    setGdVibrateOn(next);
  };

  const canPass = game?.lastPlay != null && isMyTurn;

  if (!game) return <div className="module-loading">发牌中…</div>;

  // 头游：第一个出完牌的玩家；对家（搭档）= 头游 ^ 2（0↔2、1↔3）
  // 明牌规则：仅本方（我方 0 或队友 2）头游时，把本队另一人的剩余手牌明牌给本方看；对手头游不泄露对手牌
  const headSeat = game.finished.length > 0 ? game.finished[0] : -1;
  const partnerSeat = headSeat >= 0 ? headSeat ^ 2 : -1;
  const showPartnerCards = headSeat >= 0 && (headSeat === 0 || headSeat === 2) && partnerSeat !== 0;

  // 结算名次：finished 顺序；双下提前结束时按剩余手牌数补齐 3、4 名
  const finalOrder = (() => {
    const order = [...game.finished];
    if (order.length < 4) {
      const rest = [0, 1, 2, 3]
        .filter((s) => !order.includes(s))
        .sort((a, b) => game.hands[a].length - game.hands[b].length);
      order.push(...rest);
    }
    return order;
  })();
  // 胜方：打 A 局须双上过 A（winnerTeam===0）；普通局头游所在队即胜
  const myTeamWin = game.winnerTeam != null
    ? game.winnerTeam === 0
    : levelBeforeRef.current !== 14 && finalOrder.length > 0 && (finalOrder[0] === 0 || finalOrder[0] === 2);

  // 对家明牌（头游后统一渲染，人机 / 联机共用同一套小牌面）
  const renderPartnerCards = (seat: number) => {
    if (!showPartnerCards || partnerSeat !== seat) return null;
    return (
      <div className="gd-partner-cards">
        <span className="gd-partner-label">🤝 对家牌面</span>
        <div className="gd-partner-cards-row">
          {game.hands[seat].map((c) => (
            <GuandanCardFace key={c.id} card={c} level={game.level} size="mini" />
          ))}
          {game.hands[seat].length === 0 && <span className="gd-partner-empty">已出完</span>}
        </div>
      </div>
    );
  };

  // 席位剩余张数（始终显示 + 环形进度）
  const seatCount = (seat: number) => {
    if (game.finished.includes(seat)) return null;
    const n = counts[seat];
    return (
      <span
        className={`gd-seat-count ${n <= 10 ? 'gd-count-low' : ''}`}
        style={{ ['--p' as string]: Math.round((n / 27) * 100) } as CSSProperties}
      >
        {n} 张
      </span>
    );
  };

  // 扇形/弧线：每行独立计算（窄屏两行时每行各自成弧）
  const arcOf = (row: GCard[]) => (i: number) => {
    if (row.length < 8) return 0;
    const m = (row.length - 1) / 2;
    const t = m === 0 ? 0 : (i - m) / m;
    return Math.round(t * t * (row.length >= 20 ? 5 : 4));
  };
  const fanOf = (len: number) => (len >= 20 ? 0.35 : len >= 12 ? 0.55 : 0.8);

  return (
    <div ref={tableRef} className={`gd-table gd3-stage ${floating ? 'gd-floating' : ''} ${!isMyTurn ? 'gd-watching' : ''}`} onClick={requestFullscreenOnGesture}>
      {/* 独立全屏舞台：左上角 ☰ 菜单（理牌/提示/记录/重开/退出） */}
      {(
        <>
          <button
            className={`gd-top-handle ${menuOpen ? 'active' : ''}`}
            onClick={(e) => { e.stopPropagation(); setMenuOpen((v) => !v); }}
            title="游戏功能"
            aria-label="游戏功能"
          >
            <span className="gd-handle-bar" />
            <span className="gd-handle-bar" />
            <span className="gd-handle-bar" />
          </button>
          {/* 浮动态下 .app-header 被 CSS 隐藏，牌桌内常驻可见的返回入口（D-01） */}
          <button
            className="home-back-btn gd-home-back"
            onClick={(e) => { e.stopPropagation(); handleExit(); }}
            title="返回首页"
            aria-label="返回首页"
          >🏠 首页</button>
          <div className={`gd-menu-panel ${menuOpen ? 'open' : ''}`} onClick={(e) => e.stopPropagation()}>
            <div className="gd-menu-grid">
              <button
                className="gd-menu-btn"
                onClick={() => {
                  doOneKeySort();
                  setMenuOpen(false);
                }}
              >
                {sortMode === 'rank' ? '🃏 一键理牌' : `🔄 方案${sortScheme + 1}/4`}
              </button>
              <button
                className="gd-menu-btn"
                onClick={() => {
                  setMenuOpen(false);
                  if (!openGameWindow('gd-ai')) {
                    setHintMsg('浏览器拦截了独立窗口，请允许本站弹出窗口后重试');
                    if (hintMsgTimerRef.current) clearTimeout(hintMsgTimerRef.current);
                    hintMsgTimerRef.current = setTimeout(() => setHintMsg(''), 3000);
                  }
                }}
              >
                🪟 独立窗口
              </button>
              <button className="gd-menu-btn" onClick={() => {
                setMenuOpen(false);
                try { enterFullscreen(); } catch { /* 忽略 */ }
                requestStandaloneGuide();
              }}>
                📱 全屏游玩
              </button>
              <button className="gd-menu-btn" onClick={() => { applyHint(); setMenuOpen(false); }} disabled={!isMyTurn}>
                💡 提示
              </button>
              <button className="gd-menu-btn" onClick={() => { setShowHistory(true); setMenuOpen(false); }}>
                📋 牌局记录
              </button>
              <button className="gd-menu-btn" onClick={() => { setMenuOpen(false); setShowRules(true); }}>
                📖 规则速查
              </button>
              <button className="gd-menu-btn" onClick={() => { startNew(game.level, game.aStrikes || 0, game.tributePlan, game.phase === 'over' ? game.finished[0] : undefined); setMenuOpen(false); }}>
                🔄 重新发牌
              </button>
              <button
                className={`gd-menu-btn gd-menu-toggle ${sfxOn ? '' : 'gd-menu-off'}`}
                onClick={toggleSfx}
                aria-pressed={sfxOn}
              >
                {sfxOn ? '🔊 音效开' : '🔇 音效关'}
              </button>
              <button
                className={`gd-menu-btn gd-menu-toggle ${vibOn ? '' : 'gd-menu-off'}`}
                onClick={toggleVib}
                aria-pressed={vibOn}
              >
                {vibOn ? '📳 震动开' : '📴 震动关'}
              </button>
              <button className="gd-menu-btn danger" onClick={handleExit}>
                {exitLabel}
              </button>
            </div>
            {/* 单机四档手动难度选择器（?test=1 测试实例强制 master，不显示） */}
            {!testHook.enabled && (
              <div className="gd-difficulty-picker" role="group" aria-label="AI 难度">
                <span className="gd-difficulty-title">AI 难度 · {GD_DIFFICULTY_RANK[actualDifficulty].label}</span>
                <div className="gd-difficulty-row">
                  <button
                    className={`gd-difficulty-btn ${aiDifficulty === 'auto' ? 'active' : ''}`}
                    onClick={() => setAiDifficulty('auto')}
                    aria-pressed={aiDifficulty === 'auto'}
                    title="根据 ELO 与连胜自动匹配"
                  >自适应</button>
                  {(['easy', 'medium', 'hard', 'master'] as GDAIDifficulty[]).map((d) => (
                    <button
                      key={d}
                      className={`gd-difficulty-btn ${aiDifficulty === d ? 'active' : ''}`}
                      onClick={() => setAiDifficulty(d)}
                      aria-pressed={aiDifficulty === d}
                      title={GD_DIFFICULTY_RANK[d].description}
                    >{GD_DIFFICULTY_RANK[d].label}</button>
                  ))}
                </div>
              </div>
            )}
            <div className="gd-menu-hint">点击棋盘任意位置关闭面板</div>
          </div>
        </>
      )}
      {/* 顶部状态条 */}
      <div className="gd-topbar">
        <span className="gd-info">🎯 打 <b className="gd-level">{levelName}</b></span>
        <span className="gd-info" title="红桃级牌可按点数替代同点牌组成牌型（王与级牌规则见规则速查）">🃏 变牌 <b className="gd-wild-gold">红桃{levelName}</b></span>
        <span className="gd-info">我方 <b>{myTeamCount}</b> 张</span>
        <span className="gd-info">对方 <b>{oppTeamCount}</b> 张</span>
        <span className="gd-info gd-hud-ai" title={`AI 段位 ${GD_DIFFICULTY_RANK[actualDifficulty].label} · ELO ${learningProfile?.playerElo ?? 1200} · ${learningProfile?.winStreak ?? 0} 连胜`}>
          🤖 <b>{GD_DIFFICULTY_RANK[actualDifficulty].label}</b>
          {!testHook.enabled && learningProfile && (
            <> · ELO <b>{learningProfile.playerElo}</b> · {learningProfile.winStreak} 连胜</>
          )}
        </span>
      </div>
      {game.gongMessage && <div className="gd-gong-bar">{game.gongMessage}</div>}

      {/* 玩家信息区 + 四方位出牌区 */}
      <div className="gd-seats">
        {/* 队友（上·北） */}
        <div className={`gd-seat gd-seat-top ${game.current === 2 ? 'gd-active' : ''}`}>
          <span className="gd-seat-name">🤝 队友<em className="gd-rank">宗师III</em></span>
          {headSeat === 2 && <span className="gd-head-tag">🏆 头游</span>}
          {seatCount(2)}
          {thinkingSeat === 2 && <span className="gd-seat-thinking"><i /><i /><i /></span>}
          {game.roundPass.includes(2) && <span className="gd-pass-tag">不出</span>}
          {game.finished.includes(2) && <span className="gd-finished-tag">已出完</span>}
        </div>
        {renderPartnerCards(2)}
        <div className="gd-play-area gd-play-north">{renderRoundPlays(2)}</div>
        {/* 对手（左·西 / 右·东） + 中央轮状态 */}
        <div className="gd-side-row">
          <div className="gd-side-col">
            <div className={`gd-seat gd-seat-left ${game.current === 3 ? 'gd-active' : ''}`}>
              <span className="gd-seat-name">😈 对手B<em className="gd-rank">大师IV</em></span>
              {headSeat === 3 && <span className="gd-head-tag">🏆 头游</span>}
              {seatCount(3)}
              {thinkingSeat === 3 && <span className="gd-seat-thinking"><i /><i /><i /></span>}
              {game.roundPass.includes(3) && <span className="gd-pass-tag">不出</span>}
              {game.finished.includes(3) && <span className="gd-finished-tag">已出完</span>}
            </div>
            {renderPartnerCards(3)}
            <div className="gd-play-area gd-play-west">{renderRoundPlays(3)}</div>
          </div>
          <div className="gd-center-play">
            {game.phase === 'over' ? <span className="gd-freetext">{game.resultText}</span> :
              game.lastPlay ? <span className="gd-freetext">跟牌：{NAMES[game.lastPlay.player]}</span> :
              <span className="gd-freetext">自由出牌</span>}
          </div>
          <div className="gd-side-col">
            <div className={`gd-seat gd-seat-right ${game.current === 1 ? 'gd-active' : ''}`}>
              <span className="gd-seat-name">😈 对手A<em className="gd-rank">大师II</em></span>
              {headSeat === 1 && <span className="gd-head-tag">🏆 头游</span>}
              {seatCount(1)}
              {thinkingSeat === 1 && <span className="gd-seat-thinking"><i /><i /><i /></span>}
              {game.roundPass.includes(1) && <span className="gd-pass-tag">不出</span>}
              {game.finished.includes(1) && <span className="gd-finished-tag">已出完</span>}
            </div>
            {renderPartnerCards(1)}
            <div className="gd-play-area gd-play-east">{renderRoundPlays(1)}</div>
          </div>
        </div>
      </div>

      {/* 操作区 */}
      <div
        key={invalidAt}
        ref={setActionsEl}
        className={`gd-actions ${game.finished.includes(0) ? 'gd-actions-finished' : ''} ${invalidAt ? 'gd-shake' : ''}`}
      >
        <span className="gd-turn-hint" aria-live="polite">
          {game.phase === 'over' ? game.resultText
            : tributeGate ? '📮 请先确认进贡 / 还贡环节，确认后才能出牌'
            : game.finished.includes(0)
              ? (headSeat === 0
                ? '🏆 你已头游！' + (game.finished.length < 4 ? ' 明牌查看对家剩余牌' : '')
                : `✅ 你已${game.finished.indexOf(0) + 1}游，等待其他玩家…`)
              : isMyTurn
                ? (selectedCards.length === 0
                  ? (hasBeat ? '🖐 轮到你出牌（选牌后点"出牌"或"提示"）'
                    : '🙅 没有牌大过上家（可点"不出"过牌）')
                  : (canPlay ? '🖐 轮到你出牌（选牌后点"出牌"）'
                    : game.lastPlay
                      ? `🙅 没有牌大过上家（可点"不出"过牌）${illegalReason}`
                      : '🖐 轮到你出牌'))
                : selectedCards.length > 0
                  ? `已选 ${selectedCards.length} 张 · 轮到你即可出牌`
                  : `等待 ${NAMES[game.current]} 出牌…`}
        </span>
        {hintMsg && <span className="gd-hint-msg" role="status">{hintMsg}</span>}
        {/* 选牌即识别牌型：是什么牌型 / 能不能压 */}
        {selText && (
          <span className={`gd-sel-chip ${selInfo && selBeats ? '' : 'gd-sel-bad'}`}>{selText}</span>
        )}
        {/* 已出完玩家：完全隐藏出牌操作按钮，避免误触和混淆 */}
        {!game.finished.includes(0) && game.phase === 'playing' && (
          <>
            <button className="gd-btn gd-btn-pass" onClick={doPass} disabled={!canPass}>不出</button>
            <button className="gd-btn gd-btn-hint" onClick={applyHint} disabled={!isMyTurn}>提示</button>
            <button className="gd-btn gd-btn-play gd-btn-primary" onClick={() => doPlay()} disabled={!canPlay}>出牌</button>
          </>
        )}
        {/* 已出完玩家：理牌/恢复理牌对已无手牌的玩家无意义，一并隐藏 */}
        {!game.finished.includes(0) && (
          <button
            className="gd-btn gd-btn-sort"
            onClick={doOneKeySort}
          >
            {sortMode === 'rank' ? '一键理牌' : `方案${sortScheme + 1}/4`}
          </button>
        )}
        {!game.finished.includes(0) && sortMode === 'grouped' && (
          <button className="gd-btn gd-btn-sort gd-btn-restore" onClick={restoreSort}>↩️ 恢复理牌</button>
        )}
      </div>

      {/* 我方（南）出牌区：手牌上方 */}
      <div className="gd-play-area gd-play-south">{renderRoundPlays(0)}</div>

      {/* 手牌区：按类型竖排 / 普通排序（27 张自适应单行 + 扇形 + 选中留缝） */}
      {sortMode === 'grouped' ? (
        <div className="gd-hand gd-hand-grouped" ref={setHandEl}>
          {groupedHand.map((g, gi) => (
            <div className="gd-hand-group" key={gi}>
              <div className="gd-hand-group-cards">
                {g.cards.map((c, ci) => (
                  <GuandanCardFace
                    key={c.id}
                    card={c}
                    level={game.level}
                    selected={selected.includes(c.id)}
                    dealIndex={ci}
                    onToggle={toggleCard}
                  />
                ))}
              </div>
              <span
                className={`gd-hand-group-label ${g.cards.every((c) => selected.includes(c.id)) ? 'gd-group-selected' : ''}`}
                onClick={() => selectGroup(g.cards)}
              >
                {g.label}
              </span>
            </div>
          ))}
          {me.length === 0 && <div className="gd-hand-empty">牌已出完</div>}
        </div>
      ) : (
        <div ref={setHandEl} className={`gd-hand ${dealing ? 'gd-dealing' : ''}`}>
          {handRows.map((row, ri) => (
            <div
              className="gd-hand-row"
              key={ri}
              style={{ ['--gd-n' as string]: row.length } as CSSProperties}
            >
              {row.map((c, i) => (
                <GuandanCardFace
                  key={c.id}
                  card={c}
                  level={game.level}
                  selected={selected.includes(c.id)}
                  dealIndex={ri * 14 + i}
                  shift={row.slice(0, i).filter((x) => selected.includes(x.id)).length * 9}
                  rotate={(i - (row.length - 1) / 2) * fanOf(row.length)}
                  arc={arcOf(row)(i)}
                  onToggle={toggleCard}
                />
              ))}
            </div>
          ))}
          {sortedHand.length === 0 && <div className="gd-hand-empty">牌已出完</div>}
        </div>
      )}

      {/* 牌局记录面板：容器内居中显示，遮罩仅覆盖棋盘 */}
      {showHistory && (
        <div
          className="gd-overlay"
          role="button"
          tabIndex={0}
          aria-label="关闭牌局记录"
          onClick={() => setShowHistory(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowHistory(false);
            }
          }}
        >
          <div className="gd-overlay-card gd-history-card" role="dialog" aria-modal="true" aria-label="牌局记录" onClick={(e) => e.stopPropagation()}>
            <h2>📋 牌局记录</h2>
            {historyList.length === 0 ? (
              <p className="gd-history-empty">暂无对局记录，完成一局掼蛋后自动保存（最近 10 局）</p>
            ) : (
              <div className="gd-history-list">
                {historyList.map((rec) => (
                  <div key={rec.id} className={`gd-history-item ${rec.result === 'win' ? 'gd-history-win' : 'gd-history-loss'}`}>
                    <div className="gd-history-head">
                      <span className="gd-history-result">{rec.result === 'win' ? '🏆 胜' : '💔 负'}</span>
                      <span className="gd-history-text">{rec.resultText}</span>
                      <span className="gd-history-meta">过 {rankName(rec.level)} · {rec.moves.length} 手 · {new Date(rec.ts).toLocaleString()}</span>
                    </div>
                    <div className="gd-history-moves">
                      {rec.moves.map((m, i) => (
                        <span key={i} className="gd-history-move">
                          <b>{SEAT_NAMES_SHORT[m.player]}</b>
                          {m.action === 'pass' ? ' 过' : ` ${m.type ?? ''}${m.cards ? `[${m.cards.join(' ')}]` : ''} →${m.countAfter}张`}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div className="gd-overlay-btns">
              {historyList.length > 0 && <button className="gd-btn gd-btn-primary" onClick={exportHistory}>⬇️ 导出记录</button>}
              <button className="gd-btn" onClick={() => setShowHistory(false)}>关闭</button>
            </div>
          </div>
        </div>
      )}

      {/* U7 局内规则速查：轻量弹层，绝不路由跳转，关闭后牌局不中断 */}
      {showRules && (
        <div
          className="gd-overlay gd-rules-overlay"
          role="button"
          tabIndex={0}
          aria-label="关闭规则速查"
          onClick={() => setShowRules(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setShowRules(false);
            }
          }}
        >
          <div className="gd-overlay-card gd-rules-card" role="dialog" aria-modal="true" aria-label="掼蛋规则速查" onClick={(e) => e.stopPropagation()}>
            <button className="gd-rules-close" onClick={() => setShowRules(false)} aria-label="关闭规则速查">✕</button>
            <h2>📖 掼蛋规则速查</h2>
            <div className="gd-rules-body">
              <div className="gd-rules-sec">
                <b>级牌与变牌</b>
                <p>从 2 打起逐级升级；当前级牌为「{levelName}」，其中<b>红桃{levelName}</b>为变牌，可按点数替代同点牌组成牌型（不能当大小王）。</p>
              </div>
              <div className="gd-rules-sec">
                <b>牌型与压制</b>
                <p>单张 / 对子 / 三张 / 三带二 / 顺子 / 连对 / 钢板需<b>同牌型同张数且点数更大</b>；炸弹（4 张同点）、同花顺（5 张以上同花连续）、王炸（四张王）可压制普通牌型，三者按「炸弹 &lt; 同花顺 &lt; 王炸」及张数/点数比大小。</p>
                <p>对子中<b>对小王 &gt; 对级牌、对大王 &gt; 对小王</b>；大小王不能混搭成对，红桃级牌（逢人配）也不能变王。</p>
              </div>
              <div className="gd-rules-sec">
                <b>接风与进贡</b>
                <p>一家出完牌且无人能压时，由其队友接风获得出牌权；每局末游向头游进贡最大牌（红桃级牌不进贡），双下时三游另向二游进贡；受贡方可自行选择一张 ≤10 的非变牌还贡（默认最小），下游合计持有两张大王可抗贡。进贡后由进贡者先出（双下由进贡大牌者先出），抗贡则由头游先出。</p>
              </div>
              <div className="gd-rules-sec">
                <b>打 A 与胜负</b>
                <p>打到 A 时须<b>双上（同队头游 + 二游）</b>才能过 A 获胜；任一人先过 A 需队友配合再次双上。</p>
              </div>
            </div>
            <div className="gd-overlay-btns">
              <button className="gd-btn gd-btn-primary" onClick={() => setShowRules(false)}>知道了</button>
            </div>
          </div>
        </div>
      )}

      {/* 进贡/还贡确认门控：确认前禁止出牌与 AI 调度（抗贡同样需确认）；真人受贡方可在弹层内改选还贡牌 */}
      {game.phase === 'playing' && tributeGate && (
        <GuandanTributeGate
          info={tributeGate}
          names={NAMES}
          level={game.level}
          onConfirm={() => setTributeGate(null)}
          hand={game.hands[0]}
          returnSeat={0}
          onReturnChoice={(cardId) => {
            const r = gdSetTributeReturn(game, 0, cardId);
            if (r.ok) {
              setGame(r.state);
              setTributeGate(r.state.tributeInfo ?? null);
            }
          }}
        />
      )}

      {/* 结算/升级弹层：独立组件（名次榜 + 升级 + 连胜/ELO + 复盘） */}
      {game.phase === 'over' && (
        <div className="gd-overlay">
          <div className={`gd-overlay-card ${myTeamWin ? 'gd-overlay-win-card' : ''}`}>
            <GuandanResultPanel
              resultText={game.resultText}
              level={game.level}
              levelBefore={levelBeforeRef.current}
              win={myTeamWin}
              order={finalOrder.map((seat) => ({ name: NAMES[seat], mine: seat === 0 || seat === 2 }))}
              moves={recordRef.current}
              seatNames={NAMES}
              profile={learningProfile}
              aiDifficultyLabel={testHook.enabled ? '大师级（测试）' : `${GD_DIFFICULTY_RANK[actualDifficulty].label}${aiDifficulty === 'auto' ? ' · 自适应' : ''}`}
              rankLabel={GD_DIFFICULTY_RANK[actualDifficulty].label}
              nextLabel="开始下一局"
              tributePreview={gdTributePreview(game.tributePlan, NAMES)}
              onNext={() => startNew(game.level, game.aStrikes || 0, game.tributePlan, game.finished[0])}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default GuandanGame;
