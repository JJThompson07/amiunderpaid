import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// CODE_STANDARDS §7 "Admin routes": every admin handler checks the admin claim itself, so one gap
// in server/middleware/admin-guard.ts can't expose it (codebase audit C1, 2026-12-03).
const ADMIN_DIR = join(process.cwd(), 'server/api/admin');

const handlers = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'tests' ? [] : handlers(path);
    }
    return entry.name.endsWith('.ts') ? [path] : [];
  });

describe('admin handlers', () => {
  const files = handlers(ADMIN_DIR);

  it('finds the handlers', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(files.map((file) => [relative(ADMIN_DIR, file), file]))(
    '%s calls verifyAdmin before anything else',
    (_name, file) => {
      const source = readFileSync(file, 'utf8');
      const body = source.slice(source.indexOf('defineEventHandler('));
      // the first awaited call in the handler is the admin check
      // (optionally typed, optionally keeping the admin's uid), after any comments
      expect(body).toMatch(
        /^defineEventHandler\(async \(event\)(: [^=]+)? => \{\s*(\/\/[^\n]*\n\s*)*(const [^=]+= )?await verifyAdmin\(event\);/
      );
    }
  );
});
