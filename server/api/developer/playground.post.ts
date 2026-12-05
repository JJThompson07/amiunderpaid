// POST /api/developer/playground (openspec api-keys-metering-billing, developer-portal spec): runs
// a v1 handler in-process as the signed-in, verified caller, with no API key in the browser. Rate
// limited and metered exactly like a key request, in the account's own per-second bucket.
import type { ApiHandler } from '../../utils/api/auth';
import { runAsAccount } from '../../utils/api/auth';
import { newRequestId } from '../../utils/api/envelope';
import { benchmarkHandler } from '../../utils/api/handlers/benchmark';
import { geoEconomicsHandler } from '../../utils/api/handlers/geo';
import { rolesSearchHandler } from '../../utils/api/handlers/roles';
import { getAccount } from '../../utils/api/plans';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';

const PLAYGROUND_ENDPOINTS: Readonly<Record<string, ApiHandler<unknown>>> = {
  benchmark: benchmarkHandler,
  'roles/search': rolesSearchHandler,
  'geo/economics': geoEconomicsHandler
};

const MAX_PARAMS = 10;
const MAX_VALUE_LENGTH = 200;

// Flat string/number/boolean values only, as a query string would give them
const toParams = (value: unknown): Record<string, string> | null => {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_PARAMS) {
    return null;
  }
  const params: Record<string, string> = {};
  for (const [key, raw] of entries) {
    if (!['string', 'number', 'boolean'].includes(typeof raw)) {
      return null;
    }
    const text = String(raw);
    if (text.length > MAX_VALUE_LENGTH) {
      return null;
    }
    params[key] = text;
  }
  return params;
};

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'playground');
  const { uid, emailVerified } = await requireDeveloper(event);
  if (!emailVerified) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Verify your email to use the playground.'
    });
  }

  const body =
    (await readBody<{ endpoint?: unknown; params?: unknown } | null>(event).catch(() => null)) ??
    {};
  const handler =
    typeof body.endpoint === 'string' && Object.hasOwn(PLAYGROUND_ENDPOINTS, body.endpoint)
      ? PLAYGROUND_ENDPOINTS[body.endpoint]
      : undefined;
  const params = toParams(body.params);
  if (!handler || !params) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid playground request.' });
  }

  if (!(await getAccount(uid))) {
    throw createError({ statusCode: 404, statusMessage: 'No developer account found.' });
  }

  const requestId = newRequestId();
  setResponseHeader(event, 'X-Request-Id', requestId);
  // the account's bucket, shared with its keys, so the playground can't add to the plan's rate
  return runAsAccount(event, { requestId, uid, bucket: `account:${uid}`, params }, handler);
});
