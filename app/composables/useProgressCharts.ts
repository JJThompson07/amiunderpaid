// The CV score and salary charts as the progress card and page draw them (openspec
// dashboard-history): translated point labels, the change since the first point, rules-change
// markers and the notes under each chart. A chart is null with fewer than two points.
import type { ComputedRef } from 'vue';
import {
  cvScoreChartPoints,
  formatSignedChange,
  type ProgressChartMarker,
  type ProgressChartPoint,
  salaryChangeSinceFirst,
  salaryChartPoints,
  scoreChangeSinceFirst,
  unchangedConfirmations
} from '~~/shared/utils/progressView';
import type { CvVersion } from '~~/shared/utils/cvConfirm';
import type { SalaryHistoryEntryView } from '~~/shared/utils/salaryHistory';
import type { Currency } from '~~/shared/utils/exchangeRate';
import { formatCurrency } from '~/helpers/utility';

export type ProgressChartView = {
  points: ProgressChartPoint[];
  markers: ProgressChartMarker[];
  change: number;
  changeText: string;
  notes: string[];
};

export type ProgressChartsApi = {
  scorePointCount: ComputedRef<number>;
  salaryPointCount: ComputedRef<number>;
  scoreChart: ComputedRef<ProgressChartView | null>;
  salaryChart: ComputedRef<ProgressChartView | null>;
};

export const useProgressCharts = (
  versions: () => CvVersion[],
  entries: () => SalaryHistoryEntryView[],
  /** The currency the salary chart is drawn in: where the user lives (openspec us-accounts-profile). */
  homeCurrency: () => Currency = () => 'GBP'
): ProgressChartsApi => {
  const { t } = useI18n();
  const scorePoints = computed(() => cvScoreChartPoints(versions()));
  const salaryPoints = computed(() => salaryChartPoints(entries(), homeCurrency()));

  const scoreChart = computed((): ProgressChartView | null => {
    const change = scoreChangeSinceFirst(scorePoints.value);
    if (!change) {
      return null;
    }
    const markers = scorePoints.value.flatMap((point, index) =>
      point.rulesChanged
        ? [
            {
              index,
              label: t('account.progress.score.rules-marker', { version: point.rulesVersion })
            }
          ]
        : []
    );
    return {
      points: scorePoints.value.map((point) => ({
        label: t('account.progress.score.version', { version: point.version }),
        value: point.total,
        valueLabel: String(point.total)
      })),
      markers,
      change: change.change,
      changeText: t('account.progress.score.change', {
        change: formatSignedChange(change.change, String),
        version: change.fromVersion
      }),
      notes: markers.length ? [t('account.progress.score.rules-note')] : []
    };
  });

  const salaryChart = computed((): ProgressChartView | null => {
    const change = salaryChangeSinceFirst(salaryPoints.value);
    if (!change) {
      return null;
    }
    return {
      points: salaryPoints.value.map((point) => ({
        label: point.dateLabel,
        value: point.amount,
        valueLabel: point.valueLabel
      })),
      markers: [],
      change: change.change,
      changeText: t('account.progress.salary.change', {
        change: formatSignedChange(change.change, (value) => formatCurrency(value, homeCurrency())),
        date: change.fromDate
      }),
      notes: [
        ...unchangedConfirmations(salaryPoints.value).map((date) =>
          t('account.progress.salary.unchanged-note', { date })
        ),
        // the source of any converted figure, named under the chart (openspec exchange-rates)
        ...(salaryPoints.value.some((point) => point.converted)
          ? [
              t('account.progress.salary.converted-note', {
                currency: t(`account.consumer.home.pay-card.currency.${homeCurrency()}`)
              })
            ]
          : [])
      ]
    };
  });

  return {
    scorePointCount: computed(() => scorePoints.value.length),
    salaryPointCount: computed(() => salaryPoints.value.length),
    scoreChart,
    salaryChart
  };
};
