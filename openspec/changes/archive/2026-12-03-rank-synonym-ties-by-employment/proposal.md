## Why

When an exact job-title synonym is listed under more than one occupation group, role resolution takes whichever group Firestore returns first, which is the lowest SOC code. "software engineer" is listed under UK SOC 1137 (IT directors n.e.c.) and 2134 (programmers and software development professionals), so it resolves to 1137. A £60,000 London salary is then compared with a £121,997 IT-director median and scores MCA 25 (checked in the local playground on 2026-12-03). The problem is systemic: 2,336 UK titles are listed under more than one group (read-only production check, 2026-12-03; "director" alone is under 22). Lowest-code-first favours SOC major group 1 (managers and directors) for all of them. It has to be fixed before the BenchmarkMyRole API launches, because the API sells exactly this resolution.

## What Changes

- `scripts/build-soc-industry-map.ts` also writes the average employment of every SOC code to a new static table, `shared/utils/socEmployment.data.ts`. It uses the same inputs the script already reads: ONS ad hoc 3335 (APS 2021–2025, averaged over the five years) for the UK, and BLS OEWS May 2025 `TOT_EMP` summed across sectors for the USA.
- `findSynonymMatches` orders tied matches: a group whose name contains the title's words first (by word stem, so "nurse" matches "nursing"), then the most employed, then the SOC code, so the result is deterministic. Employment alone sent "accountant" to book-keepers and "radiographer" to engineering technicians; the name tier fixes those (decided with the user, 2026-12-03). It's the one function behind the engine's `resolveRole`, the API's `GET /v1/roles/search`, and `GET /api/engine/match-title`. The other matches stay as `alternatives`. A code with no employment figure sorts after every code that has one.
- One-off data fix: remove the stray `"software engineer"` entry from production `uk_job_groups/1137.titles`. It's a dry run first, and the write needs the user's go-ahead. With the ordering fix, "software engineer" already resolves to 2134. Removing the entry also stops 1137 being offered as an alternative for it.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `benchmark-engine`: the role resolution cascade's exact-synonym step chooses between groups that share a synonym by name match and then employment, not document order.
- `public-api`: `GET /v1/roles/search` lists synonym candidates in the same employment order.
- `soc-industry-mapping`: the build script also produces a per-SOC employment table from the same official sources.

## Impact

- **Code:** `scripts/build-soc-industry-map.ts`, new `shared/utils/socEmployment.data.ts` (generated, excluded from coverage like the other static lookup tables) and `shared/utils/socEmployment.ts` (lookup, name match and comparators, unit-tested), `server/utils/engine/resolveRole.ts`.
- **Behaviour:** resolution changes for every title listed under more than one group. That's intended, but it moves those roles' medians and MCA scores, on amiunderpaid result pages and in the API. Cached result pages pick it up on their next ISR revalidation.
- **Data:** one `arrayRemove` on production `uk_job_groups/1137`, with the user's approval. No collection schema changes and no re-seed.
- **No new external calls:** the ordering uses a static table, so no extra Firestore or Algolia reads.
