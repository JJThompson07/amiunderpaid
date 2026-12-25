<template>
  <form class="space-y-5" novalidate data-testid="profile-form" @submit.prevent="save">
    <!-- the job title as typed, and the SOC group it's matched to (openspec profile-matched-role) -->
    <div ref="titleRef" class="relative" @keydown.esc="suggestionsOpen = false">
      <label for="profile-job-title" class="block mb-1 ml-1 text-sm font-bold text-slate-800">
        {{ $t('account.profile.job-title.label') }}
      </label>
      <div class="relative">
        <Search
          class="absolute w-4 h-4 -translate-y-1/2 pointer-events-none left-4 top-1/2 text-slate-400"
          aria-hidden="true" />
        <input
          id="profile-job-title"
          v-model="title"
          type="text"
          :maxlength="CONSUMER_JOB_TITLE_MAX"
          autocomplete="off"
          :placeholder="$t('account.profile.job-title.placeholder')"
          :aria-expanded="showSuggestions"
          :aria-controls="showSuggestions ? 'profile-role-suggestions' : undefined"
          aria-describedby="profile-job-title-helper"
          class="w-full py-3 pr-4 text-sm border outline-none pl-11 rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          data-testid="profile-job-title"
          @input="onTitleInput" />
      </div>
      <p id="profile-job-title-helper" class="mt-1 ml-1 text-xs text-slate-400">
        {{ $t('account.profile.job-title.helper') }}
      </p>
      <div
        v-if="showSuggestions"
        id="profile-role-suggestions"
        class="absolute z-10 w-full mt-1 overflow-hidden bg-white border shadow-xl top-[4.6rem] rounded-xl border-slate-200"
        data-testid="profile-role-suggestions">
        <p class="px-4 pt-3 pb-1 text-xs font-bold text-slate-500">
          {{ $t('account.profile.job-title.suggest-header') }}
        </p>
        <ul>
          <li v-for="option in roleGroupOptions" :key="option.id_code">
            <button
              type="button"
              class="flex items-baseline justify-between w-full gap-3 px-4 py-2 text-sm text-left hover:bg-primary-50 focus:bg-primary-50 focus:outline-none"
              data-testid="profile-role-suggestion"
              @click="pick(option)">
              <span class="font-semibold text-slate-800">{{ option.group_name }}</span>
              <span class="text-xs font-medium shrink-0 text-slate-500">
                {{ $t('account.profile.matched-role.soc', { code: option.id_code }) }}
              </span>
            </button>
          </li>
        </ul>
      </div>

      <div
        v-if="socCode"
        class="flex flex-wrap items-center gap-3 p-4 mt-3 border rounded-2xl border-primary-200 bg-linear-to-br from-primary-50 to-white"
        data-testid="profile-soc-match">
        <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-primary-600">
          <LinkIcon class="w-5 h-5" aria-hidden="true" />
        </span>
        <div class="flex-1 min-w-0">
          <p class="text-xs font-bold tracking-wider uppercase text-primary-800">
            {{ $t('account.profile.matched-role.label') }}
          </p>
          <p class="mt-0.5 text-sm font-bold text-slate-900">
            <span class="mr-1" data-testid="profile-soc-match-name">{{ matchedRole }}</span>
            <span class="font-medium text-slate-500">
              {{ $t('account.profile.matched-role.soc', { code: socCode }) }}
            </span>
          </p>
        </div>
        <button
          type="button"
          class="px-3 py-1.5 text-xs font-bold bg-white border rounded-lg text-primary-700 border-primary-200 hover:bg-primary-100"
          :aria-expanded="roleListOpen"
          :aria-controls="roleListOpen ? 'profile-role-list' : undefined"
          data-testid="profile-change-role"
          @click="openList(false)">
          {{ $t('account.profile.matched-role.change') }}
        </button>
        <div
          v-if="matchNeedsConfirm"
          class="flex flex-wrap items-center w-full gap-3 pt-3 border-t border-primary-100"
          data-testid="profile-match-confirm">
          <p class="flex-1 text-xs font-semibold text-amber-800">
            {{ $t('account.profile.matched-role.confirm') }}
          </p>
          <button
            type="button"
            class="px-3 py-1.5 text-xs font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
            data-testid="profile-match-keep"
            @click="keepMatch">
            {{ $t('account.profile.matched-role.keep') }}
          </button>
        </div>
      </div>
      <div
        v-else
        class="flex flex-wrap items-center gap-3 p-4 mt-3 border border-dashed rounded-2xl border-slate-300 bg-slate-50"
        data-testid="profile-soc-empty">
        <div class="flex-1 min-w-0">
          <p class="text-xs font-bold tracking-wider uppercase text-slate-600">
            {{ $t('account.profile.matched-role.label') }}
          </p>
          <p class="mt-0.5 text-xs text-slate-500">
            {{ $t('account.profile.matched-role.empty') }}
          </p>
        </div>
        <button
          type="button"
          class="px-3 py-1.5 text-xs font-bold bg-white border rounded-lg text-primary-700 border-primary-200 hover:bg-primary-100"
          :aria-expanded="roleListOpen"
          :aria-controls="roleListOpen ? 'profile-role-list' : undefined"
          data-testid="profile-change-role"
          @click="openList(false)">
          {{ $t('account.profile.matched-role.choose') }}
        </button>
      </div>
      <p class="mt-1 ml-1 text-xs text-slate-400">
        {{ $t('account.profile.matched-role.helper') }}
      </p>

      <!-- the "Change" list: replaces the ambiguity modal here (BaseSearchForm keeps it) -->
      <div
        v-if="roleListOpen"
        id="profile-role-list"
        class="p-3 mt-2 space-y-2 text-sm bg-white border rounded-2xl border-slate-200"
        data-testid="profile-role-list">
        <div class="flex items-start justify-between gap-3 px-2">
          <p class="text-xs font-bold text-slate-500" data-testid="profile-role-list-heading">
            {{
              searching
                ? $t('account.profile.matched-role.list-heading-generic')
                : listTitle
                  ? $t('account.profile.matched-role.list-heading', { title: listTitle })
                  : $t('account.profile.matched-role.list-heading-generic')
            }}
          </p>
          <button
            type="button"
            class="text-xs font-bold text-slate-500 hover:text-slate-800"
            data-testid="profile-role-list-close"
            @click="closeList">
            {{ $t('account.profile.matched-role.close') }}
          </button>
        </div>
        <p v-if="pendingSaveAfterPick" class="px-2 text-xs font-semibold text-primary-800">
          {{ $t('account.profile.matched-role.pick-prompt') }}
        </p>
        <p
          v-if="listLoading || searchLoading"
          class="px-2 py-1 text-xs text-slate-500"
          data-testid="profile-role-loading">
          {{ $t('account.profile.matched-role.loading') }}
        </p>
        <ul v-else-if="listRows.length" class="space-y-1">
          <li v-for="row in listRows" :key="row.option.id_code">
            <button
              type="button"
              class="flex items-baseline justify-between w-full gap-3 px-2 py-2 text-left rounded-lg hover:bg-primary-50"
              :data-testid="row.current ? 'profile-role-current' : 'profile-role-option'"
              @click="pickFromList(row.option)">
              <span class="font-semibold text-slate-800">
                {{ row.option.group_name }}
                <span
                  v-if="row.current"
                  class="ml-1 px-2 py-0.5 text-3xs font-bold tracking-wider uppercase rounded-full bg-primary-100 text-primary-800">
                  {{ $t('account.profile.matched-role.current') }}
                </span>
              </span>
              <span class="text-xs font-medium shrink-0 text-slate-500">
                {{ $t('account.profile.matched-role.soc', { code: row.option.id_code }) }}
              </span>
            </button>
          </li>
        </ul>
        <p v-else class="px-2 py-1 text-xs text-slate-500" data-testid="profile-role-none">
          {{ $t('account.profile.matched-role.no-results') }}
        </p>
        <label class="block px-2 pt-1">
          <span class="block mb-1 text-xs font-bold text-slate-600">
            {{ $t('account.profile.matched-role.search-label') }}
          </span>
          <input
            v-model="roleSearch"
            type="search"
            autocomplete="off"
            :placeholder="$t('account.profile.matched-role.search-placeholder')"
            class="w-full px-3 py-2 text-sm border outline-none rounded-lg border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
            data-testid="profile-role-search"
            @input="onRoleSearch"
            @keydown.enter.prevent />
        </label>
      </div>
    </div>

    <!-- side by side in settings on desktop (openspec account-layout); stacked in onboarding -->
    <div :class="mode === 'settings' ? 'grid gap-5 md:grid-cols-2' : 'space-y-5'">
      <!-- one of the 12 UK regions and nations (openspec money-and-place) -->
      <div class="min-w-0">
        <label for="profile-location" class="block mb-1 ml-1 text-sm font-bold text-slate-800">
          {{ $t('account.profile.location.label') }}
        </label>
        <div class="relative">
          <MapPin
            class="absolute w-4 h-4 -translate-y-1/2 pointer-events-none left-4 top-1/2 text-slate-400"
            aria-hidden="true" />
          <select
            id="profile-location"
            v-model="workRegionGss"
            aria-describedby="profile-location-helper"
            class="w-full py-3 pr-4 text-sm bg-white border outline-none pl-11 rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
            data-testid="profile-location">
            <option value="" disabled>{{ $t('account.profile.location.placeholder') }}</option>
            <option v-for="region in UK_REGIONS" :key="region.gss" :value="region.gss">
              {{ region.name }}
            </option>
          </select>
        </div>
        <p id="profile-location-helper" class="mt-1 ml-1 text-xs text-slate-400">
          {{ $t('account.profile.location.helper') }}
        </p>
      </div>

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

    <!-- living costs come from where they live; "I live where I work" uses the work region -->
    <div class="space-y-3">
      <label class="flex items-center gap-2 ml-1 text-sm font-bold cursor-pointer text-slate-800">
        <input
          v-model="liveWhereYouWork"
          type="checkbox"
          class="w-4 h-4 rounded accent-primary-600"
          data-testid="profile-same-place" />
        {{ $t('account.profile.same-place.label') }}
      </label>
      <div v-if="!liveWhereYouWork" class="min-w-0">
        <label for="profile-home-location" class="block mb-1 ml-1 text-sm font-bold text-slate-800">
          {{ $t('account.profile.home-location.label') }}
          <span class="font-normal text-slate-400">
            {{ $t('account.profile.home-location.optional') }}
          </span>
        </label>
        <select
          id="profile-home-location"
          v-model="homeRegionGss"
          aria-describedby="profile-home-location-helper"
          class="w-full px-4 py-3 text-sm bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          data-testid="profile-home-location">
          <option value="">{{ $t('account.profile.home-location.placeholder') }}</option>
          <option v-for="region in UK_REGIONS" :key="region.gss" :value="region.gss">
            {{ region.name }}
          </option>
        </select>
        <p id="profile-home-location-helper" class="mt-1 ml-1 text-xs text-slate-400">
          {{ $t('account.profile.home-location.helper') }}
        </p>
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
  </form>
</template>

<script setup lang="ts">
import { CalculatorIcon, LinkIcon, MapPin, Search, Wallet } from 'lucide-vue-next';
import {
  CONSUMER_JOB_TITLE_MAX,
  normalizeConsumerJobTitle,
  normalizeConsumerSalary
} from '~~/shared/utils/consumerAccount';
import { isUkRegionGss, UK_REGIONS } from '~~/shared/utils/gbRegions';
import { onClickOutside } from '@vueuse/core';
import type { RoleGroupOption } from '~/composables/useJobDictionary';

// The profile's job title, matched role, places, salary and optional consent (openspec
// consumer-profile, profile-matched-role, money-and-place: places are UK regions). The title is kept as typed; the matched role is a SOC
// code the server checks against uk_job_groups, and it's required to save.
const props = defineProps<{ mode: 'onboarding' | 'settings' }>();
const emit = defineEmits<{ (e: 'saved'): void }>();

const { t } = useI18n();
const periodOptions = computed(() => [
  { label: t('account.profile.salary.per-year'), value: 'year' }
]);
const { showToast } = useSystemToast();
const { clearProfilePrefill, errorMessage, profile, profilePrefill, updateProfile } =
  useConsumerAccount();
const { resolveJobId, searchJobGroups, suggestRoleGroups } = useJobDictionary();

const saved = profile.value;
const prefill = props.mode === 'onboarding' ? profilePrefill.value : null;

// how a title compares for "is this the title the match was made for?": case and spacing aside
const titleKey = (value: string | null | undefined): string =>
  (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const title = ref(saved?.jobTitle ?? prefill?.title ?? '');
const socCode = ref<string | null>(saved?.socCode ?? prefill?.socCode ?? null);
const matchedRole = ref<string | null>(
  saved?.socCode ? saved.matchedRole : prefill?.socCode ? (prefill.matchedRole ?? null) : null
);
// the title the current match was made for: editing away from it asks whether the match still fits
const matchedForTitle = ref<string | null>(socCode.value ? titleKey(title.value) : null);
const regionOrEmpty = (gss: string | null | undefined): string => (isUkRegionGss(gss) ? gss : '');
const workRegionGss = ref(regionOrEmpty(saved?.locationGss ?? prefill?.workRegionGss));
const liveWhereYouWork = ref(saved?.liveWhereYouWork ?? false);
const homeRegionGss = ref(regionOrEmpty(saved?.homeLocationGss));
const salary = ref<number | string>(saved?.salary ?? prefill?.salary ?? '');
const payDataConsent = ref(saved?.payDataConsent ?? false);
const busy = ref(false);
const error = ref('');
const showConverter = ref(false);

const country = ref('UK');
// no place filter on title suggestions: the place is a region chosen from a list
const { roleGroupOptions, roleGroupTerm, fetchTitles } = useJobAutocomplete(
  country,
  ref(''),
  title
);

const titleRef = ref<HTMLElement | null>(null);
const suggestionsOpen = ref(false);
// a search still in flight for older text can answer late: only groups found for this text show
const showSuggestions = computed(
  () =>
    suggestionsOpen.value &&
    titleKey(title.value).length >= 2 &&
    roleGroupTerm.value === title.value.trim() &&
    roleGroupOptions.value.length > 0
);
onClickOutside(titleRef, () => {
  suggestionsOpen.value = false;
});

const matchNeedsConfirm = computed(
  () => socCode.value !== null && titleKey(title.value) !== matchedForTitle.value
);

const roleListOpen = ref(false);
const pendingSaveAfterPick = ref(false);
const listOptions = ref<RoleGroupOption[]>([]);
const listTitle = ref('');
const listLoading = ref(false);
// each opening of the list is numbered, so a late answer from an earlier one is dropped
let listRequestId = 0;
const roleSearch = ref('');
const searchResults = ref<RoleGroupOption[]>([]);
// true from the keystroke until that text's results land, so "no results" never flashes first
const searchLoading = ref(false);
const searching = computed(() => roleSearch.value.trim().length >= 2);

// the current match first, marked, then the rest without it
const listRows = computed(() => {
  const options = searching.value ? searchResults.value : listOptions.value;
  const current =
    socCode.value && !searching.value
      ? [{ option: { id_code: socCode.value, group_name: matchedRole.value ?? '' }, current: true }]
      : [];
  return [
    ...current,
    ...options
      .filter((option) => searching.value || option.id_code !== socCode.value)
      .map((option) => ({ option, current: false }))
  ];
});

const onTitleInput = (): void => {
  // the match stays: if the title moved away from it, the box asks whether it still fits
  suggestionsOpen.value = true;
  // the last search's groups belong to the old text: none show until this text's search answers
  roleGroupOptions.value = [];
  void fetchTitles(title.value);
};

const pick = (option: RoleGroupOption): void => {
  socCode.value = option.id_code;
  matchedRole.value = option.group_name;
  matchedForTitle.value = titleKey(title.value);
  suggestionsOpen.value = false;
  roleGroupOptions.value = [];
  roleListOpen.value = false;
  error.value = '';
};

// Keep answers the question: a list opened by Save (waiting for a pick) has nothing left to ask
const keepMatch = (): void => {
  matchedForTitle.value = titleKey(title.value);
  closeList();
  error.value = '';
};

const openList = async (pendingSave: boolean, options?: RoleGroupOption[]): Promise<void> => {
  roleListOpen.value = true;
  pendingSaveAfterPick.value = pendingSave;
  suggestionsOpen.value = false;
  roleSearch.value = '';
  searchResults.value = [];
  searchLoading.value = false;
  listTitle.value = normalizeConsumerJobTitle(title.value) ?? '';
  const requestId = ++listRequestId;
  if (options) {
    listOptions.value = options;
    listLoading.value = false;
    return;
  }
  if (!listTitle.value) {
    listOptions.value = [];
    listLoading.value = false;
    return;
  }
  listOptions.value = [];
  listLoading.value = true;
  const results = await suggestRoleGroups(listTitle.value);
  if (requestId !== listRequestId) {
    return;
  }
  listOptions.value = results;
  listLoading.value = false;
};

const closeList = (): void => {
  listRequestId++;
  roleListOpen.value = false;
  pendingSaveAfterPick.value = false;
  listLoading.value = false;
};

const runRoleSearch = useDebounceFn(async (query: string) => {
  const results = await searchJobGroups(query);
  // a slower, older search mustn't replace a newer one
  if (query === roleSearch.value) {
    searchResults.value = results;
    searchLoading.value = false;
  }
}, 300);

const onRoleSearch = (): void => {
  searchResults.value = [];
  searchLoading.value = roleSearch.value.trim().length >= 2;
  if (searchLoading.value) {
    void runRoleSearch(roleSearch.value);
  }
};

/**
 * Make sure the match is settled before saving: true to save now, false when the "Change" list
 * has opened for the user to pick (picking then saves).
 */
const settleMatch = async (typed: string): Promise<boolean> => {
  if (socCode.value) {
    if (!matchNeedsConfirm.value) {
      return true;
    }
    await openList(true);
    return false;
  }
  const result = await resolveJobId(typed);
  if (result.type === 'exact') {
    pick({ id_code: result.id, group_name: result.group_name });
    return true;
  }
  if (result.type === 'ambiguous') {
    if (result.options.length === 1 && result.options[0]) {
      pick(result.options[0]);
      return true;
    }
    await openList(true, result.options);
    return false;
  }
  // nothing matched (or the lookup failed): say so, and let them search for a group
  error.value = t('account.profile.errors.matched-role');
  await openList(true);
  return false;
};

const submit = async (): Promise<void> => {
  const typed = normalizeConsumerJobTitle(title.value);
  if (!typed) {
    error.value = t('account.profile.errors.job-title');
    return;
  }
  // the server's own rule: whole pounds, above 0, at most 10m
  const amount = normalizeConsumerSalary(Number(salary.value));
  if (amount === null) {
    error.value = t('account.profile.errors.salary');
    return;
  }
  if (!isUkRegionGss(workRegionGss.value)) {
    error.value = t('account.profile.errors.location');
    return;
  }
  if (!(await settleMatch(typed))) {
    return;
  }
  const updated = await updateProfile({
    jobTitle: typed,
    salary: amount,
    socCode: socCode.value,
    workRegionGss: workRegionGss.value,
    // a home region, or "I live where I work"; neither leaves living costs on the work region
    ...(liveWhereYouWork.value
      ? { liveWhereYouWork: true }
      : homeRegionGss.value
        ? { homeRegionGss: homeRegionGss.value }
        : { liveWhereYouWork: false, homeRegionGss: null }),
    ...(props.mode === 'onboarding' ? { payDataConsent: payDataConsent.value } : {})
  });
  title.value = updated.jobTitle ?? typed;
  socCode.value = updated.socCode;
  matchedRole.value = updated.matchedRole;
  matchedForTitle.value = updated.socCode ? titleKey(title.value) : null;
  closeList();
  workRegionGss.value = regionOrEmpty(updated.locationGss) || workRegionGss.value;
  liveWhereYouWork.value = updated.liveWhereYouWork;
  homeRegionGss.value = regionOrEmpty(updated.homeLocationGss);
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

const pickFromList = async (option: RoleGroupOption): Promise<void> => {
  const saveNow = pendingSaveAfterPick.value;
  pick(option);
  pendingSaveAfterPick.value = false;
  if (saveNow) {
    await save();
  }
};
</script>
