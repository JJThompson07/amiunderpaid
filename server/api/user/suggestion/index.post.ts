import { recordSuggestion } from '../../../utils/suggestions';

// A user's pick in the ambiguity flow. It goes through recordSuggestion, the one writer to
// `job_suggestions`, so its count is atomic and its label follows the strongest-source rule
export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const country =
    body.country === 'us' || body.country === 'US' || body.country === 'USA' ? 'USA' : 'UK';

  try {
    const recorded = await recordSuggestion({
      term: body.search_term || '',
      code: body.target_id_code,
      title: body.target_group_name || undefined,
      country,
      source: 'user'
    });
    return { success: recorded };
  } catch (error) {
    // eslint-disable-next-line no-console -- surfaces suggestion logging failures for debugging; no dedicated server-side error-logging utility exists
    console.error('Failed to log ambiguity suggestion:', error);
    return { success: false };
  }
});
