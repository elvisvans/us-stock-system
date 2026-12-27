import type { Lang, MainTabId } from '../types/trading';
import { tr } from './i18n';

export interface MainNavTab {
  id: MainTabId;
  labelZh: string;
  labelEn: string;
  shortLabelZh: string;
  shortLabelEn: string;
}

/** Left-to-right primary nav order: Daily Brief → Screener → Live Pulse → Track & Tools. */
export const MAIN_NAV_TABS: readonly MainNavTab[] = [
  {
    id: 'brief',
    labelZh: '今日簡報',
    labelEn: 'Daily Brief',
    shortLabelZh: '簡報',
    shortLabelEn: 'Brief',
  },
  {
    id: 'screener',
    labelZh: '深度選股池',
    labelEn: 'Screener',
    shortLabelZh: '選股池',
    shortLabelEn: 'Screen',
  },
  {
    id: 'pulse',
    labelZh: '盤中雷達',
    labelEn: 'Live Pulse',
    shortLabelZh: '雷達',
    shortLabelEn: 'Pulse',
  },
  {
    id: 'track',
    labelZh: '戰績與工具',
    labelEn: 'Track & Tools',
    shortLabelZh: '工具',
    shortLabelEn: 'Tools',
  },
] as const;

export const MAIN_TAB_ORDER: readonly MainTabId[] = MAIN_NAV_TABS.map((tab) => tab.id);

export function resolveMainNavTabs(lang: Lang): Array<{
  id: MainTabId;
  label: string;
  shortLabel: string;
}> {
  return MAIN_NAV_TABS.map((tab) => ({
    id: tab.id,
    label: tr(lang, tab.labelZh, tab.labelEn),
    shortLabel: tr(lang, tab.shortLabelZh, tab.shortLabelEn),
  }));
}
