<template>
  <form class="space-y-5" novalidate data-testid="profile-form" @submit.prevent="save">
    <div>
      <AmIInputAutocomplete
        v-model="title"
        :label="$t('account.profile.job-title.label')"
        :helper="$t('account.profile.job-title.helper')"
        :placeholder="$t('account.profile.job-title.placeholder')"
        :icon="Search"
        :options="titleOptions"
        :loading="fetching"
        pre-filtered-options
        data-testid="profile-job-title"
        @update:model-value="onTitleInput" />
      <p
        v-if="socCode && socTitle"
        class="mt-2 ml-1 text-xs font-semibold text-primary-700"
        data-testid="profile-soc-match">
        {{ $t('account.profile.job-title.matched', { title: socTitle, code: socCode }) }}
      </p>
    </div>

    <!-- side by side in settings on desktop (openspec account-layout); stacked in onboarding -->
    <div :class="mode === 'settings' ? 'grid gap-5 md:grid-cols-2' : 'space-y-5'">
      <AmIInputAutocomplete
        v-model="location"
        :label="$t('account.profile.location.label')"
        :helper="$t('account.profile.location.helper')"
        :placeholder="$t('account.profile.location.placeholder')"
        :icon="MapPin"
        :options="locationOptions"
        pre-filtered-options
        data-testid="profile-location"
        @update:model-value="fetchLocations" />

      <div>
        <AmIInputGeneric
          v-model="salary"
          type="number"
          :step="10"
          :label="$t('account.profile.salary.label')"
          :placeholder="$t('account.profile.salary.placeholder')"
          prefix="£"
          :icon="Wallet"
          :params="periodOptions"
          param-value="year"
          data-testid="profile-salary" />
        <button
          type="button"
          class="flex items-center gap-1.5 mt-2 ml-1 text-xs font-medium text-slate-500 hover:text-primary-600"
          @click="showConverter = true">
          <CalculatorIcon class="w-3.5 h-3.5" />
          {{ $t('account.profile.salary.converter') }}
        </button>
      </div>
    </div>

    <!-- the optional consent: its own card, unticked until chosen (user-login spec). Settings
         shows it in its Privacy and data card instead, saved on its own. -->
    <label
      v-if="mode === 'onboarding'"
      class="flex items-start gap-3 p-4 border border-dashed cursor-pointer rounded-2xl border-slate-300 bg-slate-50"
      data-testid="profile-consent">
      <input
        v-model="payDataConsent"
        type="checkbox"
        class="w-4 h-4 mt-1 rounded accent-primary-600"
        data-testid="profile-consent-input" />
      <span>
        <span
          class="inline-block px-2 py-0.5 mb-1 text-3xs font-bold tracking-wider uppercase rounded-full text-slate-600 bg-slate-200">
          {{ $t('account.profile.pay-data-consent.optional') }}
        </span>
        <span class="block text-sm font-semibold text-slate-800">
          {{ $t('account.profile.pay-data-consent.label') }}
        </span>
        <span class="block mt-1 text-xs text-slate-500">
          {{ $t('account.profile.pay-data-consent.note') }}
        </span>
      </span>
    </label>

    <p
      v-if="error"
      role="alert"
      class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="profile-error">
      {{ error }}
    </p>

    <AmIButton
      type="submit"
      text-colour="text-white"
      class="w-full text-center"
      :loading="busy"
      :disabled="busy"
      :title="$t('account.profile.save')"
      data-testid="profile-save">
      {{ busy ? $t('account.profile.saving') : $t('account.profile.save') }}
    </AmIButton>

    <LazyModalSalaryConverter
      v-if="showConverter"
      country="UK"
      currency-symbol="£"
      @close="showConverter = false" />
    <LazyModalAmbiguity
      v-if="ambiguityOptions.length"
      :search-term="cleanTitle(title)"
      country="UK"
      :options="ambiguityOptions"
      @close="ambiguityOptions = []"
      @resolve="onAmbiguityResolved" />
  </form>
</template>

<script setup lang="ts">
import { CalculatorIcon, MapPin, Search, Wallet } from 'lucide-vue-next';
import { normalizeConsumerSalary } from '~~/shared/utils/consumerAccount';
import type { JobMatchAmbiguous } from '~/composables/useJobDictionary';

// The profile's role, area, salary and optional consent (openspec consumer-profile). The server
// checks the SOC code against uk_job_groups and resolves the area, so this only has to pick a code.
const props = defineProps<{ mode: 'onboarding' | 'settings' }>();
const emit = defineEmits<{ (e: 'saved'): void }>();

const { t } = useI18n();
const periodOptions = computed(() => [
  { label: t('account.profile.salary.per-year'), value: 'year' }
]);
const { showToast } = useSystemToast();
const { clearProfilePrefill, errorMessage, profile, profilePrefill, updateProfile } =
  useConsumerAccount();
const { resolveJobId } = useJobDictionary();

const saved = profile.value;
const prefill = props.mode === 'onboarding' ? profilePrefill.value : null;

const title = ref(saved?.jobTitle ?? prefill?.title ?? '');
const socCode = ref<string | null>(saved?.socCode ?? prefill?.socCode ?? null);
const socTitle = ref<string | null>(
  saved?.jobTitle ?? (prefill?.socCode ? prefill.title : null) ?? null
);
const location = ref(saved?.location ?? prefill?.location ?? '');
const salary = ref<number | string>(saved?.salary ?? prefill?.salary ?? '');
const payDataConsent = ref(saved?.payDataConsent ?? false);
const busy = ref(false);
const error = ref('');
const showConverter = ref(false);
const ambiguityOptions = ref<JobMatchAmbiguous['options']>([]);

const country = ref('UK');
const { fetching, titleOptions, locationOptions, labelToIdMap, fetchTitles, fetchLocations } =
  useJobAutocomplete(country, location, title);

// suggestions read "Title (Group)"; the search form strips the group the same way
const cleanTitle = (value: string): string => value.replace(/\s*\(.*\)$/, '').trim();

const onTitleInput = (value: string): void => {
  // a typed change drops the matched code until a new one is picked or resolved on save
  const picked = labelToIdMap.value[value];
  socCode.value = picked ?? null;
  socTitle.value = picked ? cleanTitle(value) : null;
  void fetchTitles(value);
};

/** Find the SOC code for the typed title: true when found, false when the user must pick. */
const resolveSoc = async (): Promise<boolean> => {
  if (socCode.value) {
    return true;
  }
  const typed = cleanTitle(title.value);
  if (!typed) {
    return false;
  }
  const result = await resolveJobId(typed);
  if (result.type === 'exact') {
    socCode.value = result.id;
    socTitle.value = result.group_name;
    return true;
  }
  if (result.type === 'ambiguous') {
    if (result.options.length === 1 && result.options[0]) {
      socCode.value = result.options[0].id_code;
      socTitle.value = result.options[0].group_name;
      return true;
    }
    ambiguityOptions.value = result.options;
  }
  return false;
};

const submit = async (): Promise<void> => {
  // the server's own rule: whole pounds, above 0, at most 10m
  const amount = normalizeConsumerSalary(Number(salary.value));
  if (amount === null) {
    error.value = t('account.profile.errors.salary');
    return;
  }
  if (!location.value.trim()) {
    error.value = t('account.profile.errors.location');
    return;
  }
  if (!(await resolveSoc())) {
    // the ambiguity modal, when open, asks instead
    error.value = ambiguityOptions.value.length ? '' : t('account.profile.errors.job-title');
    return;
  }
  const updated = await updateProfile({
    salary: amount,
    socCode: socCode.value,
    location: location.value.trim(),
    ...(props.mode === 'onboarding' ? { payDataConsent: payDataConsent.value } : {})
  });
  title.value = updated.jobTitle ?? title.value;
  socTitle.value = updated.jobTitle;
  location.value = updated.location ?? location.value;
  // the server stores whole pounds: show what was saved
  salary.value = updated.salary ?? salary.value;
  if (props.mode === 'onboarding') {
    clearProfilePrefill();
  }
  showToast(t('account.profile.settings-title'), t('account.profile.saved'), 'success');
  emit('saved');
};

const save = async (): Promise<void> => {
  if (busy.value) {
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    await submit();
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};

const onAmbiguityResolved = async (idCode: string, groupName?: string): Promise<void> => {
  const match = ambiguityOptions.value.find((option) => option.id_code === idCode);
  socCode.value = idCode;
  socTitle.value = groupName ?? match?.group_name ?? null;
  ambiguityOptions.value = [];
  await save();
};
</script>
