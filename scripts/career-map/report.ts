/**
 * Renders the career map test as one self-contained HTML page for Josh to click through: how many
 * SOC units ESCO covers under each join, then a ladder per field with each role's branches under
 * every join side by side.
 */
import type { Field } from './fields';
import type { Branch, Coverage, LadderRung, SocProfile, Unit } from './map';
import { CLOSE_OVERLAP, CORE_WEIGHT, coreSkillCount, USABLE_CORE_SKILLS } from './map';

export type JoinReport = {
  key: string;
  name: string;
  profiles: Map<string, SocProfile>;
  coverage: Coverage;
  quantiles: { quantile: number; score: number }[];
};

export type FieldReport = {
  field: Field;
  ladder: LadderRung[];
  /** Join key → SOC unit → branches. */
  branches: Map<string, Map<string, Branch[]>>;
};

export type ReportInput = {
  generated: string;
  index: { rows: number; subUnits: number };
  units: Map<string, Unit>;
  skillLabels: Map<string, string>;
  joins: JoinReport[];
  fields: FieldReport[];
  branchCount: number;
  /** The semantic title join's model and threshold, when that join ran. */
  semantic?: { model: string; threshold: number };
};

export const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Title-match counts can be fractional when one title matches several occupations. */
export const formatEntries = (entries: number): string =>
  Number.isInteger(entries) ? String(entries) : entries.toFixed(1);

export const formatPay = (median: number | null): string =>
  median === null ? 'not published' : `£${Math.round(median).toLocaleString('en-GB')}`;

const percent = (value: number): string => `${String(Math.round(value * 100))}%`;

const METHOD_NOTE: Record<SocProfile['method'], string> = {
  isco: 'through ISCO-08',
  title: 'by job title',
  'isco-fallback': 'no title matched, so through ISCO-08'
};

const unitName = (input: ReportInput, soc: string): string =>
  `${soc} ${escapeHtml(input.units.get(soc)?.title ?? 'unknown unit')}`;

const skillName = (input: ReportInput, skill: string): string =>
  escapeHtml(input.skillLabels.get(skill) ?? skill);

const topSkills = (input: ReportInput, profile: SocProfile, limit: number): string =>
  [...profile.skills]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([skill, weight]) => `${skillName(input, skill)} (${weight.toFixed(2)})`)
    .join(', ');

const renderBranch = (input: ReportInput, branch: Branch, field: Field): string => {
  const shared = branch.shared.map((entry) => skillName(input, entry.skill)).join(', ');
  const flags = [
    field.socs.includes(branch.soc) ? 'same field' : '',
    branch.identical ? 'identical skills' : ''
  ]
    .filter(Boolean)
    .join('; ');
  return `<tr><td>${unitName(input, branch.soc)}</td><td>${branch.score.toFixed(2)}</td><td>${branch.transfer.toFixed(2)}</td><td>${escapeHtml(flags)}</td><td class="small">${shared || '—'}</td></tr>`;
};

const renderSource = (profile: SocProfile): string => {
  if (profile.method === 'title') {
    const dropped = profile.rejected
      ? `, ${String(profile.rejected)} more turned away (another ISCO group, or too dissimilar)`
      : '';
    const matches = (profile.titleMatches ?? [])
      .slice(0, 20)
      .map((match) => `${match.label} (${formatEntries(match.entries)})`)
      .join(', ');
    return `<p><b>Titles matched:</b> ${percent(profile.matchedShare)} of the unit's index entries${dropped}. <span class="small">${escapeHtml(matches)}</span></p>`;
  }
  const isco = profile.iscoShares
    .map(
      (entry) =>
        `${entry.isco} ${percent(entry.share)}${entry.matched ? '' : ' (no ESCO occupations)'}`
    )
    .join(', ');
  const more = profile.occupations.length > 30 ? ', …' : '';
  return `<p><b>ISCO-08 codes in the coding index:</b> ${escapeHtml(isco) || 'none'}</p>
<p><b>ESCO occupations joined (${String(profile.occupations.length)}):</b> <span class="small">${escapeHtml(profile.occupations.slice(0, 30).join(', '))}${more}</span></p>`;
};

const renderJoinDetail = (
  input: ReportInput,
  report: FieldReport,
  join: JoinReport,
  soc: string
): string => {
  const profile = join.profiles.get(soc);
  if (!profile) {
    return `<div class="join"><h4>${escapeHtml(join.name)}</h4><p>No profile.</p></div>`;
  }
  const branches = report.branches.get(join.key)?.get(soc) ?? [];
  return `<div class="join"><h4>${escapeHtml(join.name)} <span class="small">(${METHOD_NOTE[profile.method]}, ${String(coreSkillCount(profile))} core skills)</span></h4>
${renderSource(profile)}
<p><b>Top skills:</b> <span class="small">${topSkills(input, profile, 12) || 'none'}</span></p>
<table><thead><tr><th>Branch</th><th>Overlap</th><th>Transfer</th><th>Note</th><th>Shared skills</th></tr></thead><tbody>
${branches.map((branch) => renderBranch(input, branch, report.field)).join('\n')}
</tbody></table></div>`;
};

const renderRung = (input: ReportInput, report: FieldReport, rung: LadderRung): string => {
  const cores = input.joins
    .map((join) => {
      const profile = join.profiles.get(rung.unit.soc);
      return `${escapeHtml(join.name)} ${String(profile ? coreSkillCount(profile) : 0)}`;
    })
    .join(' / ');
  const joins = input.joins
    .map((join) => renderJoinDetail(input, report, join, rung.unit.soc))
    .join('\n');
  return `<details><summary><span class="level">Level ${String(rung.skillLevel)}</span> ${unitName(input, rung.unit.soc)} · ${formatPay(rung.median)} · core skills: ${cores}</summary>
<div class="joins">${joins}</div>
</details>`;
};

const renderField = (input: ReportInput, report: FieldReport): string => `<section>
<h2>${escapeHtml(report.field.name)}</h2>
<p>Ladder, entry level first: SOC skill level, then ASHE 2026 provisional full-time median annual pay. Open a role for each join's skills and its branches (the ${String(input.branchCount)} units across all ${String(input.units.size)} whose skills overlap most).</p>
${report.ladder.map((rung) => renderRung(input, report, rung)).join('\n')}
</section>`;

const renderSemanticNote = (input: ReportInput): string =>
  input.semantic
    ? `<li><b>By job title, matched by meaning:</b> as the title join, but each index title is embedded with ${escapeHtml(input.semantic.model)} (run on this machine) and takes the ESCO occupation in its own ISCO-08 group whose name is most similar, when the cosine similarity is at least ${input.semantic.threshold.toFixed(2)}. An exact match scores 1, so every exact match is kept.</li>\n`
    : '';

const coverageRow = (label: string, values: string[]): string =>
  `<tr><td>${label}</td>${values.map((value) => `<td>${value}</td>`).join('')}</tr>`;

const ofUnits = (count: number, coverage: Coverage): string =>
  `<b>${String(count)}</b> of ${String(coverage.units)}`;

const titleOnly = (join: JoinReport, value: string): string => (join.key === 'isco' ? '—' : value);

const renderCoverage = (input: ReportInput): string => {
  const { joins } = input;
  const rows = [
    coverageRow(
      'Unit groups with any ESCO skills',
      joins.map((join) => ofUnits(join.coverage.withAnySkills, join.coverage))
    ),
    coverageRow(
      `Usable skills list (at least ${String(USABLE_CORE_SKILLS)} core skills, weight ≥ ${String(CORE_WEIGHT)})`,
      joins.map((join) => ofUnits(join.coverage.usable, join.coverage))
    ),
    coverageRow(
      'Joined by job title (the rest fall back to ISCO-08)',
      joins.map((join) => titleOnly(join, ofUnits(join.coverage.titleJoined, join.coverage)))
    ),
    coverageRow(
      'Titles turned away: matched only in another ISCO group, or below the similarity threshold',
      joins.map((join) => titleOnly(join, join.coverage.rejected.toLocaleString('en-GB')))
    ),
    coverageRow(
      'Distinct skills profiles',
      joins.map((join) => String(join.coverage.distinctProfiles))
    ),
    coverageRow(
      'Unit groups sharing an identical profile with another (ESCO can’t tell them apart)',
      joins.map((join) => `<b>${String(join.coverage.sharingProfile)}</b>`)
    ),
    coverageRow(
      'Spread of overlap over all pairs',
      joins.map((join) =>
        join.quantiles
          .map((entry) => `${percent(entry.quantile)} ≤ ${entry.score.toFixed(3)}`)
          .join(' · ')
      )
    )
  ];
  return `<table><thead><tr><th></th>${joins.map((join) => `<th>${escapeHtml(join.name)}</th>`).join('')}</tr></thead><tbody>
${rows.join('\n')}
</tbody></table>`;
};

export const renderReport = (input: ReportInput): string => `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<title>Career map test</title>
<style>
body { font: 15px/1.5 system-ui, sans-serif; max-width: 1400px; margin: 2rem auto; padding: 0 1rem; color: #1f2937; }
h1, h2, h4 { line-height: 1.2; }
h4 { margin: .6rem 0 .2rem; }
details { border: 1px solid #e5e7eb; border-radius: 6px; margin: .4rem 0; padding: .4rem .8rem; }
summary { cursor: pointer; }
.level { display: inline-block; min-width: 4.5rem; font-weight: 600; color: #4b5563; }
.joins { display: grid; grid-template-columns: repeat(auto-fit, minmax(20rem, 1fr)); gap: 1rem; }
table { border-collapse: collapse; width: 100%; margin: .5rem 0; }
th, td { text-align: left; vertical-align: top; border-bottom: 1px solid #f3f4f6; padding: .25rem .4rem; }
.small { font-size: 13px; color: #4b5563; }
.note { background: #fef9c3; padding: .6rem .8rem; border-radius: 6px; }
</style>
</head>
<body>
<h1>Career map test</h1>
<p class="small">Generated ${escapeHtml(input.generated)}. Local only, makes no API calls. This page uses the ESCO classification of the European Commission (v1.2.1), modified: ESCO occupations are grouped to SOC 2020 unit groups.</p>
<p>SOC 2020 coding index (version 13): ${input.index.rows.toLocaleString('en-GB')} entries in ${input.index.subUnits.toLocaleString('en-GB')} sub-unit groups and ${String(input.units.size)} unit groups.</p>

<h2>Coverage: the ${String(input.joins.length)} joins</h2>
<ul>
<li><b>Through ISCO-08:</b> each index entry carries an ISCO-08 code. A SOC unit gets the average skills of every ESCO occupation in its ISCO groups, mixed by entry share.</li>
<li><b>By job title:</b> an index title that exactly matches an ESCO occupation's name (preferred or alternative), in the same ISCO-08 group, brings that occupation's skills. A unit gets its matched occupations' skills, mixed by how many entries matched each. Units with no match fall back to the ISCO join.</li>
${renderSemanticNote(input)}</ul>
${renderCoverage(input)}

<h2>How it's scored</h2>
<ul>
<li>Each ESCO occupation's skills: essential = 1, optional = 0.5.</li>
<li>Overlap = weighted Jaccard (sum of the smaller weights over the sum of the larger).</li>
<li>Transfer factor = 0.1 for no overlap, rising in a straight line to 0.5 at overlap ${String(CLOSE_OVERLAP)} and above. The cut-off is a first guess for Josh to judge from the branches below.</li>
</ul>
<p class="note">Preparation level isn't in the ladder: neither ESCO nor the ONS files have one (O*NET's Job Zones would, once its licence check is done). Ties within a skill level are broken by median pay.</p>

${input.fields.map((report) => renderField(input, report)).join('\n')}
</body>
</html>
`;
