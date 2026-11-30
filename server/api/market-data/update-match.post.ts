import { recordSuggestion } from '../../utils/suggestions';

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  const country =
    body.country === 'us' || body.country === 'US' || body.country === 'USA' ? 'USA' : 'UK';

  try {
    const recorded = await recordSuggestion({
      term: body.title || '',
      code: body.gov_id_code,
      title: body.gov_title,
      country,
      // the results page's automatic match, or a user picking a different occupation in the
      // ambiguity flow
      source: body.is_automatic === false ? 'user' : 'site'
    });
    return { success: recorded };
  } catch {
    return { success: false };
  }
});
