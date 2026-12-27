// GET /api/account/skills/suggest?soc=<code> (openspec cv-confirm-form): official ESCO skills for a
// UK SOC unit group, for the career profile's skill suggestions. `uk_soc_skills` stays server-only.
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
import { getUkSocSkills } from '../../../utils/skills';

/** Enough to pick from without flooding the form. */
export const SKILL_SUGGESTIONS_MAX = 15;

export default defineConsumerHandler(async (event): Promise<SkillsSuggestResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'skillsSuggest');
  await requireConsumer(event);

  const { soc } = getQuery(event);
  // a US code has no ESCO skills until 10c: it answers like any code with none
  if (!isAnySocCode(soc)) {
    throw cvError('invalid-soc-code');
  }
  try {
    const doc = await getUkSocSkills(soc);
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
