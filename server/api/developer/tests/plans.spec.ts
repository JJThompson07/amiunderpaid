import { describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const setResponseHeader = vi.fn();
const config: { apiCheckoutEnabled?: boolean; apiKeyPepper?: string } = { apiKeyPepper: 'secret' };
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal('setResponseHeader', setResponseHeader);
vi.stubGlobal('useRuntimeConfig', () => config);
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const { default: handler } = (await import('../plans.get')) as unknown as {
  default: (event: H3Event) => Record<string, unknown>;
};
const event = {} as H3Event;

describe('GET /api/developer/plans', () => {
  it('lists every level with its public limits, cached briefly', () => {
    const body = handler(event) as { plans: { level: string }[] } & Record<string, unknown>;
    expect(body).toMatchObject({ currency: 'GBP', overageGbpPer1000: 1, checkoutEnabled: false });
    expect(body.plans.map((plan) => plan.level)).toEqual([
      'free',
      'hobby_5k',
      'hobby_15k',
      'hobby_30k',
      'team_50k',
      'team_100k',
      'team_250k',
      'enterprise'
    ]);
    expect(body.plans[1]).toEqual({
      level: 'hobby_5k',
      family: 'hobby',
      priceGbp: 5,
      monthlyIncluded: 5000,
      rps: 5,
      maxKeys: 1
    });
    expect(setResponseHeader).toHaveBeenCalledWith(event, 'Cache-Control', 'public, max-age=300');
  });

  it('says when checkout is on, and never exposes Stripe lookup keys or secrets', () => {
    config.apiCheckoutEnabled = true;
    const body = handler(event);
    expect(body.checkoutEnabled).toBe(true);
    expect(JSON.stringify(body)).not.toMatch(/bmr_api_|secret/);
  });
});
