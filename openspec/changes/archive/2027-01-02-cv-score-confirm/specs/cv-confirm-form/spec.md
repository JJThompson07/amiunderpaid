<!-- cspell:ignore testid -->

# cv-confirm-form Delta Specification (`cv-score-confirm`)

## ADDED Requirements

### Requirement: Clear save-and-score action at top and bottom of `/account/profile` using shared read confirmation

`AccountConfirmProfileForm.vue` SHALL display a clear save-and-score bar (`cv-profile-top-save` with `cv-profile-save-top`) near the top of the form above the sections grid as well as the existing sidebar/bottom Save profile card (`cv-profile-save-card` with `cv-profile-save`), and both the pre-filled intro and save action copy (`i18n/locales/en-GB/account.json` and `en-US/account.json`, marked `[JOSH_WORDING: ...]`) SHALL explicitly state that saving confirms the career profile and scores the CV.

Role-title SOC matching (`matchRoleTitle`, `matchProfileRoles`, and `matchedRoleOption`) and CV-read profile conversion (`profileFromCvRead`) MUST live in shared code (`app/helpers/confirmProfileForm.ts` and `app/composables/useCvReadConfirm.ts`) used by `AccountConfirmProfileForm.vue`, `app/pages/account/profile.vue`, and `AccountCvScoreStartCard.vue` with no duplicated matching logic.

#### Scenario: User arrives via "Check it first" and saves via the top save action on desktop or phone

- **WHEN** a consumer opens `/account/profile?cv=<id>` (including from `"Check it first"` on `/account/score`), sees the score-explicit intro and top save bar without scrolling past the form sections, and clicks `cv-profile-save-top`
- **THEN** `AccountConfirmProfileForm.vue` awaits any pending title matches, submits `POST /api/account/cv/versions` (`source: 'cv_read'`, `sourceCvId: <id>`), and navigates to `/account/score` displaying the new CV score or checklist

#### Scenario: Bottom save card explicitly states saving gets the CV score

- **WHEN** a consumer views the Save profile card (`cv-profile-save-card`) on `/account/profile`
- **THEN** the save button and prompt state that saving updates/confirms the career profile and gets their CV score
