import { describe, expect, it } from 'vitest';
import { idOf } from '../stripeId';

describe('idOf', () => {
  it.each([
    ['sub_1', 'sub_1'],
    [{ id: 'sub_2' }, 'sub_2'],
    [null, null],
    [undefined, null]
  ])('reads %o as %o', (value, id) => {
    expect(idOf(value)).toBe(id);
  });
});
