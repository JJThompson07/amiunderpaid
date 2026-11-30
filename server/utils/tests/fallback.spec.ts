import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../reed', () => ({
  fetchReedData: vi.fn().mockResolvedValue({
    mean: 55000,
    count: 6,
    results: [{ id: 1, title: 'Reed Job', provider: 'reed' }],
    provider: 'reed'
  })
}));

vi.mock('../jooble', () => ({
  fetchJoobleData: vi.fn().mockResolvedValue({
    mean: 90000,
    count: 8,
    results: [{ id: 2, title: 'Jooble Job', provider: 'jooble' }],
    provider: 'jooble'
  })
}));

const { fetchRegionalMarketData, getMockFallbackHistogram, getMockFallbackJobs } =
  await import('../fallback');
const { fetchJoobleData } = await import('../jooble');
const { fetchReedData } = await import('../reed');

describe('server/utils/fallback', () => {
  beforeEach(() => {
    vi.mocked(fetchJoobleData).mockClear();
    vi.mocked(fetchReedData).mockClear();
  });

  describe('fetchRegionalMarketData', () => {
    it('routes the US to Jooble only', async () => {
      const result = await fetchRegionalMarketData(
        'engineer',
        'new york',
        'us',
        'full-time',
        'permanent',
        'it-jobs'
      );

      expect(fetchJoobleData).toHaveBeenCalledWith(
        'engineer',
        'new york',
        'full-time',
        'permanent',
        'it-jobs'
      );
      expect(fetchReedData).not.toHaveBeenCalled();
      expect(result.provider).toBe('jooble');
    });

    it('routes the UK to Reed only', async () => {
      const result = await fetchRegionalMarketData('engineer', 'london', 'gb');

      expect(fetchReedData).toHaveBeenCalledWith('engineer', 'london', '', '', undefined);
      expect(fetchJoobleData).not.toHaveBeenCalled();
      expect(result.provider).toBe('reed');
    });

    it('passes a provider error through for the caller to turn into a 503', async () => {
      vi.mocked(fetchJoobleData).mockRejectedValueOnce(new Error('429'));

      await expect(fetchRegionalMarketData('engineer', '', 'us')).rejects.toThrow('429');
    });
  });

  describe('getMockFallbackJobs', () => {
    it.each(['reed', 'jooble'] as const)('returns a single-result %s fixture', (provider) => {
      const result = getMockFallbackJobs(provider);

      expect(result.provider).toBe(provider);
      expect(result.count).toBe(1);
      expect(result.mean).toBe(60000);
      expect(result.results).toHaveLength(1);
      expect(result.results[0]?.provider).toBe(provider);
    });
  });

  describe('getMockFallbackHistogram', () => {
    it('returns a histogram fixture with mean and count', () => {
      expect(getMockFallbackHistogram('jooble')).toEqual({
        histogram: { 50000: 3, 60000: 5, 70000: 2 },
        mean: 60000,
        count: 10,
        provider: 'jooble'
      });
    });
  });
});
