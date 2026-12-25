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
  it('guards the website data endpoints', () => {
    expect(guarded.map(({ route }) => route).sort()).toEqual([
      // receives Reed adverts' places and salaries (openspec jobs-and-salary-pages)
      '/api/account/job-comparisons',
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

  // Every mention of a guarded route in a quoted string (', " or `, with or without a query or a
  // trailing path), whatever calls it: $fetch, $fetch.raw, useRequestFetch()(…), useFetch…
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const mentions = files(join(ROOT, 'app'), /\.(ts|vue)$/).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return guarded.flatMap(({ route }) =>
      [...source.matchAll(new RegExp(`['"\`]${escape(route)}(?![\\w-])`, 'g'))].map((match) => ({
        file: relative(ROOT, file),
        route,
        source,
        at: match.index
      }))
    );
  });

  // The whole call the string is an argument of: back to its unmatched `(`, then forward to the
  // `)` that closes it
  const enclosingCall = (source: string, at: number): string => {
    let depth = 0;
    let open = at;
    for (; open >= 0; open--) {
      const char = source[open];
      if (char === ')') {
        depth++;
      } else if (char === '(') {
        if (depth === 0) {
          break;
        }
        depth--;
      }
    }
    depth = 0;
    for (let close = open; close < source.length; close++) {
      const char = source[close];
      if (char === '(') {
        depth++;
      } else if (char === ')' && --depth === 0) {
        return source.slice(open, close + 1);
      }
    }
    return source.slice(open);
  };

  it('finds exactly the known calls to guarded routes', () => {
    // a new call joins this list once it's been checked below
    expect(mentions.map(({ file, route }) => `${file} → ${route}`).sort()).toEqual([
      'app/composables/useJobComparisons.ts → /api/account/job-comparisons',
      'app/composables/useJobs.ts → /api/market-data/jobs',
      'app/composables/useLocationEngine.ts → /api/engine/benchmark'
    ]);
  });

  it.each(mentions.map((mention) => [mention.file, mention.route, mention]))(
    '%s sends the site-request header to %s',
    (_file, _route, { source, at }) => {
      // `headers: siteHeaders`, or spread into headers that add the login
      expect(enclosingCall(source, at)).toMatch(/\bheaders: (\{ \.\.\.)?siteHeaders\b/);
      expect(source).toMatch(/const siteHeaders = useSiteFetchHeaders\(\);/);
    }
  );

  it('reads a call to its own closing bracket, however it is indented', () => {
    const source =
      "x(a);\n    run(\n        $fetch('/r', {\n            headers: h,\n  }),\n    );\nheaders: siteHeaders";
    expect(enclosingCall(source, source.indexOf("'/r'"))).toBe(
      "$fetch('/r', {\n            headers: h,\n  })".slice('$fetch'.length)
    );
  });
});
