// cspell:ignore Managment ETLing
import { describe, expect, it } from 'vitest';
import { CV_SCORING_READ_SCHEMA, normalizeScoreText, parseCvScoringReadData } from '../cvScoreRead';
import type { CvScoringReadContext } from '../cvScoreRead';

const context: CvScoringReadContext = {
  summary: 'Data analyst with five years in retail.',
  roles: [
    {
      title: 'Data Analyst',
      responsibilities: ['Ran weekly ETLing jobs', 'Supported the Managment team'],
      achievements: ['Cut report time']
    },
    { title: 'Junior Analyst', responsibilities: [], achievements: [] }
  ],
  projects: [
    { title: 'Stock app', description: 'Built a stock tracker' },
    { title: 'Food bank', description: null }
  ],
  skills: ['Excel', 'Python', 'Data cleansing'],
  jobSkillIds: new Set(['esco-spreadsheets', 'esco-python'])
};

const valid = (): Record<string, unknown> => ({
  skills: [
    {
      userSkill: 'excel',
      matchedSkillId: 'esco-spreadsheets',
      relatedToJob: true,
      shownInExperience: false
    },
    { userSkill: 'Python', matchedSkillId: null, relatedToJob: true, shownInExperience: true },
    {
      userSkill: 'Data  cleansing',
      matchedSkillId: null,
      relatedToJob: false,
      shownInExperience: false
    }
  ],
  unquantifiedOutcomes: [{ roleIndex: 0, source: 'achievement', lineIndex: 0 }],
  spellingGrammarFlags: [
    {
      location: 'role_responsibility',
      itemIndex: 0,
      lineIndex: 1,
      flaggedText: 'Managment',
      suggestion: 'Management',
      kind: 'spelling'
    }
  ]
});

type Data = Record<string, unknown>;
const edited = (edit: (data: Data) => void): Data => {
  const data = JSON.parse(JSON.stringify(valid())) as Data;
  edit(data);
  return data;
};
const at = (data: Data, key: string, position = 0): Data => (data[key] as Data[])[position]!;

describe('CV_SCORING_READ_SCHEMA', () => {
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
    visit(CV_SCORING_READ_SCHEMA);
    expect(Object.keys((CV_SCORING_READ_SCHEMA as { properties: object }).properties)).toEqual(
      Object.keys(valid())
    );
  });
});

describe('normalizeScoreText', () => {
  it('trims, lower-cases and collapses spaces', () => {
    expect(normalizeScoreText('  Data \t Cleansing ')).toBe('data cleansing');
  });
});

describe('parseCvScoringReadData', () => {
  it('answers for every profile skill in its own spelling and order', () => {
    expect(parseCvScoringReadData(valid(), context)).toEqual({
      skills: [
        {
          userSkill: 'Excel',
          matchedSkillId: 'esco-spreadsheets',
          relatedToJob: true,
          shownInExperience: false
        },
        { userSkill: 'Python', matchedSkillId: null, relatedToJob: true, shownInExperience: true },
        {
          userSkill: 'Data cleansing',
          matchedSkillId: null,
          relatedToJob: false,
          shownInExperience: false
        }
      ],
      unquantifiedOutcomes: [{ roleIndex: 0, source: 'achievement', lineIndex: 0 }],
      spellingGrammarFlags: [
        {
          location: 'role_responsibility',
          itemIndex: 0,
          lineIndex: 1,
          flaggedText: 'Managment',
          suggestion: 'Management',
          kind: 'spelling'
        }
      ]
    });
  });

  it('counts a matched skill as related and keeps the first answer for a repeated skill', () => {
    const data = edited((d) => {
      at(d, 'skills').relatedToJob = false;
      (d.skills as Data[]).push({
        userSkill: 'EXCEL',
        matchedSkillId: null,
        relatedToJob: false,
        shownInExperience: true
      });
      (d.skills as Data[]).push({
        userSkill: 'Unasked',
        matchedSkillId: null,
        relatedToJob: true,
        shownInExperience: true
      });
    });
    const skills = parseCvScoringReadData(data, context)!.skills;
    expect(skills).toHaveLength(3);
    expect(skills[0]).toMatchObject({ matchedSkillId: 'esco-spreadsheets', relatedToJob: true });
  });

  it('drops repeated outcomes and flags that are not in their line or fix nothing', () => {
    const data = edited((d) => {
      (d.unquantifiedOutcomes as Data[]).push({ ...at(d, 'unquantifiedOutcomes') });
      (d.spellingGrammarFlags as Data[]).push(
        { ...at(d, 'spellingGrammarFlags'), flaggedText: 'Invented' },
        { ...at(d, 'spellingGrammarFlags'), suggestion: 'managment' },
        { ...at(d, 'spellingGrammarFlags'), flaggedText: '  ' },
        { ...at(d, 'spellingGrammarFlags'), suggestion: 'x'.repeat(121) }
      );
    });
    const read = parseCvScoringReadData(data, context)!;
    expect(read.unquantifiedOutcomes).toHaveLength(1);
    expect(read.spellingGrammarFlags).toHaveLength(1);
  });

  it('checks every flag location against the profile', () => {
    const flag = (
      location: string,
      itemIndex: number,
      lineIndex: number | null,
      text: string
    ): Data => ({
      location,
      itemIndex,
      lineIndex,
      flaggedText: text,
      suggestion: 'fixed',
      kind: 'grammar'
    });
    const data = edited((d) => {
      d.spellingGrammarFlags = [
        flag('summary', 0, null, 'five years'),
        flag('role_title', 1, null, 'Junior'),
        flag('role_achievement', 0, 0, 'Cut'),
        flag('project_title', 0, null, 'Stock'),
        flag('project_description', 0, null, 'tracker')
      ];
    });
    expect(parseCvScoringReadData(data, context)!.spellingGrammarFlags).toHaveLength(5);
  });

  it.each<[string, (data: Data) => unknown]>([
    ['a missing section', (d): unknown => delete d.skills],
    ['an extra section', (d): unknown => (d.score = 80)],
    ['skills that are not a list', (d): unknown => (d.skills = {})],
    ['a skill with an extra key', (d): unknown => (at(d, 'skills').weight = 1)],
    [
      'a match to a skill that was not sent',
      (d): unknown => (at(d, 'skills').matchedSkillId = 'x')
    ],
    ['a match that is a number', (d): unknown => (at(d, 'skills').matchedSkillId = 3)],
    ['relatedToJob as a string', (d): unknown => (at(d, 'skills').relatedToJob = 'yes')],
    ['a profile skill left out', (d): unknown => (d.skills as Data[]).pop()],
    ['a role index out of range', (d): unknown => (at(d, 'unquantifiedOutcomes').roleIndex = 2)],
    ['a negative line index', (d): unknown => (at(d, 'unquantifiedOutcomes').lineIndex = -1)],
    [
      'a line index past the role lines',
      (d): unknown => (at(d, 'unquantifiedOutcomes').lineIndex = 1)
    ],
    ['an unknown outcome source', (d): unknown => (at(d, 'unquantifiedOutcomes').source = 'x')],
    ['a fractional index', (d): unknown => (at(d, 'unquantifiedOutcomes').roleIndex = 0.5)],
    ['an unknown flag location', (d): unknown => (at(d, 'spellingGrammarFlags').location = 'x')],
    ['an unknown flag kind', (d): unknown => (at(d, 'spellingGrammarFlags').kind = 'style')],
    [
      'a role line flag with no line',
      (d): unknown => (at(d, 'spellingGrammarFlags').lineIndex = null)
    ],
    [
      'a summary flag with a line',
      (d): unknown => Object.assign(at(d, 'spellingGrammarFlags'), { location: 'summary' })
    ],
    [
      'a summary flag on a profile item past the first',
      (d): unknown =>
        Object.assign(at(d, 'spellingGrammarFlags'), {
          location: 'summary',
          itemIndex: 1,
          lineIndex: null
        })
    ],
    [
      'a project flag out of range',
      (d): unknown =>
        Object.assign(at(d, 'spellingGrammarFlags'), {
          location: 'project_title',
          itemIndex: 2,
          lineIndex: null
        })
    ],
    [
      'a flag on a project with no description',
      (d): unknown =>
        Object.assign(at(d, 'spellingGrammarFlags'), {
          location: 'project_description',
          itemIndex: 1,
          lineIndex: null
        })
    ],
    [
      'a flag text that is a number',
      (d): unknown => (at(d, 'spellingGrammarFlags').flaggedText = 1)
    ]
  ])('rejects %s', (_label, edit) => {
    expect(parseCvScoringReadData(edited(edit), context)).toBeNull();
  });

  it('rejects a summary flag when there is no summary', () => {
    const data = edited((d) => {
      d.spellingGrammarFlags = [
        {
          location: 'summary',
          itemIndex: 0,
          lineIndex: null,
          flaggedText: 'x',
          suggestion: 'y',
          kind: 'spelling'
        }
      ];
    });
    expect(parseCvScoringReadData(data, { ...context, summary: null })).toBeNull();
  });

  it('rejects anything that is not an object', () => {
    expect(parseCvScoringReadData(null, context)).toBeNull();
    expect(parseCvScoringReadData([], context)).toBeNull();
    expect(parseCvScoringReadData('{}', context)).toBeNull();
  });

  it('lets an unexpected error through', () => {
    const throwing = {
      ...context,
      get roles(): never {
        throw new TypeError('boom');
      }
    };
    expect(() => parseCvScoringReadData(valid(), throwing)).toThrow('boom');
  });
});
