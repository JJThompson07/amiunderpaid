<!-- cspell:ignore arcdata autocoder careeronestop Dosimetrists DVLA esco govuk isco licenseactivestatus licenseid lictitle licxocc mdbtools occcode oews onet stfips -->

# Design: Define Your Path — Whole Tree, Hard Requirements & Closest Move (Phase 6d-1)

## Context

Measured baseline on `.emulator-seed/uk_soc_skills.ndjson` (`412` units, `388` with paths) and `.emulator-seed/usa_soc_skills.ndjson` (`1,111` groups, `776` non-umbrella + `276` umbrella with paths):

- **Current doc sizes:** median `34.1 KB` (max `204.8 KB`) UK; median `19.7 KB` (max `92.9 KB`) US.
- **Whole tree size (short keys, no essential skills duplicated):**
  - Storing `j: Record<string, TreeJobMeta>` once per distinct step SOC (median `28` UK / `32` US, max `77` UK / `96` US) plus `r: StoredTreeRoute[]` (`{ s, o, sc }`, median `171` UK / `262` US routes, max `570` / `555`) adds median **`15.2 KB`** (`p90` `26.3 KB`, max **`40.2 KB`**) UK and median **`22.4 KB`** (`p90` `33.5 KB`, max **`45.0 KB`**) US.
  - Largest total doc is **`218.8 KB`** UK and **`113.4 KB`** US — under `24%` of `MAX_DOC_BYTES` (`900 KiB`).
- **Essential skills measurement:**
  - `2134 -> 2133`: `2133` has `13` essential skills, `2` are essential in `2134` -> `11` essential skills `2133` needs that `2134` lacks.
  - Duplicating `essentialSkillIds` + `skillLabels` onto every doc's `tree` adds `+38.3 KB` median (`+127.6 KB` max) UK and `+44.2 KB` median (`+211.3 KB` max) US (`~70 MB` across `.emulator-seed/`).
  - Reading distinct tree SOCs on unlocked 6d-2 requests via `getSocSkillsBatch` (`server/utils/skills.ts`): **0** extra reads for un-unlocked users; on unlocked requests, **1 `db.getAll`** for median `28` UK / `32` US (max `77` / `96`) docs cold, and **0 Firestore reads warm** (`SKILLS_CACHE_MAX_ENTRIES = 2000` holds all `1,523` UK+US docs).
- **Pre-flight on UK Regulated Professions Register (29–30 Dec 2026):**
  - `https://www.regulated-professions.service.gov.uk/professions/search` serves all `281` entries on one HTML page under **Open Government Licence v3.0 (OGL v3.0)** across `licensing` (`156`), `certification` (`42`), and `accreditation` (`83`).
  - GOV.UK driving/taxi URLs verified `HTTP 200`: `https://www.gov.uk/become-lorry-bus-driver` (DVLA Cat C/C1/C+E HGV and Cat D/D1 Bus & Coach + Driver CPC) and `https://www.gov.uk/taxi-driver-licence` (local council / TfL taxi and private hire licence).
- **Pre-flight on US Occupational Licenses dataset (30 Dec 2026):**
  - `www.careeronestop.org/Developers/Data/data-downloads.aspx` is gated behind Cloudflare Turnstile, and CareerOneStop's Web API requires a Bearer token.
  - The Analyst Resource Center (ARC), which maintains and publishes CareerOneStop's USDOL/ETA licensing dataset, exposes the full download publicly with **no API key** at `https://data.widcenter.org/wfinfodb/License/`:
    - `COSFlatExport.zip` (`7.76 MB` zip -> `144.7 MB` `COSFlatExport.mdb`, `2024-10-14`, `27,067` rows in `FlatExport`), and
    - `WID28LicenseSTallExport202410.zip` (`3.33 MB` zip -> `28.8 MB` `WID28LicenseSTallExport202410.mdb`, `2024-10-14`).
  - Neither file is distributed as bulk CSV; both are Microsoft Access `.mdb` databases.
  - **`mdb-reader`** (MIT license, pure TypeScript/JavaScript using `browserify-aes`, `create-hash`, `fast-xml-parser`, `pako` — **zero native binary dependencies**) reads `.mdb` directly in Node / `pnpm tsx`.
  - **`WID28LicenseSTallExport202410.mdb`** is chosen over `COSFlatExport.mdb` because it is `5×` smaller (`28.8 MB` vs `144.7 MB`) and includes `LicXInd` (`574` rows flagging industry-specific licences), alongside `license` (`11,752` rows: `stfips`, `licenseid`, `lictitle`, `inactive`), `licxocc` (`26,771` rows: `stfips`, `licenseid`, `occcode`), and `licenseactivestatus`.

## Decisions Layer by Layer

### 1. Whole Tree (`short keys`) & Closest-Move Rule (`shared/utils/skills.ts`)

Extend existing types and functions rather than adding parallel ones (`CareerPathsResponse` remains untouched in 6d-1):

- **Extended types on `SocSkillsDoc.paths` (`SocCareerPathsSummary`):**
  ```ts
  /** Per-job filter metadata stored once per distinct step SOC in `tree.j` (short keys keep `getSocSkills` reads light). */
  export type TreeJobMeta = {
    /** Display title (`pickGroupDisplayTitle`). */
    t: string;
    /** SOC group's full title (`node.title`). */
    g: string;
    /** Official national median pay, or null if unpublished. */
    p: number | null;
    /** Management job (`major === 1` UK; `11-xxxx` US). */
    m: boolean;
    /** Has a hard licence or required qualification (`node.hasHardRequirement === true`). */
    h: boolean;
  };

  /** Compact route entry in `tree.r` (`label` derives from `sc`, `weakestOverlap` from `Math.min(...o)`). */
  export type StoredTreeRoute = {
    /** Step SOC codes (1–3 moves). */
    s: string[];
    /** Weighted Jaccard overlap per move, rounded to 1e4. */
    o: number[];
    /** Route rating score [0, 1]. */
    sc: number;
  };

  export type StoredCareerPathTree = {
    /** Job metadata keyed by distinct step SOC. */
    j: Record<string, TreeJobMeta>;
    /** All valid routes (1–3 moves), sorted identically to `free`. */
    r: StoredTreeRoute[];
  };
  ```
  `SocCareerPathsSummary` adds `tree?: StoredCareerPathTree`. `CareerPathNode` adds `hasHardRequirement?: boolean`. `SocSkillsDoc` adds `hasHardRequirement?: boolean` and `requirementSources?: string[]`.
- **Closest-move reservation in `buildCareerPaths`:**
  1. Walk, rate, and sort all valid `1`–`3`-move routes identically to 6b.
  2. Find the `closestSameOrMore` `1`-move route: among `routes` with `socs.length === 1`, `startPay !== null && startPay > 0`, `endPay !== null && endPay >= startPay`, and `overlaps[0] >= CLOSE_OVERLAP` (`0.30`), pick the highest `Math.round(overlaps[0] * 100)`, breaking 2-decimal ties by `routes.indexOf` (`score` desc, then `byGainDesc`, then `soc` asc).
     - Note on counts: `"4 UK and 30 US"` in `docs/user-login-feature/user-login-feature.md` counted jobs where **no** free path started with any close move. Reserving the single `1`-move route with the 2-decimal near-tie rule changes **`21` UK** (including `6135` -> `6136 Senior care workers`, `0.43`, `+9.1%` over `6134` at `0.43`, `+5.1%`) and **`212` US** free `5`s — all printed in the dry run.
  3. Pick `closestSameOrMore` first into `free` (counting toward `perEnd` and `perFirst` so `PATH_MAX_PER_END_JOB = 2` and `PATH_MAX_PER_FIRST_STEP = 2` stay enforced), fill remaining slots via the existing two-pass loop, and sort `free` by `routes.indexOf`.
  4. Build `tree: { j, r }` whenever `routes.length > 0`.

### 2. Hard-Requirement Mapping (`scripts/career-map/hardRequirements.ts`, `scripts/career-map/sources.ts`)

- **US (`WID28LicenseSTallExport202410.mdb`):**
  - Read `license`, `licxocc`, and `LicXInd` via `mdb-reader` (MIT, zero native dependencies, `devDependencies` only).
  - Filter to active (`inactive === '0'`), non-industry-restricted (`!LicXInd`) records in the `51` jurisdictions (`stfips` `01`–`56`, `50` states + `DC`, excluding territories `60`, `66`, `69`, `72`, `78`) plus federal (`stfips === '00'`).
  - Map `8`-digit `occcode` (`'53201100'` -> `'53-2011.00'`) to `2018` SOC via `onetToSoc2018Map` (`scripts/career-map/onet.ts`, reused).
  - Flag a non-umbrella US SOC (`hasHardRequirement: true`) when `states.size >= 26` (`> 50%` of `51`) or one of its federal licences is on the hand-checked `US_FEDERAL_LICENCES` list (licence ids genuinely needed to do the job: FAA pilot certificates, USCG merchant mariner officer credentials and the like, each with a one-line reason). Unlisted federal rows never flag a job, so the quirks below don't ship. Record concise `requirementSources` (e.g. `Licensed in 51 states (e.g. Registered Nurse (RN))` or `Federal licence (e.g. Airline Transport Pilot)`).
  - Aggregate `302` US umbrella groups from their detailed members using `widerPrefixes` (`scripts/career-map/onet.ts`, reused) and `DONOR_SHARE` (`0.5`, flagged when `>= 50%` of members have a hard requirement).
  - **Measured US results on `.emulator-seed/usa_soc_skills.ndjson` (`2024-10` MDB):**
    - **`155` of `809`** non-umbrella groups flagged + **`59` of `302`** umbrella groups flagged (`214` of `1,111` total).
    - **Key checks passed:** Physicians (`29-1215`), Registered Nurses (`29-1141`), Lawyers (`23-1011`), Pharmacists (`29-1051`), Dentists (`29-1021`), Accountants/CPAs (`13-2011`), Architects (`17-1011`), Teachers (`25-2021`), Electricians (`47-2111`), Plumbers (`47-2152`), Heavy Truck Drivers (`53-3032`), Airline Pilots (`53-2011`) -> `true`; Software Developers (`15-1252`), Retail Salespersons (`41-2031`, `23` states after `LicXInd`), Marketing Managers (`11-2021`, `25` after `LicXInd`), Sales Managers (`11-2022`, `11` after `LicXInd`), Cooks (`35-2014`), Waiters (`35-3031`), Cashiers (`41-2011`), Receptionists (`43-4171`) -> `false`.
    - **Data-quality protections & observed surprises:** The `>= 26`-state threshold drops single-state quirks, and excluding `LicXInd` drops industry-restricted licences (`41-2031` car dealers, `11-2021` boxing promoters, `11-2022` seed dealers/money transmitters). Remaining ARC legacy/autocoder quirks in the `2024-10` export (noted in `ARC Licenses Review and Processing.docx`): `31-9092 Medical Assistants` carries 3 federal USCG maritime rows (`occcode = '31909200'` typo), `29-9021 Health Information Technologists` carries `Midwife`, `29-2036 Medical Dosimetrists` carries `Respiratory Therapist`, `43-9041 Insurance Claims Clerks` carries `Insurance Producer`, and `11-3031` / `13-1082` / `13-1199` / `19-4099` / `49-2091` / `51-9199` carry 1–2 niche federal certificates (`Customs Broker`, `Weather Observer`, `Ship Radar Endorsement`, `Parachute Rigger`). The federal ones are dropped by `US_FEDERAL_LICENCES`. For the state ones, the implementation reports which (if any) actually reach `>= 26` states and so flip a flag, and corrects those mappings with a hand-checked exclusion list (`US_LICENCE_MAPPING_EXCLUSIONS`, licence id + occcode, with a reason), re-measuring the `155` / `59` counts.
    - **No separate US Firestore collection:** raw US state rows (`11,752` rows) are never queried at runtime; `hasHardRequirement` and `requirementSources` live directly on `usa_soc_skills` just like O\*NET crosswalk `occupations`.
- **UK (`uk_regulated_professions` + `uk_soc_skills`):**
  - Fetch/save OGL v3.0 RPR views (`licensing`, `certification`, `accreditation`) via `--fetch-rpr` to `~/amiunderpaid-data/govuk/regulated-professions/`, writing atomically only after HTTP `200` and verifying expected profession markup (`rpr-listing__profession-title`), so failed/changed fetches leave existing snapshots untouched.
  - Write `281` docs to `uk_regulated_professions` (`uk-${slug}-2026`), `allow read, write: if false;` in `firestore.rules`, tested in `tests/firestore.spec.ts`, added to `SEED_COLLECTIONS` in `scripts/emulator-seed.ts`.
  - Match UK/England `licensing` entries, plus `certification` (protected-title) entries only where the SOC unit group is defined by that title (`RPR_CERTIFICATION_DEFINES_GROUP`, hand-checked; Josh 30 Dec 2026: `2121` Civil engineers is not flagged by `Chartered Civil Engineer`). Candidate SOCs before that rule: (`1241`, `2113`, `2114`, `2121`, `2211`–`2259`, `2313`–`2321`, `2411`–`2419`, `2451`, `2461`, `2483`, `3211`–`3240`, `3511`, `3512`, `3520`, `3581`, `3582`, `5212`, `5315`, `5319`, `5431`, `6132`, `6133`, `6213`, `8152`, `8215`, `8231`, `8232`, `9231`) without devolved-only care-worker false positives (`6135`) or `"Architect"` -> `2133` collisions.
  - Add hand-checked GOV.UK statutory additions omitted by RPR (`8211` HGV Cat C/C+E + CPC, `8212` Bus/Coach Cat D/D1 + CPC via `https://www.gov.uk/become-lorry-bus-driver`; `8213` Taxi/private hire via `https://www.gov.uk/taxi-driver-licence`) plus expected professional-body groups (`2224`, `2421`, `2422`, `2423`, `2435`, `2452`, `2453`, `2454`), keeping legal requirements and professional-body groups clearly separated in `requirementSources` and the dry run (`62` legal + `8` professional-body SOCs before the `certification` rule; re-measure after it and update the filter table below).

### 3. Updated Filter Data Check (`No hard requirements`, `.emulator-seed/`, 30 Dec 2026)

| Filter                                                | Median routes left (UK / US)              | Jobs left with none (UK / US)      |
| ----------------------------------------------------- | ----------------------------------------- | ---------------------------------- |
| Baseline (`paths.tree.r` total)                       | 171 / 262                                 | 0 / 0 (among 388 / 776 with paths) |
| Biggest pay cut on the way `<= 10% / 20% / 30% / 40%` | 60 / 61 · 93 / 98 · 129 / 140 · 153 / 193 | 20 / 61 · 10 / 31 · 7 / 11 · 3 / 3 |
| Same pay or more at the end                           | 93 / 155                                  | 30 / 21                            |
| No managing people (`m === false`)                    | 123 / 244                                 | 10 / 1                             |
| Fewer big changes (`<= 1` below `0.3`)                | 13 / 51                                   | 0 / 0                              |
| **No hard requirements (`h === false`)**              | **97 / 105** (before the review fixes)    | **10 / 11**                        |

The implementation re-measures this table after the `certification` and federal fixes, and checks why three rows differ slightly from the decisions doc (same pay `93` vs `94`, fewer big changes `13` vs `14`, pay cut `<= 30%` `129` vs `130`: likely the `1e4` overlap rounding at the `0.3` boundary, which must not change any filter result; if it does, round so it doesn't).

### 4. Request Isolation (`server/utils/consumer/paths.ts`)

`getConsumerPaths(account)` continues to read `stored.free`, `stored.moreRoutes`, and `stored.moreEndJobs` only, never returning `stored.tree` or locked routes. Tested explicitly in `server/utils/consumer/tests/paths.spec.ts` with a `SocSkillsDoc` carrying a populated `paths.tree`.

## Risks / Trade-offs

- **ARC `WID28LicenseSTallExport202410.mdb` legacy O\*NET mappings:** A handful of codes (`31-9092`, `29-9021`, `29-2036`, `43-9041`) reflect ARC's 2010/autocoder O*NET assignments. Printing all flagged US federal entries and sample state-flagged entries in the dry run gives Josh full visibility before `--execute`.
- **Closest-move `21` UK / `212` US live changes:** Printing every changed free `5` in the dry run lets Josh review `6135 -> 6136` and every other changed UK/US job before production writes.

## Implementation notes (Claude, 30 Dec 2026)

What the build found and changed against the plan above, all in `scripts/career-map/hardRequirements.ts` unless named:

- **UK matching is a hand-checked table, not embeddings.** `RPR_ENTRY_SOCS` matches every register entry covering England (203 licensing + certification entries in the snapshot) to SOC 2020 groups, checked against the ONS coding index, and marks each `whole` (the group's job needs it: flagged) or `part` (only some of the group's jobs need it: listed in the dry run, not flagged). An entry missing from the table is printed as unmatched, so a new register entry can't flag anything unseen. No `bge-small` fallback: a 0.85 title match can't tell a group's whole job from a niche role inside it.
- **`part` examples:** Registered Gas Engineer on `5315` (plumbers in the same group need none), street works on `8152`, boatmasters on `8232`, early years qualifications (only staff counted in ratios), Appointed Doctor (a niche doctor role; Medical Practitioner flags `2211`/`2212`). The dry run lists all 67.
- **Protected titles that define their group** (Josh's rule): the HCPC titles (`2221`, `2222`, `2223`, `2225`, `2226`, `2254`, `2255`, `2256`), Architect `2451`, Pharmacy Technician `3212`, Environmental Health Practitioner `2483`, Chartered Management Accountant `2421`. Chartered Civil Engineer leaves `2121` unflagged.
- **Professional-body groups** reduced by the same rule to the groups whose title is the qualification: `2421` Chartered and certified accountants, `2435` Professional/Chartered company secretaries, `2454` Chartered surveyors. Dropped from the proposal's list: `2224`, `2422`, `2423`, `2453` (groups wider than the qualification) and `2452`, which isn't a SOC 2020 code.
- **The register lists HGV/PSV drivers itself** (Driver CPC, `professional-driver-of-large-vehicles-hgvpsv`), so `8211`/`8212` carry both it and the DVLA licence line; `8213` comes from the GOV.UK taxi licence page only.
- **US state exclusions are per group** (`US_STATE_LICENCE_EXCLUSIONS`, 45 groups with a reason each), not per licence id + occcode: reviewing every flagged group's commonest licences showed whole groups whose count comes from another job's licences (`29-2036` from respiratory therapists, `29-9021`/`29-9093` from midwives, `43-9041`/`13-2053`/`13-1032` from insurance agents, `31-9091` from dental hygienists, `53-3053` from CDLs) or from licences only some of the group need (the `17-2xxx` engineers, `13-2011` only for CPAs, `11-9111` only for nursing home administrators, "all other" groups). Federal licences still count for an excluded group.
- **US licence types:** licence type 2 ("tied to business") is not a person's licence and is ignored, beside inactive and `LicXInd` rows.
- **Federal list** (`US_FEDERAL_LICENCES`, 19 ids): FAA pilot and air traffic control certificates, USCG officer and merchant mariner credentials, the NRC reactor operator licence, and the medical and nursing rows. Ignored: the A&P mechanic certificate (a mechanic can work under a certificated one), radio operator permits, the securities principal exams, and every miscoded row.
- **Tree overlaps are rounded down** to 4 decimals (`treeOverlap`), so no move crosses `CLOSE_OVERLAP` by rounding.
- **`mdb-reader` 4.0.0** (MIT, the current release), a dev dependency read only by `scripts/career-map/sources.ts`.
- **Wording:** a US source line reads `Licensed in 49 of 51 (the 50 states and DC), e.g. Physician`.

### Measured on the local data (30 Dec 2026)

| Filter                                            | Median routes left (UK / US)              | Jobs left with none (UK / US)      |
| ------------------------------------------------- | ----------------------------------------- | ---------------------------------- |
| Biggest pay cut on the way ≤10% / 20% / 30% / 40% | 60 / 61 · 93 / 98 · 129 / 140 · 153 / 187 | 20 / 61 · 10 / 31 · 7 / 11 · 3 / 3 |
| Same pay or more at the end                       | 93 / 154                                  | 30 / 21                            |
| No managing people                                | 123 / 244                                 | 10 / 1                             |
| Fewer big changes (at most one)                   | 13 / 51                                   | 0 / 0                              |
| No hard requirements                              | 117 / 147                                 | 2 / 3                              |

- 45 UK groups flagged (43 legal, 2 professional body only), 133 US (94 jobs, 39 umbrella groups).
- Trees: UK median 15.1 KB (max 40.2 KB), largest doc 219 KB; US median 22.4 KB (max 44.9 KB), largest doc 113 KB. UK writes in 3 batches, US in 6.
- Changed free fives: 21 UK (6135 gains Senior care worker), 211 US.
- The one-off differences from the decisions table (129 vs 130, 93 vs 94, 13 vs 14; US 187 vs 193) are the median: the import takes the lower middle value of an even count, the planning check took the mean of the two. The route counts themselves agree.
