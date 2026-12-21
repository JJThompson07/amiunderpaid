// cspell:ignore CIPD
import { describe, expect, it } from 'vitest';
import { AI_DEPTHS, CV_SCHEMA, isAiDepth, parseCvReadData, parseStoredCvReadData } from '../cvRead';
import type { CvReadData } from '../cvRead';

const valid = (): CvReadData => ({
  summary: 'Operations lead.',
  roles: [
    {
      title: 'Shift Manager',
      employer: 'Employer 1',
      start: '2020-03',
      end: 'present',
      partTime: false,
      responsibilities: ['Ran the night shift'],
      achievements: ['Cut waste by 10%']
    },
    {
      title: 'Saturday Assistant',
      employer: null,
      start: null,
      end: null,
      partTime: true,
      responsibilities: [],
      achievements: []
    }
  ],
  careerBreaks: [{ start: '2018', end: null }],
  skills: ['Stock control'],
  education: [
    {
      level: 'Degree',
      title: 'BSc Chemistry',
      institution: null,
      grade: '2:1',
      endYear: '2017',
      status: 'completed'
    }
  ],
  certifications: [{ name: 'CIPD Level 5', status: 'part_qualified' }],
  projects: [
    {
      kind: 'volunteering',
      title: 'Food bank',
      description: null,
      start: '2019',
      end: '2020',
      hasLink: true
    }
  ],
  languages: [{ language: 'Welsh', level: null }]
});

/** A copy of the valid answer with one change made by `edit`. */
const edited = (edit: (data: Record<string, unknown>) => void): unknown => {
  const data = JSON.parse(JSON.stringify(valid())) as Record<string, unknown>;
  edit(data);
  return data;
};

const first = (data: Record<string, unknown>, key: string): Record<string, unknown> =>
  (data[key] as Record<string, unknown>[])[0]!;

describe('AI depths', () => {
  it('lists the three depths and recognises only them', () => {
    expect(AI_DEPTHS).toEqual(['base', 'deeper', 'deepest']);
    for (const depth of AI_DEPTHS) {
      expect(isAiDepth(depth)).toBe(true);
    }
    expect(isAiDepth('Base')).toBe(false);
    expect(isAiDepth('max')).toBe(false);
    expect(isAiDepth(1)).toBe(false);
    expect(isAiDepth(null)).toBe(false);
  });
});

describe('CV_SCHEMA', () => {
  it('requires every property and allows no others, as structured outputs need', () => {
    const visit = (node: unknown): void => {
      if (typeof node !== 'object' || node === null) {
        return;
      }
      const schema = node as Record<string, unknown>;
      if (schema.type === 'object') {
        expect(schema.additionalProperties).toBe(false);
        expect(schema.required).toEqual(Object.keys(schema.properties as object));
      }
      Object.values(schema).forEach(visit);
    };
    visit(CV_SCHEMA);
    expect(Object.keys((CV_SCHEMA as { properties: object }).properties)).toEqual(
      Object.keys(valid())
    );
  });
});

describe('parseCvReadData', () => {
  it('accepts an answer that matches the schema', () => {
    expect(parseCvReadData(valid())).toEqual(valid());
    expect(
      parseCvReadData({
        ...valid(),
        summary: null,
        roles: [],
        careerBreaks: [],
        skills: [],
        education: [],
        certifications: [],
        projects: [],
        languages: []
      })
    ).not.toBeNull();
  });

  it('rejects anything that is not an object', () => {
    expect(parseCvReadData(null)).toBeNull();
    expect(parseCvReadData('{}')).toBeNull();
    expect(parseCvReadData([])).toBeNull();
    expect(parseCvReadData(undefined)).toBeNull();
  });

  it.each<[string, (data: Record<string, unknown>) => unknown]>([
    ['a missing section', (data): unknown => delete data.languages],
    ['an extra section', (data): unknown => (data.salary = '£40k')],
    [
      'a built-in name in place of a section',
      (data): unknown => {
        delete data.languages;
        return Object.defineProperty(data, 'toString', { value: 'x', enumerable: true });
      }
    ],
    ['a summary that is not a string', (data): unknown => (data.summary = 3)],
    ['roles that are not an array', (data): unknown => (data.roles = {})],
    ['a role that is not an object', (data): unknown => (data.roles = ['Manager'])],
    ['a role with no title', (data): unknown => delete first(data, 'roles').title],
    ['a role with an extra field', (data): unknown => (first(data, 'roles').salary = 1)],
    ['a null title', (data): unknown => (first(data, 'roles').title = null)],
    ['a numeric start date', (data): unknown => (first(data, 'roles').start = 2020)],
    ['partTime as a string', (data): unknown => (first(data, 'roles').partTime = 'no')],
    [
      'a responsibility that is not a string',
      (data): unknown => (first(data, 'roles').responsibilities = [1])
    ],
    ['achievements that are null', (data): unknown => (first(data, 'roles').achievements = null)],
    [
      'a career break end that is a number',
      (data): unknown => (first(data, 'careerBreaks').end = 2019)
    ],
    ['a skill that is null', (data): unknown => (data.skills = [null])],
    [
      'an unknown education status',
      (data): unknown => (first(data, 'education').status = 'dropped')
    ],
    [
      'education with no institution key',
      (data): unknown => delete first(data, 'education').institution
    ],
    [
      'an unknown certification status',
      (data): unknown => (first(data, 'certifications').status = 'expired')
    ],
    ['an unknown project kind', (data): unknown => (first(data, 'projects').kind = 'hobby')],
    ['a project title that is null', (data): unknown => (first(data, 'projects').title = null)],
    ['a project with no hasLink', (data): unknown => delete first(data, 'projects').hasLink],
    ['hasLink as a string', (data): unknown => (first(data, 'projects').hasLink = 'yes')],
    ['a language level that is a number', (data): unknown => (first(data, 'languages').level = 5)]
  ])('rejects %s', (_label, edit) => {
    expect(parseCvReadData(edited(edit))).toBeNull();
  });
});

describe('parseStoredCvReadData', () => {
  it('takes a project with no hasLink, saved before 3b, as having no link', () => {
    const stored = edited((data) => delete first(data, 'projects').hasLink);
    expect(parseStoredCvReadData(stored)).toEqual({
      ...valid(),
      projects: [{ ...valid().projects[0], hasLink: false }]
    });
  });

  it('keeps a stored hasLink and checks the rest as strictly as a fresh read', () => {
    expect(parseStoredCvReadData(valid())).toEqual(valid());
    expect(
      parseStoredCvReadData(edited((data) => (first(data, 'projects').kind = 'x')))
    ).toBeNull();
    expect(
      parseStoredCvReadData(edited((data) => (first(data, 'projects').hasLink = 'yes')))
    ).toBeNull();
    expect(parseStoredCvReadData(edited((data) => (data.projects = ['Food bank'])))).toBeNull();
    expect(parseStoredCvReadData(edited((data) => delete data.projects))).toBeNull();
  });

  it('rejects anything that is not an object', () => {
    expect(parseStoredCvReadData(null)).toBeNull();
    expect(parseStoredCvReadData([])).toBeNull();
    expect(parseStoredCvReadData('{}')).toBeNull();
  });
});
