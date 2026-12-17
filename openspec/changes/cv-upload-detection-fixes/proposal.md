## Why

The pre-2b model harness ran three real-world CVs (CV 20, CV 21 and CV 22, kept in the gitignored `docs/user-login-feature/private/`) through 2a's actual pipeline and found three gaps, logged in `docs/user-login-feature/BACKLOG.md`.

- **Employers are missed.** "Remove them for me" found no employers in CV 20, missed AlarmsRUs in CV 21, and missed both General Mills and IBM in CV 22. The user chose to have employers removed, so those names would reach the AI while the user believes they're gone.
- **"Outline" is taken for an employer.** In CV 22, a role's `Outline` sub-heading becomes `Employer 1`, and every "Outline" in the text is replaced, including the verb at the start of a bullet.
- **A section heading is proposed as the name.** CV 22 has no name, so 2a proposes "Professional Profile" and would replace that heading with `[Candidate]`.

These need fixing before 2b sends anonymised text to a model. Separately, Josh decided on 17 Dec 2026 to leave image and scanned CVs out for now, but to tell people that support is coming.

## What Changes

**Scope**

- **Employer detection (`detectEmployers`)** learns three common layouts and stops one false match:
  - **Employer heading:** an undated `Employer, Town` line above one or more dated role lines with no employer of their own (CV 20: `Company, Town` then `Role - NOV 2024 - PRESENT`). The town after the comma is dropped.
  - **Dates first, then the employer:** `Jan 2018 - Present   Employer, Town` with the title on the next line (CV 21), including a single space between the dates and the name (CV 22's `Feb 2017 – Present General Mills, London, UK`).
  - **Two names for one employer:** a heading such as `Old Name / New Name` gets one placeholder, which replaces the full heading and each name on its own, so a bullet that mentions either name is covered too.
  - **Sub-headings inside a role** (`Outline`, `Key Responsibilities`, `Key Achievements`, `Responsibilities`, `Duties` and similar) never end the Experience section and are never employers. Today "Key Achievements" at the top of CV 21's page 2 ends Experience, so the next role is never read.
  - **A sidebar between two pages of roles:** a two-column PDF is read column by column, so CV 20's sidebar (ending `KEY SKILLS`, `Tools:`) sits between page 1's roles and page 2's, and page 2's employers are never read. A page that opens with a dated role line goes back to Experience when the CV had an Experience heading earlier. Found while checking task 5.1, and added by Josh's decision on 17 Dec 2026.
  - **The three-line rule (role / employer / date, CV 11) needs a date-only third line**, so a sub-heading followed by a paragraph that happens to contain a year (CV 22's "Outline", then "1000 to 2000 employees") no longer matches.
- **Name proposal (`proposeCandidateName`):** when the first line of the CV (after a CV title like "Curriculum Vitae") is a section heading such as "Professional Profile", "Personal Statement" or "Contact Details", no name is proposed. The review step already shows its "no name found" text and lets the user type a name.
- **Wording:** the `no-extractable-text` and `unsupported-file-type` errors also say that photos and scans are coming soon. Proposed wording, for Josh to approve:
  - `no-extractable-text`: "We couldn't find any text in this file. If it's a scan or a photo, upload the original Word or PDF for now. We're adding scans and photos soon."
  - `unsupported-file-type`: "Upload a Word (.docx) or PDF file. We're adding photos and scans soon."
- **Tests:** synthetic CV snippets copying each layout (no real CV text in the repo), plus a check that all 19 fake test-pack CVs keep their current employers and names.
- **Backlog:** the three `docs/user-login-feature/BACKLOG.md` entries move to Resolved.

**Non-goals**

- Reading image or scanned CVs (OCR or a model call). That's a later change with its own privacy wording, by decision.
- Catching employers named only in prose or on one-line career summaries (CVs 9, 16 and 17). The option already warns that the rules can miss these.
- Anything in 2b, and any change to what is stored. 2a still saves nothing from the CV.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `cv-upload`: the name-proposal requirement gains the section-heading rule. The employer requirement gains the employer-heading, dates-first, two-name and sub-heading rules. The file-type and no-text rejections say that photos and scans are coming.

## Impact

- `server/utils/cv/employers.ts` (`detectEmployers`, `applyEmployerChoice`) and its tests.
- `server/utils/cv/stripPersonalDetails.ts` (`proposeCandidateName`) and its tests.
- `i18n/locales/en-GB/account.json` and `en-US/account.json`: two error strings.
- No new dependencies, endpoints, Firestore data, env vars or console settings. The upload and confirm endpoints keep their request and response shapes. 2a stays behind its switch.
