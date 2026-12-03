## 1. Pre-flight

- [x] 1.1 Confirm both source files are on disk (`~/amiunderpaid-data/ons/adhoc-3335-employment-by-occupation-industry/4digitsocby2digitindustryfinal20112025.xlsx`, `~/amiunderpaid-data/bls/oews/oesm25in4/natsector_M2025_dl.xlsx`), and that re-running the unchanged script on them reproduces the committed `shared/utils/socIndustryMap.data.ts` byte for byte (`git diff --exit-code`). This proves they're the files the table was built from.
- [x] 1.2 Read-only check against production with a `.tmp-*.mts` script (deleted afterwards): `uk_job_groups/1137.titles` contains `software engineer`, `2134.titles` contains it too, and record the count of titles shared by more than one UK and US group.

## 2. Employment table

- [x] 2.1 Extend `scripts/build-soc-industry-map.ts` to also write `shared/utils/socEmployment.data.ts` (`UK_SOC_EMPLOYMENT`: total ÷ the number of UK sheets, rounded; `US_SOC_EMPLOYMENT`: total across sectors, rounded; codes with no counted employment left out), with the same "generated, do not edit" header and a printed summary.
- [x] 2.2 Run it on the two files and commit both outputs. `socIndustryMap.data.ts` must be unchanged. Spot-check 1137 ≈ 156,696, 2134 ≈ 515,847, 15-1252 = 1,687,890.
- [x] 2.3 Add `shared/utils/socEmployment.data.ts` to `coverage.exclude` in `vitest.config.ts`, with the same comment style as the industry table.

## 3. Ordering

- [x] 3.1 Add `shared/utils/socEmployment.ts`: `socEmployment(country, code)` and `compareByEmployment(country)` (employment descending, codes without a figure last, then code ascending).
- [x] 3.2 Unit tests in `shared/utils/tests/socEmployment.spec.ts`: UK and USA lookups, an unknown code, the full ordering (higher first, missing last, ties by code), and 2134 before 1137 on the real table.
- [x] 3.3 `findSynonymMatches` sorts its matches with `compareByEmployment(country)` before returning.
- [x] 3.4 Update `server/utils/engine/tests/resolveRole.spec.ts` (and the `searchRoles` / `match-title` tests that assert synonym order): the mocked Firestore returns `1137` then `2134` for `software engineer`; `resolveRole` picks `2134` with `1137` as an alternative; `searchRoles` lists `2134` first; a code without a figure sorts last.
- [x] 3.5 Name tier (design D2a): `groupNamesTitle` and `compareSynonymGroups` in `shared/utils/socEmployment.ts`, used by `findSynonymMatches`, with unit tests (accountant → 2421, nurse/teacher stems, software engineer still by employment) and a `resolveRole` case.

## 4. Production data fix

- [x] 4.1 Add `scripts/remove-job-group-title.ts` (`--country`, `--code`, `--title`, dry run by default, `--execute` to write one `arrayRemove`). It refuses when the title isn't on that group, or when no other group of that country lists it. Unit-test its pure checks in `scripts/tests/`.
- [x] 4.2 Dry run against production for `UK 1137 "software engineer"` and show the user the output.
- [x] 4.3 **Only with the user's explicit go-ahead:** run with `--execute`, then re-read the document to confirm the title is gone and 2134 still lists it. Re-adding it with `arrayUnion` undoes it.

## 5. Verification

- [x] 5.1 In local dev (emulators), resolve a sample of common shared titles before and after (e.g. software engineer, director, manager, accountant, nurse, teacher, engineer) through `/api/engine/match-title` and the playground, and put the before/after table in the PR.
- [x] 5.2 `pnpm test:verify`, then `agy-pr-review -p -b feature/benchmarkmyrole-api` to APPROVE AND MERGE; fix real findings as their own commits.
