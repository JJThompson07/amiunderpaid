<template>
  <!-- Same tab on purpose (design D5); `noopener` still cuts the opener link -->
  <a v-if="variant === 'inline'" :href="href" rel="noopener" :data-testid="`bmr-cta-${placement}`">
    {{ $t('navbar.for-employers') }}
  </a>

  <aside
    v-else
    class="flex flex-col gap-3 p-5 md:p-6 bg-slate-900 rounded-2xl text-slate-100"
    data-testid="bmr-cta-panel">
    <h2 class="text-lg font-black text-white">{{ $t('common.bmr-cta.title') }}</h2>
    <p class="text-sm text-slate-300">{{ $t('common.bmr-cta.body') }}</p>
    <p class="text-sm text-slate-300">{{ $t('common.bmr-cta.detail') }}</p>
    <a
      :href="href"
      rel="noopener"
      class="self-start px-4 py-2 text-sm font-bold rounded-full bg-primary-500 text-white hover:bg-primary-600 transition-colors"
      :data-testid="`bmr-cta-${placement}`">
      {{ $t('common.bmr-cta.button') }}
    </a>
  </aside>
</template>

<script setup lang="ts">
import { benchmarkMyRoleUrl } from '~~/shared/utils/crossBrand';
import type { CtaPlacement } from '~~/shared/utils/crossBrand';

// Never mounted on /salary/** or /jobs/** (cross-brand-cta spec): only the global nav and
// footer links appear there
const props = withDefaults(
  defineProps<{ placement: CtaPlacement; variant?: 'inline' | 'panel' }>(),
  { variant: 'inline' }
);

const href = computed(() => benchmarkMyRoleUrl(props.placement, '/', import.meta.dev));
</script>
