import type { Plan } from '../database/schema/index.js';

export interface PlanLimits {
  aiRepliesPerMonth: number;
  documents: number;
  storageBytes: number;
  chunks: number;
  members: number;
  webhookEndpoints: number;
  conversationRetentionDays: number;
}

const MEGABYTE = 1024 * 1024;
const GIGABYTE = 1024 * MEGABYTE;

export const PLAN_LIMITS: Readonly<Record<Plan, PlanLimits>> = {
  free: {
    aiRepliesPerMonth: 100,
    documents: 5,
    storageBytes: 50 * MEGABYTE,
    chunks: 2000,
    members: 2,
    webhookEndpoints: 1,
    conversationRetentionDays: 30,
  },
  pro: {
    aiRepliesPerMonth: 2000,
    documents: 100,
    storageBytes: GIGABYTE,
    chunks: 40_000,
    members: 10,
    webhookEndpoints: 5,
    conversationRetentionDays: 365,
  },
};

export const PLAN_PRICES_USD_MONTHLY: Readonly<Record<Plan, number>> = { free: 0, pro: 19 };

export const limitsFor = (plan: Plan): PlanLimits => PLAN_LIMITS[plan];
