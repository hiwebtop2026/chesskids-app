/**
 * 掼蛋音效与触感反馈（Web Audio 合成，零外部音频素材）
 *
 * - 全部由振荡器 / 噪声实时合成，不引入任何版权素材，包体开销可忽略
 * - 音效：发牌、选牌、出牌、不出、炸弹、轮到你、倒计时、胜利、失败
 * - 震动：选牌轻震、炸弹强震（iOS 无 navigator.vibrate，自动静默）
 * - 开关持久化在独立键 gd_sfx / gd_vibrate，不影响象棋音效的 xiangqi_* 配置
 * - 浏览器自动播放策略：需在首次用户手势里调用 unlockGdAudio()
 */

export type GDSfxName =
  | 'deal' | 'select' | 'play' | 'pass' | 'bomb'
  | 'turn' | 'tick' | 'win' | 'lose' | 'click';

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
let unlocked = false;

const KEY_SFX = 'gd_sfx';
const KEY_VIB = 'gd_vibrate';

function loadPref(key: string, def: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? def : v === '1';
  } catch {
    return def;
  }
}

let sfxOn = loadPref(KEY_SFX, true);
let vibOn = loadPref(KEY_VIB, true);

export function isGdSfxOn() { return sfxOn; }
export function isGdVibrateOn() { return vibOn; }

export function setGdSfxOn(on: boolean) {
  sfxOn = on;
  try { localStorage.setItem(KEY_SFX, on ? '1' : '0'); } catch { /* 忽略 */ }
  if (on) { ensureCtx(); playGdSfx('click'); }
}

export function setGdVibrateOn(on: boolean) {
  vibOn = on;
  try { localStorage.setItem(KEY_VIB, on ? '1' : '0'); } catch { /* 忽略 */ }
  if (on) gdVibrate(12);
}

function ensureCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.75;
      master.connect(ctx.destination);
    } catch {
      ctx = null;
      master = null;
    }
  }
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => undefined);
  return ctx;
}

/** 首次用户手势解锁（音频 + 震动权限） */
export function unlockGdAudio() {
  if (unlocked) return;
  unlocked = true;
  ensureCtx();
}

function tone(
  freq: number,
  dur: number,
  opts: { type?: OscillatorType; vol?: number; delay?: number; glideTo?: number } = {},
) {
  const c = ctx;
  if (!c || !master) return;
  const { type = 'sine', vol = 0.3, delay = 0, glideTo } = opts;
  const t0 = c.currentTime + delay;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.03);
}

/** 短噪声（纸牌摩擦 / 爆裂感），用于发牌与炸弹 */
function noise(dur: number, vol: number, filterHz: number, delay = 0) {
  const c = ctx;
  if (!c || !master) return;
  if (!noiseBuf) {
    const len = Math.floor(c.sampleRate * 0.5);
    noiseBuf = c.createBuffer(1, len, c.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  const t0 = c.currentTime + delay;
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = filterHz;
  bp.Q.value = 0.9;
  const g = c.createGain();
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(bp);
  bp.connect(g);
  g.connect(master);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

/** 播放掼蛋音效（未解锁 / 已关闭时静默） */
export function playGdSfx(name: GDSfxName) {
  if (!sfxOn) return;
  const c = ensureCtx();
  if (!c || !master) return;
  switch (name) {
    case 'deal':
      // 纸牌滑动感：高频短噪声 + 轻木声
      noise(0.05, 0.16, 2600);
      tone(1180, 0.04, { type: 'triangle', vol: 0.08 });
      break;
    case 'select':
      tone(980, 0.045, { type: 'sine', vol: 0.16 });
      break;
    case 'play':
      noise(0.045, 0.2, 1700);
      tone(420, 0.09, { type: 'triangle', vol: 0.2, glideTo: 280 });
      break;
    case 'pass':
      tone(420, 0.1, { type: 'sine', vol: 0.14 });
      tone(320, 0.12, { type: 'sine', vol: 0.12, delay: 0.08 });
      break;
    case 'bomb':
      tone(150, 0.32, { type: 'sawtooth', vol: 0.28, glideTo: 60 });
      noise(0.22, 0.34, 700);
      tone(880, 0.18, { type: 'square', vol: 0.1, delay: 0.04 });
      break;
    case 'turn':
      tone(660, 0.09, { type: 'sine', vol: 0.16 });
      tone(880, 0.1, { type: 'sine', vol: 0.14, delay: 0.08 });
      break;
    case 'tick':
      tone(600, 0.04, { type: 'square', vol: 0.08 });
      break;
    case 'win':
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.26, { type: 'triangle', vol: 0.2, delay: i * 0.09 }));
      tone(1318, 0.5, { type: 'sine', vol: 0.12, delay: 0.36 });
      break;
    case 'lose':
      [440, 392, 330, 262].forEach((f, i) => tone(f, 0.32, { type: 'sine', vol: 0.16, delay: i * 0.13 }));
      break;
    case 'click':
      tone(720, 0.04, { type: 'sine', vol: 0.12 });
      break;
  }
}

/** 震动反馈（不支持的环境静默） */
export function gdVibrate(pattern: number | number[]) {
  if (!vibOn) return;
  try {
    navigator.vibrate?.(pattern);
  } catch { /* 忽略 */ }
}
