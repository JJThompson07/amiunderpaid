import type { ConsumerCurrency } from '~~/shared/utils/consumerAccount';
import { formatCurrency, formatShortDate } from './utility';
import { rateForDisplay } from '~~/shared/utils/exchangeRate';

/**
 * The values for `account.profile.pay.preview` ("$95,000 is about £74,800 at $1 = £0.7874 on
 * 24 Dec 2026"): the profile form and the salary reminder say it the same way
 * (openspec us-accounts-profile).
 */
export const conversionPreviewParams = (
  paid: { amount: number; currency: ConsumerCurrency },
  home: { amount: number; currency: ConsumerCurrency },
  rate: { usdPerGbp: number; date: string },
  locale: string
): { paid: string; home: string; rateLine: string; date: string } => {
  const display = rateForDisplay(paid.currency, home.currency, rate.usdPerGbp);
  return {
    paid: formatCurrency(paid.amount, paid.currency),
    home: formatCurrency(home.amount, home.currency),
    rateLine: `${formatCurrency(1, paid.currency)} = ${formatCurrency(display, home.currency, 4)}`,
    date: formatShortDate(`${rate.date}T00:00:00Z`, locale, { timeZone: 'UTC' })
  };
};
