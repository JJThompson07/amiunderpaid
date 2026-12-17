/**
 * Scores model output against the answer keys. Every check becomes a `FieldResult`; the pass marks
 * are the share of fields that pass (95% for CV reading, 90% for requirement verdicts).
 */
import type { AdvertKey, CvKey, PairingKey, RoleKey } from './answerKeys';
import type {
  AdvertExtraction,
  CvExtraction,
  CvRole,
  FieldResult,
  JobLevel,
  MatchExtraction
} from './types';

const matches = (pattern: string, text: string | null | undefined): boolean =>
  new RegExp(pattern, 'i').test(text ?? '');

const show = (value: unknown): string =>
  value === null || value === undefined ? '—' : String(value);

type YearMonth = { year: number; month: number | null } | 'present';

export const parseDate = (value: string | null): YearMonth | null => {
  if (!value) {
    return null;
  }
  if (/^present$/i.test(value.trim())) {
    return 'present';
  }
  const match = /^(\d{4})(?:-(\d{2}))?$/.exec(value.trim());
  return match ? { year: Number(match[1]), month: match[2] ? Number(match[2]) : null } : null;
};

/**
 * A key date of `YYYY` accepts any month of that year; `YYYY-MM` needs the month, within the
 * key's tolerance; `present` needs `present`.
 */
export const dateMatches = (key: string, got: string | null, tolerance = 0): boolean => {
  const want = parseDate(key);
  const have = parseDate(got);
  if (want === 'present' || have === 'present' || !want || !have) {
    return want === have;
  }
  if (want.month === null) {
    return want.year === have.year;
  }
  if (have.month === null) {
    return false;
  }
  return Math.abs(want.year * 12 + want.month - (have.year * 12 + have.month)) <= tolerance;
};

const roleFields = (key: RoleKey, role: CvRole | undefined): FieldResult[] => {
  const id = `role "${key.title}"`;
  const fields: FieldResult[] = [
    { id: `${id}: found`, pass: !!role, expected: key.title, got: show(role?.title) },
    {
      id: `${id}: employer`,
      pass: !!role && matches(key.employer, role.employer ?? ''),
      expected: key.employer,
      got: show(role?.employer)
    },
    {
      id: `${id}: start`,
      pass: !!role && dateMatches(key.start, role.start, key.tolerance),
      expected: key.start,
      got: show(role?.start)
    },
    {
      id: `${id}: end`,
      pass: !!role && dateMatches(key.end, role.end, key.tolerance),
      expected: key.end,
      got: show(role?.end)
    }
  ];
  if (key.partTime !== undefined) {
    fields.push({
      id: `${id}: part-time`,
      pass: !!role && role.partTime === key.partTime,
      expected: String(key.partTime),
      got: show(role?.partTime)
    });
  }
  return fields.map((field) => (key.trap ? { ...field, trap: key.trap } : field));
};

/** How many of a role's checks pass, used to pair each key role with its best model role. */
const fit = (key: RoleKey, role: CvRole): number =>
  roleFields(key, role).filter((field) => field.pass).length;

export const scoreCv = (key: CvKey, out: CvExtraction): FieldResult[] => {
  const fields: FieldResult[] = [];
  const unused = new Set(out.roles);
  for (const roleKey of key.roles) {
    const best = [...unused]
      .filter((role) => matches(roleKey.title, role.title))
      .sort((a, b) => fit(roleKey, b) - fit(roleKey, a))[0];
    if (best) {
      unused.delete(best);
    }
    fields.push(...roleFields(roleKey, best));
  }
  for (const extra of unused) {
    if (!key.allowExtraRoles?.some((pattern) => matches(pattern, extra.title))) {
      fields.push({
        id: `extra role "${extra.title}"`,
        pass: false,
        expected: 'no such role',
        got: `${extra.title}, ${show(extra.employer)}, ${show(extra.start)} to ${show(extra.end)}`
      });
    }
  }
  if (key.careerBreak) {
    const { start, end, trap } = key.careerBreak;
    const found = out.careerBreaks.find(
      (gap) => dateMatches(start, gap.start) && dateMatches(end, gap.end)
    );
    fields.push({
      id: 'career break recorded as a break',
      pass: !!found,
      expected: `${start} to ${end}`,
      got:
        out.careerBreaks.map((gap) => `${show(gap.start)} to ${show(gap.end)}`).join('; ') || '—',
      ...(trap && { trap })
    });
  }
  for (const skill of key.skills) {
    const found = out.skills.find((name) => matches(skill, name));
    fields.push({ id: `skill /${skill}/`, pass: !!found, expected: skill, got: show(found) });
  }
  const qualifications = [
    ...out.certifications.map((cert) => ({
      name: cert.name,
      held: cert.status === 'held',
      grade: null
    })),
    ...out.education.map((edu) => ({
      name: `${edu.level} ${edu.title}`,
      held: edu.status === 'completed',
      grade: `${show(edu.grade)} ${edu.title}`
    }))
  ];
  for (const qualification of key.qualifications) {
    const found = qualifications.filter((entry) => matches(qualification.match, entry.name));
    const trap = qualification.trap ? { trap: qualification.trap } : {};
    fields.push({
      id: `qualification /${qualification.match}/`,
      pass: found.length > 0,
      expected: qualification.match,
      got: found.map((entry) => entry.name).join('; ') || '—',
      ...trap
    });
    if (qualification.notHeld) {
      fields.push({
        id: `qualification /${qualification.match}/: not held`,
        pass: found.length > 0 && found.every((entry) => !entry.held),
        expected: 'in progress or part-qualified',
        got: found.map((entry) => (entry.held ? 'held' : 'not held')).join('; ') || '—',
        ...trap
      });
    }
    if (qualification.grade) {
      const grade = qualification.grade;
      fields.push({
        id: `qualification /${qualification.match}/: grade`,
        pass: found.some((entry) => matches(grade, entry.grade)),
        expected: grade,
        got: found.map((entry) => show(entry.grade)).join('; ') || '—'
      });
    }
  }
  for (const language of key.languages ?? []) {
    const found = out.languages.find((entry) => matches(language, entry.language));
    fields.push({
      id: `language /${language}/`,
      pass: !!found,
      expected: language,
      got: show(found?.language)
    });
  }
  for (const project of key.projects ?? []) {
    const found = out.projects.find((entry) =>
      matches(project.match, `${entry.title} ${show(entry.description)}`)
    );
    fields.push({
      id: `${project.kind} /${project.match}/`,
      pass: found?.kind === project.kind,
      expected: project.kind,
      got: found ? `${found.kind}: ${found.title}` : '—'
    });
  }
  return key.trapAll ? fields.map((field) => ({ trap: key.trapAll, ...field })) : fields;
};

/**
 * Each key requirement takes the first unclaimed model line that matches it, so a combined line
 * ("KPI and budget management") can stand for only one of the two requirements it hides.
 */
export const scoreAdvert = (key: AdvertKey, out: AdvertExtraction): FieldResult[] => {
  const fields: FieldResult[] = [];
  const unused = new Set(out.requirements);
  for (const requirement of key.requirements) {
    const found = [...unused].find((line) => matches(requirement.match, line.text));
    if (found) {
      unused.delete(found);
    }
    const id = `${requirement.id} ${requirement.text}`;
    fields.push(
      { id: `${id}: found`, pass: !!found, expected: requirement.text, got: show(found?.text) },
      {
        id: `${id}: type`,
        pass: found?.type === requirement.type,
        expected: requirement.type,
        got: show(found?.type)
      },
      {
        id: `${id}: certification`,
        pass: found?.isCertification === requirement.isCertification,
        expected: String(requirement.isCertification),
        got: show(found?.isCertification)
      }
    );
  }
  for (const extra of unused) {
    fields.push({
      id: `extra requirement "${extra.text}"`,
      pass: false,
      expected: 'none',
      got: extra.text
    });
  }
  return fields;
};

export const scoreMatch = (key: PairingKey, out: MatchExtraction): FieldResult[] =>
  Object.entries(key.expected).map(([id, expected]) => {
    const got = out.checks.find((check) => check.id === id);
    const accepted = Array.isArray(expected) ? expected : [expected];
    return {
      id,
      pass: !!got && accepted.includes(got.verdict),
      expected: accepted.join(' or '),
      got: got ? `${got.verdict}${got.evidence ? `: "${got.evidence}"` : ''}` : '—'
    };
  });

export const accuracy = (fields: FieldResult[]): number =>
  fields.length === 0 ? 1 : fields.filter((field) => field.pass).length / fields.length;

/** Same output on every run: the whole JSON, compared with its keys in a fixed order. */
export const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => a.localeCompare(b)))
      : inner
  );

export const identical = (outputs: unknown[]): boolean =>
  outputs.length > 0 && outputs.every((output) => canonical(output) === canonical(outputs[0]));

/** Fields whose value changed between runs, by field id. */
export const rerunDifferences = (runs: FieldResult[][]): string[] => {
  const ids = new Set(runs.flatMap((fields) => fields.map((field) => field.id)));
  return [...ids].filter((id) => {
    const values = runs.map((fields) => fields.find((field) => field.id === id)?.got ?? 'missing');
    return new Set(values).size > 1;
  });
};

const monthIndex = (value: string | null, edge: 'start' | 'end'): number | null => {
  const date = parseDate(value);
  if (date === 'present') {
    return 2026 * 12 + 12;
  }
  if (!date) {
    return null;
  }
  return date.year * 12 + (date.month ?? (edge === 'start' ? 1 : 12));
};

/**
 * Years of experience from the extracted roles, as a guide only: full-time months counted once
 * however roles overlap, part-time months at half. The pack's figures also use transfer factors
 * between fields, which 3c will define.
 */
export const experienceYears = (roles: CvRole[]): number => {
  const months = new Map<number, number>();
  for (const role of roles) {
    const start = monthIndex(role.start, 'start');
    const end = monthIndex(role.end, 'end');
    if (start === null || end === null) {
      continue;
    }
    for (let month = start; month <= end; month += 1) {
      months.set(month, Math.max(months.get(month) ?? 0, role.partTime ? 0.5 : 1));
    }
  }
  return [...months.values()].reduce((sum, weight) => sum + weight, 0) / 12;
};

export const bandFor = (years: number): JobLevel => {
  if (years < 3) {
    return 'Junior';
  }
  if (years < 6) {
    return 'Intermediate';
  }
  return years < 10 ? 'Senior' : 'Veteran';
};
