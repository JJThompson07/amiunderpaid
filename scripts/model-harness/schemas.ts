/**
 * JSON schemas sent as `output_config.format`, so every model returns the same shape. Structured
 * outputs need `additionalProperties: false` on every object; every property is required, and
 * optional values are nullable instead.
 */

type Schema = Record<string, unknown>;

const string = { type: 'string' } as const;
const nullableString = { type: ['string', 'null'] } as const;
const strings = { type: 'array', items: string } as const;

const object = (properties: Record<string, unknown>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});

const DATE = {
  ...nullableString,
  description: 'YYYY-MM when the month is known, YYYY when only the year is, null if not given'
};

export const CV_SCHEMA: Schema = object({
  summary: nullableString,
  roles: {
    type: 'array',
    items: object({
      title: string,
      employer: nullableString,
      start: DATE,
      end: { ...nullableString, description: `${DATE.description}, or "present"` },
      partTime: { type: 'boolean' },
      responsibilities: strings,
      achievements: strings
    })
  },
  careerBreaks: { type: 'array', items: object({ start: DATE, end: DATE }) },
  skills: strings,
  education: {
    type: 'array',
    items: object({
      level: string,
      title: string,
      institution: nullableString,
      grade: nullableString,
      endYear: nullableString,
      status: { type: 'string', enum: ['completed', 'in_progress'] }
    })
  },
  certifications: {
    type: 'array',
    items: object({
      name: string,
      status: { type: 'string', enum: ['held', 'in_progress', 'part_qualified'] }
    })
  },
  projects: {
    type: 'array',
    items: object({
      kind: { type: 'string', enum: ['project', 'volunteering'] },
      title: string,
      description: nullableString,
      start: DATE,
      end: DATE
    })
  },
  languages: { type: 'array', items: object({ language: string, level: nullableString }) }
});

export const ADVERT_SCHEMA: Schema = object({
  level: { type: 'string', enum: ['Junior', 'Intermediate', 'Senior', 'Veteran'] },
  requirements: {
    type: 'array',
    items: object({
      text: string,
      type: { type: 'string', enum: ['required', 'desirable'] },
      isCertification: { type: 'boolean' }
    })
  }
});

export const MATCH_SCHEMA: Schema = object({
  checks: {
    type: 'array',
    items: object({
      id: string,
      verdict: { type: 'string', enum: ['met', 'possible', 'not_met'] },
      evidence: nullableString
    })
  }
});
