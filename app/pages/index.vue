<template>
  <div>
    <!-- the developer landing has dark copy, so it takes the light backdrop the content pages use -->
    <SectionSharedBackdrop :bg-from="isDeveloperSite ? 'from-slate-900/15' : undefined" />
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
