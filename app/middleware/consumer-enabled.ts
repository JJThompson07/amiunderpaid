// The consumer account pages 404 while their switch is off (openspec consumer-auth D8). The
// server answers the first load with a real 404 (server/middleware/consumer-account-gate.ts);
// this covers navigation inside the app.
export default defineNuxtRouteMiddleware(() => {
  if (useRuntimeConfig().public.consumerAccountsEnabled !== true) {
    return abortNavigation(
      createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
    );
  }
});
