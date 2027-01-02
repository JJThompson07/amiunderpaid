<template>
  <AccountPageShell>
    <AmILoader
      v-if="(!versionsLoaded && !loadError) || (versionsLoaded && !view.latest && !startReady)" />
    <div
      v-else-if="loadError"
      role="alert"
      class="p-4 space-y-2 border border-red-100 rounded-xl bg-red-50"
      data-testid="cv-score-error">
      <p class="text-sm font-bold text-red-600">{{ $t('account.cv-score.load-error') }}</p>
      <button type="button" class="text-sm font-bold underline text-primary-700" @click="load">
        {{ $t('account.cv-score.retry') }}
      </button>
    </div>

    <!-- no career profile yet: score the CV in use, read it first, or the usual ways to start -->
    <AccountCvScoreStartCard
      v-else-if="!view.latest"
      :initial-depth="returned.depth"
      :topped-up="returned.toppedUp" />

    <template v-else>
      <!-- Hero: Here's how we see you, and the score -->
      <div
        class="relative flex flex-col gap-6 p-6 overflow-hidden text-white shadow-xl md:p-8 rounded-3xl bg-linear-to-br from-primary-700 to-secondary-700 md:flex-row md:items-center md:justify-between"
        data-testid="cv-score-hero">
        <div class="max-w-2xl">
          <span
            class="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-bold rounded-full bg-white/15">
            <SparklesIcon class="w-3.5 h-3.5" />{{ $t('account.cv-score.hero.eyebrow') }}
          </span>
          <h1 class="mt-3 text-2xl font-black md:text-3xl" data-testid="cv-score-title">
            {{
              job
                ? $t('account.cv-score.hero.title', { job, band: bandName })
                : $t('account.cv-score.hero.title-no-job', { band: bandName })
            }}
          </h1>
          <p class="mt-2 text-sm text-white/90">
            <template v-if="strongest">
              {{ $t('account.cv-score.hero.strongest', { skills: strongest }) }}
            </template>
            {{
              $t(
                'account.cv-score.hero.experience',
                { years: heroVersion.experience.effectiveYears.toFixed(1), count: roleCount },
                roleCount
              )
            }}
          </p>
          <p
            class="flex items-center gap-1.5 mt-3 text-xs font-semibold text-white/80"
            data-testid="cv-score-meta">
            <ClockIcon class="w-3.5 h-3.5" />{{ heroMeta }}
          </p>
        </div>
        <div v-if="view.score && !view.showChecklist" class="flex flex-col items-center gap-2">
          <AccountCvScoreRing :total="view.score.total" />
          <p class="max-w-56 text-xs text-center text-white/90" data-testid="cv-score-label">
            {{
              fixes.length
                ? $t('account.cv-score.hero.fix-points', { points: fixPoints(fixes) })
                : $t('account.cv-score.hero.no-fixes')
            }}
          </p>
        </div>
      </div>

      <!-- the score as a report to download or share (openspec report-framework) -->
      <NuxtLink
        v-if="view.score && !view.showChecklist"
        to="/account/reports/cv_score"
        class="flex items-center justify-between gap-3 p-4 text-sm font-bold bg-white border shadow-sm rounded-2xl border-slate-200 text-primary-700 hover:border-primary-300"
        data-testid="cv-score-view-report">
        <span class="flex items-center gap-2">
          <FileChartColumnIcon class="w-4 h-4 shrink-0" />{{ $t('account.cv-score.view-report') }}
        </span>
        <ChevronRightIcon class="w-4 h-4 shrink-0" />
      </NuxtLink>

      <!-- a version saved before scoring: agree, then it's scored -->
      <section
        v-if="view.needsConsent"
        class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-primary-200"
        data-testid="cv-score-consent">
        <h2 class="text-xl font-black text-slate-900">
          {{ $t('account.cv-score.consent.title') }}
        </h2>
        <p class="mt-1 text-sm text-slate-600">{{ $t('account.cv-score.consent.body') }}</p>
        <label class="flex items-start gap-2 mt-4 text-sm font-semibold text-slate-700">
          <input
            v-model="consent"
            type="checkbox"
            class="w-4 h-4 mt-0.5 rounded accent-primary-600 shrink-0"
            data-testid="cv-score-consent-box" />
          {{ $t('account.cv-profile.manual.consent') }}
        </label>
        <button
          type="button"
          class="inline-flex items-center gap-2 px-4 py-2.5 mt-4 text-sm font-bold text-white rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-60"
          :class="{ 'cursor-wait': scoring }"
          :disabled="!consent || scoring"
          :aria-busy="scoring || undefined"
          data-testid="cv-score-consent-submit"
          @click="scoreLatest(true)">
          <LoaderCircleIcon
            v-if="scoring"
            class="w-4 h-4 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
            data-testid="cv-score-consent-spinner" />
          {{
            scoring
              ? $t('account.cv-score.consent.submitting')
              : $t('account.cv-score.consent.submit')
          }}
        </button>
      </section>

      <!-- scoring in the background, with nothing to show yet -->
      <section
        v-else-if="scoring && !view.score"
        class="flex items-center gap-3 p-6 bg-white border rounded-3xl border-slate-200"
        data-testid="cv-score-pending">
        <AmILoader />
        <div>
          <p class="text-sm font-black text-slate-900">
            {{ $t('account.cv-score.pending.title') }}
          </p>
          <p class="text-xs text-slate-600">{{ $t('account.cv-score.pending.body') }}</p>
        </div>
      </section>

      <!-- state banners; a cap from last month is being scored in the background, so it hides -->
      <div
        v-if="view.banner === 'cap' && !scoring"
        class="flex items-start gap-3 p-4 border rounded-2xl border-warning-200 bg-warning-50"
        data-testid="cv-score-banner-cap">
        <ClockIcon class="w-5 h-5 mt-0.5 text-warning-700 shrink-0" />
        <div>
          <p class="text-sm font-bold text-warning-900">
            {{
              $t('account.cv-score.cap.title', {
                version: view.latest.version,
                max: scoreMeta?.scoreUsage.limit ?? 20
              })
            }}
          </p>
          <p class="text-xs text-warning-800">
            {{
              view.shown
                ? $t('account.cv-score.cap.body', { scored: view.shown.version, date: resetDate })
                : $t('account.cv-score.cap.body-none', { date: resetDate })
            }}
          </p>
        </div>
      </div>
      <div
        v-else-if="view.banner === 'down' && (view.score || !scoring)"
        class="flex flex-wrap items-center justify-between gap-3 p-4 border rounded-2xl border-secondary-200 bg-secondary-50"
        data-testid="cv-score-banner-down">
        <div class="flex items-start gap-3">
          <InfoIcon class="w-5 h-5 mt-0.5 text-secondary-700 shrink-0" />
          <div>
            <p class="text-sm font-bold text-secondary-900">
              {{ $t('account.cv-score.down.title', { version: view.latest.version }) }}
            </p>
            <p class="text-xs text-secondary-800">
              {{
                view.shown
                  ? $t('account.cv-score.down.body', { scored: view.shown.version })
                  : $t('account.cv-score.down.body-none')
              }}
            </p>
          </div>
        </div>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white rounded-xl bg-secondary-600 hover:bg-secondary-700 disabled:opacity-60"
          :class="{ 'cursor-wait': scoring }"
          :disabled="scoring"
          :aria-busy="scoring || undefined"
          data-testid="cv-score-retry"
          @click="scoreLatest(false)">
          <LoaderCircleIcon
            v-if="scoring"
            class="w-3.5 h-3.5 animate-spin motion-reduce:animate-none"
            aria-hidden="true" />
          {{ scoring ? $t('account.cv-score.down.retrying') : $t('account.cv-score.down.retry') }}
        </button>
      </div>
      <div
        v-else-if="view.banner === 'rules'"
        class="flex items-start gap-3 p-4 border rounded-2xl border-primary-200 bg-primary-50"
        data-testid="cv-score-banner-rules">
        <SparklesIcon class="w-5 h-5 mt-0.5 text-primary-700 shrink-0" />
        <div>
          <p class="text-sm font-bold text-primary-900">{{ $t('account.cv-score.rules.title') }}</p>
          <p class="text-xs text-primary-800">{{ $t('account.cv-score.rules.body') }}</p>
        </div>
      </div>

      <AccountCvScoreChecklist
        v-if="view.showChecklist"
        :skills="scoreMeta?.checklistCandidates ?? []"
        :busy="answering"
        @submit="(skills) => answer({ action: 'complete_checklist', addedSkills: skills })" />

      <div
        v-else-if="view.score"
        class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]"
        data-testid="cv-score-results">
        <div class="space-y-6">
          <section
            class="p-6 bg-white border shadow-xl md:p-8 rounded-3xl border-slate-200"
            data-testid="cv-score-fixes">
            <div class="flex items-start gap-3">
              <span
                class="grid w-9 h-9 rounded-xl place-items-center bg-primary-100 text-primary-700 shrink-0">
                <TrophyIcon class="w-5 h-5" />
              </span>
              <div>
                <h2 class="text-xl font-black text-slate-900">
                  {{ $t('account.cv-score.fixes.title') }}
                </h2>
                <p class="mt-1 text-sm text-slate-600">{{ $t('account.cv-score.fixes.body') }}</p>
              </div>
            </div>
            <ol v-if="fixes.length" class="mt-5 space-y-3">
              <li
                v-for="(fix, index) in fixes"
                :key="fix.reason.id"
                class="flex items-start gap-3 p-4 border rounded-2xl border-slate-200"
                data-testid="cv-score-fix">
                <span
                  class="grid text-xs font-black text-white rounded-full w-7 h-7 place-items-center bg-primary-600 shrink-0">
                  {{ index + 1 }}
                </span>
                <div class="flex-1 min-w-0">
                  <p class="text-sm font-bold text-slate-900">{{ messages(fix.reason).tip }}</p>
                  <p class="mt-0.5 text-xs text-slate-500">
                    {{ $t(`account.cv-score.areas.names.${fix.area}`) }} ·
                    {{ messages(fix.reason).text }}
                  </p>
                </div>
                <span
                  class="shrink-0 px-2 py-0.5 text-[11px] font-bold rounded-full"
                  :class="
                    fix.reason.pointsLost
                      ? 'bg-warning-100 text-warning-800'
                      : 'bg-secondary-100 text-secondary-700'
                  ">
                  {{
                    fix.reason.pointsLost
                      ? $t('account.cv-score.fixes.points', { points: fix.reason.pointsLost })
                      : $t('account.cv-score.fixes.better-rating')
                  }}
                </span>
              </li>
            </ol>
            <p v-else class="mt-5 text-sm text-slate-600">
              {{ $t('account.cv-score.fixes.empty') }}
            </p>
          </section>

          <AccountCvScoreAreas
            :score="view.score"
            :answerable="view.answerable"
            :focus-question-id="view.answerable ? focusQuestion : null"
            :busy="answering"
            @answer="answer" />
        </div>

        <aside class="space-y-6">
          <section
            class="p-5 bg-white border rounded-3xl border-slate-200"
            data-testid="cv-score-history">
            <h2 class="flex items-center gap-2 text-sm font-black text-slate-900">
              <ClockIcon class="w-4 h-4" />{{ $t('account.cv-score.history.title') }}
            </h2>
            <ul class="mt-3 space-y-2">
              <li
                v-for="row in history"
                :key="row.version"
                class="flex items-center justify-between gap-2 p-3 rounded-xl"
                :class="row.current ? 'bg-primary-50 border border-primary-200' : 'bg-slate-50'"
                data-testid="cv-score-history-row">
                <div>
                  <p class="text-sm font-bold text-slate-800">
                    {{ $t('account.cv-score.history.version', { version: row.version }) }}
                  </p>
                  <p class="text-xs text-slate-500">
                    {{
                      row.state === 'before-scoring'
                        ? $t('account.cv-score.history.before-scoring', {
                            date: shortDate(row.createdAt)
                          })
                        : row.rulesVersion !== null
                          ? $t('account.cv-score.history.rules', {
                              date: shortDate(row.createdAt),
                              rules: row.rulesVersion
                            })
                          : shortDate(row.createdAt)
                    }}
                  </p>
                </div>
                <span
                  v-if="row.total !== null"
                  class="text-lg font-black tabular-nums text-slate-900">
                  {{ row.total }}
                </span>
                <span
                  v-else
                  class="text-xs font-bold"
                  :class="
                    row.state === 'before-scoring' || row.state === 'not-scored'
                      ? 'text-slate-500'
                      : 'text-warning-800'
                  ">
                  {{
                    row.state === 'before-scoring' || row.state === 'not-scored'
                      ? $t('account.cv-score.history.not-scored')
                      : row.state === 'next-month'
                        ? $t('account.cv-score.history.scored-on', { date: resetDate })
                        : $t('account.cv-score.history.not-scored-yet')
                  }}
                </span>
              </li>
            </ul>
          </section>

          <section class="p-5 bg-white border rounded-3xl border-slate-200">
            <h2 class="flex items-center gap-2 text-sm font-black text-slate-900">
              <PencilIcon class="w-4 h-4" />{{ $t('account.cv-score.improve.title') }}
            </h2>
            <p class="mt-2 text-xs text-slate-600">
              {{ $t('account.cv-score.improve.body', { max: usage.limit }) }}
            </p>
            <NuxtLink
              to="/account/profile"
              class="inline-flex items-center gap-2 px-3.5 py-2 mt-3 text-xs font-bold text-white rounded-lg bg-primary-600 hover:bg-primary-700"
              data-testid="cv-score-edit">
              <PencilIcon class="w-3.5 h-3.5" />{{ $t('account.cv-score.improve.edit') }}
            </NuxtLink>
            <p class="mt-3 text-xs font-semibold text-slate-500" data-testid="cv-score-usage">
              {{
                usage.used >= usage.limit
                  ? $t('account.cv-score.improve.usage-full', { max: usage.limit, date: resetDate })
                  : $t('account.cv-score.improve.usage', { used: usage.used, max: usage.limit })
              }}
            </p>
          </section>

          <p
            class="flex items-start gap-2 p-4 text-xs leading-relaxed border rounded-2xl border-slate-200 bg-white/70 text-slate-600">
            <LockIcon class="w-4 h-4 mt-0.5 text-primary-600 shrink-0" />{{
              $t('account.cv-score.privacy')
            }}
          </p>
        </aside>
      </div>
    </template>
  </AccountPageShell>
</template>

<script setup lang="ts">
// The CV score page (openspec cv-score): "Here's how we see you", the score out of 100, the
// skills checklist before the first results, the three best fixes, every area's reasons with the
// answers that apply in place, and the scores over time. The score itself comes with the versions
// list; this page never scores on load, it only shows the state the server worked out (a due
// background score is fired by the composable).
import {
  ChevronRight as ChevronRightIcon,
  Clock as ClockIcon,
  FileChartColumn as FileChartColumnIcon,
  Info as InfoIcon,
  LoaderCircle as LoaderCircleIcon,
  Lock as LockIcon,
  Pencil as PencilIcon,
  Sparkles as SparklesIcon,
  Trophy as TrophyIcon
} from 'lucide-vue-next';
import { cvErrorReason } from '~/helpers/cvErrorMessage';
import {
  bestFixes,
  fixPoints,
  reasonMessages,
  scoredJob,
  scoreHistory,
  scorePageView,
  type Translate
} from '~/helpers/cvScoreView';
import { formatShortDate } from '~/helpers/utility';
import type { CvScoreAnswerRequest, CvScoreReason } from '~~/shared/utils/cvScore';
import { type AiDepth, isAiDepth } from '~~/shared/utils/cvRead';

definePageMeta({ middleware: ['consumer-enabled', 'consumer'] });
const { t, locale } = useI18n();
useSeoMeta({ title: () => t('account.cv-score.meta.title'), robots: 'noindex, nofollow' });

const { showToast } = useSystemToast();
const {
  answerScore,
  errorMessage,
  loaded: versionsLoaded,
  loadVersions,
  scoreMeta,
  scoreVersion,
  scoring,
  versions
} = useConfirmedCvProfile();

const route = useRoute();
const router = useRouter();
const { loadProfile } = useConsumerAccount();
const { loadCvs } = useSavedCvs();
const loadError = ref(false);
// the start card needs the profile and the CVs in use; until both have settled it waits, so the
// usual start choice doesn't flash up first. A failure shows that start choice.
const startReady = ref(false);
// back from a top-up for a read started here (spend-credits): the depth picked and credits added
const returned = ref<{ depth: AiDepth | null; toppedUp: number | null }>({
  depth: null,
  toppedUp: null
});
// `?question=<reason id>` from the dashboard's "Answer now" (openspec dashboard): read once the
// versions are in, after hydration, so the area opens on the score it belongs to
const focusQuestion = ref<string | null>(null);
const answering = ref(false);
const consent = ref(false);

const view = computed(() => scorePageView(versions.value, scoreMeta.value));
// the hero describes the score shown, or the latest version when nothing is scored yet
const heroVersion = computed(() => view.value.shown ?? view.value.latest!);
const job = computed(() => scoredJob(heroVersion.value));
const bandName = computed(() =>
  t(`account.cv-profile.band.names.${heroVersion.value.experience.band}`)
);
const roleCount = computed(() => heroVersion.value.profile.roles.length);
const strongest = computed(() =>
  new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(
    view.value.score?.strongestSkills ?? []
  )
);
const fixes = computed(() => (view.value.score ? bestFixes(view.value.score) : []));
const history = computed(() => scoreHistory(versions.value));
const usage = computed(() => scoreMeta.value?.scoreUsage ?? { used: 0, limit: 20, resetsAt: '' });

const shortDate = (iso: string): string => formatShortDate(iso, locale.value);
// scoring comes back at midnight UTC on the 1st: shown as that day wherever the visitor is
const resetDate = computed(() =>
  formatShortDate(usage.value.resetsAt, locale.value, { timeZone: 'UTC' })
);

const heroMeta = computed(() => {
  const { latest, shown, score } = view.value;
  if (shown && score && shown !== latest) {
    return t('account.cv-score.hero.meta-last-scored', {
      version: shown.version,
      date: shortDate(score.scoredAt),
      rules: score.rulesVersion
    });
  }
  if (shown && score) {
    return t('account.cv-score.hero.meta-scored', {
      version: shown.version,
      date: shortDate(score.scoredAt),
      rules: score.rulesVersion
    });
  }
  return t('account.cv-score.hero.meta-not-scored', {
    version: latest!.version,
    date: shortDate(latest!.createdAt)
  });
});

const messages = (reason: CvScoreReason): { text: string; tip: string } =>
  reasonMessages(reason, t as Translate);

const load = async (): Promise<void> => {
  loadError.value = false;
  try {
    await loadVersions(true);
  } catch {
    loadError.value = true;
  }
};

const AI_REASONS = new Set(['ai-unavailable', 'ai-timeout', 'ai-output-invalid']);

const scoreLatest = async (aiConsent: boolean): Promise<void> => {
  const latest = view.value.latest;
  // one AI score at a time, whatever the buttons say
  if (!latest || scoring.value) {
    return;
  }
  try {
    await scoreVersion(latest.version, aiConsent ? { aiConsent: true } : {});
  } catch (caught) {
    // a failed read uses no scored save; say so rather than the CV upload's wording
    const reason = cvErrorReason(caught);
    showToast(
      t('account.cv-score.down.retry'),
      reason && AI_REASONS.has(reason)
        ? t('account.cv-score.down.body-none')
        : errorMessage(caught),
      'error'
    );
    // the server noted the attempt, or the cap: show what it holds now
    await load();
  }
};

const answer = async (request: CvScoreAnswerRequest): Promise<void> => {
  const latest = view.value.latest;
  if (!latest || answering.value) {
    return;
  }
  answering.value = true;
  try {
    await answerScore(latest.version, request);
  } catch (caught) {
    showToast(t('account.cv-score.answers.error'), errorMessage(caught), 'error');
  } finally {
    answering.value = false;
  }
};

const questionReady = ref(false);
const readQuestion = (): void => {
  const question = route.query.question;
  focusQuestion.value = typeof question === 'string' && question ? question : null;
};
// back and forward between questions on this page open the new one too; set up here, not after
// an await, so it stops when the page unmounts
watch(
  () => route.query.question,
  () => {
    if (questionReady.value) {
      readQuestion();
    }
  }
);
/** Read `toppedUp` and `depth` once, then take them out of the address so a refresh says nothing. */
const takeReturn = (): void => {
  const { toppedUp, depth, ...rest } = route.query;
  if (toppedUp === undefined && depth === undefined) {
    return;
  }
  const credits = typeof toppedUp === 'string' && /^\d{1,6}$/.test(toppedUp) ? Number(toppedUp) : 0;
  returned.value = {
    depth: isAiDepth(depth) ? depth : null,
    toppedUp: credits > 0 ? credits : null
  };
  router.replace({ query: rest }).catch(() => undefined);
};

onMounted(async () => {
  takeReturn();
  // shared state: the layout may have loaded these already
  void Promise.allSettled([loadProfile(), loadCvs(true)]).then(() => {
    startReady.value = true;
  });
  await load();
  questionReady.value = true;
  readQuestion();
});
</script>
