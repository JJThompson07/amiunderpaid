// Google Analytics starts only with consent, and navigations are tracked only then (see
// app/composables/useAnalyticsConsent.ts)
export default defineNuxtPlugin(() => {
  const { start, trackNavigation } = useAnalyticsConsent();
  start();
  trackNavigation(useRouter());
});
