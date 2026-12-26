<template>
  <div
    :id="id"
    class="p-3 mt-3 space-y-2 text-sm bg-white border rounded-2xl border-primary-100"
    data-testid="role-group-picker">
    <div class="flex items-start justify-between gap-3 px-2">
      <p class="text-xs font-bold text-slate-500">
        {{
          !searching && title.trim()
            ? $t('account.profile.matched-role.list-heading', { title: title.trim() })
            : $t('account.profile.matched-role.list-heading-generic')
        }}
      </p>
      <button
        type="button"
        class="text-xs font-bold text-slate-500 hover:text-slate-800"
        data-testid="role-group-picker-close"
        @click="emit('close')">
        {{ $t('account.profile.matched-role.close') }}
      </button>
    </div>
    <p v-if="loading" class="px-2 py-1 text-xs text-slate-500">
      {{ $t('account.profile.matched-role.loading') }}
    </p>
    <ul v-else-if="rows.length" class="space-y-1">
      <li v-for="row in rows" :key="row.id_code">
        <button
          type="button"
          class="flex items-baseline justify-between w-full gap-3 px-2 py-2 text-left rounded-lg hover:bg-primary-50"
          data-testid="role-group-option"
          @click="emit('pick', row)">
          <span class="font-semibold text-slate-800">
            {{ row.group_name }}
            <span
              v-if="row.id_code === currentSoc"
              class="ml-1 px-2 py-0.5 text-3xs font-bold tracking-wider uppercase rounded-full bg-primary-100 text-primary-800">
              {{ $t('account.profile.matched-role.current') }}
            </span>
          </span>
          <span class="text-xs font-medium shrink-0 text-slate-500">
            {{ socLabel(row.id_code) }}
          </span>
        </button>
      </li>
    </ul>
    <p v-else class="px-2 py-1 text-xs text-slate-500" data-testid="role-group-none">
      {{ $t('account.profile.matched-role.no-results') }}
    </p>
    <label class="block px-2 pt-1">
      <span class="block mb-1 text-xs font-bold text-slate-600">
        {{ $t('account.profile.matched-role.search-label') }}
      </span>
      <input
        v-model="query"
        type="search"
        autocomplete="off"
        :placeholder="$t('account.profile.matched-role.search-placeholder')"
        class="w-full px-3 py-2 text-sm border rounded-lg outline-none border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
        data-testid="role-group-search"
        @input="onSearch"
        @keydown.enter.prevent />
    </label>
  </div>
</template>

<script setup lang="ts">
// The role group list for one role on /account/profile (openspec cv-confirm-form): the closest
// UK SOC groups for the role's title, plus a search for any other group. The same lookups and
// wording as the profile form's "Change" list (useJobDictionary), so matching works one way.
import type { PropType } from 'vue';
import type { JobCountry, RoleGroupOption } from '~/composables/useJobDictionary';
import { socCountryOf } from '~~/shared/utils/consumerAccount';
import { usAccountsActive } from '~~/shared/utils/usAccounts';

const props = defineProps({
  id: { type: String, required: true },
  title: { type: String, required: true },
  currentSoc: { type: String as PropType<string | null>, default: null },
  currentGroup: { type: String as PropType<string | null>, default: null },
  /** The country whose job groups to search; the site's when not given (openspec us-accounts-profile). */
  country: { type: String as PropType<JobCountry>, default: undefined }
});

const emit = defineEmits<{ pick: [option: RoleGroupOption]; close: [] }>();

const { searchJobGroups, suggestRoleGroups } = useJobDictionary();
const { t } = useI18n();
// "US SOC" or "UK SOC" once US accounts are on, as the profile form's matched-role box says
const usOn = usAccountsActive(useRuntimeConfig().public);
const socLabel = (code: string): string =>
  usOn
    ? t(`account.profile.matched-role.${socCountryOf(code) === 'usa' ? 'soc-us' : 'soc-uk'}`, {
        code
      })
    : t('account.profile.matched-role.soc', { code });

const suggested = ref<RoleGroupOption[]>([]);
const results = ref<RoleGroupOption[]>([]);
const query = ref('');
const suggestLoading = ref(false);
const searchLoading = ref(false);
const searching = computed(() => query.value.trim().length >= 2);
const loading = computed(() => (searching.value ? searchLoading.value : suggestLoading.value));

// the current match first, then the rest without it
const rows = computed(() => {
  if (searching.value) {
    return results.value;
  }
  const current =
    props.currentSoc && props.currentGroup
      ? [{ id_code: props.currentSoc, group_name: props.currentGroup }]
      : [];
  return [...current, ...suggested.value.filter((option) => option.id_code !== props.currentSoc)];
});

// the closest groups for the title as it is now: editing it while the list is open looks again,
// and an answer for an older title is dropped
const suggestFor = useDebounceFn(async (title: string): Promise<void> => {
  const found = await suggestRoleGroups(title, props.country);
  if (title === props.title.trim()) {
    suggested.value = found;
    suggestLoading.value = false;
  }
}, 300);

watch(
  () => props.title.trim(),
  (title) => {
    suggested.value = [];
    suggestLoading.value = title.length >= 2;
    if (suggestLoading.value) {
      void suggestFor(title);
    }
  },
  { immediate: true }
);

const runSearch = useDebounceFn(async (text: string) => {
  const found = await searchJobGroups(text, props.country);
  // a slower, older search mustn't replace a newer one
  if (text === query.value.trim()) {
    results.value = found;
    searchLoading.value = false;
  }
}, 300);

const onSearch = (): void => {
  results.value = [];
  const text = query.value.trim();
  searchLoading.value = text.length >= 2;
  if (searchLoading.value) {
    void runSearch(text);
  }
};
</script>
