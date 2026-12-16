// cspell:ignore commis licen Northwind Oakview ober orary ruary uary
/**
 * Employer names for Step 1's "Remove them for me" (openspec cv-upload, design Layer 5). Rules
 * read role lines in the experience sections and pick out the employer; they can miss roles told
 * in prose or summarised on one line (test pack CVs 9, 16, 17), and the page says so. Pure.
 */
import { CV_PAGE_BREAK } from '../../../shared/utils/cvUpload';
import type { EmployerMap, EmployerMode } from '../../../shared/utils/cvUpload';

const EXPERIENCE_HEADING =
  /\b(?:experience|employment|career|work|history|journey|roles?|service|positions?|volunteering)\b/i;
const OTHER_HEADING =
  /\b(?:education|qualifications?|training|skills?|study|learning|certifications?|profile|about|projects?|good at|tools|resettlement|licen[cs]es?|interests|hobbies|references|summary|achievements|languages)\b/i;
const MAX_HEADING_WORDS = 5;
const BULLET = /^[-*•·–]/;

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DATE_TOKEN = new RegExp(
  String.raw`\b${MONTH}\b|\b(?:spring|summer|autumn|winter)\b|\b(?:19|20)\d{2}\b|'\d{2}\b|\b\d{1,2}/\d{4}\b|\b(?:present|now|to date|date|onwards|current|since|to|from|until)\b`,
  'gi'
);
const HAS_YEAR = /\b(?:19|20)\d{2}\b|'\d{2}\b|\b(?:present|now|to date|onwards)\b/i;

const ROLE_WORDS = new Set(
  (
    'assistant manager engineer developer analyst advisor adviser teacher nurse chef intern director ' +
    'controller leader lead electrician labourer designer coordinator officer administrator ' +
    'supervisor operative ambassador driver consultant executive specialist technician volunteer ' +
    'rate hand commis sous head senior junior apprentice freelance associate accountant clerk ' +
    'representative agent architect partner owner founder trainee graduate porter cleaner carer ' +
    'worker receptionist secretary scientist researcher lecturer tutor surveyor planner buyer ' +
    'merchandiser editor writer producer strategist stylist therapist pharmacist paramedic ' +
    'midwife doctor solicitor paralegal barista waiter bartender cashier picker packer stacker ' +
    'operator mechanic fitter plumber joiner carpenter bricklayer'
  ).split(' ')
);
const EMPLOYER_WORDS = new Set(
  (
    'ltd limited plc llp inc group trust council bank studio studios agency kitchen home hospital ' +
    'school college university co homewares digital electrical builders energy insurance telecom ' +
    'logistics ports navy army raf bistro grill hotel nursery centre center fulfilment haulage foods ' +
    'manufacturing construction homes retail services solutions partners consulting media health ' +
    'care pharmacy restaurant cafe café bar pub shop store stores supermarket academy institute ' +
    'authority nhs police charity foundation society association company corporation industries ' +
    'systems technologies labs'
  ).split(' ')
);
const NOT_EMPLOYER =
  /^(?:self[- ]employed|freelance|career break|contract|various|temp(?:orary)?|part[- ]time|full[- ]time)$/i;

const SEPARATOR = /\s+[-–—|•·]\s+|\s{3,}|,\s+|:\s+|\s+\/\/\s+/;

const words = (segment: string): string[] => segment.toLowerCase().match(/[a-z&']+/g) ?? [];
const isRole = (segment: string): boolean => words(segment).some((word) => ROLE_WORDS.has(word));
const isEmployerLike = (segment: string): boolean =>
  words(segment).some((word) => EMPLOYER_WORDS.has(word)) || /&\s*co\b/i.test(segment);
const isDate = (segment: string): boolean =>
  segment.replace(DATE_TOKEN, '').replace(/[^a-z]/gi, '').length <= 2;
const clean = (segment: string): string =>
  segment
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
const MAX_NAME_WORDS = 6;
/** Looks like an organisation's name: capitalised, short, no year, no sentence punctuation. */
const isName = (segment: string): boolean =>
  /^[A-Z0-9]/.test(segment) &&
  !NOT_EMPLOYER.test(segment) &&
  !isDate(segment) &&
  !/\b(?:19|20)\d{2}\b|[;%!?()]|\.\s/.test(segment) &&
  segment.split(/\s+/).length <= MAX_NAME_WORDS;

const segmentsOf = (line: string): string[] =>
  line
    // take the spaces round a bracket too, or `Acme (UK) Ltd` leaves a three-space gap that splits
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .split(SEPARATOR)
    .map(clean)
    .filter((segment) => segment !== '' && !isDate(segment));

/** `Role at Employer and Other Employer`: the names after ` at `. */
const employersAfterAt = (line: string): string[] => {
  const match = /\bat\s+(.+)$/.exec(line);
  const before = line.slice(0, match?.index ?? 0);
  if (!match || !(isRole(before) || /\b(?:roles?|positions?|worked)\b/i.test(before))) {
    return [];
  }
  const tail = clean(match[1]!.split(/,\s+|\s+[-–—|]\s+/)[0]!);
  return tail
    .split(/\s+and\s+/)
    .map((part) => part.trim())
    .filter(isName);
};

/** The employer on a one-line role (`Role, Employer, Date`, `Employer - Role (Date)`), or null. */
const employerOnRoleLine = (line: string): string | null => {
  const [first, second] = segmentsOf(line);
  if (!first || !second) {
    return null;
  }
  const employerFirst = isEmployerLike(first) && !isRole(first) && isName(first);
  // `Oakview Care Home - Senior Care Assistant` (CV 4)
  if (employerFirst && isRole(second)) {
    return first;
  }
  // `Marketing Intern, Northwind Digital` (most CVs)
  if (isRole(first) && isName(second) && (!isRole(second) || isEmployerLike(second))) {
    return second;
  }
  // `Royal Navy, Logistics Supply Chain Branch` (CV 19)
  return employerFirst ? first : null;
};

/** A role on its own line, with the employer and dates on the lines below (CVs 8 and 11). */
const isRoleHeading = (line: string): boolean => isRole(line) && !HAS_YEAR.test(line);

type Section = 'experience' | 'other' | 'none';

/**
 * A section heading, or null. A bullet, a sentence or a job title is never one, so a role like
 * `Project Manager` or a bullet like `- Staff training` can't end the Experience section early.
 */
const headingOf = (line: string): Section | null => {
  const text = line.trim();
  if (
    !text ||
    BULLET.test(text) ||
    /[.;:!?]$/.test(text) ||
    /\d/.test(text) ||
    /[,|•]/.test(text) ||
    text.split(/\s+/).length > MAX_HEADING_WORDS ||
    isRole(text)
  ) {
    return null;
  }
  if (EXPERIENCE_HEADING.test(text)) {
    return 'experience';
  }
  return OTHER_HEADING.test(text) ? 'other' : null;
};

const normalise = (name: string): string => name.toLowerCase().replace(/\s+/g, ' ');

export type EmployerDetection = {
  /** Employer names in first-seen order, one per employer however often it appears. */
  employers: string[];
  /** Role lines straight after a page break that name no employer: they carry the last one. */
  carried: { line: number; employer: string }[];
};

/**
 * Find employer names in the experience sections (the whole CV when it has no section headings).
 * Promotions at one employer give one name, and a role heading straight after a page break with
 * no employer of its own carries the employer from before the break.
 */
export const detectEmployers = (text: string): EmployerDetection => {
  const lines = text.split('\n');
  const hasHeadings = lines.some((line) => headingOf(line) === 'experience');
  let section: Section = hasHeadings ? 'none' : 'experience';
  const found = new Map<string, string>();
  const carried: EmployerDetection['carried'] = [];
  let lastEmployer: string | null = null;
  let afterPageBreak = false;
  let previous = '';

  const record = (name: string): void => {
    const key = normalise(name);
    if (!found.has(key)) {
      found.set(key, name);
    }
    lastEmployer = name;
  };

  lines.forEach((raw, index) => {
    // the marker is whitespace to trim(), so look for it first
    if (raw.includes(CV_PAGE_BREAK)) {
      afterPageBreak = true;
      return;
    }
    const line = raw.trim();
    if (!line) {
      return;
    }
    const heading = headingOf(line);
    // only the first line of a page in the same section carries: a heading or a line from another
    // section ends it, since a wrong employer is worse than none
    if (heading) {
      section = heading;
      afterPageBreak = false;
      previous = line;
      return;
    }
    if (section !== 'experience') {
      afterPageBreak = false;
      previous = line;
      return;
    }
    const next =
      lines
        .slice(index + 1)
        .find((candidate) => candidate.trim() !== '')
        ?.trim() ?? '';
    const datedHere = HAS_YEAR.test(line);
    const nextIsDateOnly = next !== '' && segmentsOf(next).length === 0 && HAS_YEAR.test(next);
    // whether this line named an employer, even one already found (a promotion at the same place);
    // only a dated role line counts, never a bullet like `- Mentored junior staff at Regional Hub`
    const namedAt =
      !BULLET.test(line) && (datedHere || nextIsDateOnly) ? employersAfterAt(line) : [];
    namedAt.forEach(record);
    const segments = segmentsOf(line);
    if (namedAt.length === 0 && (datedHere || nextIsDateOnly)) {
      const onLine = employerOnRoleLine(line);
      if (onLine) {
        record(onLine);
      } else if (
        segments.length === 1 &&
        !isRole(segments[0]!) &&
        isRoleHeading(previous) &&
        isName(segments[0]!)
      ) {
        // `Role` then `Employer • Date` (CV 8)
        record(segments[0]!);
      } else if (afterPageBreak && lastEmployer && isRole(line)) {
        carried.push({ line: index, employer: lastEmployer });
      }
    } else if (
      namedAt.length === 0 &&
      segments.length === 1 &&
      !isRole(segments[0]!) &&
      isRoleHeading(previous) &&
      HAS_YEAR.test(next) &&
      isName(segments[0]!)
    ) {
      // `Role` / `Employer` / `Date` on three lines (CV 11), brackets removed like the branch above
      record(segments[0]!);
    }
    afterPageBreak = false;
    previous = line;
  });
  return { employers: [...found.values()], carried };
};

const BETWEEN_WORDS = String.raw`(?:\s*\([^)\n]*\)\s*|\s+)`;
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const withoutPageBreaks = (text: string): string =>
  text.replace(new RegExp(`\\n?${CV_PAGE_BREAK}\\n?`, 'g'), '\n\n').replace(/\n{3,}/g, '\n\n');

/**
 * Apply the user's employer choice to text that already has contact details and the name
 * removed. `keep` leaves employers as written; `remove_myself` takes the user's own edit;
 * `remove_for_me` swaps each detected employer for `Employer N` (longest names first, whole
 * words, any case) and writes the carried employer onto a role line after a page break. Page
 * breaks become blank lines either way.
 */
export const applyEmployerChoice = (
  text: string,
  mode: EmployerMode,
  { editedText }: { editedText?: string } = {}
): { anonymisedText: string; employerMap: EmployerMap } => {
  if (mode === 'remove_myself') {
    return { anonymisedText: withoutPageBreaks(editedText ?? text), employerMap: {} };
  }
  if (mode === 'keep') {
    return { anonymisedText: withoutPageBreaks(text), employerMap: {} };
  }
  const { employers, carried } = detectEmployers(text);
  const placeholderOf = new Map(
    employers.map((name, index) => [normalise(name), `Employer ${index + 1}`])
  );
  const lines = text.split('\n');
  for (const { line, employer } of carried) {
    lines[line] = `${lines[line]} — ${employer}`;
  }
  let anonymised = lines.join('\n');
  for (const name of [...employers].sort((a, b) => b.length - a.length)) {
    // between words, a bracketed part may sit in the text but not in the name: `Acme (UK) Ltd`
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegExp(name).replace(/\s+/g, BETWEEN_WORDS)}(?![\\p{L}\\p{N}])`,
      'giu'
    );
    anonymised = anonymised.replace(pattern, placeholderOf.get(normalise(name))!);
  }
  const employerMap = Object.fromEntries(
    employers.map((name) => [placeholderOf.get(normalise(name))!, name])
  );
  return { anonymisedText: withoutPageBreaks(anonymised), employerMap };
};
