// cspell:ignore dmin
import { verifyAdmin } from '../utils/firebase';
import { routedPathname } from '../utils/routedPath';

export default defineEventHandler(async (event) => {
  // the decoded path the router dispatches on, so /api/%61dmin/... is caught too
  const path = routedPathname(event);

  // Intercept all /api/admin/* routes
  // We use strict matching here to avoid any substring-bypass vulnerabilities
  if (path === '/api/admin' || path.startsWith('/api/admin/')) {
    await verifyAdmin(event);
  }
});
