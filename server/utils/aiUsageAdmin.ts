/**
 * The admin AI requests page's figures (openspec ai-usage-tracking, design §5): one row per tool,
 * and per depth for a depth-priced one, from the one tool list, so a new tool shows with no page
 * change. Reads only the summary docs those rows need (this month's and all time's), never the
 * records, plus the saved prices, their history and the latest ECB rate.
 */
import type { Firestore } from 'firebase-admin/firestore';
import {
  adminUnitPrices,
  buildAdminAiUsageRows,
  monthUtc,
  summaryDocId,
  toUsageStats
} from '../../shared/utils/aiUsage';
import type { AdminAiUsageResponse, AiUsageStats } from '../../shared/utils/aiUsage';
import { AI_MODEL_PRICING_CHECKED_AT } from '../../shared/utils/aiPricing';
import { TOOL_CREDIT_COSTS } from '../../shared/utils/credits';
import { AI_DEPTHS } from '../../shared/utils/cvRead';
import { redactCredentials } from '../../shared/utils/sanitize';
import { AI_USAGE_SUMMARIES_COLLECTION } from './aiUsage';
import {
  clearToolCreditPricesCache,
  getToolCreditPrices,
  getUpcomingToolCreditPrices,
  listCreditPriceHistory
} from './consumer/creditPrices';
import { getLatestExchangeRate } from './exchangeRates';

type Deps = {
  db: Firestore;
  now?: Date;
  latestRate?: () => Promise<{ usdPerGbp: number }>;
};

export const getAdminAiUsage = async ({
  db,
  now = new Date(),
  latestRate = (): Promise<{ usdPerGbp: number }> => getLatestExchangeRate(now)
}: Deps): Promise<AdminAiUsageResponse> => {
  const month = monthUtc(now);
  const ids = TOOL_CREDIT_COSTS.flatMap((tool) =>
    (typeof tool.costs === 'number' ? [null] : [...AI_DEPTHS]).flatMap((depth) => [
      summaryDocId(tool.id, depth, month),
      summaryDocId(tool.id, depth, 'total')
    ])
  );
  const collection = db.collection(AI_USAGE_SUMMARIES_COLLECTION);
  // the admin sees the doc as saved, not as this instance cached it a minute ago
  clearToolCreditPricesCache();
  const [snapshots, costs, upcoming, history, usdPerGbp] = await Promise.all([
    db.getAll(...ids.map((id) => collection.doc(id))),
    getToolCreditPrices({ db, now }),
    getUpcomingToolCreditPrices({ db, now }),
    listCreditPriceHistory({ db }),
    latestRate().then(
      (rate) => rate.usdPerGbp,
      (error: unknown) => {
        // eslint-disable-next-line no-console -- the page shows dollars only until a rate is back
        console.warn(
          'AI usage page: no exchange rate',
          redactCredentials(error instanceof Error ? error.message : String(error))
        );
        return null;
      }
    )
  ]);
  const stats = new Map<string, AiUsageStats>(
    snapshots.map((snapshot) => [snapshot.id, toUsageStats(snapshot.data())])
  );
  return {
    month,
    pricingCheckedAt: AI_MODEL_PRICING_CHECKED_AT,
    unitPrices: adminUnitPrices(),
    usdPerGbp,
    rows: buildAdminAiUsageRows(costs, upcoming, (toolId, depth, period) =>
      stats.get(summaryDocId(toolId, depth, period === 'month' ? month : 'total'))!
    ),
    history
  };
};
