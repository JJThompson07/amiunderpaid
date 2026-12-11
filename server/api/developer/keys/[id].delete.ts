// DELETE /api/developer/keys/{id}: revoke one of the caller's keys. Someone else's key is a 404.
import { revokeKey } from '../../../utils/api/keys';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../../utils/api/developer';

// key ids are HMAC-SHA256 hex digests
const KEY_ID = /^[0-9a-f]{64}$/;

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'revoke');
  const { uid } = await requireDeveloper(event);
  const id = getRouterParam(event, 'id') ?? '';
  if (!KEY_ID.test(id)) {
    throw createError({ statusCode: 404, statusMessage: 'Key not found.' });
  }
  await revokeKey(uid, id);
  return { revoked: true };
});
