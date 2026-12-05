// POST /api/developer/keys: issue a key. The raw key is in this response only (design D3).
import { createKey } from '../../utils/api/keys';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'keys');
  const { uid, emailVerified } = await requireDeveloper(event);
  const body = (await readBody<{ name?: unknown } | null>(event).catch(() => null)) ?? {};
  const created = await createKey(uid, body.name, emailVerified);
  setResponseStatus(event, 201);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return created;
});
