import { beforeEach, describe, expect, it, vi } from 'vitest';

const config: { consumerStripeSecretKey?: string; stripeSecretKey?: string } = {};
vi.stubGlobal('useRuntimeConfig', () => config);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
const stripeCtor = vi.fn();
vi.mock('stripe', () => ({ default: stripeCtor }));
vi.mock('firebase-admin/firestore', () => ({ getFirestore: vi.fn() }));

const { getConsumerStripe, resetConsumerStripe } = await import('../stripe');

beforeEach(() => {
  resetConsumerStripe();
  stripeCtor.mockClear();
  config.consumerStripeSecretKey = 'rk_test_consumer';
  config.stripeSecretKey = 'sk_test_bmr';
});

describe('getConsumerStripe', () => {
  it('builds one client from the Am I Underpaid key, on the pinned API version', () => {
    expect(getConsumerStripe()).toBe(getConsumerStripe());
    expect(stripeCtor).toHaveBeenCalledTimes(1);
    expect(stripeCtor).toHaveBeenCalledWith('rk_test_consumer', {
      apiVersion: '2026-03-25.dahlia'
    });
  });

  it("500s without its key, and never falls back to Benchmark My Role's", () => {
    config.consumerStripeSecretKey = undefined;
    expect(() => getConsumerStripe()).toThrow(
      expect.objectContaining({ statusCode: 500, statusMessage: 'Credits are misconfigured.' })
    );
    expect(stripeCtor).not.toHaveBeenCalled();
  });
});
