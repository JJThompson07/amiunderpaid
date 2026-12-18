import { describe, expect, it } from 'vitest';
import {
  CLOSE_OVERLAP,
  escoSkillDocId,
  extractEscoSkillId,
  overlap,
  skillImportanceOf,
  skillWeightMap,
  transferFactor,
  transferFactorBetween,
  ukSocSkillsDocId
} from '../skills';
import type { SocSkillEntry } from '../skills';

const entry = (skillId: string, weight: number): SocSkillEntry => ({
  skillId,
  label: skillId,
  weight,
  essentialShare: 0,
  importance: 'desirable'
});

describe('ESCO ids', () => {
  it('takes the id from an ESCO skill URI', () => {
    expect(
      extractEscoSkillId('http://data.europa.eu/esco/skill/0005c151-5b5a-4a66-8aac-60e734beb1ab')
    ).toBe('0005c151-5b5a-4a66-8aac-60e734beb1ab');
  });

  it.each([
    'http://data.europa.eu/esco/occupation/abc',
    'http://data.europa.eu/esco/skill/',
    'http://data.europa.eu/esco/skill/a/b',
    'http://data.europa.eu/esco/skill/a b',
    ''
  ])('refuses %j', (uri) => {
    expect(() => extractEscoSkillId(uri)).toThrow('Not an ESCO skill URI');
  });

  it('builds versioned doc ids', () => {
    expect(escoSkillDocId('abc-1')).toBe('esco-v1.2.1-abc-1');
    expect(escoSkillDocId('abc', 'v1.2.2')).toBe('esco-v1.2.2-abc');
    expect(ukSocSkillsDocId('2134')).toBe('uk-2134-esco-v1.2.1');
    expect(ukSocSkillsDocId('2134', 'v1.2.2')).toBe('uk-2134-esco-v1.2.2');
  });

  it('refuses ids that could break a doc path', () => {
    expect(() => escoSkillDocId('a/b')).toThrow('Invalid ESCO skill id');
    expect(() => escoSkillDocId('')).toThrow('Invalid ESCO skill id');
    expect(() => ukSocSkillsDocId('213')).toThrow('Invalid SOC unit code');
    expect(() => ukSocSkillsDocId('2134/x')).toThrow('Invalid SOC unit code');
    expect(() => escoSkillDocId('abc', 'v1/2')).toThrow('Invalid ESCO version');
    expect(() => ukSocSkillsDocId('2134', '')).toThrow('Invalid ESCO version');
  });
});

describe('skillImportanceOf', () => {
  it('is essential from an essential share of one half', () => {
    expect(skillImportanceOf(1)).toBe('essential');
    expect(skillImportanceOf(0.5)).toBe('essential');
    expect(skillImportanceOf(0.446)).toBe('desirable');
    expect(skillImportanceOf(0)).toBe('desirable');
  });
});

describe('overlap', () => {
  it('is the weighted Jaccard of two skill maps', () => {
    const a = new Map([
      ['x', 1],
      ['y', 0.5]
    ]);
    const b = new Map([
      ['x', 0.5],
      ['z', 1]
    ]);
    // shared min(1, 0.5) = 0.5; union max(1, 0.5) + 0.5 + 1 = 2.5
    expect(overlap(a, b)).toBeCloseTo(0.2);
    expect(overlap(a, a)).toBe(1);
  });

  it('is 0 when both are empty', () => {
    expect(overlap(new Map(), new Map())).toBe(0);
  });
});

describe('transferFactor', () => {
  it('rises from 0.1 to 0.5 at the close overlap, capped there', () => {
    expect(CLOSE_OVERLAP).toBe(0.3);
    expect(transferFactor(-1)).toBe(0.1);
    expect(transferFactor(0)).toBe(0.1);
    expect(transferFactor(0.15)).toBe(0.3);
    expect(transferFactor(0.3)).toBe(0.5);
    expect(transferFactor(0.6)).toBe(0.5);
    expect(transferFactor(0.9)).toBe(0.5);
  });
});

describe('transferFactorBetween', () => {
  it('measures two units’ skills lists by weight', () => {
    const a = [entry('x', 1), entry('y', 0.5)];
    expect(skillWeightMap(a)).toEqual(
      new Map([
        ['x', 1],
        ['y', 0.5]
      ])
    );
    expect(transferFactorBetween(a, a)).toBe(0.5);
    expect(transferFactorBetween(a, [entry('x', 0.5), entry('z', 1)])).toBe(0.37);
    expect(transferFactorBetween(a, [])).toBe(0.1);
    expect(transferFactorBetween([], [])).toBe(0.1);
  });
});
