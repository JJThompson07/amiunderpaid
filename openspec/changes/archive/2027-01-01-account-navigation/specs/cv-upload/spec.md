<!-- cspell:ignore testid testids toggleable -->

## MODIFIED Requirements

### Requirement: Agreed user notice, checkboxes, and confirming and saving anonymised CVs

The CV upload screen (`/account/cv`, `Account/CvUpload.vue`, and `Account/CvReadPanel.vue` for the final AI read step) SHALL keep a persistent step indicator row (`account.cv.steps`: `Upload`, `Check details`, `Confirm and save`, `AI read (optional)`) on desktop (`sm:`), collapsing into a progress bar with `"Step N of 4"` (`[JOSH_WORDING: Step {n} of {total}]`) on phones (`< sm`), and SHALL render all four steps in order as distinct titled sections:

- **Completed steps:** fold into a compact one-line titled card with a summary and a way back (returning to upload via `"Choose a different file"` / `"Upload a different CV"`, or returning from Confirm and save to Check details without losing the preview);
- **Current step:** clearly marked (`aria-current="step"` on the step row and highlighted border/ring on its section card);
- **Upcoming steps:** shown quietly with their step number and title only.

In Step 1 (`Upload`), the screen SHALL display the exact agreed notice above the upload button (`"We remove your personal details before an AI reads your CV, and delete the file straight after."` with a `"How this works"` explainer link whose step 5 reflects saving the anonymised CV text rather than discarding it), the required AI-consent checkbox (`"I agree to an AI reading my anonymised CV."`), and the optional pay-data checkbox (`"Add my anonymised data to help others check their pay."`, unticked by default, visually separate, labelled `"Optional"`, syncing to `consumer_accounts/{uid}.payDataConsent`). `POST /api/account/cv/confirm` and `POST /api/account/cv` MUST reject requests without `aiConsent === true` (`400`, `reason: 'ai-consent-required'`). All user-visible text MUST come from i18n files (`en-GB` and `en-US`), with unapproved personal-data/AI/privacy copy marked as `[JOSH_WORDING: …]` placeholders.

After `POST /api/account/cv/confirm` returns the server-anonymised preview (including a suggested job-title CV name when available), Step 3 (**Confirm and save**) SHALL present the anonymised text beside a sticky `"Happy with it?"` panel on desktop (`min-[900px]:`), containing:

- a **CV name** field (editable, max 60 characters, pre-filled from the CV's job title if available or the profile job title);
- a **"Use this CV for my results"** checkbox (ticked by default; if other CVs exist, naming the currently in-use CV it will replace; if no CVs exist yet, the first saved CV is always `"In use"`);
- **Save CV** (persisting via `POST /api/account/cv`) and **Upload a different CV** (returning to upload without saving);
- a lock note explaining that the anonymised text is saved, along with any employer names the user chose to hide from the AI (so they can be put back in results), never the file or contact details, and that it can be deleted at any time or with the account.

Once saved, the anonymised text SHALL collapse into a named card (expandable and collapsible via the CSS Grid `grid-rows-[0fr]` / `grid-rows-[1fr]` pattern) alongside Step 4's titled section holding `AccountCvReadPanel.vue` (plus `"Not now"` and extracted result) and a link to `/account/cvs`.

#### Scenario: Confirming prepares a stateless preview before saving

- **WHEN** a user uploads a CV and submits the review step with any employer mode
- **THEN** `POST /api/account/cv/confirm` returns the anonymised text, employer mapping, and suggested title without persisting a saved CV until the user submits the Confirm and save form

#### Scenario: Confirm or save without AI consent is rejected

- **WHEN** `POST /api/account/cv/confirm` or `POST /api/account/cv` is called without `aiConsent: true`
- **THEN** the server responds with HTTP 400 (`reason: 'ai-consent-required'`) and saves no CV

#### Scenario: Saving stores the server-anonymised CV and collapses it into a named card

- **WHEN** a user checks the anonymised preview, edits or keeps the pre-filled CV name (up to 60 chars), leaves `"Use this CV for my results"` ticked, and clicks Save CV
- **THEN** `POST /api/account/cv` re-runs server anonymisation on the original confirm payload, saves the anonymised CV document under `consumer_accounts/{uid}/saved_cvs`, and `/account/cv` collapses the text into a toggleable named card and presents Step 4's optional AI read panel

#### Scenario: Agreed notice and checkboxes render with exact copy

- **WHEN** a signed-in UK user with fewer than 10 saved CVs opens `/account/cv` with `consumerAccountsEnabled` enabled
- **THEN** the exact agreed notice above the upload button, the required AI-consent checkbox, and the visually separate optional pay-data checkbox (unticked by default when not previously opted in) are displayed

#### Scenario: Titled steps fold done steps, mark current, quiet upcoming, and show phone progress bar

- **WHEN** a user advances through `/account/cv` at desktop (`1280px`) and phone (`390px`) widths
- **THEN** desktop keeps the 4-step row visible while folding done steps to one line with a way back, marking the active titled section, and keeping later steps quiet with their titles, and phone replaces the step row with a progress bar showing `"Step N of 4"`
