<template>
  <NuxtLayout :name="isDeveloperSite ? 'developer' : 'default'">
    <SectionSharedBackdrop />
    <DeveloperLanding v-if="isDeveloperSite" />
    <BrandAmIHome v-else />
  </NuxtLayout>
</template>

<script setup lang="ts">
import { isDeveloperHost } from '~~/shared/utils/hostRouting';

// The layout is chosen in the template: setPageLayout() from a page's own setup is not
// applied during SSR
definePageMeta({ layout: false });

// benchmarkmyrole's root is the developer landing page. Deciding it from the host is safe
// only because `/` is never ISR-cached (openspec site-separation, design D5)
const isDeveloperSite = isDeveloperHost(useRequestURL().host, import.meta.dev);
</script>
