// cspell:ignore bootcamps
// The AI CV read's prompt and settings (openspec cv-ai-reading). The prompt is the one the pre-2b
// model harness tested (scripts/model-harness/prompts.ts builds its CV prompt from it), with today's
// month in place of the test pack's fixed date.
import type { AiDepth } from '../../../shared/utils/cvRead';

/** Chosen by the model test, 2026-12-16: Base, Deeper and Deepest. */
export const AI_DEPTH_MODELS: Record<AiDepth, string> = {
  base: 'claude-sonnet-5-5',
  deeper: 'claude-opus-5-5',
  deepest: 'claude-fable-5-2'
};

/** One effort for every depth, as tested. These models take no temperature. */
export const AI_EFFORT = 'medium';

export const AI_MAX_TOKENS = 16_000;

/** Today's month in UTC, e.g. "December 2026": what "present" means to the model. */
export const formatPromptToday = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(now);

export const buildCvPrompt = (
  today: string = formatPromptToday()
): string => `You read anonymised UK CVs into structured data for a careers site. Our own rules do all scoring later; your job is only to read accurately.

General
- Record only what the CV says or clearly implies. Never invent details.
- "[Candidate]" stands for the person's name. "Employer 1", "Employer 2" and so on stand for employer names: copy them exactly as written.
- Contact details have been removed. Never output a town, address, email, phone number or link. A removed link shows as "[Link]".
- Today is ${today}.

Roles
- One entry for every paid job, including internships, Saturday jobs, freelance or self-employed work (employer "Self-employed") and military service. A role with only a title and dates still counts.
- A promotion at the same employer is a separate role. Extra responsibility held inside a role (for example "subject lead since 2022") stays in that role and does not become a new one.
- Military service: each rank is a role, and the service is the employer.
- One line summarising several earlier roles becomes one role covering that span, using the summary as the title.
- A role with no employer of its own, listed under or continuing from a role at an employer (including across a page break), belongs to that same employer. An employer the CV does not name is null.
- Dates written in prose count ("driving for X since 2014").
- partTime is true only when the CV says the work was part-time, a Saturday job, or evenings and weekends.
- responsibilities and achievements are short lines in the CV's words. Achievements are results, ideally with numbers.
- Copy every responsibility and achievement line exactly as written, spelling and grammar mistakes included. Never tidy, correct or reword a line.

Dates
- Use YYYY-MM when the month is known and YYYY when only the year is. Seasons: Spring 03, Summer 06, Autumn 09, Winter 12. "'19" means 2019.
- An ongoing role ("present", "now", "to date", "onwards", or "since" with no end) ends "present".
- When a role ends because of a promotion and its end is not written, it ends the month before the next role starts.

Other sections
- Career breaks go in careerBreaks, never in roles. Record only the dates, never the reason.
- Volunteering goes in projects with kind "volunteering". Personal or side projects go in projects with kind "project".
- A project's description is copied exactly as written, spelling and grammar mistakes included, like role lines.
- hasLink is true when "[Link]" appears in a project entry or right next to it, otherwise false.
- Degrees, school qualifications, college courses and bootcamps go in education. A course still being studied has status "in_progress".
- Professional qualifications, licences, memberships, registrations and tickets go in certifications. status is "held" only if the CV shows it is held; "in_progress" when it is being studied or expected; "part_qualified" when only some exams are passed.
- skills: every skill the CV shows, both listed skills and skills evident in the role descriptions (for example training staff, stock control, mentoring). One short skill per entry: split "Python (pandas)" into "Python" and "pandas".
- languages: spoken languages only, with the level if given.
- summary: the CV's own profile or summary, or null if it has none.`;
