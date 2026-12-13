// Signed-in consumers only (openspec consumer-auth), for /account and /account/settings.
// getCurrentUser() waits for Firebase auth to hydrate, unlike useCurrentUser(), which is undefined
// until then.
export default defineNuxtRouteMiddleware(async (to) => {
  const user = await getCurrentUser();
  if (!user) {
    return navigateTo({ path: '/account/login', query: { redirect: to.fullPath } });
  }
});
