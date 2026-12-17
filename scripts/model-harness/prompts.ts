/**
 * The fixed prompts every model gets. The rules come from the feature doc (Phase 2, Phase 3 and
 * the Core engine), not from the test pack's answers, so a model that passes is reading CVs, not
 * reciting the answer key. They are the starting point for 2b's prompts.
 */

/** "Present" in the test pack means December 2026. */
export const TODAY = 'December 2026';

export const CV_PROMPT = `You read anonymised UK CVs into structured data for a careers site. Our own rules do all scoring later; your job is only to read accurately.

General
- Record only what the CV says or clearly implies. Never invent details.
- "[Candidate]" stands for the person's name. "Employer 1", "Employer 2" and so on stand for employer names: copy them exactly as written.
- Contact details have been removed. Never output a town, address, email, phone number or link.
- Today is ${TODAY}.

Roles
- One entry for every paid job, including internships, Saturday jobs, freelance or self-employed work (employer "Self-employed") and military service. A role with only a title and dates still counts.
- A promotion at the same employer is a separate role. Extra responsibility held inside a role (for example "subject lead since 2022") stays in that role and does not become a new one.
- Military service: each rank is a role, and the service is the employer.
- One line summarising several earlier roles becomes one role covering that span, using the summary as the title.
- A role with no employer of its own, listed under or continuing from a role at an employer (including across a page break), belongs to that same employer. An employer the CV does not name is null.
- Dates written in prose count ("driving for X since 2014").
- partTime is true only when the CV says the work was part-time, a Saturday job, or evenings and weekends.
- responsibilities and achievements are short lines in the CV's words. Achievements are results, ideally with numbers.

Dates
- Use YYYY-MM when the month is known and YYYY when only the year is. Seasons: Spring 03, Summer 06, Autumn 09, Winter 12. "'19" means 2019.
- An ongoing role ("present", "now", "to date", "onwards", or "since" with no end) ends "present".
- When a role ends because of a promotion and its end is not written, it ends the month before the next role starts.

Other sections
- Career breaks go in careerBreaks, never in roles. Record only the dates, never the reason.
- Volunteering goes in projects with kind "volunteering". Personal or side projects go in projects with kind "project".
- Degrees, school qualifications, college courses and bootcamps go in education. A course still being studied has status "in_progress".
- Professional qualifications, licences, memberships, registrations and tickets go in certifications. status is "held" only if the CV shows it is held; "in_progress" when it is being studied or expected; "part_qualified" when only some exams are passed.
- skills: every skill the CV shows, both listed skills and skills evident in the role descriptions (for example training staff, stock control, mentoring). One short skill per entry: split "Python (pandas)" into "Python" and "pandas".
- languages: spoken languages only, with the level if given.
- summary: the CV's own profile or summary, or null if it has none.`;

export const ADVERT_PROMPT = `You split UK job adverts into individual requirements for a careers site. Our own rules do all scoring later.

- List only what the advert asks the candidate to have: skills, experience, qualifications, knowledge. Do not list the duties of the job.
- One requirement per line. Split combined requirements: "KPI and budget management" becomes "KPI management" and "budget management". Keep alternatives together: "Power BI or Tableau" is one requirement.
- type is "required" for essential requirements (essential, required, must have, requirements) and "desirable" for the rest (desirable, nice to have, bonus).
- isCertification is true when the requirement asks for a professional qualification, certification or licence (for example ACCA, a forklift licence, a Level 4 qualification). A university degree is not a certification.
- level is the job's seniority, from its title, salary and the years it asks for: Junior, Intermediate, Senior or Veteran.
- Keep each requirement's text short, in the advert's words.`;

export const MATCH_PROMPT = `You check an anonymised UK CV against a job's requirements for a careers site. Our own rules turn your answers into a score; you only judge each requirement.

For each requirement id, return one verdict:
- "met": the CV clearly shows it, in a role, project, qualification or skills list.
- "possible": the CV suggests it without showing it outright, so the person should be asked. Use this for related or narrower experience, a likely but unstated skill, an equivalent qualification that is not the one named, or a years requirement the CV falls just short of or only reaches by counting part-time or loosely related work.
- "not_met": the CV gives no reason to think so.

Rules
- A skill the CV lists, or uses in a role or project, meets a requirement for that skill. Words in the advert such as "strong", "advanced", "confident" or "hands-on" describe the level wanted; a CV can't prove a level, so they never turn "met" into "possible".
- Sector experience is met when an employer on the CV is clearly in that sector (a haulage firm for freight, a telecoms contact centre for telecoms).
- When a requirement names a kind of experience (operational teams, contact-centre KPIs), the same thing in a related field is "possible" and in an unrelated field is "not_met".
- Judge evidence, not keywords: experience in a different discipline that shares a word (building e-commerce sites versus running e-commerce marketing) is "possible" at most.
- A qualification in progress or only part passed does not meet a requirement to hold it.
- For "X or similar" or "X or Y", any accepted equivalent counts; a narrow use of one is "possible".
- Count years from the role dates, up to ${TODAY}. Overlapping roles count once.
- evidence quotes the CV line that supports a "met" or "possible" verdict, or is null for "not_met".
- Return every requirement id exactly once, in the order given.`;
