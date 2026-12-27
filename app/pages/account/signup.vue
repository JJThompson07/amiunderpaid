<template>
  <AccountAuthForm mode="signup" />
</template>

<script setup lang="ts">
// Uncached (ssr: false), so the locale and canonical follow the host: en-US on amiunderpaid.com,
// en-GB on .co.uk (openspec us-accounts-profile)
definePageMeta({ middleware: ['consumer-enabled'] });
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
