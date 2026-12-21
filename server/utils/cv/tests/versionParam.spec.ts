import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { requireCvVersionNumber } = await import('../versionParam');

describe('requireCvVersionNumber', () => {
  it('reads a whole number from 1', () => {
    expect(requireCvVersionNumber('1')).toBe(1);
    expect(requireCvVersionNumber('42')).toBe(42);
  });

  it.each([undefined, '', '0', '01', '-1', '1.5', 'x', '1e3', '1234567890'])(
    'answers 409 for %s',
    (value) => {
      expect(() => requireCvVersionNumber(value)).toThrow(
        expect.objectContaining({ statusCode: 409, data: { reason: 'score-not-available' } })
      );
    }
  );
});
