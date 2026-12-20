<template>
  <div :data-testid="testid">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <slot name="header" />
      <button
        v-if="!editing && !adderOpen && canAdd"
        type="button"
        class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold border rounded-xl shrink-0 text-primary-700 bg-primary-50 border-primary-200 hover:bg-primary-100"
        :data-testid="`${testid}-add`"
        @click="adderOpen = true">
        <Plus class="w-3.5 h-3.5" />{{ addLabel }}
      </button>
    </div>

    <div class="flex flex-wrap gap-2 mt-5" :data-testid="`${testid}-pills`">
      <span
        v-for="(item, index) in modelValue"
        :key="`${item.label}-${index}`"
        class="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold border rounded-full"
        :class="pillClass"
        :data-testid="`${testid}-pill`">
        {{ item.label }}
        <span
          v-if="secondaryText(item)"
          class="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-white/80">
          {{ secondaryText(item) }}
        </span>
        <button
          v-if="editing"
          type="button"
          class="hover:text-red-600"
          :aria-label="`${removeLabel} ${item.label}`"
          :data-testid="`${testid}-remove`"
          @click="remove(index)">
          <X class="w-3.5 h-3.5" />
        </button>
      </span>
      <p v-if="!modelValue.length" class="text-xs text-slate-400">{{ emptyText }}</p>
    </div>

    <div v-if="showAdder" class="mt-4 space-y-4">
      <form class="flex flex-wrap gap-2" :data-testid="`${testid}-form`" @submit.prevent="addDraft">
        <input
          v-model="draft"
          type="text"
          :maxlength="maxLength"
          :placeholder="placeholder"
          :aria-label="inputLabel"
          :disabled="!canAdd"
          class="flex-1 min-w-[10rem] px-3.5 py-2.5 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          :data-testid="`${testid}-input`" />
        <select
          v-if="secondaryOptions.length"
          v-model="secondaryDraft"
          :aria-label="secondaryLabel"
          class="px-3.5 py-2.5 text-sm bg-white border rounded-xl border-slate-200"
          :data-testid="`${testid}-secondary`">
          <option v-for="option in secondaryOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </option>
        </select>
        <input
          v-else-if="secondaryPlaceholder"
          v-model="secondaryDraft"
          type="text"
          :maxlength="secondaryMaxLength"
          :placeholder="secondaryPlaceholder"
          :aria-label="secondaryLabel"
          class="w-48 px-3.5 py-2.5 text-sm border outline-none rounded-xl border-slate-200 focus:border-primary-500 focus:ring-2 focus:ring-primary-100"
          :data-testid="`${testid}-secondary`" />
        <button
          type="submit"
          :disabled="!canAdd"
          class="px-5 py-2.5 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50"
          :data-testid="`${testid}-submit`">
          {{ submitLabel }}
        </button>
        <button
          v-if="!editing"
          type="button"
          class="px-3.5 py-2.5 text-sm font-bold rounded-xl text-slate-600 hover:bg-slate-100"
          :data-testid="`${testid}-done`"
          @click="closeAdder">
          {{ doneLabel }}
        </button>
      </form>
      <p v-if="!canAdd" class="text-xs text-slate-500" :data-testid="`${testid}-full`">
        {{ fullText }}
      </p>
      <slot name="below-input" />
      <div
        v-if="suggestions.length"
        class="p-4 border rounded-2xl border-primary-200 bg-linear-to-br from-primary-50/70 to-white">
        <p class="text-xs font-bold text-slate-700">{{ suggestionsTitle }}</p>
        <div class="flex flex-wrap gap-2 mt-3">
          <button
            v-for="suggestion in suggestions"
            :key="suggestion"
            type="button"
            class="px-3 py-1.5 text-xs font-bold border rounded-full transition-colors"
            :class="
              has(suggestion)
                ? 'bg-primary-600 border-primary-600 text-white shadow-sm'
                : 'bg-white border-slate-200 text-slate-700 hover:border-primary-500 hover:text-primary-700'
            "
            :aria-pressed="has(suggestion)"
            :data-testid="`${testid}-suggestion`"
            @click="toggleSuggestion(suggestion)">
            {{ has(suggestion) ? '✓' : '+' }} {{ suggestion }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// A list of short items shown as pills (openspec cv-confirm-form: skills, certifications,
// languages). Read mode shows the pills with an "Add" button that opens the adder without
// touching the existing items; edit mode keeps the adder open and lets each pill be removed.
// Adding trims the text, ignores blanks and duplicates (case ignored) and stops at `max`.
// Suggestions toggle: clicking one adds it, clicking it again removes it.
import type { PropType } from 'vue';
import { Plus, X } from 'lucide-vue-next';

export type PillItem = { label: string; secondary: string | null };
export type PillOption = { value: string; label: string };

const props = defineProps({
  modelValue: { type: Array as PropType<PillItem[]>, required: true },
  editing: { type: Boolean, default: false },
  max: { type: Number, required: true },
  maxLength: { type: Number, required: true },
  testid: { type: String, required: true },
  addLabel: { type: String, required: true },
  submitLabel: { type: String, required: true },
  doneLabel: { type: String, required: true },
  removeLabel: { type: String, required: true },
  placeholder: { type: String, required: true },
  inputLabel: { type: String, required: true },
  emptyText: { type: String, required: true },
  fullText: { type: String, required: true },
  pillClass: { type: String, default: 'bg-primary-100 text-primary-900 border-primary-200' },
  /** A select beside the text box (e.g. a certification's status); the first is the default. */
  secondaryOptions: { type: Array as PropType<PillOption[]>, default: () => [] },
  /** Or a free-text box beside it (e.g. a language's level), optional. */
  secondaryPlaceholder: { type: String, default: '' },
  secondaryMaxLength: { type: Number, default: 60 },
  secondaryLabel: { type: String, default: '' },
  suggestions: { type: Array as PropType<string[]>, default: () => [] },
  suggestionsTitle: { type: String, default: '' }
});

const emit = defineEmits<{ 'update:modelValue': [value: PillItem[]] }>();

const adderOpen = ref(false);
const draft = ref('');
const firstOption = (): string => props.secondaryOptions[0]?.value ?? '';
const secondaryDraft = ref(firstOption());

const showAdder = computed(() => props.editing || adderOpen.value);
const canAdd = computed(() => props.modelValue.length < props.max);

// cut to the length limit as add() cuts, so a long suggestion matches the pill it became
const keyOf = (label: string): string =>
  [...label.trim()].slice(0, props.maxLength).join('').toLowerCase();
const has = (label: string): boolean =>
  props.modelValue.some((item) => keyOf(item.label) === keyOf(label));

const secondaryText = (item: PillItem): string => {
  if (!item.secondary) {
    return '';
  }
  return (
    props.secondaryOptions.find((option) => option.value === item.secondary)?.label ??
    item.secondary
  );
};

/** Adds one item; false when it was blank, a duplicate or past the limit. */
const add = (label: string, secondary: string | null): boolean => {
  const text = [...label.trim()].slice(0, props.maxLength).join('');
  if (!text || has(text) || !canAdd.value) {
    return false;
  }
  emit('update:modelValue', [...props.modelValue, { label: text, secondary }]);
  return true;
};

const addDraft = (): void => {
  if (add(draft.value, secondaryDraft.value.trim() || null)) {
    draft.value = '';
    secondaryDraft.value = firstOption();
  }
};

const remove = (index: number): void => {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, position) => position !== index)
  );
};

const toggleSuggestion = (label: string): void => {
  if (has(label)) {
    emit(
      'update:modelValue',
      props.modelValue.filter((item) => keyOf(item.label) !== keyOf(label))
    );
    return;
  }
  add(label, null);
};

const closeAdder = (): void => {
  adderOpen.value = false;
  draft.value = '';
  secondaryDraft.value = firstOption();
};

// the parent closes an open adder once it has saved, as leaving edit mode would
defineExpose({ closeAdder });
</script>
