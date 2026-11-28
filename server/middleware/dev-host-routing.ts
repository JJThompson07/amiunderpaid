import type { H3Event } from 'h3';
import { DEV_HOSTS, resolveHostRoute } from '../../shared/utils/hostRouting';

// Local parity for the edge host routing compiled into the Vercel config (nuxt.config.ts).
// Dev has no ISR, so the request host is visible here. Production never runs this:
// the gate below is statically false in a production build (CODE_STANDARDS §9.5).
export const applyDevHostRouting = async (event: H3Event): Promise<void> => {
  const url = getRequestURL(event);
  const route = resolveHostRoute(DEV_HOSTS, url.host, url.pathname, url.search);

  if (route.type === 'redirect') {
    await sendRedirect(event, route.location, route.status);
  }
};

export default defineEventHandler(async (event) => {
  if (!import.meta.dev) return;
  await applyDevHostRouting(event);
});
