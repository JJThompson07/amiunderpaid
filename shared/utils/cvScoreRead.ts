// The CV score's scoring read (openspec cv-score, design §3): what the AI is asked to say about a
// confirmed career profile before our rules score it, the JSON schema it answers in, and a strict
// check of the answer against the profile it was sent. The AI only reads; `cvScore.ts` scores.

type Schema = Record<string, unknown>;

const string = { type: 'string' } as const;
const boolean = { type: 'boolean' } as const;
const integer = { type: 'integer' } as const;

/** Structured outputs need every property required and `additionalProperties: false`. */
const object = (properties: Record<string, unknown>): Schema => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false
});

export const CV_FLAG_LOCATIONS = [
  'summary',
  'role_title',
  'role_responsibility',
  'role_achievement',
  'project_title',
  'project_description'
] as const;
export type CvFlagLocation = (typeof CV_FLAG_LOCATIONS)[number];

const OUTCOME_SOURCES = ['responsibility', 'achievement'] as const;
const FLAG_KINDS = ['spelling', 'grammar'] as const;

/** Sent as `output_config.format` on the scoring read. */
export const CV_SCORING_READ_SCHEMA: Schema = object({
  skills: {
    type: 'array',
    items: object({
      userSkill: string,
      matchedSkillId: { type: ['string', 'null'] },
      relatedToJob: boolean,
      shownInExperience: boolean
    })
  },
  unquantifiedOutcomes: {
    type: 'array',
    items: object({
      roleIndex: integer,
      source: { type: 'string', enum: OUTCOME_SOURCES },
      lineIndex: integer
    })
  },
  spellingGrammarFlags: {
    type: 'array',
    items: object({
      location: { type: 'string', enum: CV_FLAG_LOCATIONS },
      itemIndex: integer,
      lineIndex: { type: ['integer', 'null'] },
      flaggedText: string,
      suggestion: string,
      kind: { type: 'string', enum: FLAG_KINDS }
    })
  }
});

export type CvScoringSkill = {
  /** The skill as the profile spells it. */
  userSkill: string;
  /** The job's ESCO skill it means, or null. */
  matchedSkillId: string | null;
  relatedToJob: boolean;
  shownInExperience: boolean;
};
export type CvUnquantifiedOutcome = {
  roleIndex: number;
  source: (typeof OUTCOME_SOURCES)[number];
  lineIndex: number;
};
export type CvSpellingGrammarFlag = {
  location: CvFlagLocation;
  itemIndex: number;
  lineIndex: number | null;
  flaggedText: string;
  suggestion: string;
  kind: (typeof FLAG_KINDS)[number];
};
export type CvScoringReadData = {
  skills: CvScoringSkill[];
  unquantifiedOutcomes: CvUnquantifiedOutcome[];
  spellingGrammarFlags: CvSpellingGrammarFlag[];
};

/** What the answer is checked against: the profile and job skills that were sent. */
export type CvScoringReadContext = {
  summary: string | null;
  roles: readonly { title: string; responsibilities: string[]; achievements: string[] }[];
  projects: readonly { title: string; description: string | null }[];
  skills: readonly string[];
  /** Every job skill id sent; a match to anything else is refused. */
  jobSkillIds: ReadonlySet<string>;
};

/** Most characters kept from a flag's text or suggestion. */
export const CV_FLAG_TEXT_MAX = 120;

/** A skill or word as compared: trimmed, lower case, single spaces. */
export const normalizeScoreText = (value: string): string =>
  value.trim().toLowerCase().replace(/\s+/g, ' ');

class Invalid extends Error {}
const fail = (): never => {
  throw new Invalid();
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Exactly these keys: the schema allows no others. */
const exact = (value: unknown, keys: readonly string[]): Record<string, unknown> => {
  if (!isRecord(value)) {
    return fail();
  }
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
    ? value
    : fail();
};

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : fail());
const str = (value: unknown): string => (typeof value === 'string' ? value : fail());
const bool = (value: unknown): boolean => (typeof value === 'boolean' ? value : fail());
const index = (value: unknown, size: number): number =>
  Number.isInteger(value) && (value as number) >= 0 && (value as number) < size
    ? (value as number)
    : fail();
const oneOf = <T extends string>(value: unknown, values: readonly T[]): T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : fail();

/**
 * One entry per profile skill, in the profile's order and spelling. Every skill must be answered
 * for, and a match must be one of the job skills sent; an answer for a skill we didn't send is
 * ignored.
 */
const checkSkills = (value: unknown, context: CvScoringReadContext): CvScoringSkill[] => {
  const answered = new Map<string, Omit<CvScoringSkill, 'userSkill'>>();
  for (const entry of list(value)) {
    const item = exact(entry, ['userSkill', 'matchedSkillId', 'relatedToJob', 'shownInExperience']);
    const matched = item.matchedSkillId === null ? null : str(item.matchedSkillId);
    if (matched !== null && !context.jobSkillIds.has(matched)) {
      fail();
    }
    const key = normalizeScoreText(str(item.userSkill));
    if (!answered.has(key)) {
      answered.set(key, {
        matchedSkillId: matched,
        relatedToJob: bool(item.relatedToJob) || matched !== null,
        shownInExperience: bool(item.shownInExperience)
      });
    }
  }
  return context.skills.map((skill) => {
    const found = answered.get(normalizeScoreText(skill));
    return found ? { userSkill: skill, ...found } : fail();
  });
};

const checkOutcomes = (value: unknown, context: CvScoringReadContext): CvUnquantifiedOutcome[] => {
  const seen = new Set<string>();
  return list(value).flatMap((entry) => {
    const item = exact(entry, ['roleIndex', 'source', 'lineIndex']);
    const roleIndex = index(item.roleIndex, context.roles.length);
    const source = oneOf(item.source, OUTCOME_SOURCES);
    const role = context.roles[roleIndex]!;
    const lines = source === 'achievement' ? role.achievements : role.responsibilities;
    const lineIndex = index(item.lineIndex, lines.length);
    const key = `${roleIndex}:${source}:${lineIndex}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [{ roleIndex, source, lineIndex }];
  });
};

/** The text a flag points at, after its indexes are checked; fails on an index out of range. */
const flaggedLine = (
  location: CvFlagLocation,
  itemIndex: unknown,
  lineIndex: unknown,
  context: CvScoringReadContext
): { itemIndex: number; lineIndex: number | null; text: string } => {
  const noLine = (): null => (lineIndex === null ? null : fail());
  switch (location) {
    case 'summary':
      return {
        itemIndex: index(itemIndex, 1),
        lineIndex: noLine(),
        text: context.summary ?? fail()
      };
    case 'role_title': {
      const item = index(itemIndex, context.roles.length);
      return { itemIndex: item, lineIndex: noLine(), text: context.roles[item]!.title };
    }
    case 'role_responsibility':
    case 'role_achievement': {
      const item = index(itemIndex, context.roles.length);
      const role = context.roles[item]!;
      const lines = location === 'role_achievement' ? role.achievements : role.responsibilities;
      const line = index(lineIndex, lines.length);
      return { itemIndex: item, lineIndex: line, text: lines[line]! };
    }
    case 'project_title': {
      const item = index(itemIndex, context.projects.length);
      return { itemIndex: item, lineIndex: noLine(), text: context.projects[item]!.title };
    }
    case 'project_description': {
      const item = index(itemIndex, context.projects.length);
      return {
        itemIndex: item,
        lineIndex: noLine(),
        text: context.projects[item]!.description ?? fail()
      };
    }
  }
};

/**
 * Flags with valid indexes. A flag whose text isn't in the line it points at, or whose fix is the
 * same text, is dropped rather than failing the read: it could only cost the user a point.
 */
const checkFlags = (value: unknown, context: CvScoringReadContext): CvSpellingGrammarFlag[] =>
  list(value).flatMap((entry) => {
    const item = exact(entry, [
      'location',
      'itemIndex',
      'lineIndex',
      'flaggedText',
      'suggestion',
      'kind'
    ]);
    const location = oneOf(item.location, CV_FLAG_LOCATIONS);
    const target = flaggedLine(location, item.itemIndex, item.lineIndex, context);
    const flaggedText = str(item.flaggedText).trim();
    const suggestion = str(item.suggestion).trim();
    const kind = oneOf(item.kind, FLAG_KINDS);
    if (
      !flaggedText ||
      [...flaggedText].length > CV_FLAG_TEXT_MAX ||
      [...suggestion].length > CV_FLAG_TEXT_MAX ||
      !target.text.toLowerCase().includes(flaggedText.toLowerCase()) ||
      normalizeScoreText(flaggedText) === normalizeScoreText(suggestion)
    ) {
      return [];
    }
    return [
      {
        location,
        itemIndex: target.itemIndex,
        lineIndex: target.lineIndex,
        flaggedText,
        suggestion,
        kind
      }
    ];
  });

/**
 * The scoring read's answer checked against `CV_SCORING_READ_SCHEMA` and the profile it was sent:
 * every index in range, every match one of the job skills sent, every profile skill answered for.
 * Null when anything fails, so no partial answer is ever scored.
 */
export const parseCvScoringReadData = (
  value: unknown,
  context: CvScoringReadContext
): CvScoringReadData | null => {
  try {
    const data = exact(value, ['skills', 'unquantifiedOutcomes', 'spellingGrammarFlags']);
    return {
      skills: checkSkills(data.skills, context),
      unquantifiedOutcomes: checkOutcomes(data.unquantifiedOutcomes, context),
      spellingGrammarFlags: checkFlags(data.spellingGrammarFlags, context)
    };
  } catch (error) {
    if (error instanceof Invalid) {
      return null;
    }
    throw error;
  }
};
