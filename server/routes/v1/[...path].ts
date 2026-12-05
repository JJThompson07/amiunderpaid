// Any /v1 path or method no endpoint handles: the API's JSON not_found, not the site's HTML 404.
// Deliberately not wrapped in withApi (CODE_STANDARDS §9.7): it serves no data, so there's
// nothing to authenticate or meter, and an unknown path answers the same with or without a key.
import { newRequestId, sendApiError } from '../../utils/api/envelope';

export default defineEventHandler((event) => sendApiError(event, 'not_found', newRequestId()));
