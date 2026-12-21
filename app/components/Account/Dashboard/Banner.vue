<template>
  <!-- The dashboard's greeting and "Here's how we see you" (openspec dashboard): the job group and
       band of the latest career profile and three headline numbers, or a prompt to add a career
       before there is one. The greeting needs the display name, so the page waits for it. -->
  <div
    class="relative p-6 overflow-hidden text-white shadow-xl md:p-8 rounded-3xl bg-linear-to-br from-primary-600 via-primary-700 to-secondary-700"
    data-testid="account-home">
    <span
      aria-hidden="true"
      class="absolute w-56 h-56 rounded-full -right-10 -top-16 bg-white/10" />
    <span
      aria-hidden="true"
      class="absolute w-40 h-40 rounded-full right-40 -bottom-20 bg-white/5" />
    <div
      class="relative flex flex-col gap-4 min-[900px]:flex-row min-[900px]:items-start min-[900px]:justify-between">
      <div>
        <h1 class="text-2xl font-black md:text-3xl">
          {{ $t('account.consumer.home.greeting', { name }) }}
        </h1>
        <p v-if="!complete" class="mt-1 text-sm text-primary-100">
          {{ $t('account.consumer.home.subtitle-incomplete') }}
        </p>
        <!-- loading or failed: the score card says which; the banner just holds its place -->
        <p
          v-else-if="!versionsLoaded"
          class="inline-flex items-center gap-2 mt-3 text-sm text-primary-100">
          <LoaderCircleIcon class="w-4 h-4 animate-spin" aria-hidden="true" />
          {{ $t('account.consumer.home.banner.loading') }}
        </p>
        <div v-else-if="!versionsError && latestVersion" data-testid="account-home-summary">
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 mt-3 text-xs font-bold rounded-full bg-white/15">
            <SparklesIcon class="w-3.5 h-3.5" aria-hidden="true" />
            {{ $t('account.consumer.home.banner.badge') }}
          </span>
          <p class="mt-2 text-lg font-black md:text-xl">
            {{
              job
                ? $t('account.consumer.home.banner.job-band', { job, band: bandName })
                : $t('account.consumer.home.banner.band-only', { band: bandName })
            }}
          </p>
        </div>
        <div v-else-if="!versionsError">
          <p class="mt-2 text-sm text-primary-100">
            {{ $t('account.consumer.home.banner.empty') }}
          </p>
          <div class="flex flex-wrap gap-2 mt-4">
            <NuxtLink
              to="/account/cv"
              class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white rounded-lg text-primary-700 hover:bg-primary-50"
              data-testid="account-home-upload">
              <UploadIcon class="w-4 h-4" />
              {{ $t('account.consumer.home.banner.upload') }}
            </NuxtLink>
            <NuxtLink
              to="/account/profile?mode=manual"
              class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white border rounded-lg border-white/40 hover:bg-white/10"
              data-testid="account-home-manual">
              <PencilIcon class="w-4 h-4" />
              {{ $t('account.consumer.home.banner.manual') }}
            </NuxtLink>
          </div>
        </div>
      </div>
      <div class="relative flex flex-wrap gap-2 shrink-0">
        <NuxtLink
          to="/account/settings"
          class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold bg-white rounded-lg text-primary-700 hover:bg-primary-50">
          <SettingsIcon class="w-4 h-4" />
          {{ $t('account.consumer.home.settings') }}
        </NuxtLink>
        <button
          type="button"
          class="inline-flex items-center gap-2 px-4 py-2 text-sm font-bold text-white rounded-lg hover:bg-white/10"
          data-testid="sign-out"
          @click="emit('signOut')">
          <LogOutIcon class="w-4 h-4" />
          {{ $t('account.consumer.home.sign-out') }}
        </button>
      </div>
    </div>
    <dl
      v-if="complete && versionsLoaded && !versionsError && latestVersion"
      class="relative grid grid-cols-3 gap-2 mt-6 md:max-w-xl"
      data-testid="account-home-metrics">
      <div class="p-3 rounded-2xl bg-white/10">
        <dt class="text-xs text-primary-100">
          {{ $t('account.consumer.home.banner.metrics.score') }}
        </dt>
        <dd class="text-2xl font-black whitespace-nowrap">
          <template v-if="scoreTotal !== null">
            {{ scoreTotal
            }}<span class="text-sm font-bold text-primary-100">{{
              $t('account.consumer.home.banner.metrics.out-of')
            }}</span>
          </template>
          <template v-else>{{ $t('account.consumer.home.banner.metrics.none') }}</template>
        </dd>
      </div>
      <div class="p-3 rounded-2xl bg-white/10">
        <dt class="text-xs text-primary-100">
          {{ $t('account.consumer.home.banner.metrics.years') }}
        </dt>
        <dd class="text-2xl font-black">
          {{ latestVersion.experience.effectiveYears.toFixed(1) }}
        </dd>
      </div>
      <div class="p-3 rounded-2xl bg-white/10">
        <dt class="text-xs text-primary-100">
          {{ $t('account.consumer.home.banner.metrics.skills') }}
        </dt>
        <dd class="text-2xl font-black">{{ latestVersion.profile.skills.length }}</dd>
      </div>
    </dl>
  </div>
</template>

<script setup lang="ts">
import {
  LoaderCircle as LoaderCircleIcon,
  LogOut as LogOutIcon,
  Pencil as PencilIcon,
  Settings as SettingsIcon,
  Sparkles as SparklesIcon,
  Upload as UploadIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { dashboardScore, scoredJob } from '~/helpers/cvScoreView';
import type { CvVersion } from '~~/shared/utils/cvConfirm';

const props = defineProps({
  name: { type: String, required: true },
  complete: { type: Boolean, required: true },
  versions: { type: Array as PropType<CvVersion[]>, required: true },
  versionsLoaded: { type: Boolean, required: true },
  versionsError: { type: Boolean, required: true }
});
const emit = defineEmits<{ signOut: [] }>();

const { t } = useI18n();
const latestVersion = computed(() => props.versions[0] ?? null);
const job = computed(() => (latestVersion.value ? scoredJob(latestVersion.value) : null));
const bandName = computed(() =>
  latestVersion.value
    ? t(`account.cv-profile.band.names.${latestVersion.value.experience.band}`)
    : ''
);
const scoreTotal = computed(() => dashboardScore(props.versions)?.total ?? null);
</script>
