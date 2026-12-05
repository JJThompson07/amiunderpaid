import { describe, expect, it } from 'vitest';
import { liveSearchTitle } from '../liveSearchTitle';

describe('liveSearchTitle', () => {
  it.each([
    ['Software Engineer', 'Software Engineer'],
    ['  Sales Manager (Retail)  ', 'Sales Manager'],
    ['Head (UK) of Sales', 'Head of Sales'],
    ['C# Developer', 'C# Developer'],
    ['C++ / .NET engineer', 'C++ .NET engineer'],
    ['Nurse - Band 5!', 'Nurse Band 5'],
    ['', '']
  ])('%j -> %j', (title, expected) => {
    expect(liveSearchTitle(title)).toBe(expected);
  });

  it('is unchanged by a second pass, so the browser and the server can both apply it', () => {
    const once = liveSearchTitle('Sales Manager (Retail) – C#/F#');
    expect(liveSearchTitle(once)).toBe(once);
  });
});
