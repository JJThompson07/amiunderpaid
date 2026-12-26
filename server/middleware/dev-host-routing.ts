import type { H3Event } from 'h3';
import { DEV_HOSTS, resolveHostRoute } from '../../shared/utils/hostRouting';
import { usAccountsActive } from '../../shared/utils/usAccounts';

// Local parity for the edge host routing compiled into the Vercel config (nuxt.config.ts).
// Dev has no ISR, so the request host is visible here. Production never runs this:
// `import.meta.dev` is statically false in a production build (CODE_STANDARDS §9.5).
const applyDevHostRouting = async (event: H3Event): Promise<void> => {
  const url = getRequestURL(event);
  const route = resolveHostRoute(DEV_HOSTS, url.host, url.pathname, url.search, {
    usAccounts: usAccountsActive(useRuntimeConfig().public)
  });

  if (route.type === 'redirect') {
    await sendRedirect(event, route.location, route.status);
  }
};

// The gate is a parameter so both sides are unit-testable; Vitest can't flip import.meta.dev
export const createDevHostRouting = (isDev: boolean): ((event: H3Event) => Promise<void>) =>
  defineEventHandler(async (event) => {
    if (!isDev) {
      return;
    }
    await applyDevHostRouting(event);
  });

export default createDevHostRouting(import.meta.dev === true);
