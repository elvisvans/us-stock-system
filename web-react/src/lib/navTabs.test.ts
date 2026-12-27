import { describe, expect, it } from 'vitest';
import { MAIN_NAV_TABS, MAIN_TAB_ORDER, resolveMainNavTabs } from './navTabs';

describe('primary nav tab order', () => {
  it('places 深度選股池 second and 盤中雷達 third', () => {
    expect(MAIN_TAB_ORDER).toEqual(['brief', 'screener', 'pulse', 'track']);
    expect(MAIN_NAV_TABS.map((tab) => tab.labelZh)).toEqual([
      '今日簡報',
      '深度選股池',
      '盤中雷達',
      '戰績與工具',
    ]);
  });

  it('keeps the same order for English labels', () => {
    expect(MAIN_NAV_TABS.map((tab) => tab.labelEn)).toEqual([
      'Daily Brief',
      'Screener',
      'Live Pulse',
      'Track & Tools',
    ]);
    expect(resolveMainNavTabs('zh').map((tab) => tab.label)).toEqual([
      '今日簡報',
      '深度選股池',
      '盤中雷達',
      '戰績與工具',
    ]);
    expect(resolveMainNavTabs('en').map((tab) => tab.label)).toEqual([
      'Daily Brief',
      'Screener',
      'Live Pulse',
      'Track & Tools',
    ]);
  });
});
