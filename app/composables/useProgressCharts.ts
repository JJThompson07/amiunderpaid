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
  type SalaryChartPoint,
  salaryChartPoints,
  scoreChangeSinceFirst,
  unchangedConfirmations
} from '~~/shared/utils/progressView';
import type { CvVersion } from '~~/shared/utils/cvConfirm';
import type { SalaryHistoryEntryView } from '~~/shared/utils/salaryHistory';
import { type Currency, rateForDisplay } from '~~/shared/utils/exchangeRate';
import { formatCurrency, formatShortDate } from '~/helpers/utility';

export type ProgressChartView = {
  points: ProgressChartPoint[];
  markers: ProgressChartMarker[];
  change: number;
  changeText: string;
  notes: string[];
  /** A tooltip note on the last of `notes` (the converted chart's growth line). */
  lastNoteTip?: string;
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
  const { t, locale } = useI18n();
  // a converted entry's dates in the page's own style, as History and the rate line write them
  const dayLabel = (iso: string): string =>
    formatShortDate(iso.length === 10 ? `${iso}T00:00:00Z` : iso, locale.value, {
      timeZone: 'UTC'
    });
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
    const home = homeCurrency();
    const converted = salaryPoints.value.filter((point) => point.converted);
    const word = (currency: Currency): string => t(`account.profile.pay.currency-word.${currency}`);
    const rateLine = (point: SalaryChartPoint, rate: { usdPerGbp: number }): string =>
      `${formatCurrency(1, point.currency)} = ${formatCurrency(
        rateForDisplay(point.currency, home, rate.usdPerGbp),
        home,
        4
      )}`;
    // a converted figure is hollow and starred; the notes say what each was paid, at what rate,
    // and the growth measured in the home currency (openspec us-accounts-profile; exchange-rates:
    // the source and the rate's date are named on every converted figure)
    const convertedNotes = (): string[] => {
      const other = converted[0]!.currency;
      const items = converted.map((point) => {
        const saved = dayLabel(point.date);
        const rate = point.rateUsed!;
        const rateDate = dayLabel(rate.date);
        const params = { paid: formatCurrency(point.paidAmount, point.currency), date: saved };
        return rateDate === saved
          ? t('account.progress.salary.converted-item', {
              ...params,
              rateLine: rateLine(point, rate)
            })
          : t('account.progress.salary.converted-item-dated', {
              ...params,
              rateLine: rateLine(point, rate),
              rateDate
            });
      });
      const first = salaryPoints.value[0]!.amount;
      const pct = Math.round((Math.abs(change.change) / first) * 100);
      const direction = change.change > 0 ? 'up' : change.change < 0 ? 'down' : 'flat';
      return [
        t('account.progress.salary.converted-note', {
          currency: word(home),
          country: t(`account.profile.pay.country.${home === 'USD' ? 'usa' : 'uk'}`),
          other: word(other)
        }),
        t('account.progress.salary.converted-legend', {
          currency: word(other),
          items: items.join('; ')
        }),
        t(`account.progress.salary.change-${direction}-in`, {
          pct,
          date: change.fromDate,
          currency: word(home)
        })
      ];
    };
    return {
      points: salaryPoints.value.map((point) => ({
        label: point.dateLabel,
        value: point.amount,
        valueLabel: point.converted ? `${point.valueLabel}*` : point.valueLabel,
        ...(point.converted ? { hollow: true } : {})
      })),
      markers: [],
      change: change.change,
      changeText: t('account.progress.salary.change', {
        change: formatSignedChange(change.change, (value) => formatCurrency(value, home)),
        date: change.fromDate
      }),
      notes: [
        ...unchangedConfirmations(salaryPoints.value).map((date) =>
          t('account.progress.salary.unchanged-note', { date })
        ),
        ...(converted.length ? convertedNotes() : [])
      ],
      // the growth is in the home currency, so part of it can be the exchange rate moving
      ...(converted.length
        ? {
            lastNoteTip: t('account.progress.salary.fx-tip', {
              other: word(converted[0]!.currency),
              currency: word(home)
            })
          }
        : {})
    };
  });

  return {
    scorePointCount: computed(() => scorePoints.value.length),
    salaryPointCount: computed(() => salaryPoints.value.length),
    scoreChart,
    salaryChart
  };
};
