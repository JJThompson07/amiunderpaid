<template>
  <form class="space-y-4" novalidate data-testid="us-take-home-form" @submit.prevent="save">
    <div>
      <label class="block text-sm font-bold text-slate-800">
        {{ $t('account.consumer.settings.us-take-home.filing-status') }}
        <select
          v-model="filingStatus"
          class="block w-full px-3 py-2.5 mt-1 text-sm font-normal bg-white border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          data-testid="us-take-home-filing-status">
          <option v-for="status in US_FILING_STATUSES" :key="status" :value="status">
            {{ $t(`account.consumer.settings.us-take-home.filing-statuses.${status}`) }}
          </option>
        </select>
      </label>
      <p class="mt-1 text-xs text-slate-500">
        {{ $t('account.consumer.settings.us-take-home.filing-note') }}
      </p>
    </div>
    <div>
      <label class="block text-sm font-bold text-slate-800">
        {{ $t('account.consumer.settings.us-take-home.retirement') }}
        <span
          class="flex items-center mt-1 bg-white border w-36 rounded-xl border-slate-200 focus-within:border-primary-500 focus-within:ring-2 focus-within:ring-primary-100">
          <input
            v-model="retirementPct"
            type="number"
            inputmode="decimal"
            min="0"
            max="100"
            step="any"
            :aria-invalid="retirementInvalid"
            class="w-full min-w-0 px-3 py-2.5 text-sm font-normal bg-transparent outline-none rounded-xl"
            data-testid="us-take-home-401k-pct" />
          <span class="pr-3 text-slate-400" aria-hidden="true">
            {{ $t('account.consumer.settings.take-home.pension-suffix') }}
          </span>
        </span>
      </label>
      <p class="mt-1 text-xs text-slate-500">
        {{ $t('account.consumer.settings.us-take-home.retirement-note') }}
      </p>
      <p
        v-if="taxes401k"
        class="mt-1 text-xs text-slate-500"
        data-testid="us-take-home-401k-taxed-note">
        {{
          $t('account.consumer.settings.us-take-home.retirement-taxed-note', { state: stateName })
        }}
      </p>
    </div>
    <p class="p-3 text-xs rounded-xl bg-slate-50 text-slate-600">
      {{ $t('account.consumer.settings.us-take-home.no-student-loan') }}
    </p>
    <p
      v-if="error"
      role="alert"
      class="p-3 text-sm font-bold text-red-600 border border-red-100 rounded-xl bg-red-50"
      data-testid="us-take-home-error">
      {{ error }}
    </p>
    <div class="flex flex-wrap items-center gap-3">
      <button
        type="submit"
        :disabled="busy"
        class="px-4 py-2 text-sm font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
        data-testid="us-take-home-save">
        {{
          busy
            ? $t('account.consumer.settings.take-home.saving')
            : $t('account.consumer.settings.take-home.save')
        }}
      </button>
      <button
        v-if="cancellable"
        type="button"
        class="text-sm font-bold text-slate-500 hover:text-slate-800"
        data-testid="us-take-home-cancel"
        @click="emit('cancel')">
        {{ $t('account.consumer.settings.take-home.cancel') }}
      </button>
    </div>
  </form>
</template>

<script setup lang="ts">
import { normalizeRetirement401kPct } from '~~/shared/utils/consumerAccount';
import { placeContextOf } from '~~/shared/utils/moneyAndPlace';
import {
  calculateUsTakeHome,
  US_FILING_STATUSES,
  type UsFilingStatus
} from '~~/shared/utils/usTakeHomePay';
import { usStateByCode } from '~~/shared/utils/usStates';

// Filing status and 401(k) for US take-home (openspec us-take-home-living), saved on the account:
// used in settings (#take-home) and inline on /account/living for someone living in the US.
defineProps<{ cancellable?: boolean }>();
const emit = defineEmits<{ (e: 'saved' | 'cancel'): void }>();

const { t } = useI18n();
const { showToast } = useSystemToast();
const { errorMessage, profile, updateProfile } = useConsumerAccount();

const filingStatus = ref<UsFilingStatus>(profile.value?.filingStatus ?? 'single');
const retirementPct = ref<number | string>(profile.value?.retirement401kPct ?? '');
const retirementInvalid = ref(false);
const busy = ref(false);
const error = ref('');

// where they live decides the taxes, so the note names that state
const livingState = computed(() => {
  const place = profile.value ? placeContextOf(profile.value) : null;
  return usStateByCode(place?.living.gss);
});
const stateName = computed(() => livingState.value?.name ?? '');
const taxes401k = computed(() =>
  livingState.value
    ? calculateUsTakeHome({ gross: 0, state: livingState.value.code }).taxes401k
    : false
);

const save = async (): Promise<void> => {
  if (busy.value) {
    return;
  }
  // empty is "no 401(k)"; otherwise 0 to 100, kept exactly as typed (the server's own rule)
  const typed = String(retirementPct.value).trim();
  const pct = typed === '' ? null : normalizeRetirement401kPct(Number(typed));
  retirementInvalid.value = pct === undefined;
  if (pct === undefined) {
    error.value = t('account.consumer.settings.us-take-home.errors.retirement-pct');
    return;
  }
  busy.value = true;
  error.value = '';
  try {
    const updated = await updateProfile({
      filingStatus: filingStatus.value,
      retirement401kPct: pct
    });
    filingStatus.value = updated.filingStatus ?? 'single';
    retirementPct.value = updated.retirement401kPct ?? '';
    showToast(
      t('account.consumer.settings.take-home.title'),
      t('account.consumer.settings.take-home.saved'),
      'success'
    );
    emit('saved');
  } catch (caught) {
    error.value = errorMessage(caught);
  } finally {
    busy.value = false;
  }
};
</script>
