// The AI CV read's shared shapes (openspec cv-ai-reading): the depths, the JSON schema the model
// must answer in, its TypeScript types, and a runtime check of what comes back. Used by the
// /account/cv and /account/cvs pages, the /api/account/cv/read route and the model harness alike.

export const AI_DEPTHS = ['base', 'deeper', 'deepest'] as const;
export type AiDepth = (typeof AI_DEPTHS)[number];

export const isAiDepth = (value: unknown): value is AiDepth =>
  typeof value === 'string' && (AI_DEPTHS as readonly string[]).includes(value);

type Schema = Record<string, unknown>;

const string = { type: 'string' } as const;
const nullableString = { type: ['string', 'null'] } as const;
const strings = { type: 'array', items: string } as const;

/** Structured outputs need every property required and `additionalProperties: false`. */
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

const EDUCATION_STATUSES = ['completed', 'in_progress'] as const;
const CERTIFICATION_STATUSES = ['held', 'in_progress', 'part_qualified'] as const;
const PROJECT_KINDS = ['project', 'volunteering'] as const;

/** Sent as `output_config.format`, so every depth returns the same shape. */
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
      status: { type: 'string', enum: EDUCATION_STATUSES }
    })
  },
  certifications: {
    type: 'array',
    items: object({ name: string, status: { type: 'string', enum: CERTIFICATION_STATUSES } })
  },
  projects: {
    type: 'array',
    items: object({
      kind: { type: 'string', enum: PROJECT_KINDS },
      title: string,
      description: nullableString,
      start: DATE,
      end: DATE,
      hasLink: {
        type: 'boolean',
        description: 'true when the CV shows [Link] in or right next to this entry, else false'
      }
    })
  },
  languages: { type: 'array', items: object({ language: string, level: nullableString }) }
});

export type CvReadRole = {
  title: string;
  employer: string | null;
  start: string | null;
  end: string | null;
  partTime: boolean;
  responsibilities: string[];
  achievements: string[];
};
export type CvReadCareerBreak = { start: string | null; end: string | null };
export type CvReadEducation = {
  level: string;
  title: string;
  institution: string | null;
  grade: string | null;
  endYear: string | null;
  status: (typeof EDUCATION_STATUSES)[number];
};
export type CvReadCertification = {
  name: string;
  status: (typeof CERTIFICATION_STATUSES)[number];
};
export type CvReadProject = {
  kind: (typeof PROJECT_KINDS)[number];
  title: string;
  description: string | null;
  start: string | null;
  end: string | null;
  /** The CV showed a link (`[Link]`) for it (openspec cv-score); the URL is never kept. */
  hasLink: boolean;
};
export type CvReadLanguage = { language: string; level: string | null };

export type CvReadData = {
  summary: string | null;
  roles: CvReadRole[];
  careerBreaks: CvReadCareerBreak[];
  skills: string[];
  education: CvReadEducation[];
  certifications: CvReadCertification[];
  projects: CvReadProject[];
  languages: CvReadLanguage[];
};

/**
 * What `POST /api/account/cv/read` takes (openspec saved-cvs): which saved CV, and the depth. The
 * server reads the text and employer map it saved itself; the page never sends either.
 */
/** `makeDefault`: the "Make this my default" checkbox, saved with the read when it works. */
export type CvReadRequest = {
  cvId: string;
  depth: AiDepth;
  makeDefault?: boolean;
  /** The price the page showed (openspec ai-usage-tracking): a higher one is a 409. */
  expectedCost?: number;
};

/**
 * What `POST /api/account/cv/read` returns. The result is saved with the CV it read. A paid read
 * also returns the balance after it (spend-credits); the free read leaves it out.
 */
export type CvReadResponse = {
  cvId: string;
  cv: CvReadData;
  depth: AiDepth;
  readAt: string;
  creditsBalance?: number;
};

type Check = (value: unknown) => boolean;

const isString: Check = (value) => typeof value === 'string';
const isNullableString: Check = (value) => value === null || typeof value === 'string';
const isBoolean: Check = (value) => typeof value === 'boolean';
const oneOf =
  (values: readonly string[]): Check =>
  (value) =>
    typeof value === 'string' && values.includes(value);
const arrayOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
/** Exactly these keys, each passing its check: the schema allows no extra properties. */
const shape =
  (checks: Record<string, Check>): Check =>
  (value) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }
    const keys = Object.keys(value);
    return (
      keys.length === Object.keys(checks).length &&
      keys.every((key) => Object.hasOwn(checks, key)) &&
      Object.entries(checks).every(([key, check]) => check((value as Record<string, unknown>)[key]))
    );
  };

const isCvReadData = shape({
  summary: isNullableString,
  roles: arrayOf(
    shape({
      title: isString,
      employer: isNullableString,
      start: isNullableString,
      end: isNullableString,
      partTime: isBoolean,
      responsibilities: arrayOf(isString),
      achievements: arrayOf(isString)
    })
  ),
  careerBreaks: arrayOf(shape({ start: isNullableString, end: isNullableString })),
  skills: arrayOf(isString),
  education: arrayOf(
    shape({
      level: isString,
      title: isString,
      institution: isNullableString,
      grade: isNullableString,
      endYear: isNullableString,
      status: oneOf(EDUCATION_STATUSES)
    })
  ),
  certifications: arrayOf(shape({ name: isString, status: oneOf(CERTIFICATION_STATUSES) })),
  projects: arrayOf(
    shape({
      kind: oneOf(PROJECT_KINDS),
      title: isString,
      description: isNullableString,
      start: isNullableString,
      end: isNullableString,
      hasLink: isBoolean
    })
  ),
  languages: arrayOf(shape({ language: isString, level: isNullableString }))
});

/**
 * The model's answer checked against `CV_SCHEMA`, or null when anything is missing, extra or the
 * wrong type. Structured outputs should never fail this, but nothing unchecked reaches the page.
 */
export const parseCvReadData = (value: unknown): CvReadData | null =>
  isCvReadData(value) ? (value as CvReadData) : null;

/**
 * A read already stored on a saved CV, checked like `parseCvReadData`. Reads saved before 3b have
 * no `hasLink` on their projects, so a missing one is taken as `false`; a fresh answer from the
 * model still has to carry it (openspec cv-score).
 */
export const parseStoredCvReadData = (value: unknown): CvReadData | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { projects } = value as { projects?: unknown };
  if (!Array.isArray(projects)) {
    return parseCvReadData(value);
  }
  return parseCvReadData({
    ...value,
    projects: projects.map((project: unknown) =>
      typeof project === 'object' &&
      project !== null &&
      !Array.isArray(project) &&
      !Object.hasOwn(project, 'hasLink')
        ? { ...project, hasLink: false }
        : project
    )
  });
};
