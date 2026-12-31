<template>
  <div class="min-h-screen pt-24 pb-12 bg-slate-50">
    <div class="max-w-3xl px-4 mx-auto">
      <div class="mb-12 text-center">
        <h1 class="text-3xl font-black text-slate-900 md:text-4xl">
          {{ $t('privacy-policy.heading') }}
        </h1>
        <p class="mt-4 text-lg text-slate-500">
          {{
            $t('privacy-policy.updated', {
              date: new Date(2026, 11).toLocaleDateString(locale, {
                year: 'numeric',
                month: 'long'
              })
            })
          }}
        </p>
      </div>

      <div
        class="p-8 space-y-8 bg-white border shadow-xl rounded-3xl border-slate-200 text-slate-600 leading-relaxed">
        <section>
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.collection.heading') }}
          </h2>
          <p data-testid="privacy-collection-intro">
            {{
              $t(
                consumerAccountsEnabled
                  ? usAccountsOn
                    ? 'privacy-policy.collection.body.1-accounts-us'
                    : 'privacy-policy.collection.body.1-accounts'
                  : 'privacy-policy.collection.body.1',
                { name: $t('privacy-policy.name') }
              )
            }}
          </p>
          <p class="mt-2">
            {{ $t('privacy-policy.collection.body.2') }}
          </p>
          <p class="mt-2">
            {{ $t('privacy-policy.collection.body.3') }}
          </p>
          <p class="mt-2">
            {{ $t('privacy-policy.collection.body.4') }}
          </p>
        </section>

        <section>
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.sources.heading') }}
          </h2>
          <p>
            {{ $t('privacy-policy.sources.body.desc') }}
          </p>
          <ul class="list-disc pl-5 mt-2 space-y-1">
            <li>
              <i18n-t keypath="privacy-policy.sources.body.list.1" tag="p" class="leading-relaxed">
                <template #ons>
                  <strong>{{ $t('privacy-policy.sources.body.list.ons') }}</strong>
                </template>
              </i18n-t>
            </li>
            <li>
              <i18n-t keypath="privacy-policy.sources.body.list.2" tag="p" class="leading-relaxed">
                <template #bls>
                  <strong>{{ $t('privacy-policy.sources.body.list.bls') }}</strong>
                </template>
              </i18n-t>
            </li>
            <li>
              <i18n-t keypath="privacy-policy.sources.body.list.3" tag="p" class="leading-relaxed">
                <template #reed>
                  <strong>{{ $t('privacy-policy.sources.body.list.reed') }}</strong>
                </template>
              </i18n-t>
            </li>
            <li>
              <i18n-t keypath="privacy-policy.sources.body.list.4" tag="p" class="leading-relaxed">
                <template #jooble>
                  <strong>{{ $t('privacy-policy.sources.body.list.jooble') }}</strong>
                </template>
              </i18n-t>
            </li>
          </ul>
        </section>

        <section>
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.processors.heading') }}
          </h2>
          <p>
            {{ $t('privacy-policy.processors.desc') }}
          </p>
          <ul class="list-disc pl-5 mt-2 space-y-1">
            <li v-for="processor in PROCESSORS" :key="processor">
              <strong>{{ $t(`privacy-policy.processors.list.${processor}.name`) }}</strong>
              <!-- Stripe also takes payments for credits, which exist only behind the switch -->
              {{
                $t(
                  processor === 'stripe' && consumerAccountsEnabled
                    ? 'privacy-policy.processors.list.stripe.desc-accounts'
                    : `privacy-policy.processors.list.${processor}.desc`
                )
              }}
            </li>
          </ul>
        </section>

        <section>
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.cookies.heading') }}
          </h2>
          <!-- with accounts on, paragraph 4 is swapped for one that also lists Define Your Path's
               remembered choices (openspec paths-web), so nothing is listed twice -->
          <p
            v-for="(paragraph, index) in [
              '1',
              '2',
              '3',
              consumerAccountsEnabled ? '4-accounts' : '4'
            ]"
            :key="paragraph"
            :class="{ 'mt-2': index > 0 }"
            :data-testid="`privacy-cookies-${paragraph}`">
            {{ $t(`privacy-policy.cookies.body.${paragraph}`) }}
          </p>
        </section>

        <section>
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.developers.heading') }}
          </h2>
          <p>
            {{ $t('privacy-policy.developers.body.1') }}
          </p>
          <p class="mt-2">
            {{ $t('privacy-policy.developers.body.2') }}
          </p>
        </section>

        <section>
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.affiliate.heading') }}
          </h2>
          <p>
            {{ $t('privacy-policy.affiliate.body.1') }}
          </p>
          <p class="mt-2">
            {{ $t('privacy-policy.affiliate.body.2') }}
          </p>
        </section>

        <!-- draft wording until the switch goes on, so it never shows on the live page -->
        <section v-if="consumerAccountsEnabled" data-testid="privacy-consumers">
          <h2 class="text-xl font-bold text-slate-900 mb-4">
            {{ $t('privacy-policy.consumers.heading') }}
          </h2>
          <!-- 5: saved CVs (openspec saved-cvs); 6: career profile versions (cv-confirm-form);
               10: places and take-home settings (money-and-place); 11: their use on salary pages
               and job adverts (jobs-and-salary-pages), naming US pages and other-country adverts
               while US accounts are on (us-job-comparisons); 12: Define Your Path unlocks and the
               chosen path (paths-unlock) -->
          <p
            v-for="(paragraph, index) in [
              '1',
              '2',
              '3',
              '4',
              '5',
              '6',
              '7',
              '8',
              '9',
              '10',
              '11',
              '12',
              '13'
            ]"
            :key="paragraph"
            :class="{ 'mt-2': index > 0 }"
            :data-testid="
              paragraph === '11' || paragraph === '13'
                ? `privacy-consumers-${paragraph}`
                : undefined
            ">
            {{
              $t(
                `privacy-policy.consumers.body.${paragraph === '11' && usAccountsOn ? '11-us' : paragraph}`
              )
            }}
          </p>
          <!-- US accounts (openspec us-accounts-profile): both sites, US state privacy rights, the
               currency fields, and that the exchange-rate source receives no one's data; US
               take-home settings and that the US statistics sources receive none either
               (us-take-home-living) -->
          <template v-if="usAccountsOn">
            <p
              v-for="paragraph in ['1', '2', '3', '4']"
              :key="`us-${paragraph}`"
              class="mt-2"
              :data-testid="`privacy-consumers-us-${paragraph}`">
              {{ $t(`privacy-policy.consumers.us.${paragraph}`) }}
            </p>
            <!-- US sales tax on credits (openspec us-credits): only while its switch is on, when
                 Stripe asks US buyers for a billing address -->
            <p v-if="creditsTaxOn" class="mt-2" data-testid="privacy-consumers-us-tax">
              {{ $t('privacy-policy.consumers.us.tax') }}
            </p>
          </template>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { consumerCreditsTaxActive, usAccountsActive } from '~~/shared/utils/usAccounts';

// every processor that receives data (openspec privacy-disclosures, audit C2)
const ALWAYS = [
  'firebase',
  'vercel',
  'analytics',
  'algolia',
  'providers',
  'stripe',
  'resend',
  'upstash'
] as const;

const { locale, t } = useI18n();
const publicConfig = useRuntimeConfig().public;
const consumerAccountsEnabled = publicConfig.consumerAccountsEnabled === true;
const usAccountsOn = usAccountsActive(publicConfig);
const creditsTaxOn = consumerCreditsTaxActive(publicConfig);
// the AI CV read (cv-ai-reading) exists only behind the consumer switch, and so does its processor
const PROCESSORS = consumerAccountsEnabled ? [...ALWAYS, 'anthropic' as const] : ALWAYS;
useSeoMeta({
  title: t('meta.privacy-policy.title'),
  description: t('meta.privacy-policy.description')
});
</script>
