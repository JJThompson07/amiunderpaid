<template>
  <AccountAuthForm mode="signup" />
</template>

<script setup lang="ts">
// UK-only, uncached (ssr: false): the locale and canonical come from this, never the host
definePageMeta({ country: 'uk', middleware: ['consumer-enabled'] });
const { t } = useI18n();
const route = useRoute();
useSeoMeta({ title: () => t('account.consumer.meta.signup'), robots: 'noindex, nofollow' });

// already signed in when the page opens: straight on to where they were going. Checked once, not
// watched, so signing in or up on this page doesn't navigate before the profile call finishes.
onMounted(async () => {
  if (await getCurrentUser()) {
    await navigateTo(safeAccountRedirect(route.query.redirect), { replace: true });
  }
});
</script>
