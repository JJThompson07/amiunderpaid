<template>
  <!-- Signed in (openspec jobs-and-salary-pages, living.html screen 5): the page uses the saved
       salary. Rendered inside <ClientOnly> by the page; a figure typed here lasts the visit only. -->
  <div
    v-if="loading"
    class="h-24 bg-white shadow-sm rounded-2xl animate-pulse md:h-16"
    data-testid="saved-salary-loading" />
  <section v-else class="flex flex-col gap-2" data-testid="saved-salary">
    <div class="p-4 bg-white shadow-sm rounded-2xl md:flex md:flex-wrap md:items-center md:gap-4">
      <div class="flex items-start flex-1 min-w-0 gap-3">
        <span class="grid text-white w-9 h-9 shrink-0 rounded-xl place-items-center bg-primary-600">
          <UserIcon class="w-4 h-4" />
        </span>
        <div class="min-w-0">
          <p class="text-sm font-black" data-testid="saved-salary-heading">
            {{
              overrideSalary
                ? $t('sections.saved-salary.trying', { salary: money(overrideSalary) })
                : $t('sections.saved-salary.using', { salary: money(savedSalary) })
            }}
          </p>
          <p class="text-xs text-slate-500">{{ detail }}</p>
          <p v-if="conversion" class="text-xs text-slate-500" data-testid="saved-salary-converted">
            {{ conversion }}
          </p>
          <button
            v-if="overrideSalary"
            type="button"
            class="mt-1 text-xs font-bold text-primary-600 hover:text-primary-700"
            data-testid="saved-salary-reset"
            @click="reset">
            {{ $t('sections.saved-salary.reset', { salary: money(savedSalary) }) }}
          </button>
        </div>
      </div>
      <form
        class="flex items-center justify-between gap-3 pt-3 mt-3 text-sm font-bold border-t shrink-0 border-slate-100 md:p-0 md:m-0 md:border-0"
        @submit.prevent="submit">
        <label :for="inputId">{{ $t('sections.saved-salary.try') }}</label>
        <input
          :id="inputId"
          v-model="typed"
          inputmode="numeric"
          :placeholder="
            $t(
              currency === 'USD'
                ? 'sections.saved-salary.placeholder-usd'
                : 'sections.saved-salary.placeholder'
            )
          "
          class="w-32 p-2 text-base border rounded-lg border-slate-300"
          data-testid="saved-salary-input"
          :aria-invalid="invalid"
          :aria-describedby="invalid ? `${inputId}-hint` : undefined"
          @blur="submit" />
      </form>
      <p
        v-if="invalid"
        :id="`${inputId}-hint`"
        class="mt-2 text-xs font-bold text-right text-negative-700 md:mt-0 md:basis-full"
        role="alert"
        data-testid="saved-salary-invalid">
        {{ $t('sections.saved-salary.invalid') }}
      </p>
    </div>
    <p class="text-xs text-slate-400">{{ $t('sections.saved-salary.visit-only') }}</p>
  </section>
</template>

<script setup lang="ts">
import type { PropType } from 'vue';
import { User as UserIcon } from 'lucide-vue-next';
import type { ConsumerCurrency } from '~~/shared/utils/consumerAccount';
import type { RateUsed } from '~~/shared/utils/exchangeRate';
import { conversionPreviewParams } from '~/helpers/conversionPreview';
import { formatCurrency } from '~/helpers/utility';
import { parseTypedSalary } from '~/helpers/jobComparisonView';

const props = defineProps({
  loading: { type: Boolean, default: false },
  savedSalary: { type: Number, default: 0 },
  overrideSalary: { type: Number as PropType<number | null>, default: null },
  /** The page's area, e.g. "Manchester"; empty without one. */
  location: { type: String, default: '' },
  /** Where they live, when it isn't the page's region. */
  homeRegion: { type: String as PropType<string | null>, default: null },
  /** The page's currency (openspec us-take-home-living). */
  currency: { type: String as PropType<ConsumerCurrency>, default: 'GBP' },
  /**
   * Whose take-home settings apply: their UK or US ones on a page for where they live, else the
   * page's defaults.
   */
  settings: { type: String as PropType<'uk' | 'us' | 'default'>, default: 'uk' },
  /** Their saved gross in its own currency, when the page's figure was converted from it. */
  convertedFrom: {
    type: Object as PropType<{ amount: number; currency: ConsumerCurrency } | null>,
    default: null
  },
  /** The rate it was converted at. */
  rate: { type: Object as PropType<RateUsed | null>, default: null }
});

const emit = defineEmits<{ try: [salary: number]; reset: [] }>();

const { t, locale } = useI18n();
const inputId = useId();
const money = (value: number): string => formatCurrency(value, props.currency);

// a saved salary in the other currency: name the rate and its date (openspec us-accounts-profile)
const conversion = computed(() =>
  props.convertedFrom && props.rate
    ? t(
        'sections.saved-salary.converted',
        conversionPreviewParams(
          props.convertedFrom,
          { amount: props.savedSalary, currency: props.currency },
          props.rate,
          locale.value
        )
      )
    : ''
);
const typed = ref('');
// something typed that isn't a salary: say so rather than do nothing
const invalid = ref(false);

const detail = computed(() => {
  if (props.settings === 'us') {
    return props.location && props.homeRegion
      ? t('sections.saved-salary.detail-us-home', { area: props.location, home: props.homeRegion })
      : t('sections.saved-salary.detail-us');
  }
  if (props.settings === 'default') {
    return t('sections.saved-salary.detail-default');
  }
  if (props.location && props.homeRegion) {
    return t('sections.saved-salary.detail-home', {
      area: props.location,
      home: props.homeRegion
    });
  }
  return t('sections.saved-salary.detail');
});

const submit = (): void => {
  const value = parseTypedSalary(typed.value);
  invalid.value = value === null && typed.value.trim() !== '';
  // the figure already in use (e.g. the box losing focus as "Use your saved salary" is clicked)
  // asks for nothing again
  const current = props.overrideSalary ?? props.savedSalary;
  if (value !== null && value !== current) {
    emit('try', value);
  }
};

const reset = (): void => {
  typed.value = '';
  invalid.value = false;
  emit('reset');
};
</script>
