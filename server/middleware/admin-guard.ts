// cspell:ignore dmin
import { verifyAdmin } from '../utils/firebase';
import { routedPathname } from '../utils/routedPath';

export default defineEventHandler(async (event) => {
  // This runs on every request, so a stray % elsewhere on the site must not 400 here: decode what
  // decodes first. A malformed escape can't spell a letter, so only a path that already reads as
  // /api… could be routed to /api/admin; that one is decoded strictly (400 rather than guess).
  if (!routedPathname(event, { strict: false }).startsWith('/api')) {
    return;
  }
  // the decoded path the router dispatches on, so /api/%61dmin/... is caught too
  const path = routedPathname(event);

  // strict matching, to avoid any substring-bypass vulnerabilities
  if (path === '/api/admin' || path.startsWith('/api/admin/')) {
    await verifyAdmin(event);
  }
});
