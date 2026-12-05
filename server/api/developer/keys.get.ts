// GET /api/developer/keys: the caller's keys, masked, newest first.
import { listKeys } from '../../utils/api/keys';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'read');
  const { uid } = await requireDeveloper(event);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  return { keys: await listKeys(uid) };
});
