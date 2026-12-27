// The confirmed career profile (openspec cv-confirm-form): what /account/profile edits and saves as
// numbered versions in `consumer_accounts/{uid}/cv_versions`. Shared by the page, which builds and
// pre-checks it, and the server, which checks every field again before it saves anything.

import type {
  CvReadCareerBreak,
  CvReadCertification,
  CvReadData,
  CvReadEducation,
  CvReadLanguage,
  CvReadProject,
  CvReadRole
} from './cvRead';
import type {
  CvChecklistSkill,
  CvScoreAnswers,
  CvScoreResult,
  CvScoreStatus,
  CvScoreSummary
} from './cvScore';
import type { ExperienceBandResult } from './experienceBand';
import { isAnySocCode } from './consumerAccount';

/** Versions kept per account; saving another deletes the oldest. */
export const CV_VERSION_MAX_KEEP = 10;
/** Firestore allows 1 MiB a document; a profile this size is already far past any real CV. */
export const CV_VERSION_MAX_DOC_BYTES = 200 * 1024;

export const CV_PROFILE_LIST_LIMITS = {
  roles: 30,
  responsibilities: 25,
  achievements: 25,
  careerBreaks: 20,
  skills: 100,
  education: 20,
  certifications: 40,
  projects: 30,
  languages: 30
} as const;

/** Most characters each text field may hold. */
export const CV_PROFILE_TEXT_LIMITS = {
  summary: 2000,
  title: 120,
  employer: 120,
  line: 500,
  // every ESCO v1.2.1 skill label fits (the longest is 87), so a ticked checklist skill does
  skill: 100,
  educationField: 150,
  grade: 60,
  certification: 150,
  projectTitle: 150,
  description: 1000,
  language: 60,
  languageLevel: 60
} as const;

const EDUCATION_STATUSES: readonly CvReadEducation['status'][] = ['completed', 'in_progress'];
const CERTIFICATION_STATUSES: readonly CvReadCertification['status'][] = [
  'held',
  'in_progress',
  'part_qualified'
];
const PROJECT_KINDS: readonly CvReadProject['kind'][] = ['project', 'volunteering'];

/**
 * A role on the confirmed profile: the AI read's role plus its matched UK SOC unit group. The
 * server sets `matchedRole` from `uk_job_groups` and ignores whatever the page sends.
 */
export type ConfirmedRole = CvReadRole & { socCode: string | null; matchedRole: string | null };

export type ConfirmedCvProfile = Omit<CvReadData, 'roles'> & { roles: ConfirmedRole[] };

export const CV_VERSION_SOURCES = ['cv_read', 'manual'] as const;
export type CvVersionSource = (typeof CV_VERSION_SOURCES)[number];

export type CvVersion = {
  version: number;
  source: CvVersionSource;
  /** The saved CV whose AI read filled the form, if one did. */
  sourceCvId: string | null;
  sourceCvName: string | null;
  profile: ConfirmedCvProfile;
  /** Worked out by the server on save. */
  experience: ExperienceBandResult;
  /** The skills data couldn't be read, so other roles counted at the lowest factor. */
  skillsFallback: boolean;
  createdAt: string;
  /**
   * The CV score (openspec cv-score): the full breakdown on the latest scored version, only the
   * number on an older one, null while unscored (and on versions saved before 3b).
   */
  score: CvScoreResult | CvScoreSummary | null;
  /** Why the version has no score; null on versions saved before 3b that aren't the latest. */
  scoreStatus: CvScoreStatus | null;
  /** `YYYY-MM` (UTC) the monthly cap stopped this version being scored. */
  scoreCapMonth: string | null;
  /** The user's in-place answers, carried to the next version they save. */
  answers: CvScoreAnswers;
};

/** What `POST /api/account/cv/versions` takes. Any band or matched role sent with it is ignored. */
export type CvVersionSaveRequest = {
  source: CvVersionSource;
  sourceCvId: string | null;
  profile: ConfirmedCvProfile;
  /**
   * "I agree to an AI reading my career profile, without my name or employers." A manual profile
   * needs it once, before the first save (openspec cv-score).
   */
  aiConsent?: boolean;
};

/** Scoring state that comes back with every list or save (openspec cv-score). */
export type CvScoreMeta = {
  /** Scored saves this UTC month, the cap, and when the count starts again. */
  scoreUsage: { used: number; limit: number; resetsAt: string };
  /** The job's skills to tick before the latest score is shown; empty once answered. */
  checklistCandidates: CvChecklistSkill[];
  /** The latest version was scored again under new rules on this request. */
  rulesUpdated: boolean;
  /** The page should score the latest version in the background (cap reset or AI back). */
  autoScoreDue: boolean;
  /** The user has agreed to the AI reading their career profile. */
  aiConsentGiven: boolean;
};

/** What `GET /api/account/cv/versions` returns, newest first. */
export type CvVersionListResponse = { versions: CvVersion[] } & CvScoreMeta;
/**
 * What `POST /api/account/cv/versions` and the score endpoints return: the version saved or
 * scored, and the list after it.
 */
export type CvVersionSaveResponse = { version: CvVersion; versions: CvVersion[] } & CvScoreMeta;

export type SocSkillSuggestion = { label: string; importance: 'essential' | 'desirable' };
/** What `GET /api/account/skills/suggest` returns. `unavailable` means the skills data couldn't be read. */
export type SkillsSuggestResponse = {
  soc: string;
  skills: SocSkillSuggestion[];
  unavailable: boolean;
};

export const TRANSFER_FACTORS_MAX_SOCS = 30;
/** What `POST /api/account/cv/transfer-factors` takes. */
export type TransferFactorsRequest = { currentSoc: string; otherSocs: string[] };
/** Factor from each other SOC to the current one; `unavailable` means some fell back to 0.1. */
export type TransferFactorsResponse = { factors: Record<string, number>; unavailable: boolean };

// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001F\u007F-\u009F]/;
// eslint-disable-next-line no-control-regex -- the same, with line breaks allowed
const CONTROL_EXCEPT_NEWLINE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/;
const YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;

const length = (text: string): number => [...text].length;

/** Thrown inside the strict check; `normalizeConfirmedCvProfile` turns it into null. */
class Invalid extends Error {}
const fail = (): never => {
  throw new Invalid();
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : fail());

const text = (value: unknown, max: number, multiline = false): string => {
  if (typeof value !== 'string') {
    return fail();
  }
  const normalized = value.replace(/\r\n?/g, '\n');
  if ((multiline ? CONTROL_EXCEPT_NEWLINE : CONTROL).test(normalized)) {
    return fail();
  }
  const trimmed = normalized.trim();
  return length(trimmed) <= max ? trimmed : fail();
};

const required = (value: unknown, max: number): string => {
  const result = text(value, max);
  return result ? result : fail();
};

const optional = (value: unknown, max: number, multiline = false): string | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return text(value, max, multiline) || null;
};

const oneOf = <T extends string>(value: unknown, values: readonly T[]): T =>
  typeof value === 'string' && (values as readonly string[]).includes(value)
    ? (value as T)
    : fail();

/** A month index for ordering only: `YYYY` is its first month on a start, its last on an end. */
const monthOf = (value: string, edge: 'start' | 'end'): number => {
  if (value === 'present') {
    return Number.POSITIVE_INFINITY;
  }
  const full = YEAR_MONTH.exec(value);
  if (full) {
    return Number(full[1]) * 12 + Number(full[2]) - 1;
  }
  return Number(value) * 12 + (edge === 'end' ? 11 : 0);
};

const isDate = (value: string, allowPresent: boolean): boolean =>
  YEAR_MONTH.test(value) || YEAR.test(value) || (allowPresent && value === 'present');

const date = (value: unknown, allowPresent: boolean): string | null => {
  const result = optional(value, 7);
  if (result === null) {
    return null;
  }
  const lower = result.toLowerCase();
  return isDate(lower, allowPresent) ? lower : fail();
};

/** Start and end, each optional; when both are given the end can't come before the start. */
const range = (
  item: Record<string, unknown>,
  allowPresent: boolean
): { start: string | null; end: string | null } => {
  const start = date(item.start, false);
  const end = date(item.end, allowPresent);
  if (start && end && monthOf(start, 'start') > monthOf(end, 'end')) {
    fail();
  }
  return { start, end };
};

const list = <T>(value: unknown, max: number, item: (entry: unknown) => T): T[] => {
  if (!Array.isArray(value) || value.length > max) {
    return fail();
  }
  return value.map(item);
};

/** Lines of text: blanks are dropped, the rest kept in order. */
const lines = (value: unknown, max: number, maxLength: number): string[] =>
  list(value, max, (entry) => text(entry, maxLength)).filter(Boolean);

const T = CV_PROFILE_TEXT_LIMITS;
const L = CV_PROFILE_LIST_LIMITS;

const strictRole = (value: unknown): ConfirmedRole => {
  const item = record(value);
  const socCode = item.socCode ?? null;
  // either country's shape: the server checks it against the account's own country's groups
  if (socCode !== null && !isAnySocCode(socCode)) {
    fail();
  }
  if (item.partTime !== undefined && typeof item.partTime !== 'boolean') {
    fail();
  }
  return {
    title: required(item.title, T.title),
    employer: optional(item.employer, T.employer),
    ...range(item, true),
    partTime: item.partTime === true,
    responsibilities: lines(item.responsibilities ?? [], L.responsibilities, T.line),
    achievements: lines(item.achievements ?? [], L.achievements, T.line),
    socCode: socCode as string | null,
    // set by the server from uk_job_groups; never taken from the page
    matchedRole: null
  };
};

const strictBreak = (value: unknown): CvReadCareerBreak => range(record(value), false);

const strictEducation = (value: unknown): CvReadEducation => {
  const item = record(value);
  const endYear = optional(item.endYear, 4);
  if (endYear !== null && !YEAR.test(endYear)) {
    fail();
  }
  return {
    level: text(item.level ?? '', T.educationField),
    title: required(item.title, T.educationField),
    institution: optional(item.institution, T.educationField),
    grade: optional(item.grade, T.grade),
    endYear,
    status: oneOf(item.status, EDUCATION_STATUSES)
  };
};

const strictCertification = (value: unknown): CvReadCertification => {
  const item = record(value);
  return {
    name: required(item.name, T.certification),
    status: oneOf(item.status, CERTIFICATION_STATUSES)
  };
};

const strictProject = (value: unknown): CvReadProject => {
  const item = record(value);
  // missing on versions saved before 3b: no link
  if (item.hasLink !== undefined && typeof item.hasLink !== 'boolean') {
    fail();
  }
  return {
    kind: oneOf(item.kind, PROJECT_KINDS),
    title: required(item.title, T.projectTitle),
    description: optional(item.description, T.description, true),
    ...range(item, true),
    hasLink: item.hasLink === true
  };
};

const strictLanguage = (value: unknown): CvReadLanguage => {
  const item = record(value);
  return {
    language: required(item.language, T.language),
    level: optional(item.level, T.languageLevel)
  };
};

/** Skills without blanks, keeping the first spelling of each (case ignored). */
const uniqueSkills = (skills: string[]): string[] => {
  const seen = new Set<string>();
  return skills.filter((skill) => {
    const key = skill.toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
};

/**
 * A career profile checked field by field: trimmed, within every length and list limit, real dates
 * (`YYYY` or `YYYY-MM`, `"present"` allowed on a role's or project's end) with no end before its
 * start, valid SOC codes and no control characters. A role with no responsibilities or
 * achievements is kept. Career breaks may fall inside a role's dates. Null when anything fails.
 */
export const normalizeConfirmedCvProfile = (value: unknown): ConfirmedCvProfile | null => {
  try {
    const profile = record(value);
    return {
      summary: optional(profile.summary, T.summary, true),
      roles: list(profile.roles, L.roles, strictRole),
      careerBreaks: list(profile.careerBreaks ?? [], L.careerBreaks, strictBreak),
      skills: uniqueSkills(lines(profile.skills ?? [], L.skills, T.skill)),
      education: list(profile.education ?? [], L.education, strictEducation),
      certifications: list(profile.certifications ?? [], L.certifications, strictCertification),
      projects: list(profile.projects ?? [], L.projects, strictProject),
      languages: list(profile.languages ?? [], L.languages, strictLanguage)
    };
  } catch (error) {
    if (error instanceof Invalid) {
      return null;
    }
    throw error;
  }
};

const CV_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The body of `POST /api/account/cv/versions`, or null when it isn't valid. Only `source`,
 * `sourceCvId`, `profile` and `aiConsent` are read: a band or matched role sent with it is dropped.
 */
export const parseCvVersionSaveRequest = (value: unknown): CvVersionSaveRequest | null => {
  if (!isRecord(value)) {
    return null;
  }
  const source = value.source;
  if (source !== 'cv_read' && source !== 'manual') {
    return null;
  }
  const sourceCvId = value.sourceCvId ?? null;
  if (sourceCvId !== null && (typeof sourceCvId !== 'string' || !CV_ID.test(sourceCvId))) {
    return null;
  }
  // a manual profile came from no CV; a CV-read profile names the CV
  if ((source === 'manual') !== (sourceCvId === null)) {
    return null;
  }
  if (value.aiConsent !== undefined && typeof value.aiConsent !== 'boolean') {
    return null;
  }
  const profile = normalizeConfirmedCvProfile(value.profile);
  return profile ? { source, sourceCvId, profile, aiConsent: value.aiConsent === true } : null;
};

/** A version document's size as Firestore stores it, near enough: its JSON in UTF-8 bytes. */
export const cvVersionByteSize = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length;

// ---- Filling the form from an AI read: lenient, so a read always leaves the form saveable ----

/** Control characters out (line breaks too, unless kept), trimmed, cut to `max` characters. */
const fit = (value: string | null, max: number, multiline = false): string => {
  const cleaned = (value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(new RegExp((multiline ? CONTROL_EXCEPT_NEWLINE : CONTROL).source, 'g'), ' ')
    .trim();
  return [...cleaned].slice(0, max).join('').trim();
};

const fitOptional = (value: string | null, max: number, multiline = false): string | null =>
  fit(value, max, multiline) || null;

const fitDate = (value: string | null, allowPresent: boolean): string | null => {
  const lower = (value ?? '').trim().toLowerCase();
  return isDate(lower, allowPresent) ? lower : null;
};

/** Dates that can't both stand (end before start) keep the start and drop the end. */
const fitRange = (
  start: string | null,
  end: string | null,
  allowPresent: boolean
): { start: string | null; end: string | null } => {
  const first = fitDate(start, false);
  const last = fitDate(end, allowPresent);
  if (first && last && monthOf(first, 'start') > monthOf(last, 'end')) {
    return { start: first, end: null };
  }
  return { start: first, end: last };
};

const fitLines = (values: string[], max: number, maxLength: number): string[] =>
  values
    .map((value) => fit(value, maxLength))
    .filter(Boolean)
    .slice(0, max);

/**
 * The form's starting point from a saved CV's AI read: every field cleaned and cut to fit, dates the
 * form can't read left empty for the user to fill in, and items with no title dropped. Roles start
 * unmatched; the page matches each title to a SOC code.
 */
export const confirmedProfileFromCvRead = (read: CvReadData): ConfirmedCvProfile => ({
  summary: fitOptional(read.summary, T.summary, true),
  roles: read.roles
    .map((role) => ({
      title: fit(role.title, T.title),
      employer: fitOptional(role.employer, T.employer),
      ...fitRange(role.start, role.end, true),
      partTime: role.partTime === true,
      responsibilities: fitLines(role.responsibilities, L.responsibilities, T.line),
      achievements: fitLines(role.achievements, L.achievements, T.line),
      socCode: null,
      matchedRole: null
    }))
    .filter((role) => role.title)
    .slice(0, L.roles),
  careerBreaks: read.careerBreaks
    .map((entry) => fitRange(entry.start, entry.end, false))
    .slice(0, L.careerBreaks),
  skills: uniqueSkills(fitLines(read.skills, Number.POSITIVE_INFINITY, T.skill)).slice(0, L.skills),
  education: read.education
    .map((entry) => ({
      level: fit(entry.level, T.educationField),
      title: fit(entry.title, T.educationField),
      institution: fitOptional(entry.institution, T.educationField),
      grade: fitOptional(entry.grade, T.grade),
      endYear: YEAR.test((entry.endYear ?? '').trim()) ? (entry.endYear ?? '').trim() : null,
      status: EDUCATION_STATUSES.includes(entry.status) ? entry.status : 'completed'
    }))
    .filter((entry) => entry.title)
    .slice(0, L.education),
  certifications: read.certifications
    .map((entry) => ({
      name: fit(entry.name, T.certification),
      status: CERTIFICATION_STATUSES.includes(entry.status) ? entry.status : 'held'
    }))
    .filter((entry) => entry.name)
    .slice(0, L.certifications),
  projects: read.projects
    .map((entry) => ({
      kind: PROJECT_KINDS.includes(entry.kind) ? entry.kind : 'project',
      title: fit(entry.title, T.projectTitle),
      description: fitOptional(entry.description, T.description, true),
      ...fitRange(entry.start, entry.end, true),
      hasLink: entry.hasLink === true
    }))
    .filter((entry) => entry.title)
    .slice(0, L.projects),
  languages: read.languages
    .map((entry) => ({
      language: fit(entry.language, T.language),
      level: fitOptional(entry.level, T.languageLevel)
    }))
    .filter((entry) => entry.language)
    .slice(0, L.languages)
});

/** An empty profile, where manual entry starts. */
export const emptyConfirmedProfile = (): ConfirmedCvProfile => ({
  summary: null,
  roles: [],
  careerBreaks: [],
  skills: [],
  education: [],
  certifications: [],
  projects: [],
  languages: []
});
