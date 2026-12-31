import {
  AI_MODEL_PRICING,
  AI_MODEL_PRICING_CHECKED_AT,
  computeAiCostUsd,
  extractAiTokenUsage,
  getModelPrice
} from '../aiPricing';
import { describe, expect, it } from 'vitest';
import { AI_DEPTH_MODELS } from '../../../server/utils/cv/prompt';

const none = { input: 0, output: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0 };

describe('AI_MODEL_PRICING', () => {
  it('prices every model the site calls, with the date it was checked', () => {
    for (const model of Object.values(AI_DEPTH_MODELS)) {
      expect(getModelPrice(model)).not.toBeNull();
    }
    expect(AI_MODEL_PRICING_CHECKED_AT).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("matches Anthropic's published prices", () => {
    expect(AI_MODEL_PRICING['claude-sonnet-5-5']).toEqual({
      inputPerMTok: 2,
      outputPerMTok: 10,
      cacheWrite5mPerMTok: 2.5,
      cacheWrite1hPerMTok: 4,
      cacheReadPerMTok: 0.1
    });
    expect(AI_MODEL_PRICING['claude-opus-5-5']?.outputPerMTok).toBe(20);
    expect(AI_MODEL_PRICING['claude-fable-5-2']?.cacheReadPerMTok).toBe(0.2);
  });

  it('knows nothing about an unknown model, and never guesses', () => {
    expect(getModelPrice('claude-unknown-9')).toBeNull();
    expect(getModelPrice('toString')).toBeNull();
    expect(computeAiCostUsd('claude-unknown-9', { ...none, input: 1000 })).toBeNull();
  });
});

describe('extractAiTokenUsage', () => {
  it('reads every kind of token, with the cache write split by how long it lasts', () => {
    expect(
      extractAiTokenUsage({
        input_tokens: 1000,
        output_tokens: 500,
        cache_creation_input_tokens: 3000,
        cache_creation: { ephemeral_5m_input_tokens: 2000, ephemeral_1h_input_tokens: 1000 },
        cache_read_input_tokens: 10000
      })
    ).toEqual({
      input: 1000,
      output: 500,
      cacheWrite5m: 2000,
      cacheWrite1h: 1000,
      cacheRead: 10000
    });
  });

  it('prices an unsplit cache write at the 5-minute rate', () => {
    expect(
      extractAiTokenUsage({ input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 70 })
    ).toEqual({ input: 10, output: 5, cacheWrite5m: 70, cacheWrite1h: 0, cacheRead: 0 });
  });

  it('reads missing, negative or broken counts as nothing', () => {
    expect(extractAiTokenUsage(undefined)).toEqual(none);
    expect(
      extractAiTokenUsage({ input_tokens: -4, output_tokens: 'many', cache_creation: null })
    ).toEqual(none);
  });
});

describe('computeAiCostUsd', () => {
  it('adds input, output, cache writes and cache reads at their own prices', () => {
    // (1000 * 2 + 500 * 10 + 2000 * 2.5 + 10000 * 0.1) / 1M
    expect(
      computeAiCostUsd('claude-sonnet-5-5', {
        input: 1000,
        output: 500,
        cacheWrite5m: 2000,
        cacheWrite1h: 0,
        cacheRead: 10000
      })
    ).toBe(0.013);
  });

  it('prices a 1-hour cache write at its own rate', () => {
    expect(computeAiCostUsd('claude-opus-5-5', { ...none, cacheWrite1h: 1_000_000 })).toBe(8);
    expect(computeAiCostUsd('claude-fable-5-2', { ...none, output: 1000 })).toBe(0.04);
  });

  it('rounds to 8 decimal places, with no floating-point noise', () => {
    expect(computeAiCostUsd('claude-sonnet-5-5', { ...none, input: 3, cacheRead: 7 })).toBe(
      0.0000067
    );
  });
});
