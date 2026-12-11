// GET /api/developer/plans (openspec api-keys-metering-billing, task 7.6): the public, non-secret
// plan summary the pricing page and dashboard render, so prices live only in server/utils/api/plans.ts.
import { OVERAGE_GBP_PER_1000, PLAN_LEVELS, PLANS } from '../../utils/api/plans';
import type { PlanFamily, PlanLevel } from '../../utils/api/plans';

export type PlanSummary = {
  level: PlanLevel;
  family: PlanFamily;
  priceGbp: number | null;
  monthlyIncluded: number | null;
  rps: number;
  maxKeys: number;
};

export type PlansResponse = {
  currency: 'GBP';
  overageGbpPer1000: number;
  /** False until paid plans launch (rollout task 8.4): the UI hides upgrade buttons. */
  checkoutEnabled: boolean;
  plans: PlanSummary[];
};

export default defineEventHandler((event): PlansResponse => {
  setResponseHeader(event, 'Cache-Control', 'public, max-age=300');
  return {
    currency: 'GBP',
    overageGbpPer1000: OVERAGE_GBP_PER_1000,
    checkoutEnabled: useRuntimeConfig().apiCheckoutEnabled === true,
    plans: PLAN_LEVELS.map((level) => {
      const { family, priceGbp, monthlyIncluded, rps, maxKeys } = PLANS[level];
      return { level, family, priceGbp, monthlyIncluded, rps, maxKeys };
    })
  };
});
