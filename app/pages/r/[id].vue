<template>
  <div class="flex-1 bg-secondary-100/60" data-testid="public-report-page">
    <section class="max-w-6xl px-4 pt-24 pb-12 mx-auto space-y-6 md:px-8">
      <AmILoader v-if="state === 'loading'" />
      <div v-else class="grid gap-6 lg:grid-cols-5">
        <section
          v-if="view"
          class="min-w-0 p-6 text-white shadow-xl lg:col-span-3 rounded-3xl bg-linear-to-br from-primary-600 to-primary-900"
          data-testid="public-report">
          <p class="text-xs font-black tracking-wide uppercase text-primary-100">
            {{ $t(`account.reports.tools.${view.toolId}`) }}
          </p>
          <h1 class="mt-1 text-2xl font-black" data-testid="public-report-title">
            {{ publicHeadline(view, t) }}
            {{ $t('account.reports.public.scored', { total: view.total }) }}
          </h1>
          <p class="text-sm text-primary-100">
            {{ $t('account.reports.public.scored-on', { date: reportDate(view.scoredAt) }) }}
          </p>
          <div class="grid items-center gap-4 mt-4 md:grid-cols-2">
            <div class="w-full mx-auto max-w-56">
              <AccountReportsGauge :total="view.total" on-dark />
            </div>
            <AccountReportsPublicAreas :areas="view.areas" />
          </div>
        </section>
        <section
          v-else
          class="min-w-0 p-6 bg-white border shadow-xl lg:col-span-3 rounded-3xl border-slate-200"
          data-testid="public-report-gone">
          <h1 class="text-2xl font-black text-slate-900">
            {{ $t('account.reports.public.gone-title') }}
          </h1>
          <p class="mt-2 text-sm text-slate-600">{{ $t('account.reports.public.gone-body') }}</p>
        </section>

        <!-- the sign-up prompt, shown either way -->
        <section
          class="min-w-0 p-6 bg-white border shadow-xl lg:col-span-2 rounded-3xl border-slate-200"
          data-testid="public-report-cta">
          <span
            class="grid w-11 h-11 rounded-xl place-items-center bg-warning-100 text-warning-800">
            <GiftIcon class="w-5 h-5" />
          </span>
          <h2 class="mt-3 text-lg font-black">{{ $t('account.reports.public.cta-title') }}</h2>
          <p class="mt-1 text-sm text-slate-600">{{ $t('account.reports.public.cta-body') }}</p>
          <NuxtLink
            to="/account/signup"
            class="inline-flex items-center justify-center w-full gap-2 px-4 py-3 mt-4 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
            data-testid="public-report-signup">
            {{ $t('account.reports.public.cta-button') }}
          </NuxtLink>
          <p class="mt-3 text-xs text-center text-slate-500">
            {{ $t('account.reports.public.cta-login-prompt') }}
            <NuxtLink to="/account/login" class="font-bold underline text-primary-700">{{
              $t('account.reports.public.cta-login')
            }}</NuxtLink>
          </p>
        </section>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
// A shared report's public page (openspec report-framework, design 5): the score and the bar for
// each area, never tips, CV details or pay, with a sign-up prompt. Loaded in the browser, never
// cached or indexed (the route's headers say so too), and the title carries no score.
import { Gift as GiftIcon } from 'lucide-vue-next';
import type { PublicReportView } from '~~/shared/utils/reports';
import { publicHeadline, reportDate } from '~/helpers/reportView';

definePageMeta({ country: 'uk', middleware: ['consumer-enabled'] });
const { t } = useI18n();
useSeoMeta({ title: () => t('account.reports.meta.public-title'), robots: 'noindex, nofollow' });

const route = useRoute();
const view = ref<PublicReportView | null>(null);
const state = ref<'loading' | 'ready'>('loading');

onMounted(async () => {
  const id = String(route.params.id ?? '');
  try {
    const url: string = `/api/reports/public/${encodeURIComponent(id)}`;
    // an unknown result: comparing Nitro's typed routes with the response type overflows
    const result: unknown = await $fetch(url);
    view.value = result as PublicReportView;
  } catch {
    // off, deleted or never there: one answer, so a link can't be probed
    view.value = null;
  } finally {
    state.value = 'ready';
  }
});
</script>
