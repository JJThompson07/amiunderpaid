import { canStepYear, monthGrid, startYear, yearMonth, yearOf } from '../monthPicker';
import { describe, expect, it } from 'vitest';

describe('monthPicker', () => {
  it('builds a year of months with short names, in order', () => {
    const grid = monthGrid(2025, '', {}, 'en-GB');
    expect(grid).toHaveLength(12);
    expect(grid[0]).toEqual({ value: '2025-01', label: 'Jan', disabled: false, selected: false });
    expect(grid[11]?.value).toBe('2025-12');
    expect(grid.map(({ label }) => label).join(' ')).toBe(
      'Jan Feb Mar Apr May Jun Jul Aug Sept Oct Nov Dec'
    );
  });

  it('marks the picked month', () => {
    const grid = monthGrid(2025, '2025-03', {}, 'en-US');
    expect(grid.filter(({ selected }) => selected).map(({ value }) => value)).toEqual(['2025-03']);
    expect(grid[8]?.label).toBe('Sep');
  });

  it('greys out months after max and before min, inclusive of both', () => {
    const grid = monthGrid(2026, '', { min: '2026-02', max: '2026-03' }, 'en-GB');
    expect(grid.filter(({ disabled }) => !disabled).map(({ value }) => value)).toEqual([
      '2026-02',
      '2026-03'
    ]);
  });

  it("ignores a bound that isn't a month", () => {
    const grid = monthGrid(2026, '', { min: 'soon', max: '' }, 'en-GB');
    expect(grid.every(({ disabled }) => !disabled)).toBe(true);
    expect(canStepYear(2026, 1, { max: 'later' })).toBe(true);
    expect(canStepYear(2026, -1, { min: 'never' })).toBe(true);
  });

  it('stops the year arrows where no month could be picked', () => {
    expect(canStepYear(2026, 1, { max: '2026-03' })).toBe(false);
    expect(canStepYear(2025, 1, { max: '2026-03' })).toBe(true);
    expect(canStepYear(2020, -1, { min: '2020-05' })).toBe(false);
    expect(canStepYear(2021, -1, { min: '2020-05' })).toBe(true);
    expect(canStepYear(2026, 1, {})).toBe(true);
    expect(canStepYear(2026, -1, {})).toBe(true);
  });

  it('opens on the picked year, else the latest allowed year, else this year', () => {
    const today = new Date(Date.UTC(2027, 0, 2));
    expect(startYear('2019-07', { max: '2026-03' }, today)).toBe(2019);
    expect(startYear('', { max: '2026-03' }, today)).toBe(2026);
    expect(startYear('', {}, today)).toBe(2027);
    // never a year where nothing can be picked
    expect(startYear('', { min: '2030-06' }, today)).toBe(2030);
    expect(startYear('', { min: '2020-06' }, today)).toBe(2027);
    expect(startYear('2027-06', { max: '2026-03' }, today)).toBe(2026);
  });

  it('reads and writes YYYY-MM', () => {
    expect(yearMonth(2025, 3)).toBe('2025-03');
    expect(yearOf('2025-11')).toBe(2025);
    expect(yearOf('2025-13')).toBeNull();
    expect(yearOf(undefined)).toBeNull();
  });
});
