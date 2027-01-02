// The /account/profile form's working copy of a career profile (openspec cv-confirm-form): every
// text field a plain string the inputs can bind to, each list entry with a stable key, and the
// pill sections as pills. Converted back to a ConfirmedCvProfile on save; the server checks it all
// again. Also decides when to offer loading a newer CV read over a saved profile.
import {
  type ConfirmedCvProfile,
  confirmedProfileFromCvRead,
  type CvVersion
} from '~~/shared/utils/cvConfirm';
import type { CvReadData, CvReadEducation, CvReadProject } from '~~/shared/utils/cvRead';
import type { JobDictionaryResult, RoleGroupOption } from '~/composables/useJobDictionary';
import type { PillItem } from '~/components/AmI/Input/PillBuilder.vue';
import type { ExperienceBandRoleInput } from '~~/shared/utils/experienceBand';
import type { SavedCv } from '~~/shared/utils/cvUpload';

export type FormRole = {
  key: number;
  title: string;
  employer: string;
  start: string;
  end: string;
  partTime: boolean;
  responsibilities: string[];
  achievements: string[];
  socCode: string | null;
  matchedRole: string | null;
  /** The title the role group was matched or kept for: the form asks again once the title moves
   * away from it. Kept on the page only, never saved. */
  matchedTitle: string | null;
};
export type FormBreak = { key: number; start: string; end: string };
export type FormEducation = {
  key: number;
  level: string;
  title: string;
  institution: string;
  grade: string;
  endYear: string;
  status: CvReadEducation['status'];
};
export type FormProject = {
  key: number;
  kind: CvReadProject['kind'];
  title: string;
  description: string;
  start: string;
  end: string;
  /** The CV shows a link for it (openspec cv-score): the AI can't see links, so the user says. */
  hasLink: boolean;
};

export type FormProfile = {
  summary: string;
  roles: FormRole[];
  careerBreaks: FormBreak[];
  skills: PillItem[];
  education: FormEducation[];
  certifications: PillItem[];
  projects: FormProject[];
  languages: PillItem[];
};

let nextKey = 0;
/** A key no other entry on the page has, so Vue never mixes two entries up. */
export const newKey = (): number => (nextKey += 1);

const text = (value: string | null): string => value ?? '';
const orNull = (value: string): string | null => value.trim() || null;
const lines = (values: string[]): string[] => values.map((line) => line.trim()).filter(Boolean);

export const blankRole = (): FormRole => ({
  key: newKey(),
  title: '',
  employer: '',
  start: '',
  end: '',
  partTime: false,
  responsibilities: [],
  achievements: [],
  socCode: null,
  matchedRole: null,
  matchedTitle: null
});

export const blankBreak = (): FormBreak => ({ key: newKey(), start: '', end: '' });

export const blankEducation = (): FormEducation => ({
  key: newKey(),
  level: '',
  title: '',
  institution: '',
  grade: '',
  endYear: '',
  status: 'completed'
});

export const blankProject = (): FormProject => ({
  key: newKey(),
  kind: 'project',
  title: '',
  description: '',
  start: '',
  end: '',
  hasLink: false
});

export const formFromProfile = (profile: ConfirmedCvProfile): FormProfile => ({
  summary: text(profile.summary),
  roles: profile.roles.map((role) => ({
    key: newKey(),
    title: role.title,
    employer: text(role.employer),
    start: text(role.start),
    end: text(role.end),
    partTime: role.partTime,
    responsibilities: [...role.responsibilities],
    achievements: [...role.achievements],
    socCode: role.socCode,
    matchedRole: role.matchedRole,
    matchedTitle: role.socCode ? role.title : null
  })),
  careerBreaks: profile.careerBreaks.map((entry) => ({
    key: newKey(),
    start: text(entry.start),
    end: text(entry.end)
  })),
  skills: profile.skills.map((label) => ({ label, secondary: null })),
  education: profile.education.map((entry) => ({
    key: newKey(),
    level: entry.level,
    title: entry.title,
    institution: text(entry.institution),
    grade: text(entry.grade),
    endYear: text(entry.endYear),
    status: entry.status
  })),
  certifications: profile.certifications.map((entry) => ({
    label: entry.name,
    secondary: entry.status
  })),
  projects: profile.projects.map((entry) => ({
    key: newKey(),
    kind: entry.kind,
    title: entry.title,
    description: text(entry.description),
    start: text(entry.start),
    end: text(entry.end),
    hasLink: entry.hasLink
  })),
  languages: profile.languages.map((entry) => ({ label: entry.language, secondary: entry.level }))
});

const CERTIFICATION_STATUSES = ['held', 'in_progress', 'part_qualified'] as const;
type CertificationStatus = (typeof CERTIFICATION_STATUSES)[number];
const certificationStatus = (value: string | null): CertificationStatus =>
  (CERTIFICATION_STATUSES as readonly (string | null)[]).includes(value)
    ? (value as CertificationStatus)
    : 'held';

/**
 * What the form sends: trimmed, empty optionals as null, blank lines dropped. A date is sent in
 * lower case, so "Present" reads as "present". Entries left completely blank are dropped too.
 */
export const profileFromForm = (form: FormProfile): ConfirmedCvProfile => ({
  summary: orNull(form.summary),
  roles: form.roles
    .filter((role) => role.title.trim() || role.start.trim() || role.end.trim())
    .map((role) => ({
      title: role.title.trim(),
      employer: orNull(role.employer),
      start: orNull(role.start.toLowerCase()),
      end: orNull(role.end.toLowerCase()),
      partTime: role.partTime,
      responsibilities: lines(role.responsibilities),
      achievements: lines(role.achievements),
      socCode: role.socCode,
      matchedRole: role.matchedRole
    })),
  careerBreaks: form.careerBreaks
    .filter((entry) => entry.start.trim() || entry.end.trim())
    .map((entry) => ({ start: orNull(entry.start), end: orNull(entry.end) })),
  skills: form.skills.map((item) => item.label),
  education: form.education
    .filter((entry) => entry.title.trim() || entry.level.trim() || entry.institution.trim())
    .map((entry) => ({
      level: entry.level.trim(),
      title: entry.title.trim(),
      institution: orNull(entry.institution),
      grade: orNull(entry.grade),
      endYear: orNull(entry.endYear),
      status: entry.status
    })),
  certifications: form.certifications.map((item) => ({
    name: item.label,
    status: certificationStatus(item.secondary)
  })),
  projects: form.projects
    .filter((entry) => entry.title.trim() || entry.description.trim())
    .map((entry) => ({
      kind: entry.kind,
      title: entry.title.trim(),
      description: orNull(entry.description),
      start: orNull(entry.start.toLowerCase()),
      end: orNull(entry.end.toLowerCase()),
      hasLink: entry.hasLink
    })),
  languages: form.languages.map((item) => ({
    language: item.label,
    level: item.secondary?.trim() || null
  }))
});

const titleKey = (title: string): string => title.trim().toLowerCase();

/** Whether a matched role's title has moved away from the one its group was matched for. */
export const matchNeedsConfirm = (role: FormRole): boolean =>
  role.socCode !== null &&
  role.matchedTitle !== null &&
  titleKey(role.title) !== titleKey(role.matchedTitle);

/** The roles as the band calculation reads them. */
export const bandRoles = (form: FormProfile): ExperienceBandRoleInput[] =>
  form.roles.map((role) => ({
    start: orNull(role.start),
    end: orNull(role.end),
    partTime: role.partTime,
    socCode: role.socCode
  }));

/** A role with a title and a start but nothing about what the user did ("Keep empty roles"). */
export const isEmptyRole = (role: FormRole): boolean =>
  Boolean(role.title.trim() && role.start.trim()) &&
  !role.responsibilities.some((line) => line.trim()) &&
  !role.achievements.some((line) => line.trim());

/**
 * Whether to offer loading a saved CV's AI read over the saved profile: it has a read, and the
 * profile didn't come from that read (another CV, or the read is newer than the profile). A
 * profile typed in by hand was chosen over the reads it could have loaded, so there only a read
 * newer than the profile is offered, unless the user asked for this CV (`?cv=`).
 */
export const offersCvLoad = (latest: CvVersion, cv: SavedCv | null, asked = false): boolean => {
  if (!cv?.read) {
    return false;
  }
  const newer = cv.read.readAt > latest.createdAt;
  if (latest.source === 'manual' && !asked) {
    return newer;
  }
  return latest.sourceCvId !== cv.id || newer;
};

/**
 * An AI read with the user's display name in place of `[Candidate]` (the AI never sees either
 * name), the way the read result shows it. Run it on the read before confirmedProfileFromCvRead,
 * so a name longer than the placeholder is still cut to each field's limit.
 */
export const withDisplayName = <T>(value: T, displayName: string): T => {
  if (!displayName) {
    return value;
  }
  // JSON-escaped so a quote or backslash in the name can't break the document
  const escaped = JSON.stringify(displayName).slice(1, -1);
  return JSON.parse(JSON.stringify(value).replaceAll('[Candidate]', () => escaped)) as T;
};

/** A CV's AI read as a career profile, with the user's display name in place of `[Candidate]`. */
export const profileFromCvRead = (read: CvReadData, displayName: string): ConfirmedCvProfile =>
  confirmedProfileFromCvRead(withDisplayName(read, displayName));

/**
 * The job group a title lookup settles on by itself: an exact match, or the only option of an
 * ambiguous one. Anything else is left for the user to choose.
 */
export const matchedRoleOption = (result: JobDictionaryResult): RoleGroupOption | null => {
  if (result.type === 'exact') {
    return { id_code: result.id, group_name: result.group_name };
  }
  if (result.type === 'ambiguous' && result.options.length === 1) {
    return result.options[0]!;
  }
  return null;
};
