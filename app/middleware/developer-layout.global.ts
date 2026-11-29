import { isDeveloperHost } from '~~/shared/utils/hostRouting';

// benchmarkmyrole's root renders the developer layout. Chosen here, not in app/pages/index.vue:
// setPageLayout() from page setup isn't applied during SSR, and a page-level <NuxtLayout> would
// remount the shared layout on every navigation away from `/`. Deciding from the host is safe
// only because `/` is never ISR-cached (openspec site-separation, design D5)
export default defineNuxtRouteMiddleware((to) => {
  if (to.path === '/' && isDeveloperHost(useRequestURL().host, import.meta.dev === true)) {
    setPageLayout('developer');
  }
});
