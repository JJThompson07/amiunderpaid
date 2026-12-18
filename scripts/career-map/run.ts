/**
 * Career map test (user-login-feature, "Before 2c: career map test"). Joins ESCO's occupations and
 * skills to the 412 SOC 2020 unit groups three ways (through ISCO-08, by exact job title, and by
 * job title matched by meaning with a local embedding model), then builds a ladder and branches
 * for software and for warehouse and logistics. Local only: no API calls. The first run downloads
 * the public embedding model (see embed.ts).
 *
 *   pnpm tsx scripts/career-map/run.ts
 *
 * Reads ~/amiunderpaid-data (see sources.ts) and writes scripts/career-map/results/career-map.html,
 * which is gitignored.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMBEDDING_MODEL, embedTexts } from './embed';
import { FIELDS } from './fields';
import {
  buildBranches,
  buildIscoProfiles,
  buildLadder,
  buildSocProfiles,
  buildTitleProfiles,
  coverageOf,
  exactTitleMatcher,
  overlapQuantiles,
  semanticTitleMatcher,
  titleKey
} from './map';
import type { SocProfile } from './map';
import { renderReport } from './report';
import type { FieldReport, JoinReport } from './report';
import { loadSources } from './sources';

const BRANCHES = 10;
/** Cosine similarity a title needs to take an ESCO occupation in the semantic join. */
const SEMANTIC_THRESHOLD = 0.85;
const RESULTS = join(process.cwd(), 'scripts/career-map/results');

const joinReport = (key: string, name: string, profiles: Map<string, SocProfile>): JoinReport => ({
  key,
  name,
  profiles,
  coverage: coverageOf([...profiles.values()]),
  quantiles: overlapQuantiles([...profiles.values()], [0.5, 0.9, 0.99])
});

const main = async (): Promise<void> => {
  const sources = loadSources();
  const units = new Map(sources.units.map((unit) => [unit.soc, unit]));
  const isco = buildSocProfiles(
    sources.units,
    sources.index.iscoCounts,
    buildIscoProfiles(sources.occupations, sources.relations)
  );
  const title = buildTitleProfiles(
    sources.units,
    sources.index.entries,
    exactTitleMatcher(sources.occupations),
    sources.relations,
    isco
  );
  const vectors = await embedTexts(
    [
      ...sources.index.entries.map((entry) => titleKey(entry.title)).filter(Boolean),
      ...sources.occupations.flatMap((occupation) => occupation.labels)
    ],
    RESULTS
  );
  const semantic = buildTitleProfiles(
    sources.units,
    sources.index.entries,
    semanticTitleMatcher(sources.occupations, vectors, SEMANTIC_THRESHOLD),
    sources.relations,
    isco
  );
  const joins = [
    joinReport('isco', 'Through ISCO-08', isco),
    joinReport('title', 'By exact job title', title),
    joinReport('semantic', 'By job title, by meaning', semantic)
  ];
  const fields: FieldReport[] = FIELDS.map((field) => {
    const missing = field.socs.filter((soc) => !units.has(soc));
    if (missing.length > 0) {
      throw new Error(`${field.name}: SOC codes not in the framework: ${missing.join(', ')}`);
    }
    return {
      field,
      ladder: buildLadder(
        field.socs.map((soc) => units.get(soc)!),
        sources.medians,
        isco
      ),
      branches: new Map(
        joins.map((entry) => [
          entry.key,
          new Map(field.socs.map((soc) => [soc, buildBranches(soc, entry.profiles, BRANCHES)]))
        ])
      )
    };
  });
  const html = renderReport({
    generated: new Date().toISOString(),
    index: sources.index,
    units,
    skillLabels: sources.skillLabels,
    joins,
    fields,
    branchCount: BRANCHES,
    semantic: { model: EMBEDDING_MODEL, threshold: SEMANTIC_THRESHOLD }
  });
  mkdirSync(RESULTS, { recursive: true });
  const out = join(RESULTS, 'career-map.html');
  writeFileSync(out, html);
  const summary = Object.fromEntries(joins.map((entry) => [entry.key, entry.coverage]));
  console.log(
    JSON.stringify(
      { index: { rows: sources.index.rows, subUnits: sources.index.subUnits }, ...summary },
      null,
      2
    )
  );
  console.log(`Wrote ${out}`);
};

await main();
