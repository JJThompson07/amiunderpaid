import { getFirestore } from 'firebase-admin/firestore';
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
    const count = (match.data().count as number | undefined) || 1;
    await suggestions.doc(match.id).update({ count: count + 1, source: input.source });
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
