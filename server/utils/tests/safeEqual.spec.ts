import { describe, expect, it } from 'vitest';
import { safeEqual } from '../safeEqual';

describe('safeEqual', () => {
  it('matches the same secret', () => {
    expect(safeEqual('a'.repeat(64), 'a'.repeat(64))).toBe(true);
  });

  it.each([
    ['nothing sent', undefined],
    ['an empty string', ''],
    ['a different secret of the same length', 'b'.repeat(64)],
    ['a shorter secret', 'a'.repeat(63)],
    // 64 characters but 128 UTF-8 bytes: a mismatch, never a RangeError
    ['the right length in characters but not in bytes', 'é'.repeat(64)]
  ])('rejects %s', (_case, received) => {
    expect(safeEqual(received, 'a'.repeat(64))).toBe(false);
  });
});
