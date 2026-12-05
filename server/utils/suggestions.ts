import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * Where a suggested search-term → occupation match came from: the results page's automatic match,
 * a user's pick in the ambiguity flow, or a public API request that resolved by fuzzy search
 * (openspec api-keys-metering-billing).
 */
export type SuggestionSource = 'site' | 'user' | 'api';

// Which label a suggestion keeps when several sources suggest it
const SOURCE_STRENGTH: Record<SuggestionSource, number> = { api: 0, site: 1, user: 2 };

// A doc from before `source` existed reads as 'site', as the admin page shows it
const labelOf = (value: unknown): SuggestionSource =>
  typeof value === 'string' && Object.hasOwn(SOURCE_STRENGTH, value)
    ? (value as SuggestionSource)
    : 'site';

const isStronger = (incoming: SuggestionSource, existing: unknown): boolean =>
  SOURCE_STRENGTH[incoming] > SOURCE_STRENGTH[labelOf(existing)];

export type SuggestionInput = {
  term: string;
  code: string;
  title?: string;
  country: 'UK' | 'USA';
  source: SuggestionSource;
};

/**
 * Queue a match for admin approval in `job_suggestions`, or bump the count of the pending
 * suggestion for the same term, code and country. Returns false when there's nothing to record.
 * Firestore errors propagate; callers decide whether a failed suggestion matters.
 */
export const recordSuggestion = async (
  input: SuggestionInput,
  db: Firestore = getFirestore()
): Promise<boolean> => {
  const term = input.term.trim().toLowerCase();
  if (!term || !input.code) {
    return false;
  }

  const suggestions = db.collection('job_suggestions');
  const existing = await suggestions
    .where('search_term', '==', term)
    .where('target_id_code', '==', input.code)
    .where('country', '==', input.country)
    .where('status', '==', 'pending')
    .get();

  const match = existing.docs[0];
  if (match) {
    // The count goes up atomically, with no lock: repeats are frequent and a lock would queue
    // them. The label becomes the strongest source seen (a user's explicit pick beats the site's
    // automatic match, which beats an API fuzzy match), so only a stronger source, which is rare,
    // takes a transaction, re-reading the label so a concurrent write can't leave it weaker. A doc
    // with no count (none are written that way now) counts as 1.
    const ref = suggestions.doc(match.id);
    const count = typeof match.data().count === 'number' ? FieldValue.increment(1) : 2;
    if (isStronger(input.source, match.data().source)) {
      await db.runTransaction(async (tx) => {
        const current = (await tx.get(ref)).data()?.source;
        tx.update(ref, {
          count,
          ...(isStronger(input.source, current) ? { source: input.source } : {})
        });
      });
    } else {
      await ref.update({ count });
    }
    return true;
  }

  await suggestions.add({
    search_term: term,
    target_id_code: input.code,
    // Firestore rejects undefined fields
    target_group_name: input.title ?? '',
    country: input.country,
    count: 1,
    status: 'pending',
    source: input.source,
    created_at: new Date().toISOString()
  });
  return true;
};
