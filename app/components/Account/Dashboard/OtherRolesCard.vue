<template>
  <!-- Other roles for you (openspec other-roles, Phase 6a+): job titles from the groups the saved
       job links to, ranked by the CV score's skills, each with its group's official typical pay
       where they work and a link to ordinary job results. Loaded on its own, so a failure never
       hides the other cards; hidden when there's nothing to show (no job group, US accounts off). -->
  <section
    v-if="visible"
    class="flex flex-col gap-4 p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="other-roles">
    <header class="flex flex-wrap items-center gap-3">
      <span class="grid w-9 h-9 text-white rounded-xl place-items-center bg-secondary-600 shrink-0">
        <CompassIcon class="w-5 h-5" aria-hidden="true" />
      </span>
      <h2 class="text-lg font-black text-slate-900">
        {{ $t('account.consumer.home.other-roles.title') }}
      </h2>
      <span
        class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full bg-positive-100 text-positive-700">
        {{ $t('account.consumer.home.other-roles.free') }}
      </span>
    </header>

    <div v-if="failed" class="space-y-2" data-testid="other-roles-error">
      <p class="text-sm font-semibold text-red-600">
        {{ $t('account.consumer.home.other-roles.load-error') }}
      </p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="other-roles-retry"
        @click="load">
        {{ $t('account.consumer.home.other-roles.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!data" />
    <p
      v-else-if="data.status === 'no_links'"
      class="p-4 text-sm rounded-2xl bg-slate-50 text-slate-600"
      data-testid="other-roles-none">
      {{ $t('account.consumer.home.other-roles.no-links') }}
    </p>
    <template v-else-if="ready">
      <p class="text-sm text-slate-600" data-testid="other-roles-intro">{{ intro }}</p>
      <ul class="grid gap-3">
        <li
          v-for="(role, index) in ready.roles"
          :key="`${role.soc}-${role.title}`"
          class="flex flex-col gap-3 p-4 border rounded-2xl border-slate-200 bg-slate-50 md:flex-row md:items-center"
          data-testid="other-role">
          <div class="flex-1 min-w-0">
            <p class="font-bold leading-snug text-slate-900" data-testid="other-role-title">
              {{ role.title }}
            </p>
            <p class="mt-0.5 text-xs text-slate-400">{{ role.groupTitle }}</p>
            <p
              v-if="role.matchedSkillCount !== null"
              class="flex items-center gap-1 mt-1 text-xs text-slate-500"
              data-testid="other-role-skills">
              <CheckIcon class="w-3 h-3 text-positive-600" aria-hidden="true" />
              {{
                $t('account.consumer.home.other-roles.uses-skills', {
                  count: role.matchedSkillCount
                })
              }}
            </p>
          </div>
          <div class="md:text-right md:w-52" data-testid="other-role-pay">
            <template v-if="role.typicalPay !== null">
              <p class="font-black text-slate-900">
                {{ formatMoney(role.typicalPay, 100, ready.currency) }}
                <span class="text-xs font-bold text-slate-400">{{ typicalLabel(role) }}</span>
              </p>
              <p v-if="role.payDifference !== null" class="text-xs" :class="diffClass(role)">
                {{ diffText(role.payDifference) }}
              </p>
            </template>
            <p v-else class="text-xs text-slate-400">
              {{ $t('account.consumer.home.other-roles.no-pay') }}
            </p>
          </div>
          <NuxtLink
            v-if="jobsRoutes[index]"
            :to="jobsRoutes[index]"
            :aria-label="$t('account.consumer.home.other-roles.jobs-label', { title: role.title })"
            class="inline-flex items-center self-start gap-1 px-3 py-1.5 text-sm font-bold bg-white border rounded-lg md:self-center border-primary-200 text-primary-700 hover:bg-primary-50"
            data-testid="other-role-jobs">
            <BriefcaseIcon class="w-4 h-4" aria-hidden="true" />
            {{ $t('account.consumer.home.other-roles.jobs') }}
          </NuxtLink>
        </li>
      </ul>
      <NuxtLink
        to="/account/paths"
        class="inline-flex items-center self-start gap-1 text-sm font-bold text-primary-700 hover:text-primary-800"
        data-testid="other-roles-paths">
        {{ $t('account.consumer.home.other-roles.paths-link') }}
        <ChevronRightIcon class="w-4 h-4" aria-hidden="true" />
      </NuxtLink>
      <p class="text-xs text-slate-500" data-testid="other-roles-source">{{ source }}</p>
    </template>
  </section>
</template>

<script setup lang="ts">
import {
  Briefcase as BriefcaseIcon,
  Check as CheckIcon,
  ChevronRight as ChevronRightIcon,
  Compass as CompassIcon
} from 'lucide-vue-next';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import { buildConsumerJobsRoute } from '~/helpers/utility';
import type { OtherRole } from '~~/shared/utils/skills';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

/** Within this of their pay a role reads as about the same, not more or less. */
const SAME_PAY = 500;

const { t } = useI18n();
const { otherRoles: data, loadOtherRoles } = useOtherRoles();
// the dashboard has loaded the profile and shows this card only for a complete one
const { profile } = useConsumerAccount();
const usAccountsOn = usAccountsActive(useRuntimeConfig().public);
const visible = computed(
  () =>
    !!profile.value?.socCode &&
    (profile.value.country === 'uk' || usAccountsOn) &&
    data.value?.status !== 'missing_job_group' &&
    data.value?.status !== 'coming_soon'
);
const ready = computed(() => (data.value?.status === 'ready' ? data.value : null));
const failed = ref(false);

const load = async (): Promise<void> => {
  failed.value = false;
  try {
    await loadOtherRoles(true);
  } catch {
    failed.value = true;
  }
};
// always fresh on the dashboard: the profile, salary or CV may have changed since it was loaded
onMounted(() => {
  if (visible.value) {
    void load();
  }
});
// a saved profile or salary clears it: ask again, but not while signing out
const user = useCurrentUser();
watch(data, (value, previous) => {
  if (value === null && previous && user.value && visible.value) {
    void load();
  }
});

const intro = computed(() => {
  const value = ready.value;
  if (!value) {
    return '';
  }
  const kind = value.hasCvScore ? 'cv' : 'job';
  return value.workAreaName
    ? t(`account.consumer.home.other-roles.intro-${kind}`, { area: value.workAreaName })
    : t(`account.consumer.home.other-roles.intro-${kind}-no-area`);
});

const source = computed(() => {
  const value = ready.value;
  if (!value) {
    return '';
  }
  return [
    t(`account.consumer.home.other-roles.source-${value.country}`),
    value.hasCvScore ? t('account.consumer.home.other-roles.source-cv') : '',
    t('account.consumer.home.other-roles.source-jobs')
  ]
    .filter(Boolean)
    .join(' ');
});

const typicalLabel = (role: OtherRole): string =>
  role.typicalPayNational
    ? t('account.consumer.home.other-roles.typical-national', {
        country: ready.value?.country === 'usa' ? 'US' : 'UK'
      })
    : t('account.consumer.home.other-roles.typical');

const diffText = (difference: number): string => {
  if (Math.abs(difference) < SAME_PAY) {
    return t('account.consumer.home.other-roles.same');
  }
  const amount = formatMoney(Math.abs(difference), 100, ready.value?.currency ?? 'GBP');
  return t(`account.consumer.home.other-roles.${difference > 0 ? 'more' : 'less'}`, { amount });
};

// more pay in green; less in grey, so a lower-paid role doesn't read as a warning
const diffClass = (role: OtherRole): string =>
  role.payDifference !== null && role.payDifference >= SAME_PAY
    ? 'font-bold text-positive-700'
    : 'text-slate-500';

// ordinary job results for each title where they work, by role: the search runs only if they
// click, on the public jobs page (no live job board is called from the account)
const jobsRoutes = computed(() => {
  const value = ready.value;
  return (value?.roles ?? []).map((role) =>
    buildConsumerJobsRoute({
      jobTitle: role.title,
      matchedRole: role.groupTitle,
      location: value!.workAreaName,
      country: value!.country
    })
  );
});
</script>
