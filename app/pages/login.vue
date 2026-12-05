<template>
  <DeveloperAuthForm mode="login" />
</template>

<script setup lang="ts">
definePageMeta({ layout: 'developer' });
const { t } = useI18n();
useHead({ title: () => t('developers.meta.pages.login') });
</script>
