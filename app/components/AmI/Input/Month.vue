<template>
  <!-- A month field in the site's style (month-picker mock-up, approved 2 Jan 2027): the browser's
       own month box looks different everywhere and is a plain text box in Safari on a Mac -->
  <div ref="containerRef" class="relative min-w-0" @focusout="onFocusOut">
    <label
      v-if="label"
      :id="`${uid}-label`"
      :for="`${uid}-field`"
      class="block text-sm font-bold text-slate-800">
      {{ label }}
    </label>
    <span v-else-if="ariaLabel" :id="`${uid}-label`" class="sr-only">{{ ariaLabel }}</span>
    <button
      :id="`${uid}-field`"
      ref="fieldRef"
      type="button"
      :aria-labelledby="label || ariaLabel ? `${uid}-label ${uid}-value` : undefined"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? `${uid}-panel` : undefined"
      class="flex items-center w-full gap-2 px-3 text-sm text-left bg-white border outline-none h-11 rounded-xl"
      :class="[
        label ? 'mt-1' : '',
        open
          ? 'border-primary-500 ring-2 ring-primary-100'
          : 'border-slate-200 focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-100'
      ]"
      :data-testid="testId"
      @click="toggle">
      <CalendarIcon class="w-4 h-4 shrink-0 text-slate-500" aria-hidden="true" />
      <span
        :id="`${uid}-value`"
        class="flex-1 min-w-0 truncate"
        :class="modelValue ? 'text-slate-900' : 'text-slate-500'">
        {{ fieldText }}
      </span>
      <ChevronDownIcon
        class="w-4 h-4 transition-transform shrink-0 text-slate-500"
        :class="open ? 'rotate-180' : ''"
        aria-hidden="true" />
    </button>

    <div
      v-if="open"
      :id="`${uid}-panel`"
      role="dialog"
      tabindex="-1"
      :aria-label="$t('common.month-picker.dialog')"
      class="z-20 flex flex-col gap-2.5 p-3 mt-1.5 bg-white border shadow-lg outline-none rounded-2xl border-slate-200 sm:absolute sm:right-0 sm:w-74 animate-in fade-in slide-in-from-top-1"
      :data-testid="`${testId}-panel`">
      <div class="flex items-center justify-between">
        <button
          type="button"
          :disabled="!canStepYear(viewYear, -1, bounds)"
          :aria-label="$t('common.month-picker.previous-year')"
          class="flex items-center justify-center w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
          :data-testid="`${testId}-year-previous`"
          @click="stepYear(-1)">
          <ChevronLeftIcon class="w-4 h-4 text-slate-700" aria-hidden="true" />
        </button>
        <span
          class="text-base font-black text-slate-900"
          aria-live="polite"
          :data-testid="`${testId}-year`">
          {{ viewYear }}
        </span>
        <button
          type="button"
          :disabled="!canStepYear(viewYear, 1, bounds)"
          :aria-label="$t('common.month-picker.next-year')"
          class="flex items-center justify-center w-11 h-11 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
          :data-testid="`${testId}-year-next`"
          @click="stepYear(1)">
          <ChevronRightIcon class="w-4 h-4 text-slate-700" aria-hidden="true" />
        </button>
      </div>
      <div ref="gridRef" class="grid grid-cols-3 gap-1.5" @keydown="moveFocus">
        <button
          v-for="cell in cells"
          :key="cell.value"
          type="button"
          :disabled="cell.disabled"
          :aria-pressed="cell.selected"
          :aria-label="longName(cell.value)"
          class="text-sm h-11 rounded-xl"
          :class="
            cell.selected
              ? 'font-extrabold text-white bg-primary-600'
              : cell.disabled
                ? 'line-through cursor-not-allowed text-slate-400 bg-slate-50'
                : 'font-semibold border text-slate-900 border-slate-200 hover:border-primary-500 hover:bg-primary-50'
          "
          :data-testid="`${testId}-month-${cell.value.slice(5)}`"
          @click="pick(cell.value)">
          {{ cell.label }}
        </button>
      </div>
      <p v-if="hint" class="m-0 text-xs text-slate-500">{{ hint }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { CalendarIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon } from 'lucide-vue-next';
import { canStepYear, monthGrid, startYear } from '~/helpers/monthPicker';
import type { MonthBounds } from '~/helpers/monthPicker';
import { formatYearMonth } from '~/helpers/moneyAndPlaceView';
import { onClickOutside, useEventListener } from '@vueuse/core';

const props = defineProps({
  /** The picked month as `YYYY-MM`, or empty for none. */
  modelValue: { type: String, default: '' },
  /** The visible label, tied to the field for screen readers. */
  label: { type: String, default: '' },
  /** The field's name for screen readers when there's no visible label. */
  ariaLabel: { type: String, default: '' },
  /** The text shown before a month is picked. */
  placeholder: { type: String, default: '' },
  /** The earliest month that can be picked, `YYYY-MM`. */
  min: { type: String, default: '' },
  /** The latest month that can be picked, `YYYY-MM`. */
  max: { type: String, default: '' },
  /** A line under the grid, e.g. why later months are greyed out. */
  hint: { type: String, default: '' },
  testId: { type: String, default: 'month-picker' }
});

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void;
}>();

const { t, locale } = useI18n();
const uid = useId();
const open = ref(false);
const containerRef = ref<HTMLElement | null>(null);
const fieldRef = ref<HTMLButtonElement | null>(null);
const gridRef = ref<HTMLElement | null>(null);

const bounds = computed<MonthBounds>(() => ({ min: props.min, max: props.max }));
const viewYear = ref(startYear(props.modelValue, bounds.value, new Date()));
const cells = computed(() =>
  monthGrid(viewYear.value, props.modelValue, bounds.value, locale.value)
);

const longName = (value: string): string => formatYearMonth(value, locale.value, 'long');
const fieldText = computed(
  () => longName(props.modelValue) || props.placeholder || t('common.month-picker.placeholder')
);

const monthButtons = (): HTMLButtonElement[] =>
  Array.from(gridRef.value?.querySelectorAll<HTMLButtonElement>('button') ?? []);

// open on the picked month's year and put focus on it (or the first month that can be picked)
const toggle = async (): Promise<void> => {
  if (open.value) {
    close(false);
    return;
  }
  viewYear.value = startYear(props.modelValue, bounds.value, new Date());
  open.value = true;
  await nextTick();
  focusMonth();
};

// the picked month if it can be picked, else the first one that can, else the field
const focusMonth = (): void => {
  const buttons = monthButtons().filter((button) => !button.disabled);
  (
    buttons.find((button) => button.getAttribute('aria-pressed') === 'true') ??
    buttons[0] ??
    fieldRef.value
  )?.focus();
};

// stepping onto the last allowed year disables the arrow just pressed: some browsers then drop
// focus out of the panel (and Escape with it), others leave it on the disabled arrow. Either
// way, put it on a month
const stepYear = async (step: 1 | -1): Promise<void> => {
  viewYear.value += step;
  await nextTick();
  const active = document.activeElement as HTMLButtonElement | null;
  if (!containerRef.value?.contains(active) || active?.disabled) {
    focusMonth();
  }
};

const close = (refocus: boolean): void => {
  if (!open.value) {
    return;
  }
  open.value = false;
  if (refocus) {
    fieldRef.value?.focus();
  }
};

// Escape closes an open panel and stops there, wherever focus is (a click on the year or a
// greyed-out month leaves it on the page); with it closed, Escape is left for whatever is around
// the field (a modal, say). Listened for on the document, first, so it's seen before a modal's.
useEventListener(
  typeof document === 'undefined' ? undefined : document,
  'keydown',
  (event: KeyboardEvent) => {
    if (event.key === 'Escape' && open.value) {
      event.stopPropagation();
      close(true);
    }
  },
  { capture: true }
);

// tabbing out of the field and panel closes the panel
const onFocusOut = (event: FocusEvent): void => {
  const next = event.relatedTarget as Node | null;
  if (next && !containerRef.value?.contains(next)) {
    close(false);
  }
};

const pick = (value: string): void => {
  emit('update:modelValue', value);
  close(true);
};

// arrow keys move around the 3-column grid, skipping greyed-out months
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
const moveFocus = (event: KeyboardEvent): void => {
  const step = STEPS[event.key];
  if (!step) {
    return;
  }
  const buttons = monthButtons();
  let index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) {
    return;
  }
  event.preventDefault();
  for (index += step; index >= 0 && index < buttons.length; index += step) {
    if (!buttons[index]?.disabled) {
      buttons[index]?.focus();
      return;
    }
  }
};

onClickOutside(containerRef, () => close(false));
</script>
