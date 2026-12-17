<!-- cspell:ignore Alarmwise Brightpath Bluefin Hartfield Northwind -->

## 1. Pre-flight (CODE_STANDARDS §10)

- [x] 1.1 Get Josh's approval of the two error messages in `proposal.md` (`no-extractable-text`, `unsupported-file-type`), or his own wording. Record the approved text and the date here.
  - Approved by Josh 2026-12-17, as proposed: "We couldn't find any text in this file. If it's a scan or a photo, upload the original Word or PDF for now. We're adding scans and photos soon." and "Upload a Word (.docx) or PDF file. We're adding photos and scans soon."
- [x] 1.2 Record the baseline. Run `pnpm vitest run server/utils/cv` and confirm it passes on `main`'s code. Then run a local, uncommitted script that prints `proposeCandidateName` and `detectEmployers` for the harness's private CVs 20–22 (`docs/user-login-feature/private/`, gitignored). Confirm they reproduce the five misses in `design.md`'s table. Nothing from those CVs goes into the repo.
  - 2026-12-17: 146 tests pass. CV 20 found no employers, CV 21 only Jones Security Solutions, and CV 22 found `Outline` and proposed "Professional Profile": all five misses reproduced.

## 2. Employer detection (`server/utils/cv/employers.ts`)

- [x] 2.1 Add the role sub-heading class (design decision 1). Inside Experience, a sub-heading line keeps the section and records nothing. In `server/utils/cv/tests/employers.spec.ts`, add a made-up two-role CV with `Outline`, `Key Responsibilities` and `Key Achievements` sub-headings, a page break before the second role, and a bullet starting with the verb `Outline`. Assert that both employers are found and `Outline` is not. Verify with `pnpm vitest run server/utils/cv`.
- [x] 2.2 Split a leading date range off before segmenting, and add the dates-first rule (decisions 2 and 3). Add tests for `May 2016 - Jan 2018   Alarmwise, Nottingham` and `Feb 2017 – Present Hartfield Mills, London, UK` (one space), each with the title on the next line. Assert that the towns aren't employers, and that `Jan 2018 - Present   Jones Security Solutions, Nottingham` still gives the same result. Verify with `pnpm vitest run server/utils/cv`.
- [x] 2.3 Require a date-only next line in CV 11's three-line rule (decision 6). Add a test where `Senior Data Analyst` / `Outline` / a paragraph containing `2000` records nothing. Confirm the existing `CV11_COLUMNS` and three-line tests still pass.
  - Done as "the next line starts with a date range" (design decision 6, updated): a strictly date-only line broke the existing `Mar 2022 - Present, London` cases.
- [x] 2.4 Add the employer-heading rule (decision 4). Test the spec scenario: `Northwind Systems, Leeds`, then `Lead Developer - NOV 2024 - PRESENT`, then a later `Front End Lead - SEPT 2023 - NOV 2024`. Also test that an undated prose line or a bullet above a role line is not taken.
- [x] 2.5 Add aliases for `A / B` headings (decision 5). `EmployerDetection.aliases` is filled in, and `applyEmployerChoice` replaces the employer and each alias with one placeholder. Test the spec scenario (`Brightpath / Bluefin Analytics, Leeds` and the bullet `'BrightPath' to 'Bluefin Analytics'`): one placeholder, the map is `{ "Employer 1": "Brightpath / Bluefin Analytics" }`, and `restoreEmployerPlaceholders` round-trips the heading. Update the `EmployerDetection` type's doc comment.
- [x] 2.6 Confirm the test pack is unchanged. The `detectEmployers on the test pack` table and every other existing test in `employers.spec.ts` pass with no expectation edited. Verify with `pnpm vitest run server/utils/cv`.
  - No detection result changed. The two tests that compare the whole `detectEmployers` result gained `aliases: {}`, the new field from 2.5. A rule found "Milton Keynes MK9" on CV 17 along the way. That was fixed by requiring the role line under an employer heading to be short, with no sentence, and with only roles in it. A test covers it.
- [x] 2.7 Go back to Experience when a page opens with a dated role line, and the CV had an Experience heading earlier (design decision 9, added 2026-12-17 by Josh's decision after 5.1 showed CV 20's page 2 was unread). Test the spec scenario (sidebar between two pages: carry plus `Kestrel Ltd`), and that a CV with no Experience heading stays as it was. Verify with `pnpm vitest run server/utils/cv`, with the test pack unchanged.

## 3. Name proposal (`server/utils/cv/stripPersonalDetails.ts`)

- [x] 3.1 Return `null` when the first line after any CV title is made only of heading words (decision 7). In `server/utils/cv/tests/stripPersonalDetails.spec.ts`, test `Professional Profile` + paragraph → `null`, `Curriculum Vitae` / `Personal Statement` → `null`, and `Contact Details` → `null`. Check that the existing test-pack name proposals (CVs 5, 7, 8, 10, 11, 16, 18 and the hyphenated name) are unchanged. Verify with `pnpm vitest run server/utils/cv`.

## 4. Wording (`i18n/locales/en-GB/account.json`, `i18n/locales/en-US/account.json`)

- [x] 4.1 Set `account.cv.errors.no-extractable-text` and `account.cv.errors.unsupported-file-type` to the wording approved in 1.1, in both locales (en-US the same, unless Josh's wording needs a US spelling). Confirm no component or e2e test asserts the old text (`grep -rn "upload the original Word or PDF instead\|Upload a Word (.docx) or PDF file" app e2e`), and update any that does.

## 5. Real-CV check, backlog and docs

- [x] 5.1 Rerun the local script from 1.2 on CVs 20–22. Confirm that:
  - CV 20 gives one employer with both names as aliases;
  - CV 21 gives Jones Security Solutions and AlarmsRUs;
  - CV 22 gives General Mills and IBM, with no `Outline`, and no proposed name.

  Report the result in the PR, not the CV text.
  - 2026-12-17: all three as expected. CV 20 also gives its three page-2 employers after 2.7: four placeholders in all, and the page-2 opening role carries the first employer. A local check of the anonymised text, run through `anonymise(…, 'remove_for_me')`, finds none of the employer names left in any of the three CVs, and `Outline` stays as written in CVs 21 and 22.

- [x] 5.2 Move the three entries (employer heading, `Date  Employer, Town` / `Outline`, section heading as name) from Open to Resolved in `docs/user-login-feature/BACKLOG.md`, with the date and how each was confirmed (5.1 and the new tests).
- [x] 5.3 Add this change's deploy steps to its block in `FEATURE_STEPS.md` (local, gitignored): CI green after merge and Vercel Ready. There are no env vars or console settings. The prod check: with the switch on for a test account, upload a made-up CV with an employer heading and confirm "Remove them for me" catches it, then delete the test account.

## 6. Gate

- [x] 6.1 Run `pnpm test:verify > <scratchpad>/verify.log 2>&1; echo "verify-exit=$?"` and confirm exit 0: lint, coverage (≥80% per file on `employers.ts` and `stripPersonalDetails.ts`), e2e and rules.
- [x] 6.2 Run `agy-pr-review -p -b main` until it gives [APPROVE AND MERGE] with no critical issues or improvements open. Pause and report after each run. Fix each real finding in its own commit.
  - Run 1: APPROVE AND MERGE, 0 critical / 2 improvements / 2 nitpicks / 0 pre-existing, all four fixed.
  - Run 2: APPROVE AND MERGE, 0 / 0 / 1 / 1. The nitpick and the pre-existing issue were one gap (`isRoleHeading` accepted a bullet), fixed together on Josh's OK. No run 3, since only a nitpick changed.
- [ ] 6.3 Archive with specs synced (`openspec-archive-change`), run `pnpm test:verify` again, then commit, push and open the PR into `main` with the Verification layout.
