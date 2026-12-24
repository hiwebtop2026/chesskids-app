/**
 * 线上新版本探测（Web 生产构建）
 *
 * 背景：GitHub Pages 对 index.html 固定返回 `cache-control: max-age=600`，
 * 且已打开的页面不会主动重新拉取 HTML/JS；用户若停留在旧页面，会继续跑旧规则
 * （例如已修复的进贡规则在新构建中生效，但旧页面看不到进贡预告、也不触发起贡）。
 *
 * 方案：构建时写入 dist/version.json（唯一 BUILD_ID），前端定时/回到前台时
 * 用带时间戳查询参数 + no-store 拉取最新 version.json；若与当前构建 id 不同，
 * 显示「新版本已发布 · 立即刷新」提示条，由用户决定何时刷新（不在对局中强制重载）。
 */

/** 当前页面构建 id（构建期常量；单测/未注入环境回退 dev） */
export function currentBuildId(): string {
  return typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : 'dev';
}

/** 纯判断：远端构建 id 存在且与本地不同才提示（网络失败返回 null 不提示） */
export function shouldShowUpdateNotice(localId: string, remoteId: string | null | undefined): boolean {
  return !!localId && !!remoteId && localId !== remoteId;
}

/** 拉取远端 version.json 的构建 id；任何失败静默返回 null */
export async function fetchRemoteBuildId(): Promise<string | null> {
  try {
    const url = new URL(`version.json?t=${Date.now()}`, document.baseURI).href;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    const id = (data as { id?: unknown } | null)?.id;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

export interface VersionWatchOptions {
  localId?: string;
  intervalMs?: number;
  /** 首屏后首次探测延迟（避免与首屏资源争抢） */
  initialDelayMs?: number;
}

/**
 * 启动版本探测并返回停止函数。
 * - 仅 http(s) 环境生效（Electron/本地文件跳过）
 * - 可见时每 intervalMs 检查一次；切回前台/网络恢复时立即检查
 * - 同一远端版本被用户点「稍后」后不再重复打扰；刷新页面或再次发版才重新提示
 */
export function startVersionWatcher(opts: VersionWatchOptions = {}): () => void {
  if (typeof window === 'undefined' || !/^https?:$/.test(window.location.protocol)) return () => {};
  const localId = opts.localId ?? currentBuildId();
  if (!localId || localId === 'dev') return () => {};
  const intervalMs = opts.intervalMs ?? 60_000;
  const initialDelayMs = opts.initialDelayMs ?? 2_500;

  let stopped = false;
  let checking = false;
  let dismissed: string | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let firstTimer: ReturnType<typeof setTimeout> | null = null;

  const removeBanner = () => {
    document.querySelector('[data-version-banner]')?.remove();
  };

  const showBanner = (remoteId: string) => {
    if (stopped || dismissed === remoteId || document.querySelector('[data-version-banner]')) return;
    const bar = document.createElement('div');
    bar.setAttribute('data-version-banner', remoteId);
    bar.setAttribute('role', 'status');
    bar.style.cssText = [
      'position:fixed',
      'right:12px',
      'bottom:calc(74px + env(safe-area-inset-bottom))',
      'z-index:99990',
      'display:flex',
      'align-items:center',
      'gap:8px',
      'padding:8px 10px 8px 12px',
      'border-radius:12px',
      'background:#173d2e',
      'color:#ffe3ab',
      'border:1px solid rgba(255,213,79,.45)',
      'box-shadow:0 6px 20px rgba(0,0,0,.35)',
      'font:600 12px/1.4 system-ui,sans-serif',
      'max-width:calc(100vw - 24px)',
    ].join(';');

    const text = document.createElement('span');
    text.textContent = '🔄 新版本已发布';

    const refresh = document.createElement('button');
    refresh.type = 'button';
    refresh.textContent = '立即刷新';
    refresh.style.cssText = 'background:#ffd54f;color:#1b3a2a;border:none;border-radius:8px;padding:5px 10px;font:700 12px system-ui,sans-serif;cursor:pointer;';
    refresh.addEventListener('click', () => window.location.reload());

    const later = document.createElement('button');
    later.type = 'button';
    later.textContent = '稍后';
    later.style.cssText = 'background:transparent;color:#cfe3d8;border:none;padding:5px 4px;font:500 12px system-ui,sans-serif;cursor:pointer;';
    later.addEventListener('click', () => {
      dismissed = remoteId;
      removeBanner();
    });

    bar.append(text, refresh, later);
    document.body.appendChild(bar);
  };

  const check = async () => {
    if (stopped || checking || document.visibilityState === 'hidden') return;
    checking = true;
    try {
      const remoteId = await fetchRemoteBuildId();
      if (!stopped && remoteId && shouldShowUpdateNotice(localId, remoteId)) showBanner(remoteId);
    } finally {
      checking = false;
    }
  };

  const onWake = () => {
    if (document.visibilityState === 'visible') void check();
  };

  timer = setInterval(() => void check(), intervalMs);
  firstTimer = setTimeout(() => void check(), initialDelayMs);
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('online', onWake);

  return () => {
    stopped = true;
    if (timer) clearInterval(timer);
    if (firstTimer) clearTimeout(firstTimer);
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('online', onWake);
    removeBanner();
  };
}
