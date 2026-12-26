<template>
  <article
    class="overflow-hidden bg-white rounded-2xl"
    :class="
      empty
        ? 'border-2 border-warning-200 shadow-sm'
        : latest
          ? 'border-2 border-primary-200 shadow-sm'
          : 'border border-slate-200 shadow-sm'
    "
    data-testid="career-role">
    <div
      class="flex items-center justify-between gap-3 px-5 py-4 border-b"
      :class="
        empty
          ? 'bg-linear-to-r from-warning-50 to-white border-warning-100'
          : latest
            ? 'bg-linear-to-r from-primary-50 via-secondary-50/40 to-white border-primary-100'
            : 'bg-slate-50/90 border-slate-200'
      ">
      <button
        type="button"
        class="flex items-center flex-1 min-w-0 gap-3 text-left"
        :aria-expanded="open"
        :aria-controls="`${idBase}-body`"
        data-testid="career-role-toggle"
        @click="open = !open">
        <span
          class="grid w-8 h-8 text-xs font-black text-white rounded-xl place-items-center shrink-0"
          :class="latest ? 'bg-primary-600' : 'bg-secondary-600'">
          {{ index + 1 }}
        </span>
        <span class="flex-1 min-w-0">
          <span class="flex flex-wrap items-center gap-2">
            <span
              class="text-sm font-black truncate text-slate-900"
              data-testid="career-role-title">
              {{ role.title || $t('account.cv-profile.role.new') }}
            </span>
            <span v-if="latest" :class="tagClass('bg-primary-100 text-primary-800')">
              {{ $t('account.cv-profile.role.most-recent') }}
            </span>
            <span v-if="role.partTime" :class="tagClass('bg-secondary-100 text-secondary-700')">
              {{ $t('account.cv-profile.role.part-time') }}
            </span>
            <span
              v-if="empty"
              :class="tagClass('bg-warning-100 text-warning-800')"
              data-testid="career-role-needs-details">
              {{ $t('account.cv-profile.role.needs-details') }}
            </span>
          </span>
          <span class="block mt-0.5 text-xs truncate text-slate-500">
            {{ role.employer || $t('account.cv-profile.role.employer-optional') }} ·
            {{ dateRange }}
          </span>
        </span>
        <ChevronDownIcon
          class="w-4 h-4 transition-transform text-slate-400 shrink-0"
          :class="open ? 'rotate-180' : ''" />
      </button>
      <button
        v-if="editable"
        type="button"
        class="px-2.5 py-1 text-xs font-bold text-red-600 rounded-lg hover:bg-red-50 shrink-0"
        data-testid="career-role-remove"
        @click="emit('remove')">
        {{ $t('account.cv-profile.remove') }}
      </button>
    </div>

    <!-- grid-rows expand/collapse (CODE_STANDARDS §5) -->
    <div
      :id="`${idBase}-body`"
      class="grid transition-all duration-300 ease-in-out"
      :class="open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'"
      :inert="!open">
      <div class="min-w-0 overflow-hidden">
        <div class="p-5 space-y-5">
          <div
            v-if="empty"
            class="flex flex-wrap items-center justify-between gap-3 p-4 text-xs font-semibold border-l-4 rounded-xl border-warning-500 bg-warning-50 text-warning-800"
            data-testid="career-role-empty">
            <span class="flex items-start gap-2.5">
              <InfoIcon class="w-4 h-4 mt-0.5 text-warning-500 shrink-0" />
              {{ $t('account.cv-profile.role.empty') }}
            </span>
            <button
              v-if="!editable"
              type="button"
              class="px-3 py-1.5 text-xs font-bold bg-white border rounded-lg text-warning-800 border-warning-200 hover:bg-warning-100 shrink-0"
              data-testid="career-role-add-details"
              @click="emit('fill')">
              {{ $t('account.cv-profile.role.add-details') }}
            </button>
          </div>

          <!-- read mode -->
          <template v-if="!editable">
            <span
              class="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold border rounded-full bg-primary-50 text-primary-800 border-primary-200"
              data-testid="career-role-match">
              <LinkIcon class="w-3 h-3 text-primary-600" />
              {{
                role.socCode && role.matchedRole
                  ? `${role.matchedRole} · ${$t('account.profile.matched-role.soc', { code: role.socCode })}`
                  : $t('account.cv-profile.role.unmatched')
              }}
            </span>
            <div v-if="responsibilities.length" class="space-y-1.5">
              <p class="text-[11px] font-bold tracking-wider uppercase text-slate-400">
                {{ $t('account.cv-profile.role.responsibilities') }}
              </p>
              <ul class="space-y-1.5 text-sm text-slate-700">
                <li v-for="(line, i) in responsibilities" :key="i" class="flex items-start gap-2">
                  <span class="w-1.5 h-1.5 mt-2 rounded-full bg-secondary-500 shrink-0" />
                  <span>{{ line }}</span>
                </li>
              </ul>
            </div>
            <div
              v-if="achievements.length"
              class="p-4 space-y-2 border rounded-2xl border-positive-200 bg-positive-50/50">
              <p
                class="flex items-center gap-1.5 text-[11px] font-black tracking-wider uppercase text-positive-700">
                <TrophyIcon class="w-3.5 h-3.5" />{{ $t('account.cv-profile.role.achievements') }}
              </p>
              <ul class="space-y-1.5 text-sm font-medium text-slate-800">
                <li v-for="(line, i) in achievements" :key="i" class="flex items-start gap-2">
                  <CheckIcon class="w-4 h-4 mt-0.5 text-positive-600 shrink-0" />
                  <span>{{ line }}</span>
                </li>
              </ul>
            </div>
          </template>

          <!-- edit mode, or a role just added -->
          <template v-else>
            <div class="p-4 space-y-4 border rounded-2xl border-slate-200 bg-slate-50/70">
              <div class="grid gap-4 md:grid-cols-2">
                <label class="block">
                  <span :class="labelClass">{{ $t('account.cv-profile.role.title') }}</span>
                  <input
                    :value="role.title"
                    :maxlength="CV_PROFILE_TEXT_LIMITS.title"
                    :placeholder="$t('account.cv-profile.role.title-placeholder')"
                    :class="inputClass"
                    data-testid="career-role-title-input"
                    @input="set('title', value($event))"
                    @blur="emit('match')" />
                </label>
                <label class="block">
                  <span :class="labelClass">
                    {{ $t('account.cv-profile.role.employer') }}
                    <span class="font-normal lowercase text-slate-400">
                      {{ $t('account.cv-profile.optional') }}
                    </span>
                  </span>
                  <input
                    :value="role.employer"
                    :maxlength="CV_PROFILE_TEXT_LIMITS.employer"
                    :placeholder="$t('account.cv-profile.role.employer-placeholder')"
                    :class="inputClass"
                    data-testid="career-role-employer-input"
                    @input="set('employer', value($event))" />
                </label>
              </div>
              <div class="grid items-end gap-4 md:grid-cols-3">
                <label class="block">
                  <span :class="labelClass">{{ $t('account.cv-profile.role.start') }}</span>
                  <input
                    :value="role.start"
                    maxlength="7"
                    placeholder="2022-06"
                    :class="inputClass"
                    data-testid="career-role-start-input"
                    @input="set('start', value($event))" />
                </label>
                <label class="block">
                  <span :class="labelClass">{{ $t('account.cv-profile.role.end') }}</span>
                  <input
                    :value="role.end"
                    maxlength="7"
                    :placeholder="$t('account.cv-profile.role.end-placeholder')"
                    :class="inputClass"
                    data-testid="career-role-end-input"
                    @input="set('end', value($event))" />
                </label>
                <label
                  class="flex items-center gap-2.5 px-3.5 py-2.5 bg-white border cursor-pointer rounded-xl border-slate-200 hover:border-secondary-400">
                  <input
                    type="checkbox"
                    :checked="role.partTime"
                    class="w-4 h-4 accent-secondary-600"
                    data-testid="career-role-part-time"
                    @change="set('partTime', ($event.target as HTMLInputElement).checked)" />
                  <span class="text-xs font-bold text-slate-700">
                    {{ $t('account.cv-profile.role.part-time-label') }}
                  </span>
                </label>
              </div>
              <p
                v-if="datesInvalid"
                class="text-xs font-semibold text-red-600"
                data-testid="career-role-dates-error">
                {{ $t('account.cv-profile.role.dates-help') }}
              </p>
            </div>

            <div
              class="p-4 border rounded-2xl border-primary-200 bg-linear-to-br from-primary-50/80 to-white">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex items-center min-w-0 gap-3">
                  <span
                    class="grid w-8 h-8 text-white rounded-xl place-items-center bg-primary-600 shrink-0">
                    <LinkIcon class="w-4 h-4" />
                  </span>
                  <div class="min-w-0">
                    <span
                      class="block text-[11px] font-bold tracking-wider uppercase text-primary-800">
                      {{ $t('account.cv-profile.role.matched-group') }}
                    </span>
                    <p
                      class="text-xs font-bold truncate text-slate-900"
                      data-testid="career-role-match">
                      <template v-if="role.socCode && role.matchedRole">
                        {{ role.matchedRole }}
                        <span class="font-medium text-slate-500">
                          · {{ $t('account.profile.matched-role.soc', { code: role.socCode }) }}
                        </span>
                      </template>
                      <span v-else class="text-slate-500">
                        {{ $t('account.cv-profile.role.no-match') }}
                      </span>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  class="px-3 py-1.5 text-xs font-bold bg-white border rounded-xl text-primary-700 border-primary-200 hover:bg-primary-100"
                  :aria-expanded="pickerOpen"
                  :aria-controls="pickerOpen ? `${idBase}-picker` : undefined"
                  data-testid="career-role-choose"
                  @click="pickerOpen = !pickerOpen">
                  {{
                    role.socCode
                      ? $t('account.profile.matched-role.change')
                      : $t('account.profile.matched-role.choose')
                  }}
                </button>
              </div>
              <!-- the title moved away from the one this group was matched for: ask, as the
                   profile form does, rather than keep a stale group quietly -->
              <div
                v-if="needsConfirm && !pickerOpen"
                class="flex flex-wrap items-center justify-between gap-2 p-3 mt-3 text-xs font-semibold border rounded-xl border-warning-200 bg-warning-50 text-warning-800"
                data-testid="career-role-confirm-match">
                {{ $t('account.profile.matched-role.confirm') }}
                <span class="flex gap-2">
                  <button
                    type="button"
                    class="px-3 py-1 font-bold bg-white border rounded-lg border-warning-200 hover:bg-warning-100"
                    data-testid="career-role-keep-match"
                    @click="set('matchedTitle', role.title)">
                    {{ $t('account.profile.matched-role.keep') }}
                  </button>
                  <button
                    type="button"
                    class="px-3 py-1 font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
                    data-testid="career-role-change-match"
                    @click="pickerOpen = true">
                    {{ $t('account.profile.matched-role.change') }}
                  </button>
                </span>
              </div>
              <AccountRoleGroupPicker
                v-if="pickerOpen"
                :id="`${idBase}-picker`"
                :title="role.title"
                :current-soc="role.socCode"
                :current-group="role.matchedRole"
                :country="jobCountry"
                @pick="pick"
                @close="pickerOpen = false" />
            </div>

            <div
              v-for="zone in ZONES"
              :key="zone.field"
              class="p-4 border rounded-2xl"
              :class="zone.box"
              :data-testid="`career-role-${zone.field}`">
              <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span class="flex items-center gap-2">
                  <span class="text-xs font-black tracking-wide uppercase" :class="zone.heading">
                    {{ $t(`account.cv-profile.role.${zone.field}`) }}
                  </span>
                  <span
                    v-if="zone.field === 'achievements'"
                    class="px-2 py-0.5 text-[10px] font-bold rounded-full bg-white text-positive-700 border border-positive-200">
                    {{ $t('account.cv-profile.role.achievements-hint') }}
                  </span>
                </span>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold rounded-lg"
                  :class="zone.button"
                  :disabled="role[zone.field].length >= zone.max"
                  :data-testid="`career-role-add-${zone.field}`"
                  @click="addLine(zone.field)">
                  <PlusIcon class="w-3.5 h-3.5" />{{
                    $t(`account.cv-profile.role.add-${zone.field}`)
                  }}
                </button>
              </div>
              <div class="space-y-2">
                <div v-for="(line, i) in role[zone.field]" :key="i" class="flex gap-2">
                  <input
                    :value="line"
                    :maxlength="CV_PROFILE_TEXT_LIMITS.line"
                    :placeholder="$t(`account.cv-profile.role.${zone.field}-placeholder`)"
                    :aria-label="$t(`account.cv-profile.role.${zone.field}`)"
                    class="flex-1 px-3.5 py-2 text-xs bg-white border rounded-xl border-slate-200 focus:outline-none focus:border-primary-500"
                    :data-testid="`career-role-${zone.field}-line`"
                    @input="setLine(zone.field, i, value($event))" />
                  <button
                    type="button"
                    class="px-2.5 text-xs font-bold rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"
                    :aria-label="$t('account.cv-profile.remove')"
                    @click="removeLine(zone.field, i)">
                    <XIcon class="w-3.5 h-3.5" />
                  </button>
                </div>
                <p v-if="!role[zone.field].length" class="text-xs text-slate-400">
                  {{ $t(`account.cv-profile.role.no-${zone.field}`) }}
                </p>
              </div>
            </div>

            <div v-if="draft" class="flex justify-end">
              <button
                type="button"
                class="px-4 py-2 text-xs font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700"
                data-testid="career-role-done"
                @click="emit('finish')">
                {{ $t('account.cv-profile.role.done') }}
              </button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
// One role on /account/profile (openspec cv-confirm-form): a header with its number, title, dates
// and tags that opens and closes the card; read mode shows the matched role group,
// responsibilities and achievements; edit mode (or a role just added) gives inputs for all of it,
// a role group picker, and an empty-role prompt that never blocks saving ("Keep empty roles").
import type { PropType } from 'vue';
import {
  Check as CheckIcon,
  ChevronDown as ChevronDownIcon,
  Info as InfoIcon,
  Link as LinkIcon,
  Plus as PlusIcon,
  Trophy as TrophyIcon,
  X as XIcon
} from 'lucide-vue-next';
import type { JobCountry, RoleGroupOption } from '~/composables/useJobDictionary';
import { type FormRole, isEmptyRole, matchNeedsConfirm } from '~/helpers/confirmProfileForm';
import { CV_PROFILE_LIST_LIMITS, CV_PROFILE_TEXT_LIMITS } from '~~/shared/utils/cvConfirm';
import { parseYearMonth } from '~~/shared/utils/experienceBand';

const props = defineProps({
  role: { type: Object as PropType<FormRole>, required: true },
  index: { type: Number, required: true },
  editable: { type: Boolean, default: false },
  draft: { type: Boolean, default: false },
  latest: { type: Boolean, default: false },
  /** The country whose job groups the picker searches (openspec us-accounts-profile). */
  jobCountry: { type: String as PropType<JobCountry>, default: undefined }
});

const emit = defineEmits<{
  update: [role: FormRole];
  remove: [];
  finish: [];
  fill: [];
  match: [];
}>();

const { t } = useI18n();

type LineField = 'responsibilities' | 'achievements';
const ZONES: { field: LineField; max: number; box: string; heading: string; button: string }[] = [
  {
    field: 'responsibilities',
    max: CV_PROFILE_LIST_LIMITS.responsibilities,
    box: 'bg-white border-slate-200',
    heading: 'text-slate-700',
    button: 'text-secondary-700 bg-secondary-50 hover:bg-secondary-100'
  },
  {
    field: 'achievements',
    max: CV_PROFILE_LIST_LIMITS.achievements,
    box: 'border-positive-200 bg-positive-50/50',
    heading: 'text-positive-700',
    button: 'text-positive-700 bg-white border border-positive-200 hover:bg-positive-100'
  }
];

const labelClass = 'block mb-1.5 text-xs font-bold tracking-wider uppercase text-slate-500';
const inputClass =
  'w-full px-3.5 py-2.5 text-sm bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100';
const tagClass = (colours: string): string =>
  `px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded-full ${colours}`;

const idBase = `career-role-${props.role.key}`;
const open = ref(true);
const pickerOpen = ref(false);

const empty = computed(() => isEmptyRole(props.role));
const needsConfirm = computed(() => matchNeedsConfirm(props.role));
const responsibilities = computed(() => props.role.responsibilities.filter((line) => line.trim()));
const achievements = computed(() => props.role.achievements.filter((line) => line.trim()));

const dateRange = computed(() => {
  const end = props.role.end.trim().toLowerCase();
  return `${props.role.start || t('account.cv-profile.role.start-short')} – ${
    end === 'present'
      ? t('account.cv.result.present')
      : props.role.end || t('account.cv-profile.role.end-short')
  }`;
});

// only a hint while typing: the server is the one that refuses a bad date
const datesInvalid = computed(() => {
  const { start, end } = props.role;
  const first = start.trim() ? parseYearMonth(start, 'start', new Date(9999, 0)) : 0;
  const last = end.trim() ? parseYearMonth(end, 'end', new Date(9999, 0)) : Number.MAX_SAFE_INTEGER;
  return first === null || last === null || first > last;
});

const value = (event: Event): string => (event.target as HTMLInputElement).value;

const set = <K extends keyof FormRole>(key: K, next: FormRole[K]): void => {
  emit('update', { ...props.role, [key]: next });
};

const addLine = (field: LineField): void => set(field, [...props.role[field], '']);
const setLine = (field: LineField, index: number, next: string): void =>
  set(
    field,
    props.role[field].map((line, i) => (i === index ? next : line))
  );
const removeLine = (field: LineField, index: number): void =>
  set(
    field,
    props.role[field].filter((_, i) => i !== index)
  );

const pick = (option: RoleGroupOption): void => {
  emit('update', {
    ...props.role,
    socCode: option.id_code,
    matchedRole: option.group_name,
    matchedTitle: props.role.title
  });
  pickerOpen.value = false;
};
</script>
