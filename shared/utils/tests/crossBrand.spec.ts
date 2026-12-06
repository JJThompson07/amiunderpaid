import { describe, expect, it } from 'vitest';
import {
  amiUnderpaidUrl,
  BENCHMARKMYROLE_ORIGIN,
  benchmarkMyRoleOrigin,
  benchmarkMyRoleUrl
} from '../crossBrand';

describe('benchmarkMyRoleUrl', () => {
  it("links to BenchmarkMyRole's home page tagged with the placement", () => {
    expect(benchmarkMyRoleUrl('footer', '/', false)).toBe(
      'https://www.benchmarkmyrole.com/?utm_source=amiunderpaid&utm_medium=footer'
    );
  });

  it('links to a given path', () => {
    expect(benchmarkMyRoleUrl('explorer', '/playground', false)).toBe(
      'https://www.benchmarkmyrole.com/playground?utm_source=amiunderpaid&utm_medium=explorer'
    );
  });

  it('stays on the local BenchmarkMyRole host in dev', () => {
    expect(benchmarkMyRoleUrl('nav', '/', true)).toBe(
      'http://bmr.localhost:3000/?utm_source=amiunderpaid&utm_medium=nav'
    );
  });
});

describe('benchmarkMyRoleOrigin', () => {
  it('is the production site, or the local one in dev', () => {
    expect(benchmarkMyRoleOrigin(false)).toBe(BENCHMARKMYROLE_ORIGIN);
    expect(benchmarkMyRoleOrigin(true)).toBe('http://bmr.localhost:3000');
  });

  it('gives the API origin too', () => {
    expect(benchmarkMyRoleOrigin(false, 'api')).toBe('https://api.benchmarkmyrole.com');
    expect(benchmarkMyRoleOrigin(true, 'api')).toBe('http://api.localhost:3000');
  });
});

describe('amiUnderpaidUrl', () => {
  it("links back to amiunderpaid's UK home page tagged with the placement", () => {
    expect(amiUnderpaidUrl('bmr-nav', false)).toBe(
      'https://www.amiunderpaid.co.uk/?utm_source=benchmarkmyrole&utm_medium=bmr-nav'
    );
    expect(amiUnderpaidUrl('bmr-footer', true)).toBe(
      'http://ami-uk.localhost:3000/?utm_source=benchmarkmyrole&utm_medium=bmr-footer'
    );
  });
});
