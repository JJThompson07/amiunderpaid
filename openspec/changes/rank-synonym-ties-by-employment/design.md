## Context

`findSynonymMatches(country, title)` (`server/utils/engine/resolveRole.ts`) runs one `array-contains` query on `uk_job_groups` / `usa_job_groups` and returns the documents in Firestore's order, which is by document ID, so the lowest SOC code comes first. It has three callers:

- `resolveRole`: the first match wins and the rest become `alternatives`.
- `searchRoles` (`GET /v1/roles/search`): matches are added in order.
- `GET /api/engine/match-title`, which the consumer search (`useJobDictionary`) uses to tell one match from several. When there are several, its ambiguity modal lists them in this order, so the most likely group is offered first.

UK synonyms come from the ONS SOC 2020 coding index, which lists one title under several unit groups and tells them apart by industry. We don't have the searcher's industry. 2,336 UK titles are shared between groups; only one US title is (`senior digital solutions developer`: 15-1250, 15-1254).

`scripts/build-soc-industry-map.ts` already reads the employment by occupation × industry that this change needs, from ONS ad hoc 3335 sheets JD21–JD25 (UK) and BLS OEWS `natsector_M2025_dl.xlsx` (US). It keeps only the largest industry per code. Both files are now in `~/amiunderpaid-data/` (`ons/adhoc-3335-employment-by-occupation-industry/` and `bls/oews/oesm25in4/`).

Pre-flight figures (2026-12-03, from those files, counting only the industry-division columns as the script does): UK 412 unit groups with employment; 1137 averages 156,696, 2134 averages 515,847. US 1,393 codes with employment; 15-1252 is 1,687,890.

## Goals / Non-Goals

**Goals:**

- Pick the most likely occupation when a title is ambiguous, using official data, with no extra request per resolution.
- One ordering for all three callers.
- Remove the one known bad synonym from production.

**Non-Goals:**

- Auditing the other 2,335 shared UK titles. The ordering gives each a sensible default, and the alternatives stay listed.
- Inferring industry from the request. The API has no industry parameter, so that would be a separate change.
- Changing the fuzzy tier, its confidence values, or the US `usa_job_groups` data.

## Decisions

**D1. Employment comes from the existing build script, written to its own generated file.** `buildUk` / `buildUs` already add up each code's employment per industry bucket. The total per code is the sum of its buckets: divided by the 5 years for the UK, and as-is for the US (one release). The script writes `shared/utils/socEmployment.data.ts` (`UK_SOC_EMPLOYMENT`, `US_SOC_EMPLOYMENT`: `Readonly<Record<string, number>>`, rounded to whole people) next to the existing industry table. It's a separate file because the industry table is imported by client code (`useLocationEngine`) and doesn't need roughly 1,800 more numbers. It's generated and excluded from coverage like `socIndustryMap.data.ts` (CODE_STANDARDS §8).

- _Alternative:_ store ASHE's "number of jobs" on `salary_benchmarks` when seeding. Rejected: it needs a seeder change and a production re-seed, and lookups would need a Firestore read per tied group.
- _Alternative:_ rank ties by the fuzzy search's score. Rejected: it costs an extra Algolia request per tied lookup, and relevance to the typed text says nothing about which occupation is more common.

**D2. The comparators live in `shared/utils/socEmployment.ts`.** `socEmployment(country, code): number | null` and `compareByEmployment(country)`: employment descending, codes without a figure after those with one, then code ascending. `compareSynonymGroups(country, title)` puts groups whose name contains every word of the title first (`groupNamesTitle`), then applies `compareByEmployment`. `findSynonymMatches` sorts its matches with it before returning, so all three callers get the order without changes of their own. Both are unit-tested directly (§8).

**D2a. A group named after the title beats a bigger one.** The before/after check (task 5.1) showed employment alone getting obvious cases wrong where the coding index lists a title under a large adjacent group: "accountant" went to book-keepers (4122) over chartered accountants (2421), "radiographer" to engineering technicians (3113) over medical radiographers (2254), and "artist" to graphic designers over artists. That happened on 55 shared titles. Words are compared by a rough stem (`-ies` → `-y`, then strip `-ing`/`-ers`/`-er`/`-es`/`-s`/`-e`), so "nurse" matches "Other nursing professionals" and "teacher" matches "teaching professionals". Plain plural matching sent those to Dental nurses and TEFL teachers. The stem only decides whether a group is named after the title; it never adds a group the synonym list doesn't already give.

- _Alternative:_ employment only (the first version of this change). Rejected for the cases above.
- _Alternative:_ a hand-kept word list (teacher → teaching). Rejected: the stem covers those and 13 more titles with no list to maintain.

**D3. US codes are matched as written.** `usa_job_groups` IDs (`15-1252`) are the OEWS `OCC_CODE` format, so no mapping is needed. Broad and minor groups (`15-1250`) have their own OEWS rows, so they get figures too.

**D4. The production data fix is a script with a dry run.** `scripts/remove-job-group-title.ts --country UK --code 1137 --title "software engineer"` reads the document and prints what would change (a dry run, the default). With `--execute` it applies one `FieldValue.arrayRemove`. It refuses if the title isn't present, or if no other group lists it, so the title never ends up unresolvable. This follows §10's rule that scripts which change production have a read-only dry run and an explicit flag for the write. The write is reversible with `arrayUnion`.

## Risks / Trade-offs

- **Resolution changes for 1,440 of the 2,335 shared UK titles** → intended. The PR lists a before/after sample for common titles (read-only, from production `uk_job_groups`) so the effect is visible before merge.
- **The stem is crude** → it can call a group "named after" a title by coincidence ("mariner" matches "Marine and waterways…", which happens to be right). It only reorders groups that already list the title as a synonym, so the worst case is a different listed group, never an unrelated one.
- **APS employment is survey-based and can be suppressed for small groups** → only the ordering uses it. A missing figure sorts last rather than failing.
- **The table goes stale** → it's regenerated with the industry table when ONS or BLS publish a new release. The script prints both summaries.
- **The client bundle** → `socEmployment.data.ts` is imported only by server code (`resolveRole.ts`); the comparator module is in `shared/` but nothing on the client imports it.
