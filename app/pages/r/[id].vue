<template>
  <div class="flex-1 bg-secondary-100/60" data-testid="public-report-page">
    <section class="max-w-6xl px-4 pt-24 pb-12 mx-auto space-y-6 md:px-8">
      <AmILoader v-if="state === 'loading'" />
      <div v-else class="grid gap-6 lg:grid-cols-5">
        <!-- a shared career path (openspec paths-gaps-and-report): where it starts, the chosen route
             by official names, its rating and, when the owner left it on, the end job's national
             typical pay; never gaps, kept paths, CV details or their own pay -->
        <section
          v-if="pathView"
          class="min-w-0 p-6 text-white shadow-xl lg:col-span-3 rounded-3xl bg-linear-to-br from-primary-600 to-primary-900"
          data-testid="public-report">
          <p class="text-xs font-black tracking-wide uppercase text-primary-100">
            {{ $t('account.reports.tools.define_your_path') }}
          </p>
          <h1 class="mt-1 text-2xl font-black" data-testid="public-report-title">
            {{ publicHeadline(pathView, t) }}
          </h1>
          <p class="text-sm text-primary-100">
            {{
              $t('account.reports.public.updated-on', {
                date: reportDate(pathView.scoredAt, pathView.country)
              })
            }}
          </p>
          <p
            v-if="!pathView.path"
            class="mt-4 text-sm text-primary-100"
            data-testid="public-path-empty">
            {{ $t('account.reports.public.path-empty', { job: pathView.start.title }) }}
          </p>
          <template v-else>
            <ol class="mt-4 space-y-2" data-testid="public-path-route">
              <li class="px-4 py-2 border border-dashed rounded-2xl border-primary-300">
                <p class="font-bold">{{ pathView.start.title }}</p>
                <p class="text-xs text-primary-100">
                  {{ $t('account.reports.public.path-start') }}
                </p>
              </li>
              <li
                v-for="(step, index) in pathView.path.steps"
                :key="index"
                class="px-4 py-2 rounded-2xl bg-white/10"
                data-testid="public-path-step">
                <p class="font-bold">{{ step.title }}</p>
                <p class="text-xs text-primary-100">{{ step.groupTitle }}</p>
              </li>
            </ol>
            <p class="flex flex-wrap items-center gap-2 mt-4 text-sm">
              <span
                class="px-2.5 py-0.5 text-xs font-black rounded-full bg-white text-primary-700"
                data-testid="public-path-rating">
                {{ $t(`account.paths.rating.${pathView.path.label}`) }}
              </span>
              <span v-if="pathView.endPay !== null" data-testid="public-path-pay">
                {{
                  $t('account.reports.share.path-image-pay', {
                    pay: formatCurrency(pathView.endPay, pathView.currency)
                  })
                }}
              </span>
            </p>
          </template>
        </section>
        <section
          v-else-if="scoreView"
          class="min-w-0 p-6 text-white shadow-xl lg:col-span-3 rounded-3xl bg-linear-to-br from-primary-600 to-primary-900"
          data-testid="public-report">
          <p class="text-xs font-black tracking-wide uppercase text-primary-100">
            {{ $t(`account.reports.tools.${scoreView.toolId}`) }}
          </p>
          <h1 class="mt-1 text-2xl font-black" data-testid="public-report-title">
            {{ publicHeadline(scoreView, t) }}
            {{ $t('account.reports.public.scored', { total: scoreView.total }) }}
          </h1>
          <p class="text-sm text-primary-100">
            {{
              $t('account.reports.public.scored-on', {
                date: reportDate(scoreView.scoredAt, siteCountry)
              })
            }}
          </p>
          <div class="grid items-center gap-4 mt-4 md:grid-cols-2">
            <div class="w-full mx-auto max-w-56">
              <AccountReportsGauge :total="scoreView.total" on-dark />
            </div>
            <AccountReportsPublicAreas :areas="scoreView.areas" />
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
// each area, never tips, CV details or pay, with a sign-up prompt. A shared career path shows
// only what toPublicPathView sends. Loaded in the browser, never
// cached or indexed (the route's headers say so too), and the title carries no score.
import { Gift as GiftIcon } from 'lucide-vue-next';
import type { PublicHeadlineView, PublicPathView, PublicReportView } from '~~/shared/utils/reports';
import { formatCurrency } from '~~/shared/utils/exchangeRate';
import { publicHeadline, reportDate } from '~/helpers/reportView';

definePageMeta({ middleware: ['consumer-enabled'] });
const { locale, t } = useI18n();
// a CV score's view carries no country: date it the way the site it's opened on does (this page
// is loaded in the browser and never cached, so the host's locale is safe to use)
const siteCountry = computed(() => (locale.value === 'en-US' ? 'usa' : 'uk'));
useSeoMeta({ title: () => t('account.reports.meta.public-title'), robots: 'noindex, nofollow' });

const route = useRoute();
const view = ref<PublicReportView | null>(null);
const state = ref<'loading' | 'ready'>('loading');
const pathView = computed((): PublicPathView | null =>
  view.value?.toolId === 'define_your_path' ? view.value : null
);
const scoreView = computed((): PublicHeadlineView | null =>
  view.value && view.value.toolId !== 'define_your_path' ? view.value : null
);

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
