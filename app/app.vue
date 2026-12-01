<template>
  <NuxtLayout>
    <NuxtPage />
  </NuxtLayout>
</template>

<script setup lang="ts">
import { isDeveloperHost } from '~~/shared/utils/hostRouting';

// Pull in the global brand variable we just created
const { $siteBrand } = useNuxtApp();

// Inject a dynamic CSS class into the <html> tag
useHead({
  htmlAttrs: {
    class: `theme-${$siteBrand}`
  }
});

onMounted(() => {
  if (import.meta.dev) {
    return;
  } // Do not log local development sessions
  // amiunderpaid visitor sessions only: on benchmarkmyrole the edge redirects /api/analytics/** to
  // amiunderpaid, and the browser refuses that cross-origin POST anyway
  if (isDeveloperHost(window.location.host, false)) {
    return;
  }

  // Wait 2 seconds to ensure this is a real user who didn't instantly bounce
  setTimeout(() => {
    // 1. Block automated headless browsers
    if (navigator.webdriver) {
      return;
    }

    // 2. Block common search engine crawlers
    const ua = navigator.userAgent;
    if (/bot|crawler|spider|google|bing|yandex|baidu|duckduckgo|slurp/i.test(ua)) {
      return;
    }

    const today = new Date().toISOString().split('T')[0]!;
    // storage can throw (blocked site data, some private windows): then skip the count
    try {
      if (localStorage.getItem('last_session_logged') === today) {
        return;
      }
      localStorage.setItem('last_session_logged', today);
    } catch {
      return;
    }
    // Fire and forget
    $fetch('/api/analytics/session', { method: 'POST' }).catch(() => undefined);
  }, 2000);
});
</script>
