import { createHmac } from 'node:crypto';
import type { DocumentReference, Firestore } from 'firebase-admin/firestore';
import { useAdminFirestore } from '../firebase';

/**
 * The once-per-email record (openspec credits, design §1, §5). One doc per email, kept after the
 * account is deleted, so the 10 welcome credits and the free CV read never repeat for an email that
 * deletes its account and joins again. The id is an HMAC of the lower-cased email with a server
 * secret (emails are easy to guess, so a plain hash could be reversed); the doc holds only the
 * two flags and their dates, never the email.
 */
export const CONSUMER_EMAIL_CLAIMS_COLLECTION = 'consumer_email_claims';

export type ConsumerEmailClaim = {
  welcomeCreditsGranted: boolean;
  welcomeCreditsGrantedAt: string | null;
  freeCvReadUsed: boolean;
  freeCvReadUsedAt: string | null;
};

const configSecret = (): string => {
  const secret = useRuntimeConfig().consumerEmailHashSecret as string | undefined;
  if (!secret) {
    throw createError({ statusCode: 500, statusMessage: 'Accounts are misconfigured.' });
  }
  return secret;
};

/** The record's id for this email. Never log the email or keep it beside the id. */
export const hashConsumerEmail = (email: string, secret: string = configSecret()): string =>
  createHmac('sha256', secret).update(email.trim().toLowerCase()).digest('hex');

export const emailClaimRef = (db: Firestore, email: string): DocumentReference =>
  db.collection(CONSUMER_EMAIL_CLAIMS_COLLECTION).doc(hashConsumerEmail(email));

const dateOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

/** A stored record, or an empty one when there's none (or it's damaged). */
export const claimOf = (data: unknown): ConsumerEmailClaim => {
  const raw = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>;
  return {
    welcomeCreditsGranted: raw.welcomeCreditsGranted === true,
    welcomeCreditsGrantedAt: dateOrNull(raw.welcomeCreditsGrantedAt),
    freeCvReadUsed: raw.freeCvReadUsed === true,
    freeCvReadUsedAt: dateOrNull(raw.freeCvReadUsedAt)
  };
};

export const getEmailClaim = async (
  email: string,
  { db = useAdminFirestore() }: { db?: Firestore } = {}
): Promise<ConsumerEmailClaim> => claimOf((await emailClaimRef(db, email).get()).data());

/** Whether this email already used its free CV read, on this account or a deleted one. */
export const isFreeCvReadClaimed = async (
  email: string,
  { db = useAdminFirestore() }: { db?: Firestore } = {}
): Promise<boolean> => (await getEmailClaim(email, { db })).freeCvReadUsed;

/** The parts of a deleted account the record keeps, taken from the account doc itself. */
export const claimFromAccount = (account: Record<string, unknown>): Partial<ConsumerEmailClaim> => {
  const claim: Partial<ConsumerEmailClaim> = {};
  const welcome = dateOrNull(account.welcomeCreditsGrantedAt);
  if (welcome) {
    claim.welcomeCreditsGranted = true;
    claim.welcomeCreditsGrantedAt = welcome;
  }
  const freeRead = dateOrNull(account.freeCvReadUsedAt);
  if (freeRead) {
    claim.freeCvReadUsed = true;
    claim.freeCvReadUsedAt = freeRead;
  }
  return claim;
};
