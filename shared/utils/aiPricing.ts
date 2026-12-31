/**
 * What an AI call costs (openspec ai-usage-tracking, design §1): Anthropic's published prices per
 * million tokens for every model the site calls, and the cost of one call from the `usage` the API
 * returns. Pure, so the server and the admin page share it. A record keeps the cost worked out
 * when it was made, so a later change to this table never rewrites history.
 */

/** When the prices were last checked against https://platform.claude.com/docs/en/about-claude/pricing. */
export const AI_MODEL_PRICING_CHECKED_AT = '2026-12-31';

/** US dollars per million tokens. */
export type AiModelPrice = {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheWrite5mPerMTok: number;
  cacheWrite1hPerMTok: number;
  cacheReadPerMTok: number;
};

export const AI_MODEL_PRICING: Readonly<Record<string, AiModelPrice>> = {
  'claude-sonnet-5-5': {
    inputPerMTok: 2,
    outputPerMTok: 10,
    cacheWrite5mPerMTok: 2.5,
    cacheWrite1hPerMTok: 4,
    cacheReadPerMTok: 0.1
  },
  'claude-opus-5-5': {
    inputPerMTok: 4,
    outputPerMTok: 20,
    cacheWrite5mPerMTok: 5,
    cacheWrite1hPerMTok: 8,
    cacheReadPerMTok: 0.2
  },
  'claude-fable-5-2': {
    inputPerMTok: 8,
    outputPerMTok: 40,
    cacheWrite5mPerMTok: 10,
    cacheWrite1hPerMTok: 16,
    cacheReadPerMTok: 0.2
  }
};

/** A model's prices, or null for one the table doesn't know: never a guessed rate. */
export const getModelPrice = (model: string): AiModelPrice | null =>
  Object.prototype.hasOwnProperty.call(AI_MODEL_PRICING, model) ? AI_MODEL_PRICING[model]! : null;

/** The token counts of one call, by how each is priced. */
export type AiTokenUsage = {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
};

const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

/**
 * The token counts from a Messages API `usage`. A cache write with no `cache_creation` split is
 * priced at the 5-minute rate: the site only asks for `cache_control: { type: 'ephemeral' }`.
 */
export const extractAiTokenUsage = (usage: unknown): AiTokenUsage => {
  const value = (usage ?? {}) as {
    input_tokens?: unknown;
    output_tokens?: unknown;
    cache_creation_input_tokens?: unknown;
    cache_read_input_tokens?: unknown;
    cache_creation?: {
      ephemeral_5m_input_tokens?: unknown;
      ephemeral_1h_input_tokens?: unknown;
    } | null;
  };
  const split = value.cache_creation;
  return {
    input: count(value.input_tokens),
    output: count(value.output_tokens),
    cacheWrite5m: split
      ? count(split.ephemeral_5m_input_tokens)
      : count(value.cache_creation_input_tokens),
    cacheWrite1h: split ? count(split.ephemeral_1h_input_tokens) : 0,
    cacheRead: count(value.cache_read_input_tokens)
  };
};

/** One call's cost in US dollars, to 8 decimal places, or null for a model the table doesn't know. */
export const computeAiCostUsd = (model: string, tokens: AiTokenUsage): number | null => {
  const price = getModelPrice(model);
  if (!price) {
    return null;
  }
  const dollars =
    (tokens.input * price.inputPerMTok +
      tokens.output * price.outputPerMTok +
      tokens.cacheWrite5m * price.cacheWrite5mPerMTok +
      tokens.cacheWrite1h * price.cacheWrite1hPerMTok +
      tokens.cacheRead * price.cacheReadPerMTok) /
    1_000_000;
  return Math.round(dollars * 1e8) / 1e8;
};
