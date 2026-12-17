/**
 * The fixed prompts every model gets. The rules come from the feature doc (Phase 2, Phase 3 and
 * the Core engine), not from the test pack's answers, so a model that passes is reading CVs, not
 * reciting the answer key. They are the starting point for 2b's prompts.
 */

import { buildCvPrompt } from '../../server/utils/cv/prompt';

/** "Present" in the test pack means December 2026. */
export const TODAY = 'December 2026';

/** 2b's production prompt, with the test pack's fixed date. */
export const CV_PROMPT = buildCvPrompt(TODAY);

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
