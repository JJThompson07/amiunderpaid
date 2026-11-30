/**
 * GET /v1/roles/search?q= (openspec api-keys-metering-billing, public-api spec): up to 10 ranked
 * UK occupation (SOC 2020) candidates for a free-text query.
 */
import type { H3Event } from 'h3';
import { searchRoles } from '../../engine/resolveRole';
import type { RoleCandidate } from '../../engine/resolveRole';
import type { ApiContext, ApiResponse } from '../auth';
import { ok, sendApiError } from '../envelope';

export const SOC_SOURCE = {
  name: 'ONS Standard Occupational Classification 2020 (SOC 2020)',
  licence: 'Open Government Licence v3.0',
  url: 'https://www.ons.gov.uk/methodology/classificationsandstandards/standardoccupationalclassificationsoc/soc2020'
};

const MAX_QUERY = 100;

export const rolesSearchHandler = async (
  event: H3Event,
  { requestId }: ApiContext
): Promise<ApiResponse<{ candidates: RoleCandidate[] }>> => {
  const raw = getQuery(event).q;
  const q = typeof raw === 'string' ? raw.trim() : '';
  if (!q || q.length > MAX_QUERY) {
    return sendApiError(event, 'invalid_request', requestId, {
      param: 'q',
      reason: 'required, up to 100 characters'
    });
  }
  const candidates = await searchRoles(q);
  return ok({ candidates }, { requestId, sources: [SOC_SOURCE] });
};
