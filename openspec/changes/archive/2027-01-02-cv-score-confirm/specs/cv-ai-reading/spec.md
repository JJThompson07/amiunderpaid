<!-- cspell:ignore testid -->

# cv-ai-reading Delta Specification (`cv-score-confirm`)

## MODIFIED Requirements

### Requirement: Persist AI read results on the saved CV and display status per CV

`saved_cvs/{cvId}` SHALL persist `read: { data: CvReadData; depth: AiDepth; readAt: string } | null`. On a successful read, the server MUST check `CV_MAX_DOC_BYTES` and atomically update `saved_cvs/{cvId}.read` alongside either the free-read markers (first read) or the credit spend entry and `creditsBalance` deduction (paid reads). Deleting a saved CV MUST delete its `read` without clearing `freeCvReadUsedAt` or refunding spent credits. Saved CVs with `read !== null` SHALL display `"AI read · <depth>"`, render `CvReadData` (substituting `profile.displayName` for `[Candidate]`), offer `"Confirm & edit your profile"` (`/account/profile?cv=<cvId>`) on `/account/cv`, and continue to render `CvReadPanel.vue` on `/account/cvs` so the user can re-read the CV with credits. On `/account/cvs` (`SavedCvDetail.vue`), when `cv.read !== null`, the link to `/account/profile?cv=<cvId>` (`saved-cv-confirm-profile`) MUST be shown above the anonymised CV text (`saved-cv-text`) and `AccountCvReadResult` so the user sees it without scrolling past the whole read, and its copy (`[JOSH_WORDING: ...]`) MUST state that confirming leads to their CV score.

#### Scenario: Structured CV output is stored on the CV and reopens on /account/cvs

- **WHEN** `POST /api/account/cv/read` succeeds for saved CV `cv1` at depth `deeper`
- **THEN** `consumer_accounts/{uid}/saved_cvs/cv1` stores `{ data, depth: 'deeper', readAt }` with restored employer names, `/account/cvs` labels `cv1` with the translated `deeper` read status, and reopening `cv1` later displays the stored structured sections alongside `CvReadPanel.vue` for paid re-reads without another automatic AI call

#### Scenario: Deleting a read CV deletes its read result while keeping the free-read marker

- **WHEN** a user deletes `cv1` (which has a stored AI read) via `DELETE /api/account/cv/cv1`
- **THEN** `cv1` and its stored `read` result are removed from Firestore, while `consumer_accounts/{uid}.freeCvReadUsedAt` remains set

#### Scenario: Completed AI read links straight to the confirm profile form

- **WHEN** a saved CV has `read !== null` on `/account/cv`
- **THEN** the UI displays a `"Confirm & edit your profile"` action linking to `/account/profile?cv=<cvId>`
- **AND WHEN** a saved CV has `read !== null` on `/account/cvs` (`SavedCvDetail.vue`)
- **THEN** `saved-cv-confirm-profile` appears above `saved-cv-text` and `AccountCvReadResult`, states that confirming leads to the CV score, and links to `/account/profile?cv=<cvId>`
