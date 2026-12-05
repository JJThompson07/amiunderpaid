import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import type { Firestore } from 'firebase-admin/firestore';

/**
 * Where a suggested search-term → occupation match came from: the results page's automatic match,
 * a user's pick in the ambiguity flow, or a public API request that resolved by fuzzy search
 * (openspec api-keys-metering-billing).
 */
export type SuggestionSource = 'site' | 'user' | 'api';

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
    // An atomic increment, so concurrent requests don't overwrite each other's counts. The source
    // stays the one that first suggested it: an API request mustn't relabel a site suggestion.
    // A doc with no count (none are written that way now) counts as 1, so it becomes 2.
    const hasCount = typeof match.data().count === 'number';
    await suggestions.doc(match.id).update({ count: hasCount ? FieldValue.increment(1) : 2 });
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
