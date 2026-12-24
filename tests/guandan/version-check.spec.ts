import { describe, it, expect } from 'vitest';
import { shouldShowUpdateNotice, currentBuildId } from '../../src/utils/versionCheck';

describe('versionCheck 新版本提示判定', () => {
  it('仅当远端 id 存在且与本地不同才提示；网络失败/缺省/一致均不提示', () => {
    expect(shouldShowUpdateNotice('old', 'new')).toBe(true);
    expect(shouldShowUpdateNotice('same', 'same')).toBe(false);
    expect(shouldShowUpdateNotice('old', null)).toBe(false);
    expect(shouldShowUpdateNotice('old', undefined)).toBe(false);
    expect(shouldShowUpdateNotice('old', '')).toBe(false);
    expect(shouldShowUpdateNotice('', 'new')).toBe(false);
    expect(shouldShowUpdateNotice('dev', 'new')).toBe(true); // dev 由 startVersionWatcher 在入口短路
  });

  it('currentBuildId 在未注入构建常量时回退 dev', () => {
    // Vitest 环境没有 vite define 注入 → 安全回退，不抛 ReferenceError
    expect(currentBuildId()).toBe('dev');
  });
});
