import { describe, expect, it } from 'vitest';
import { postedAtField, toPostedAt } from '../postedAt';

describe('toPostedAt', () => {
  it("reads Reed's DD/MM/YYYY", () => {
    expect(toPostedAt('21/09/2026')).toBe('2026-09-21');
    expect(toPostedAt(' 01/12/2026 ')).toBe('2026-12-01');
  });

  it("reads Jooble's ISO date or timestamp", () => {
    expect(toPostedAt('2026-12-20')).toBe('2026-12-20');
    expect(toPostedAt('2026-12-20T09:30:00.0000000')).toBe('2026-12-20');
  });

  it('refuses impossible dates and other shapes', () => {
    expect(toPostedAt('31/02/2026')).toBeUndefined();
    expect(toPostedAt('2026-13-01')).toBeUndefined();
    expect(toPostedAt('2026-12-20 extra')).toBeUndefined();
    expect(toPostedAt('yesterday')).toBeUndefined();
    expect(toPostedAt('')).toBeUndefined();
    expect(toPostedAt(undefined)).toBeUndefined();
    expect(toPostedAt(20261220)).toBeUndefined();
  });
});

describe('postedAtField', () => {
  it('gives the field only when the date parses', () => {
    expect(postedAtField('21/09/2026')).toEqual({ posted_at: '2026-09-21' });
    expect(postedAtField('nope')).toEqual({});
    expect(postedAtField(null)).toEqual({});
  });
});
