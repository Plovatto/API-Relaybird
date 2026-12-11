export const ANALYTICS_PERIODS = ['7d', '30d', '90d'] as const;

export type AnalyticsPeriod = (typeof ANALYTICS_PERIODS)[number];

export const DEFAULT_ANALYTICS_PERIOD: AnalyticsPeriod = '30d';

export const ANALYTICS_PERIOD_DAYS: Readonly<Record<AnalyticsPeriod, number>> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
};
