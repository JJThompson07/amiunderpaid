/**
 * Shapes shared by the model test harness (user-login-feature, "Hard stop before 2b"). The CV
 * shape follows the Phase 3 confirm form; the advert and match shapes follow the Core engine's
 * Step 2 (AI reading).
 */

export type CvRole = {
  title: string;
  employer: string | null;
  /** `YYYY-MM` when the month is known, `YYYY` when only the year is. */
  start: string | null;
  /** As `start`, or `present`. */
  end: string | null;
  partTime: boolean;
  responsibilities: string[];
  achievements: string[];
};

export type CvEducation = {
  level: string;
  title: string;
  institution: string | null;
  grade: string | null;
  endYear: string | null;
  status: 'completed' | 'in_progress';
};

export type CvCertification = {
  name: string;
  status: 'held' | 'in_progress' | 'part_qualified';
};

export type CvProject = {
  kind: 'project' | 'volunteering';
  title: string;
  description: string | null;
  start: string | null;
  end: string | null;
};

export type CvBreak = { start: string | null; end: string | null };

export type CvLanguage = { language: string; level: string | null };

export type CvExtraction = {
  summary: string | null;
  roles: CvRole[];
  careerBreaks: CvBreak[];
  skills: string[];
  education: CvEducation[];
  certifications: CvCertification[];
  projects: CvProject[];
  languages: CvLanguage[];
};

export type RequirementType = 'required' | 'desirable';
export type JobLevel = 'Junior' | 'Intermediate' | 'Senior' | 'Veteran';

export type AdvertExtraction = {
  level: JobLevel;
  requirements: { text: string; type: RequirementType; isCertification: boolean }[];
};

export type Verdict = 'met' | 'possible' | 'not_met';

export type MatchExtraction = {
  checks: { id: string; verdict: Verdict; evidence: string | null }[];
};

export type StepKind = 'cv' | 'advert' | 'match';

/** One scored field: the unit behind the 95% and 90% pass marks. */
export type FieldResult = {
  id: string;
  pass: boolean;
  expected: string;
  got: string;
  /** Set when the field is one of the test pack's named traps. */
  trap?: string;
};
