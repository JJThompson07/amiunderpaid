<template>
  <div
    class="card-result p-6 border shadow-sm rounded-3xl flex flex-col gap-3 flex-1 justify-between items-center relative select-none md:row-span-5 md:grid md:grid-rows-subgrid md:items-start md:justify-normal"
    :class="{ 'overflow-hidden': overflowHidden, [cardClasses]: true }">
    <section
      class="card-result--header flex items-center gap-2 justify-between w-full md:row-start-1">
      <div class="flex flex-row gap-3 items-center">
        <div class="p-2 bg-slate-100 rounded-xl text-slate-600">
          <component :is="icon" class="w-5 h-5" aria-hidden="true" />
        </div>
        <h4 class="font-bold text-sm text-slate-900">{{ title }}</h4>
      </div>
      <AmIChip
        v-if="userSalary"
        :icon="chipData.icon"
        :bg-colour="chipData.bg"
        :text-colour="chipData.textColour"
        class="text-xs whitespace-nowrap"
        >{{ chipData.text }}</AmIChip
      >
    </section>
    <section
      v-if="$slots.info"
      class="section--info text-center text-2xs flex w-full justify-center items-center gap-1 md:row-start-2">
      <div class="flex flex-col items-center gap-2 px-3 py-1.5 min-w-0">
        <slot name="info" />
      </div>
    </section>

    <section
      v-if="showUserSalary"
      class="card-result--salaries w-full flex flex-row justify-between items-center mb-2 md:row-start-3">
      <div class="flex flex-col text-start flex-1">
        <span class="text-xs text-slate-500">{{ $t('card.result.your-salary') }}</span>
        <span class="font-black text-xl lg:text-3xl"
          >{{ currencySymbol }}{{ userSalary.toLocaleString() }}</span
        >
      </div>
      <ArrowLeftRightIcon class="w-8 h-8 text-slate-300" />
      <div class="flex flex-col text-end flex-1">
        <span class="text-xs text-slate-500">{{ $t('card.result.market-average') }}</span>
        <span class="font-black text-xl lg:text-3xl"
          >{{ currencySymbol }}{{ marketAverage.toLocaleString() }}</span
        >
      </div>
    </section>
    <section
      v-else
      class="card-result--market-only w-full flex flex-row justify-center items-center gap-8 mb-2 md:row-start-3">
      <div class="flex flex-col items-center">
        <span class="text-xs text-slate-500">{{ $t('card.result.market-average') }}</span>
        <span class="font-black text-xl lg:text-3xl"
          >{{ currencySymbol }}{{ marketAverage.toLocaleString() }}</span
        >
      </div>
      <div v-if="typeof jobsCount === 'number'" class="flex flex-col items-center">
        <span class="text-xs text-slate-500">{{ $t('card.result.jobs') }}</span>
        <span class="font-black text-xl lg:text-3xl">{{ jobsCount.toLocaleString() }}</span>
      </div>
    </section>

    <section class="card-result--verdict w-full flex-1 md:row-start-4">
      <slot name="verdict" />
    </section>
    <!-- Each section is pinned to its row of the results page's shared grid, so a card without an
         optional section (e.g. no info) still lines up with its neighbour. md:self-end keeps
         the footer at the bottom of the shared last row. -->
    <section v-if="$slots.footer" class="card-result--footer w-full md:row-start-5 md:self-end">
      <slot name="footer" />
    </section>
  </div>
</template>

<script setup lang="ts">
import { ArrowLeftRightIcon, SquareCheckBig, ThumbsDown, ThumbsUp } from 'lucide-vue-next';

const props = defineProps({
  overflowHidden: {
    type: Boolean,
    default: false
  },
  icon: {
    type: [Object, Function] as PropType<Component>,
    default: null
  },
  title: {
    type: String,
    required: true
  },
  comparison: {
    type: Number,
    default: 0
  },
  userSalary: {
    type: Number,
    default: 0
  },
  marketAverage: {
    type: Number,
    default: 0
  },
  jobsCount: {
    type: Number as PropType<number | null>,
    default: null
  },
  currencySymbol: {
    type: String,
    default: ''
  },
  showUserSalary: {
    type: Boolean,
    default: true
  }
});

const cardClasses = computed(() => {
  if (!props.userSalary) {
    return 'bg-slate-100 border-slate-200';
  }
  return 'bg-white border-slate-200';
});

const chipData = computed(() => {
  if (props.comparison === 1) {
    return {
      icon: ThumbsUp,
      text: $t('card.result.well-paid'),
      bg: 'bg-positive-200/50',
      textColour: 'text-positive-700'
    };
  } else if (props.comparison === -1) {
    return {
      icon: ThumbsDown,
      text: $t('card.result.underpaid'),
      bg: 'bg-negative-200/50',
      textColour: 'text-negative-700'
    };
  } else {
    return {
      icon: SquareCheckBig,
      text: $t('card.result.fairly-paid'),
      bg: 'bg-neutral-200/50',
      textColour: 'text-neutral-700'
    };
  }
});
</script>

<style scoped></style>
