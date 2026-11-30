import Stripe from 'stripe';
import { applyApiBillingEvent, isApiBillingEvent } from '~~/server/utils/api/billing';
import type { ApiBillingEvent } from '~~/server/utils/api/billing';
import { getFirestore } from 'firebase-admin/firestore';

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  const stripe = new Stripe(config.stripeSecretKey, {
    apiVersion: '2026-03-25.dahlia'
  });

  // The signature is computed over the raw body, so it must not be parsed first
  const rawBody = await readRawBody(event);
  const stripeSignature = getHeader(event, 'stripe-signature');

  let stripeEvent: Stripe.Event;
  try {
    stripeEvent = stripe.webhooks.constructEvent(
      rawBody as string,
      stripeSignature as string,
      config.stripeWebhookSecret
    );
  } catch {
    throw createError({ statusCode: 400, message: 'Invalid signature' });
  }

  // BenchmarkMyRole API subscriptions (openspec api-keys-metering-billing, design D6) carry
  // metadata.product = 'bmr_api'. applyApiBillingEvent writes api_accounts and the stripe_events
  // dedup marker in one transaction. Every other event (including any left over from the retired
  // territory product) is acknowledged so Stripe stops retrying it.
  if (isApiBillingEvent(stripeEvent)) {
    await applyApiBillingEvent(stripeEvent as Stripe.Event & ApiBillingEvent, {
      db: getFirestore()
    });
  }

  return { received: true };
});
