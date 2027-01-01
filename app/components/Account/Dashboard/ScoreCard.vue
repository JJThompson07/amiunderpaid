<template>
  <!-- The dashboard's CV score (openspec dashboard): the ring, the change since the last scored
       version and the one fix worth the most points; the full breakdown stays on /account/score.
       Loaded on its own, so a failure here never hides the other cards. -->
  <section
    v-if="versionsLoaded && !versionsError && !latest"
    class="p-6 border-2 border-dashed md:p-8 rounded-3xl border-primary-200 bg-primary-50"
    data-testid="cv-score-card">
    <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
      <span class="grid text-white w-9 h-9 rounded-xl place-items-center bg-primary-600">
        <TrophyIcon class="w-5 h-5" />
      </span>
      {{ $t('account.consumer.home.score-card.free-title') }}
    </h2>
    <p class="mt-2 text-sm text-slate-600">
      {{ $t('account.consumer.home.score-card.free-body') }}
    </p>
    <AccountCvStartChoice class="mt-4" testid-prefix="cv-score-card" />
  </section>

  <section
    v-else
    class="flex flex-col p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
    data-testid="cv-score-card">
    <h2 class="flex items-center gap-3 text-lg font-black text-slate-900">
      <span class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700">
        <TrophyIcon class="w-5 h-5" />
      </span>
      {{ $t('account.consumer.home.score-card.title') }}
    </h2>

    <div v-if="versionsError" class="mt-3 space-y-2" data-testid="cv-score-card-error">
      <p class="text-sm font-semibold text-red-600">
        {{ $t('account.consumer.home.score-card.load-error') }}
      </p>
      <button
        type="button"
        class="text-sm font-bold underline text-primary-700 hover:text-primary-800"
        data-testid="cv-score-card-retry"
        @click="emit('retry')">
        {{ $t('account.consumer.home.score-card.retry') }}
      </button>
    </div>
    <AmILoader v-else-if="!versionsLoaded" />
    <template v-else-if="latest">
      <!-- the latest version isn't scored: say why, and show the last score if there is one -->
      <div
        v-if="status"
        class="flex items-start gap-2 p-3 mt-4 text-sm border rounded-2xl border-warning-200 bg-warning-50 text-warning-800"
        data-testid="cv-score-card-status">
        <InfoIcon class="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <p>{{ statusText }}</p>
          <button
            v-if="status === 'ai_unavailable'"
            type="button"
            class="inline-flex items-center gap-1.5 mt-1 font-bold underline hover:text-warning-900 disabled:opacity-60"
            :class="{ 'cursor-wait': scoring }"
            :disabled="scoring"
            :aria-busy="scoring || undefined"
            data-testid="cv-score-card-rescore"
            @click="rescore">
            <LoaderCircleIcon
              v-if="scoring"
              class="w-4 h-4 animate-spin motion-reduce:animate-none"
              aria-hidden="true" />
            {{ $t('account.consumer.home.score-card.retry-score') }}
          </button>
        </div>
      </div>

      <div v-if="shown" class="flex items-center gap-4 mt-4">
        <AccountCvScoreRing :total="shown.total" variant="card" />
        <div>
          <p
            v-if="delta"
            class="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-bold rounded-full"
            :class="
              delta.delta > 0
                ? 'bg-positive-100 text-positive-700'
                : delta.delta < 0
                  ? 'bg-warning-100 text-warning-800'
                  : 'bg-slate-100 text-slate-600'
            "
            data-testid="cv-score-card-delta">
            <component :is="deltaIcon" class="w-3.5 h-3.5" aria-hidden="true" />
            {{ deltaText }}
          </p>
          <p class="mt-2 text-xs text-slate-500">{{ shownMeta }}</p>
        </div>
      </div>

      <div
        v-if="shown?.full && bestFix"
        class="p-3 mt-4 border rounded-2xl border-warning-200 bg-warning-50"
        data-testid="cv-score-card-fix">
        <div class="flex items-start justify-between gap-2">
          <p class="text-xs font-bold tracking-wider uppercase text-warning-800">
            {{ $t('account.consumer.home.score-card.best-fix') }}
          </p>
          <span
            v-if="bestFix.reason.pointsLost"
            class="px-2 py-0.5 text-xs font-black rounded-full bg-white text-warning-800">
            {{
              $t('account.consumer.home.score-card.best-fix-points', {
                points: bestFix.reason.pointsLost
              })
            }}
          </span>
        </div>
        <p class="mt-1 text-sm font-bold text-slate-900">{{ bestFixText }}</p>
      </div>
      <p v-else-if="shown?.full" class="mt-4 text-sm text-slate-600">
        {{ $t('account.consumer.home.score-card.no-fixes') }}
      </p>
      <p v-else-if="shown" class="mt-4 text-sm text-slate-600">
        {{ $t('account.consumer.home.score-card.summary-note') }}
      </p>

      <!-- the free scored saves left this month: said here only (openspec account-navigation) -->
      <p v-if="savesText" class="mt-3 text-xs text-slate-600" data-testid="cv-score-card-saves">
        {{ savesText }}
      </p>

      <NuxtLink
        to="/account/score"
        class="inline-flex items-center gap-1 pt-4 mt-auto text-sm font-bold text-primary-600 hover:text-primary-700"
        data-testid="cv-score-card-link">
        {{
          status === 'consent_required' && !shown
            ? $t('account.consumer.home.score-card.consent-link')
            : $t('account.consumer.home.score-card.link')
        }}
        <ChevronRightIcon class="w-4 h-4" />
      </NuxtLink>
    </template>
  </section>
</template>

<script setup lang="ts">
import {
  ChevronRight as ChevronRightIcon,
  Info as InfoIcon,
  LoaderCircle as LoaderCircleIcon,
  Minus as MinusIcon,
  TrendingDown as TrendingDownIcon,
  TrendingUp as TrendingUpIcon,
  Trophy as TrophyIcon
} from 'lucide-vue-next';
import type { PropType } from 'vue';
import {
  bestFixes,
  dashboardScore,
  reasonMessages,
  scoreDelta,
  scoredSavesLeft,
  type Translate
} from '~/helpers/cvScoreView';
import { formatShortDate } from '~/helpers/utility';
import type { CvScoreMeta, CvVersion } from '~~/shared/utils/cvConfirm';

const props = defineProps({
  versions: { type: Array as PropType<CvVersion[]>, required: true },
  scoreMeta: { type: Object as PropType<CvScoreMeta | null>, default: null },
  versionsLoaded: { type: Boolean, required: true },
  versionsError: { type: Boolean, required: true }
});
const emit = defineEmits<{ retry: [] }>();

const { t, locale } = useI18n();
const { showToast } = useSystemToast();
const { errorMessage, scoreVersion, scoring } = useConfirmedCvProfile();

const latest = computed(() => props.versions[0] ?? null);
const status = computed(() => {
  const value = latest.value?.scoreStatus;
  return value && value !== 'scored' ? value : null;
});
const shown = computed(() => dashboardScore(props.versions));
const delta = computed(() => scoreDelta(props.versions));
const savesText = computed(() => {
  const saves = scoredSavesLeft(props.versions, props.scoreMeta);
  if (!saves) {
    return '';
  }
  return saves.left
    ? t('account.consumer.home.score-card.saves-left', { count: saves.left }, saves.left)
    : t('account.consumer.home.score-card.saves-none', {
        // scoring comes back at midnight UTC on the 1st: shown as that day wherever they are
        date: formatShortDate(saves.resetsAt, locale.value, { timeZone: 'UTC' })
      });
});
const bestFix = computed(() => (shown.value?.full ? bestFixes(shown.value.full)[0] : undefined));
const bestFixText = computed(() =>
  bestFix.value ? reasonMessages(bestFix.value.reason, t as Translate).text : ''
);

const shortDate = (iso: string): string => formatShortDate(iso, locale.value);

const shownMeta = computed(() => {
  if (!shown.value) {
    return '';
  }
  const { version } = shown.value;
  const named = { version: version.version, date: shortDate(version.score?.scoredAt ?? '') };
  return shown.value.version === latest.value
    ? t('account.consumer.home.score-card.scored', named)
    : t('account.consumer.home.score-card.last-scored', named);
});

const deltaIcon = computed(() =>
  !delta.value || delta.value.delta === 0
    ? MinusIcon
    : delta.value.delta > 0
      ? TrendingUpIcon
      : TrendingDownIcon
);
const deltaText = computed(() => {
  if (!delta.value) {
    return '';
  }
  const { delta: points, previousVersion: version } = delta.value;
  if (points === 0) {
    return t('account.consumer.home.score-card.delta-same', { version });
  }
  return t(
    points > 0
      ? 'account.consumer.home.score-card.delta-up'
      : 'account.consumer.home.score-card.delta-down',
    { points: Math.abs(points), version }
  );
});

const statusText = computed(() =>
  status.value && latest.value
    ? t(`account.consumer.home.score-card.status.${status.value}`, {
        version: latest.value.version,
        // scoring comes back at midnight UTC on the 1st: shown as that day wherever the visitor is
        date: formatShortDate(props.scoreMeta?.scoreUsage.resetsAt ?? '', locale.value, {
          timeZone: 'UTC'
        })
      })
    : ''
);

// "Try scoring again": a failed read uses no scored save, and the list shows what it holds now
const rescore = async (): Promise<void> => {
  if (!latest.value || scoring.value) {
    return;
  }
  try {
    await scoreVersion(latest.value.version);
  } catch (caught) {
    showToast(
      t('account.consumer.home.score-card.retry-score-failed'),
      errorMessage(caught),
      'error'
    );
    emit('retry');
  }
};
</script>
