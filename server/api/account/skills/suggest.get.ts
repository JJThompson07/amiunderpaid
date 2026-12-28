// GET /api/account/skills/suggest?soc=<code> (openspec cv-confirm-form, us-cv-skills): official ESCO
// skills for a UK or US job group, for the career profile's skill suggestions. The skills
// collections stay server-only, and a US code has none while US accounts are off (getSocSkills).
// A missing doc or a failed read answers with no skills and `unavailable: true`, so the page shows
// a notice and free-text skills still work.
import type { SkillsSuggestResponse } from '../../../../shared/utils/cvConfirm';
import { isAnySocCode } from '../../../../shared/utils/consumerAccount';
import { redactCredentials } from '../../../../shared/utils/sanitize';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { cvError } from '../../../utils/cv/errors';
import { getSocSkills } from '../../../utils/skills';

/** Enough to pick from without flooding the form. */
export const SKILL_SUGGESTIONS_MAX = 15;

export default defineConsumerHandler(async (event): Promise<SkillsSuggestResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'skillsSuggest');
  await requireConsumer(event);

  const { soc } = getQuery(event);
  if (!isAnySocCode(soc)) {
    throw cvError('invalid-soc-code');
  }
  try {
    const doc = await getSocSkills(soc);
    if (!doc?.skills.length) {
      return { soc, skills: [], unavailable: true };
    }
    return {
      soc,
      skills: doc.skills
        .slice(0, SKILL_SUGGESTIONS_MAX)
        .map(({ label, importance }) => ({ label, importance })),
      unavailable: false
    };
  } catch (error) {
    // eslint-disable-next-line no-console -- the page still works without suggestions
    console.error(
      'Skill suggestions failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    return { soc, skills: [], unavailable: true };
  }
});
