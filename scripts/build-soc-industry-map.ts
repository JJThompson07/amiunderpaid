// Builds shared/utils/socIndustryMap.data.ts, the static SOC → industry lookup behind
// resolveIndustryFromSoc() (openspec remove-adzuna-official-industry-trends, design D4), and
// shared/utils/socEmployment.data.ts, each code's average employment, which orders synonyms shared
// by several groups (openspec rank-synonym-ties-by-employment, design D1). Run
// manually when a new release of either table comes out, then commit the output: builds and
// requests never read the source files.
//
//   pnpm tsx scripts/build-soc-industry-map.ts <ons-3335.xlsx> <natsector_MYYYY_dl.xlsx>
//
// Sources (both downloaded by hand; BLS refuses scripted downloads):
// * UK: ONS ad hoc 3335, "Employment by 4-digit occupation and 2-digit industry codes, UK, 2011
//   to 2025" (Annual Population Survey), file 4digitsocby2digitindustryfinal20112025.xlsx,
//   https://www.ons.gov.uk/employmentandlabourmarket/peopleinwork/employmentandemployeetypes/adhocs/3335employmentby4digitoccupationand2digitindustrycodesuk2011to2025
//   Open Government Licence v3. Contains National Statistics data © Crown copyright 2026.
// * US: BLS Occupational Employment and Wage Statistics, May 2025, national industry-specific
//   estimates by NAICS sector (oesm25in4.zip → natsector_M2025_dl.xlsx),
//   https://www.bls.gov/oes/tables.htm. US government work, public domain.
//
// Each code maps to the industry where most of its workers are employed. A code whose largest
// employer group has no industry in shared/utils/industries.ts (e.g. US government, UK households)
// is written as an explicit null so it doesn't inherit its parent group's industry.
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { getIndustriesForCountry } from '../shared/utils/industries';

const OUTPUT = path.join(process.cwd(), 'shared/utils/socIndustryMap.data.ts');
const EMPLOYMENT_OUTPUT = path.join(process.cwd(), 'shared/utils/socEmployment.data.ts');
// SOC 2020 sheets only (JD11–JD20 use SOC 2010)
const UK_SHEETS = ['JD21', 'JD22', 'JD23', 'JD24', 'JD25'];

type Tally = Map<string, number>;
type SocMap = Record<string, string | null>;
type EmploymentMap = Record<string, number>;
type Built = { industry: SocMap; employment: EmploymentMap };

// SIC 2007 division → section
const SIC_SECTIONS: [number, number, string][] = [
  [1, 3, 'A'],
  [5, 9, 'B'],
  [10, 33, 'C'],
  [35, 35, 'D'],
  [36, 39, 'E'],
  [41, 43, 'F'],
  [45, 47, 'G'],
  [49, 53, 'H'],
  [55, 56, 'I'],
  [58, 63, 'J'],
  [64, 66, 'K'],
  [68, 68, 'L'],
  [69, 75, 'M'],
  [77, 82, 'N'],
  [84, 84, 'O'],
  [85, 85, 'P'],
  [86, 88, 'Q'],
  [90, 93, 'R'],
  [94, 96, 'S'],
  [97, 98, 'T'],
  [99, 99, 'U']
];

// Industry tag per UK bucket: a SIC section, or G45/G47 vs G46, which our taxonomy splits
const ukTagBySection = (): Map<string, string> => {
  const tags = new Map<string, string>();
  for (const { tag, uk } of getIndustriesForCountry('gb')) {
    const section = uk!.sicSection;
    if (section === 'G (45, 47)') {
      tags.set('G45', tag).set('G47', tag);
    } else if (section === 'G (46)') {
      tags.set('G46', tag);
    } else {
      for (const s of section.split(' & ')) {
        tags.set(s, tag);
      }
    }
  }
  return tags;
};

const ukBucket = (division: number, tags: Map<string, string>): string => {
  const section = SIC_SECTIONS.find(([from, to]) => division >= from && division <= to)?.[2];
  if (!section) {
    throw new Error(`Unknown SIC division ${division}`);
  }
  const key = section === 'G' ? `G${division}` : section;
  return tags.get(key) ?? `none:${section}`;
};

// US NAICS sector → industry tag; sectors with no US industry (11, 55, 99) are their own bucket
const US_SECTOR_TAGS: Record<string, string> = {
  '21': 'energy-oil-gas-jobs',
  '22': 'utilities-jobs',
  '23': 'trade-construction-jobs',
  '31-33': 'manufacturing-jobs',
  '42': 'wholesale-jobs',
  '44-45': 'retail-jobs',
  '48-49': 'logistics-warehouse-jobs',
  '51': 'it-jobs',
  '52': 'accounting-finance-jobs',
  '53': 'accounting-finance-jobs',
  '54': 'professional-services-jobs',
  '56': 'business-support-jobs',
  '61': 'teaching-jobs',
  '62': 'healthcare-nursing-jobs',
  '71': 'arts-entertainment-jobs',
  '72': 'hospitality-catering-jobs',
  '81': 'charity-voluntary-jobs'
};

const add = (tallies: Map<string, Tally>, code: string, bucket: string, value: number): void => {
  const tally = tallies.get(code) ?? new Map<string, number>();
  tally.set(bucket, (tally.get(bucket) ?? 0) + value);
  tallies.set(code, tally);
};

// The largest bucket's tag, null when that bucket has no industry; codes with no counted
// employment are left out so they fall back to their parent group
const modal = (tallies: Map<string, Tally>): SocMap => {
  const out: SocMap = {};
  for (const [code, tally] of [...tallies].sort(([a], [b]) => a.localeCompare(b))) {
    const [bucket, total] = [...tally].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    if (total > 0) {
      out[code] = bucket.startsWith('none:') ? null : bucket;
    }
  }
  return out;
};

// Each code's employment across all its buckets, divided by the number of periods it covers and
// rounded to whole people; codes with no counted employment are left out
const employment = (tallies: Map<string, Tally>, periods: number): EmploymentMap => {
  const out: EmploymentMap = {};
  for (const [code, tally] of [...tallies].sort(([a], [b]) => a.localeCompare(b))) {
    const total = [...tally.values()].reduce((sum, value) => sum + value, 0);
    // check the rounded average, so a tiny total can't be written as 0
    const average = Math.round(total / periods);
    if (average > 0) {
      out[code] = average;
    }
  }
  return out;
};

const buildUk = (file: string): Built => {
  const workbook = XLSX.read(fs.readFileSync(file));
  const tags = ukTagBySection();
  const tallies = new Map<string, Tally>();

  for (const name of UK_SHEETS) {
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name]!, { header: 1 });
    const headerIndex = rows.findIndex((row) => /^\d+ 01 /.test(String(row[2] ?? '')));
    if (headerIndex < 0) {
      throw new Error(`${name}: division header row not found`);
    }
    const divisions = rows[headerIndex]!.map((label) => /^\d+ (\d{2}) /.exec(String(label))?.[1]);

    for (const row of rows.slice(headerIndex + 1)) {
      const soc = /^(\d{4}) /.exec(String(row[1] ?? ''))?.[1];
      if (!soc) {
        continue;
      }
      row.forEach((cell, i) => {
        const division = divisions[i];
        // '*' (suppressed) and '-' (zero) count as nothing
        if (division && typeof cell === 'number') {
          const bucket = ukBucket(Number(division), tags);
          // Unit group, minor, sub-major and major group each get the same employment
          for (const len of [4, 3, 2, 1]) {
            add(tallies, soc.slice(0, len), bucket, cell);
          }
        }
      });
    }
  }
  // one sheet per APS year, so the average is over UK_SHEETS
  return { industry: modal(tallies), employment: employment(tallies, UK_SHEETS.length) };
};

type OewsRow = { OCC_CODE: string; O_GROUP: string; NAICS: string; TOT_EMP: number | string };

const buildUs = (file: string): Built => {
  const workbook = XLSX.read(fs.readFileSync(file));
  const rows = XLSX.utils.sheet_to_json<OewsRow>(workbook.Sheets[workbook.SheetNames[0]!]!);
  const tallies = new Map<string, Tally>();

  for (const row of rows) {
    // The all-occupations total has no single industry
    if (row.O_GROUP === 'total' || typeof row.TOT_EMP !== 'number') {
      continue;
    }
    add(tallies, row.OCC_CODE, US_SECTOR_TAGS[row.NAICS] ?? `none:${row.NAICS}`, row.TOT_EMP);
  }
  // one OEWS release, so the total across sectors is the employment
  return { industry: modal(tallies), employment: employment(tallies, 1) };
};

const toSource = (name: string, map: SocMap): string =>
  `export const ${name}: Readonly<Record<string, string | null>> = {\n${Object.entries(map)
    .map(([code, tag]) => `  '${code}': ${tag === null ? 'null' : `'${tag}'`}`)
    .join(',\n')}\n};\n`;

const [ukFile, usFile] = process.argv.slice(2);
if (!ukFile || !usFile) {
  console.error(
    'Usage: pnpm tsx scripts/build-soc-industry-map.ts <ons-3335.xlsx> <natsector_MYYYY_dl.xlsx>'
  );
  process.exit(1);
}

const { industry: uk, employment: ukEmployment } = buildUk(ukFile);
const { industry: us, employment: usEmployment } = buildUs(usFile);
fs.writeFileSync(
  OUTPUT,
  `// Generated by scripts/build-soc-industry-map.ts from ONS ad hoc 3335 (APS 2021–2025) and BLS
// OEWS May 2025 by NAICS sector. Do not edit by hand: re-run the script. null = the code's largest
// employer group has no industry in shared/utils/industries.ts.
${toSource('UK_SOC_INDUSTRY', uk)}
${toSource('US_SOC_INDUSTRY', us)}`
);

const summarise = (map: SocMap): string =>
  `${Object.keys(map).length} codes, ${Object.values(map).filter((t) => t === null).length} null`;
console.log(`UK: ${summarise(uk)}\nUS: ${summarise(us)}\nWrote ${OUTPUT}`);

const toEmploymentSource = (name: string, map: EmploymentMap): string =>
  `export const ${name}: Readonly<Record<string, number>> = {\n${Object.entries(map)
    .map(([code, value]) => `  '${code}': ${value}`)
    .join(',\n')}\n};\n`;

fs.writeFileSync(
  EMPLOYMENT_OUTPUT,
  `// Generated by scripts/build-soc-industry-map.ts from ONS ad hoc 3335 (APS 2021–2025, average of
// the five years) and BLS OEWS May 2025 (total across NAICS sectors). Do not edit by hand: re-run
// the script. Average employment per occupation code, whole people; codes with no counted
// employment are absent.
${toEmploymentSource('UK_SOC_EMPLOYMENT', ukEmployment)}
${toEmploymentSource('US_SOC_EMPLOYMENT', usEmployment)}`
);
console.log(
  `UK employment: ${Object.keys(ukEmployment).length} codes\nUS employment: ${Object.keys(usEmployment).length} codes\nWrote ${EMPLOYMENT_OUTPUT}`
);
