import { describe, expect, it, vi } from 'vitest';

const read = {
  data: { value: null },
  loaded: { value: false },
  loading: { value: false },
  load: vi.fn(),
  clear: vi.fn(),
  errorMessage: vi.fn()
};
const useAccountRead = vi.fn(() => read);
vi.mock('../useAccountRead', () => ({ useAccountRead }));

const { useCareerPaths } = await import('../useCareerPaths');

describe('useCareerPaths', () => {
  it('is the shared account read of GET /api/account/paths, under its own key', () => {
    const paths = useCareerPaths();
    expect(useAccountRead).toHaveBeenCalledWith('consumer-career-paths', '/api/account/paths');
    expect(paths).toEqual({
      careerPaths: read.data,
      loaded: read.loaded,
      loading: read.loading,
      loadCareerPaths: read.load,
      clearCareerPaths: read.clear,
      errorMessage: read.errorMessage
    });
  });
});
