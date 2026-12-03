import { isDeveloperHost } from '~~/shared/utils/hostRouting';

// benchmarkmyrole's root and its privacy policy render the developer layout. Chosen here, not in
// app/pages/index.vue: setPageLayout() from page setup isn't applied during SSR, and a page-level
// <NuxtLayout> would remount the shared layout on every navigation away from `/`. Deciding from the host is safe
// only because neither path is ISR-cached (openspec site-separation, design D5; audit C2)
const DEVELOPER_PATHS = new Set(['/', '/privacy-policy']);

export default defineNuxtRouteMiddleware((to) => {
  if (
    DEVELOPER_PATHS.has(to.path) &&
    isDeveloperHost(useRequestURL().host, import.meta.dev === true)
  ) {
    setPageLayout('developer');
  }
});
