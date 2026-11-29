<template>
  <div>
    <SectionSharedBackdrop />
    <DeveloperLanding v-if="isDeveloperSite" />
    <BrandAmIHome v-else />
  </div>
</template>

<script setup lang="ts">
import { isDeveloperHost } from '~~/shared/utils/hostRouting';

// benchmarkmyrole's root is the developer landing page; app/middleware/developer-layout.global.ts
// picks its layout. Deciding from the host is safe only because `/` is never ISR-cached
// (openspec site-separation, design D5)
const isDeveloperSite = isDeveloperHost(useRequestURL().host, import.meta.dev);
</script>
