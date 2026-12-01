import { describe, expect, it } from 'vitest';
import { benchmarkMyRoleUrl } from '../crossBrand';

describe('benchmarkMyRoleUrl', () => {
  it("links to BenchmarkMyRole's home page tagged with the placement", () => {
    expect(benchmarkMyRoleUrl('footer')).toBe(
      'https://www.benchmarkmyrole.com/?utm_source=amiunderpaid&utm_medium=footer'
    );
  });

  it('links to a given path', () => {
    expect(benchmarkMyRoleUrl('explorer', '/playground')).toBe(
      'https://www.benchmarkmyrole.com/playground?utm_source=amiunderpaid&utm_medium=explorer'
    );
  });
});
