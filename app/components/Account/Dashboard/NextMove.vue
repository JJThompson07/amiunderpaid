<template>
  <!-- "Your next move" (openspec dashboard): only what works today, plus one coming-soon card.
       Tool cards join as each ships: Define Your Path (openspec define-your-path) now, Climb the
       Ladder and Make Your Case later. With a saved chosen path on the current job group's unlocked
       tree (openspec paths-unlock, board 1), the Define Your Path card shows it instead. The CV
       score isn't here: its card says it once, with the scored saves left (account-navigation). -->
  <section data-testid="what-next">
    <h2 class="mb-3 text-sm font-bold tracking-wider uppercase text-slate-500">
      {{ $t('account.consumer.home.next-move.title') }}
    </h2>
    <!-- a plan being written, or ready after they left (openspec paths-dive) -->
    <AccountPathsDiveNotice v-if="showPaths" class="mb-4" />
    <div
      class="grid gap-4"
      :class="showPaths ? 'min-[900px]:grid-cols-3' : 'min-[900px]:grid-cols-2'">
      <NuxtLink
        v-if="checkPayRoute"
        :to="checkPayRoute"
        class="block p-5 border shadow-sm rounded-2xl border-warning-200 bg-warning-50 hover:bg-warning-100"
        data-testid="what-next-check-pay">
        <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-warning-500">
          <BanknoteIcon class="w-5 h-5" />
        </span>
        <span class="block mt-3 font-black text-slate-900">
          {{ $t('account.consumer.home.next-move.check-pay.title') }}
        </span>
        <span class="block mt-1 text-sm text-slate-600">
          {{ $t('account.consumer.home.next-move.check-pay.body') }}
        </span>
      </NuxtLink>
      <NuxtLink
        v-if="showPaths"
        to="/account/paths"
        class="block p-5 border shadow-sm rounded-2xl border-secondary-200 bg-secondary-50 hover:bg-secondary-100"
        data-testid="what-next-paths">
        <span class="flex items-center justify-between gap-2">
          <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-secondary-600">
            <RouteIcon class="w-5 h-5" />
          </span>
          <span
            class="px-2 py-0.5 text-[10px] font-bold tracking-wider uppercase rounded-full bg-positive-100 text-positive-700">
            {{
              chosenPath
                ? $t('account.consumer.home.next-move.paths.unlocked')
                : $t('account.consumer.home.next-move.paths.free')
            }}
          </span>
        </span>
        <span class="block mt-3 font-black text-slate-900">
          {{ $t('account.consumer.home.next-move.paths.title') }}
        </span>
        <template v-if="chosenPath && nextStep">
          <span class="block mt-2 text-xs font-extrabold text-primary-700">
            {{ $t('account.consumer.home.next-move.paths.chosen-title') }}
          </span>
          <span class="block mt-1 text-sm text-slate-900" data-testid="what-next-paths-route">
            <template v-for="(step, index) in chosenPath.steps" :key="step.soc">
              <span v-if="index" class="text-slate-400" aria-hidden="true"> → </span>
              <span :class="index === chosenPath.steps.length - 1 ? 'font-black' : 'font-bold'">
                {{ step.title }}
              </span>
            </template>
          </span>
          <span class="block mt-1 text-sm text-slate-600" data-testid="what-next-paths-next">
            {{ nextStepText }}
          </span>
        </template>
        <span v-else class="block mt-1 text-sm text-slate-600">
          {{ $t('account.consumer.home.next-move.paths.body') }}
        </span>
        <span class="inline-flex items-center gap-1 mt-3 text-sm font-bold text-secondary-700">
          {{
            chosenPath
              ? $t('account.consumer.home.next-move.paths.see')
              : $t('account.consumer.home.next-move.paths.link')
          }}
          <ChevronRightIcon class="w-4 h-4" aria-hidden="true" />
        </span>
      </NuxtLink>
      <!-- nothing behind it yet: no checkbox, nothing stored (4a decisions) -->
      <div
        class="p-5 border border-dashed rounded-2xl border-slate-300 bg-white/60"
        data-testid="what-next-jobs">
        <span class="grid w-9 h-9 rounded-xl place-items-center bg-slate-100 text-slate-500">
          <BriefcaseIcon class="w-5 h-5" />
        </span>
        <span class="block mt-3 font-black text-slate-700">
          {{ $t('account.consumer.home.next-move.jobs.title') }}
        </span>
        <span class="block mt-1 text-sm text-slate-500">
          {{ $t('account.consumer.home.next-move.jobs.body') }}
        </span>
        <span
          class="inline-block px-2 py-0.5 mt-3 text-[10px] font-bold tracking-wider uppercase rounded-full bg-slate-100 text-slate-600">
          {{ $t('account.consumer.home.next-move.jobs.soon') }}
        </span>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  Banknote as BanknoteIcon,
  Briefcase as BriefcaseIcon,
  ChevronRight as ChevronRightIcon,
  Route as RouteIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import { formatMoney } from '~/helpers/moneyAndPlaceView';
import { formatPayChange, SAME_PAY } from '~/helpers/pathsView';
import type { ConsumerSalaryRoute } from '~/helpers/utility';
import type { CareerPathView } from '~~/shared/utils/skills';

const props = defineProps({
  checkPayRoute: { type: Object as PropType<ConsumerSalaryRoute | null>, default: null },
  /** Define Your Path: a matched job group, in a country with accounts on. */
  showPaths: { type: Boolean, default: false },
  /** The chosen path saved on the current job group's unlocked tree, if any. */
  chosenPath: { type: Object as PropType<CareerPathView | null>, default: null },
  /** The work currency, for its pay. */
  currency: { type: String as PropType<'GBP' | 'USD'>, default: 'GBP' }
});

const { t } = useI18n();

const nextStep = computed(() => props.chosenPath?.steps[0] ?? null);
// "Next step: IT system analyst, typically £64,326 (+£18,326)"
const nextStepText = computed(() => {
  const step = nextStep.value;
  if (!step) {
    return '';
  }
  if (step.typicalPay === null) {
    return t('account.consumer.home.next-move.paths.next-step-no-pay', { job: step.title });
  }
  const pay = formatMoney(step.typicalPay, 100, props.currency);
  // within SAME_PAY of their pay the bracket would only say "about the same": leave it off
  const gain =
    step.payChange !== null && Math.abs(step.payChange) >= SAME_PAY
      ? formatPayChange(step.payChange, props.currency, t)
      : '';
  return gain
    ? t('account.consumer.home.next-move.paths.next-step-gain', { job: step.title, pay, gain })
    : t('account.consumer.home.next-move.paths.next-step', { job: step.title, pay });
});
</script>
