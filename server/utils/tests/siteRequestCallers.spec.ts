import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// CODE_STANDARDS §9.9: a website endpoint guarded by requireSiteRequest refuses a server render
// that doesn't send the site-request header, and the composable's catch turns that 403 into
// fallback data that the /salary/** ISR rule then caches. e2e can't see it (it mocks these routes
// in the browser), so this checks the code instead.
const ROOT = process.cwd();

const files = (dir: string, ext: RegExp): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'tests' ? [] : files(path, ext);
    }
    return ext.test(entry.name) && !entry.name.includes('.spec.') ? [path] : [];
  });

// The guarded routes, from the handlers that call requireSiteRequest
const guarded = files(join(ROOT, 'server/api'), /\.ts$/)
  .filter((file) => readFileSync(file, 'utf8').includes('requireSiteRequest(event)'))
  .map((file) => ({
    file,
    route: `/${relative(join(ROOT, 'server'), file)
      .replace(/\.(get|post)?\.?ts$/, '')
      .replace(/\.$/, '')}`
  }));

describe('site-request guard', () => {
  it('guards the three website data endpoints', () => {
    expect(guarded.map(({ route }) => route).sort()).toEqual([
      '/api/engine/benchmark',
      '/api/market-data/jobs',
      '/api/market-data/salary'
    ]);
  });

  it.each(guarded.map(({ route, file }) => [route, file]))(
    '%s checks the request before anything else',
    (_route, file) => {
      const source = readFileSync(file, 'utf8');
      const body = source.slice(source.indexOf('defineEventHandler('));
      expect(body).toMatch(
        /^defineEventHandler\(async \(event\)(: [^=]+)? => \{\s*(\/\/[^\n]*\n\s*)*requireSiteRequest\(event\);/
      );
    }
  );

  const appFiles = files(join(ROOT, 'app'), /\.(ts|vue)$/);
  const calls = appFiles.flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return guarded.flatMap(({ route }) =>
      [...source.matchAll(new RegExp(`\\$fetch(<[^(]*>)?\\(\\s*'${route}'`, 'g'))].map((match) => ({
        file,
        route,
        source,
        at: match.index
      }))
    );
  });

  it('finds the app calls to guarded routes', () => {
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it.each(calls.map((call) => [relative(ROOT, call.file), call.route, call]))(
    '%s sends the site-request header to %s',
    (_file, _route, { source, at }) => {
      // the call's options pass the headers, which come from useSiteFetchHeaders()
      const call = source.slice(at, source.indexOf('\n      }', at) + 1 || undefined);
      expect(call).toMatch(/headers: siteHeaders/);
      expect(source).toMatch(/const siteHeaders = useSiteFetchHeaders\(\);/);
    }
  );

  it("doesn't call a guarded route any other way", () => {
    const other = appFiles.flatMap((file) =>
      guarded
        .filter(({ route }) =>
          new RegExp(`(useFetch|useLazyFetch|fetch)\\(\\s*'${route}'`).test(
            readFileSync(file, 'utf8').replaceAll('$fetch', '')
          )
        )
        .map(({ route }) => `${relative(ROOT, file)} → ${route}`)
    );
    expect(other).toEqual([]);
  });
});
