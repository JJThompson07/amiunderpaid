import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

// CI's e2e job runs in Playwright's image, which carries the browsers for one Playwright version.
// If @playwright/test moves on and the image doesn't, every e2e shard fails to find its browsers.
const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('the CI Playwright image', () => {
  it('matches the installed @playwright/test', () => {
    const installed = (
      JSON.parse(read('node_modules/@playwright/test/package.json')) as {
        version: string;
      }
    ).version;
    const image = read('.github/workflows/ci.yml').match(
      /image: mcr\.microsoft\.com\/playwright:v([\d.]+)-noble/
    );
    expect(image?.[1]).toBe(installed);
  });
});
