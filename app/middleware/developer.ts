// Signed-in developers only (openspec api-keys-metering-billing, task 7.2a), for the dashboard and
// playground. getCurrentUser() waits for Firebase auth to hydrate, unlike useCurrentUser(), which
// is undefined until then.
export default defineNuxtRouteMiddleware(async (to) => {
  const user = await getCurrentUser();
  if (!user) {
    return navigateTo({ path: '/login', query: { redirect: to.fullPath } });
  }
});
