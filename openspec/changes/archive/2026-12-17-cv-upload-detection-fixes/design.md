## Context

2a's rules are pure functions in `server/utils/cv/`:

- **`detectEmployers(text)`** walks the lines once. It tracks the current section (Experience or other) with `headingOf`. On a dated line (or one followed by a date-only line), it tries the role-line rules: `Role at Employer`, `Role, Employer`, `Employer - Role`, CV 8's `Role` then `Employer • Date`, and CV 11's `Role` / `Employer` / `Date`.
- **`applyEmployerChoice`** swaps each detected name for `Employer N`: longest names first, whole words, any case, and a bracketed part between words allowed.
- **`proposeCandidateName(text)`** takes the first line that isn't a CV title (`GENERIC_TITLES`) and trims it.
- **`restoreEmployers`** (`shared/utils/cvUpload.ts`) swaps `Employer N` back from the map. The map's shape (`{ "Employer N": name }`) doesn't change.

From the harness runs (the private CVs stay local; the tests use made-up lines with the same layout):

| CV  | Line(s)                                                                  | Why it's missed today                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 20  | `Company A / Company B, Town` then `Lead Developer - NOV 2024 - PRESENT` | No rule for an undated employer line above dated role lines.                                                                                                                                                                      |
| 21  | `May 2016 - Jan 2018   AlarmsRUs, Nottingham` on page 2                  | `Key Achievements` at the top of page 2 matches `OTHER_HEADING` (`achievements`), so Experience ends. Even inside Experience, `AlarmsRUs, Nottingham` matches no role-line rule, because neither part is a role or employer-like. |
| 22  | `Feb 2017 – Present General Mills, London, UK`                           | One space after the dates, so `Feb 2017 – Present General Mills` stays one segment. It isn't a date and isn't employer-like.                                                                                                      |
| 22  | `Senior Data Analyst` / `Outline` / a paragraph with "2000"              | CV 11's three-line rule only checks that the next line has a year, so `Outline` is recorded.                                                                                                                                      |
| 22  | `Professional Profile` as the first line                                 | It isn't a CV title, so it's proposed as the name.                                                                                                                                                                                |

## Goals / Non-Goals

**Goals:**

- Detect the employers in all three layouts, and stop sub-headings being employers or ending Experience.
- Keep every current result on the 19 fake test-pack CVs exactly as it is, both employers and names.
- Propose no name when the CV opens with a section heading.
- Say "photos and scans coming soon" in the two rejection messages.

**Non-Goals:**

- OCR, image uploads, or any model call.
- Employers named only in prose or on one-line summaries.
- Changing the employer map's shape, the endpoints, or what's stored (nothing).

## Decisions

**1. Sub-headings are their own class, checked before `headingOf`.**
`ROLE_SUBHEADING` matches a whole line of 1–3 words such as `outline`, `overview`, `role overview`, `key responsibilities`, `responsibilities`, `main duties`, `duties`, `key achievements` and `achievements & impact`. Inside Experience, such a line leaves the section unchanged and records nothing.

- Plain `Achievements` stays a section heading (some CVs have a top-level Achievements section). Only the `key …` and role-scoped forms are sub-headings.
- Alternative considered: drop `achievements` from `OTHER_HEADING`. Rejected, because that would let a real Achievements section after Experience be read as roles.

**2. Leading dates are split off before segmenting.**
`segmentsOf` first removes a leading date range, matched as a run of date tokens and separators that contains a year or `present`/`now` and ends at a word boundary. So `Feb 2017 – Present General Mills, London, UK` gives `General Mills`, `London` and `UK`. The rest of the line is segmented as today, and `isDate` still drops date-only segments, so existing role lines keep their segments.

**3. Dates-first rule.**
On a line that started with a date range, the first remaining segment is the employer when it passes `isName`, isn't a role, and either looks employer-like or has a role heading (`isRoleHeading`) on the next line. This covers CV 21 (`AlarmsRUs`) and CV 22 (`General Mills`, `IBM`). `Jones Security Solutions` is already caught by the existing employer-first branch, and the result is the same.

**4. Employer-heading rule (CV 20).**
An undated line in Experience is an employer heading when all of these hold:

- it isn't a bullet, a sub-heading, a section heading or a role;
- it has no sentence punctuation at the end;
- its first segment passes `isName`;
- the next non-empty line is a dated role line that names no employer of its own: no `at`, `employerOnRoleLine` is null, every non-date part is a role, and it's a short line (12 words or fewer) with no sentence punctuation. The last two came from CV 17, where a contact line above a prose paragraph was otherwise taken.

The first segment is recorded, so a trailing `, Town` is dropped by the existing `,` separator. It's checked before the page-break carry, so the role lines under it work as they do today.

**5. Two names, one placeholder.**
When an employer heading's name contains `/` (spaces around the slash), the full name is recorded as the employer and each part becomes an alias. `EmployerDetection` gains `aliases: Record<string, string>` (alias → employer). `applyEmployerChoice` replaces the employer and its aliases, longest first, all with the employer's placeholder. The map stays `{ "Employer N": "<full name>" }`, so `restoreEmployers` is unchanged. A restored bullet then reads the full `A / B` name where the CV had only `A`. That's acceptable: the user sees and confirms the text in 2b, and the alternative (two placeholders) would tell the AI there were two employers.

**6. CV 11's three-line rule needs the next line to start with a date range.**
`HAS_YEAR.test(next)` becomes "the next line starts with a leading date range" (decision 2's matcher). CV 11's `Riverside Energy` / `Mar 2022 - Present` still matches, and so do the existing `Mar 2022 - Present, London` tests. CV 22's `Outline` / paragraph no longer does. The sub-heading class in decision 1 also blocks it.

- First planned as "a date-only next line". Changed during implementation, because that broke the existing tests with a town after the dates.

**7. The name proposal refuses a section heading.**
After the CV-title skip, if the first line is made only of heading words, `proposeCandidateName` returns `null`. The heading words are: profile, professional, personal, statement, summary, career, objective, about, me, contact, details, information, experience, skills, key, core, education, introduction, overview. Taking the next line instead was rejected: the line after a heading is usually a paragraph, and a wrong proposal is worse than none, because the UI already asks the user to type the name.

**8. Wording.**
Only the values of the two existing keys change, in `en-GB` and `en-US`. No new keys. The wording goes to Josh for approval in this proposal.

**9. A page that opens with a dated role line goes back to Experience.**
Found while checking task 5.1. CV 20's page 2 holds three more employers (heading layout, decision 4), but the PDF reader returns page 1's sidebar after page 1's main column, so `KEY SKILLS` is the section in force when page 2 starts. When the first line after a page break passes decision 4's role-line check (dated, short, every non-date part a role, no employer of its own), and the CV had a real Experience heading earlier, the section goes back to Experience. The page-break carry then gives that role the employer from before the break, as it would without the sidebar.

- A CV with no Experience heading is read whole already, so it's unchanged.
- An Education line (`BEng - SEPT 2011 - JUNE 2015`) has no role word, so it never reopens Experience.
- Added by Josh's decision, 17 Dec 2026.

## Risks / Trade-offs

- **A new rule could wrongly read a line as an employer.**
  - Mitigation: each rule needs a role line next to it, and `isName` rejects sentences and long lines. The existing test pack test checks that the 19 fake CVs keep exactly the same employers, so any new false match there fails the build.
  - A wrong employer replaces a real word with `Employer N` everywhere, which the user sees in the preview.
- **A CV whose top-level `Key Achievements` section comes after Experience** keeps Experience open, so its lines are checked against role-line rules. They rarely match (they need dates and a role line next to them). This is accepted for the CV 21 gain.
- **A real name made only of heading words** (no known case) would not be proposed. The user types it in.
- **The `A / B` restore** shows the full heading where the CV used one name (decision 5).
