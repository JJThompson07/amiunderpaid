import Stripe from 'stripe';
import { STRIPE_API_VERSION } from '../api/billing';

/**
 * The Am I Underpaid Stripe client (openspec credits, design §2). Platform decision 2: credits
 * are sold through Am I Underpaid's own Stripe account, so this reads only
 * `consumerStripeSecretKey` and never falls back to Benchmark My Role's `stripeSecretKey`.
 * Pinned to the same API version as the API's billing. Imported by a script, so relative
 * imports only (CODE_STANDARDS §8).
 */

export { STRIPE_API_VERSION };

let client: Stripe | null = null;

export const getConsumerStripe = (): Stripe => {
  if (!client) {
    const key = useRuntimeConfig().consumerStripeSecretKey as string | undefined;
    if (!key) {
      throw createError({ statusCode: 500, statusMessage: 'Credits are misconfigured.' });
    }
    client = new Stripe(key, { apiVersion: STRIPE_API_VERSION });
  }
  return client;
};

/** Tests only: forget the client so the next call reads the config again. */
export const resetConsumerStripe = (): void => {
  client = null;
};
