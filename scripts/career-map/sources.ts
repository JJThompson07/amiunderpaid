/**
 * Reads the career map test's and the skills imports' source files from ~/amiunderpaid-data: the
 * ONS SOC 2020 coding index (units and each entry's ISCO-08 code), ASHE Table 14.7a (full-time
 * median annual pay), the ESCO v1.2.1 classification (English CSV) and, for the US import, the
 * ESCO–O*NET crosswalk and O*NET's O*NET-SOC 2019 to 2018 SOC crosswalk (openspec us-cv-skills), and
 * BLS's 2018 SOC Direct Match Title File for the US job titles (openspec other-roles).
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import MDBReader from 'mdb-reader';
import * as XLSX from 'xlsx';
import { csvObjects } from './csv';
import { RPR_REGULATION_TYPES } from './hardRequirements';
import type { UsLicenceTables } from './hardRequirements';
import type { EscoOccupation, EscoRelation, IndexEntry, Unit } from './map';
import { normaliseIsco } from './map';
import { parseBlsDirectMatchTitles } from './onet';
import type { BlsDirectMatchTitle } from './onet';
import { extractEscoSkillId } from '../../shared/utils/skills';
import type { EscoReuseLevel, EscoSkillType, RegulationType } from '../../shared/utils/skills';

const DATA = join(homedir(), 'amiunderpaid-data');

export const SOURCE_FILES = {
  codingIndex: join(
    DATA,
    'ons/soc2020-coding-index/soc2020volume2thecodingindexexcel03122025.xlsx'
  ),
  ashe: join(
    DATA,
    'ons/ashe/ashetable142026provisional/PROV - Occupation  SOC20 (4) Table 14.7a   Annual pay - Gross 2026.xlsx'
  ),
  esco: join(DATA, 'esco/v1.2.1')
};

/** The US import's crosswalks, downloaded 27 Dec 2026 (feature doc, "10c decisions"). */
export const ONET_SOURCE_FILES = {
  crosswalk: join(DATA, 'onet/esco-crosswalk-2026-12-27/ONET_Occupations_0_updated.csv'),
  soc2019To2018: join(DATA, 'onet/crosswalks-2026-12-27/2019_to_SOC_Crosswalk.xlsx')
};

/**
 * BLS's 2018 SOC Direct Match Title File (public domain), downloaded 28 Dec 2026 from
 * https://www.bls.gov/soc/2018/ (openspec other-roles): the US job titles.
 */
export const BLS_SOURCE_FILES = {
  directMatchTitles: join(
    DATA,
    'bls/soc-2018-direct-match-titles/soc_2018_direct_match_title_file.xlsx'
  )
};

/**
 * BLS's OEWS national estimates, May 2025 (public domain), downloaded to ~/amiunderpaid-data: only
 * its minor group rows are read, for the US job family names (openspec paths-grouped-web).
 */
export const OEWS_SOURCE_FILES = {
  national: join(DATA, 'bls/oews/oesm25nat/national_M2025_dl.xlsx')
};

/**
 * The Department of Labor's licensed-occupations data (CareerOneStop's License Finder), as ARC
 * publishes it: https://data.widcenter.org/wfinfodb/License/, all states, October 2024 export,
 * downloaded 30 Dec 2026 (openspec paths-whole-tree-data). US government open data.
 */
export const DOL_SOURCE_FILES = {
  licensedOccupations: join(DATA, 'dol/licensed-occupations/WID28LicenseSTallExport202410.mdb')
};

/**
 * The UK Regulated Professions Register's three search pages (OGL v3.0), saved by
 * `pnpm import:esco -- --fetch-rpr` (openspec paths-whole-tree-data).
 */
export const RPR_SOURCE_DIR = join(DATA, 'govuk/regulated-professions');

type Row = unknown[];

export const sheetRows = (workbook: XLSX.WorkBook, name: string): Row[] => {
  const sheet = workbook.Sheets[name];
  if (!sheet) {
    throw new Error(`Sheet "${name}" not found`);
  }
  return XLSX.utils.sheet_to_json<Row>(sheet, { header: 1 });
};

const UNIT_CODE = /^\d{4}$/;

/** The 412 unit groups from the "SOC2020 framework" sheet: code in column E, title in F. */
export const unitsFromFramework = (rows: Row[]): Unit[] =>
  rows
    .filter((row) => UNIT_CODE.test(String(row[4] ?? '')))
    .map((row) => {
      const soc = String(row[4]);
      return { soc, title: String(row[5] ?? '').trim(), major: Number(soc[0]) };
    });

export type IndexCounts = {
  rows: number;
  subUnits: number;
  entries: IndexEntry[];
  /** SOC unit → ISCO code → number of index entries. */
  iscoCounts: Map<string, Map<string, number>>;
};

/**
 * Counts the coding index's entries by SOC unit (column G) and ISCO-08 code (column M), and keeps
 * each entry's title in natural word order (column V) for the title join. The sub-unit
 * code is column H. Entries without a 4-digit SOC code or an ISCO code are skipped.
 */
export const countIndex = (rows: Row[]): IndexCounts => {
  const entries: IndexEntry[] = [];
  const iscoCounts = new Map<string, Map<string, number>>();
  const subUnits = new Set<string>();
  for (const row of rows.slice(1)) {
    const soc = String(row[6] ?? '');
    const isco = normaliseIsco(row[12]);
    if (!UNIT_CODE.test(soc) || !isco) {
      continue;
    }
    if (row[7] != null && row[7] !== '') {
      subUnits.add(String(row[7]));
    }
    entries.push({ soc, isco, title: String(row[21] ?? '') });
    const counts = iscoCounts.get(soc) ?? new Map<string, number>();
    counts.set(isco, (counts.get(isco) ?? 0) + 1);
    iscoCounts.set(soc, counts);
  }
  return { rows: entries.length, subUnits: subUnits.size, entries, iscoCounts };
};

/**
 * Median annual pay by SOC unit from ASHE Table 14.7a's "Full-Time" sheet: code in column B
 * (written `'2134`), median in column D. `x` (unreliable) and `..` (disclosive) read as null.
 */
export const mediansFromAshe = (rows: Row[]): Map<string, number | null> => {
  const medians = new Map<string, number | null>();
  for (const row of rows) {
    const soc = String(row[1] ?? '').replace(/^'/, '');
    if (UNIT_CODE.test(soc)) {
      medians.set(soc, typeof row[3] === 'number' ? row[3] : null);
    }
  }
  return medians;
};

const MINOR_CODE = /^\d{3}$/;

/**
 * The UK's 104 job families (SOC 2020 minor groups) from ASHE Table 14.7a's "All" sheet: the code
 * in column B (written `'113`), the name in column A (openspec paths-grouped-web).
 */
export const ukMinorGroupsFromAshe = (rows: Row[]): Map<string, string> => {
  const families = new Map<string, string>();
  for (const row of rows) {
    const code = String(row[1] ?? '')
      .trim()
      .replace(/^'/, '');
    if (MINOR_CODE.test(code)) {
      families.set(code, String(row[0] ?? '').trim());
    }
  }
  return families;
};

/**
 * The US's 94 job families (SOC 2018 minor groups) from the OEWS national file: the rows whose
 * `O_GROUP` is `minor`, by `OCC_CODE`, named by `OCC_TITLE`. Finds the columns by their headers.
 */
export const usMinorGroupsFromOews = (rows: Row[]): Map<string, string> => {
  const header = (rows[0] ?? []).map((cell) => String(cell ?? '').trim());
  const at = (name: string): number => {
    const index = header.indexOf(name);
    if (index < 0) {
      throw new Error(`OEWS file has no "${name}" column`);
    }
    return index;
  };
  const [code, title, group] = [at('OCC_CODE'), at('OCC_TITLE'), at('O_GROUP')];
  const families = new Map<string, string>();
  for (const row of rows.slice(1)) {
    if (String(row[group] ?? '').trim() === 'minor') {
      families.set(String(row[code] ?? '').trim(), String(row[title] ?? '').trim());
    }
  }
  return families;
};

/**
 * A column ESCO's file must have. `csvObjects` fills every header column, so a missing value means
 * the column itself is missing (e.g. renamed in a new ESCO release): stop rather than read blanks.
 */
const column = (record: Record<string, string>, name: string): string => {
  const value = record[name];
  if (value === undefined) {
    throw new Error(`ESCO file has no "${name}" column`);
  }
  return value;
};

/**
 * ESCO labels too generic to match index titles by: ESCO lists "driver" as an alternative label of
 * hearse driver, so the bare `Driver` entries in 8213, 8214 and 8219 matched it (career map test
 * and the 2c dry run, 18 Dec 2026). A label joins only when the dry run's label report shows it
 * matching titles in a unit it doesn't describe, and Josh agrees ("mover" was dropped: it decided
 * no title).
 */
export const IGNORED_ESCO_LABELS: ReadonlySet<string> = new Set(['driver']);

/**
 * ESCO's occupations with their preferred and alternative labels, lower case, minus the ignored
 * ones. An occupation left with no labels stays in its ISCO group for the ISCO join.
 */
export const escoOccupations = (
  records: Record<string, string>[],
  ignoredLabels: ReadonlySet<string> = IGNORED_ESCO_LABELS
): EscoOccupation[] =>
  records.flatMap((record) => {
    const isco = normaliseIsco(column(record, 'iscoGroup'));
    if (!isco) {
      return [];
    }
    const label = column(record, 'preferredLabel');
    const labels = [label, ...(record.altLabels ?? '').split('\n')]
      .map((label) => label.trim().toLowerCase())
      .filter((label) => label && !ignoredLabels.has(label));
    return [{ uri: column(record, 'conceptUri'), label, labels, isco }];
  });

export const escoRelations = (records: Record<string, string>[]): EscoRelation[] =>
  records
    .filter((record) => ['essential', 'optional'].includes(column(record, 'relationType')))
    .map((record) => ({
      occupationUri: column(record, 'occupationUri'),
      skillUri: column(record, 'skillUri'),
      essential: record.relationType === 'essential'
    }));

export type EscoSkillRecord = {
  conceptUri: string;
  skillId: string;
  preferredLabel: string;
  altLabels: string[];
  skillType: EscoSkillType;
  reuseLevel: EscoReuseLevel;
  description: string;
  modifiedDate: string;
};

const SKILL_TYPES: readonly EscoSkillType[] = ['skill/competence', 'knowledge', ''];
const REUSE_LEVELS: readonly EscoReuseLevel[] = [
  'sector-specific',
  'occupation-specific',
  'cross-sector',
  'transversal',
  ''
];

const oneOf = <T extends string>(value: string, allowed: readonly T[], name: string): T => {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`ESCO skill has an unknown ${name}: "${value}"`);
  }
  return value as T;
};

/**
 * ESCO's skills, one per concept URI. v1.2.1 lists 21 skills twice with the same label and
 * different `modifiedDate`s: the latest row wins.
 */
export const escoSkills = (records: Record<string, string>[]): EscoSkillRecord[] => {
  const byUri = new Map<string, EscoSkillRecord>();
  for (const record of records) {
    const conceptUri = column(record, 'conceptUri');
    const skill: EscoSkillRecord = {
      conceptUri,
      skillId: extractEscoSkillId(conceptUri),
      preferredLabel: column(record, 'preferredLabel'),
      altLabels: column(record, 'altLabels')
        .split('\n')
        .map((label) => label.trim())
        .filter(Boolean),
      skillType: oneOf(column(record, 'skillType'), SKILL_TYPES, 'skillType'),
      reuseLevel: oneOf(column(record, 'reuseLevel'), REUSE_LEVELS, 'reuseLevel'),
      description: column(record, 'description'),
      modifiedDate: column(record, 'modifiedDate')
    };
    const existing = byUri.get(conceptUri);
    if (!existing || skill.modifiedDate > existing.modifiedDate) {
      byUri.set(conceptUri, skill);
    }
  }
  return [...byUri.values()];
};

/** What the 2c import needs: the coding index and ESCO, without ASHE. */
export type SkillsSources = {
  units: Unit[];
  index: IndexCounts;
  occupations: EscoOccupation[];
  relations: EscoRelation[];
  skills: EscoSkillRecord[];
  skillLabels: Map<string, string>;
};

export type Sources = Omit<SkillsSources, 'skills'> & {
  medians: Map<string, number | null>;
};

const readCsv = (name: string): Record<string, string>[] =>
  csvObjects(readFileSync(join(SOURCE_FILES.esco, name), 'utf8'));

/** ESCO's occupations, their skill relations and the skills: what both imports read. */
export type EscoBase = Pick<SkillsSources, 'occupations' | 'relations' | 'skills' | 'skillLabels'>;

export const loadEscoBase = (
  ignoredLabels: ReadonlySet<string> = IGNORED_ESCO_LABELS
): EscoBase => {
  const skills = escoSkills(readCsv('skills_en.csv'));
  return {
    occupations: escoOccupations(readCsv('occupations_en.csv'), ignoredLabels),
    relations: escoRelations(readCsv('occupationSkillRelations_en.csv')),
    skills,
    skillLabels: new Map(skills.map((skill) => [skill.conceptUri, skill.preferredLabel]))
  };
};

export const loadSkillsSources = (
  ignoredLabels: ReadonlySet<string> = IGNORED_ESCO_LABELS
): SkillsSources => {
  const codingIndex = XLSX.read(readFileSync(SOURCE_FILES.codingIndex));
  return {
    units: unitsFromFramework(sheetRows(codingIndex, 'SOC2020 framework')),
    index: countIndex(sheetRows(codingIndex, 'SOC2020 coding index')),
    ...loadEscoBase(ignoredLabels)
  };
};

/** The US import's two crosswalk files, as text and as sheet rows. */
export const loadOnetFiles = (): { crosswalkCsv: string; soc2019Rows: Row[] } => {
  const workbook = XLSX.read(readFileSync(ONET_SOURCE_FILES.soc2019To2018));
  return {
    crosswalkCsv: readFileSync(ONET_SOURCE_FILES.crosswalk, 'utf8'),
    soc2019Rows: sheetRows(workbook, workbook.SheetNames[0]!)
  };
};

/** The US job titles, from the first sheet of BLS's title file. */
export const loadBlsDirectMatchTitles = (): BlsDirectMatchTitle[] => {
  const workbook = XLSX.read(readFileSync(BLS_SOURCE_FILES.directMatchTitles));
  return parseBlsDirectMatchTitles(sheetRows(workbook, workbook.SheetNames[0]!));
};

export const loadSources = (): Sources => {
  const { units, index, occupations, relations, skillLabels } = loadSkillsSources();
  const ashe = XLSX.read(readFileSync(SOURCE_FILES.ashe));
  const medians = mediansFromAshe(sheetRows(ashe, 'Full-Time'));
  return { units, index, medians, occupations, relations, skillLabels };
};

/** The UK job families, from the ASHE workbook the pay already comes from. */
export const loadUkMinorGroups = (): Map<string, string> =>
  ukMinorGroupsFromAshe(sheetRows(XLSX.read(readFileSync(SOURCE_FILES.ashe)), 'All'));

/** The US job families, from the first sheet of the OEWS national file. */
export const loadUsMinorGroups = (): Map<string, string> => {
  const workbook = XLSX.read(readFileSync(OEWS_SOURCE_FILES.national));
  return usMinorGroupsFromOews(sheetRows(workbook, workbook.SheetNames[0]!));
};

const missing = (path: string, how: string): Error => new Error(`${path} is missing: ${how}`);

/** The licence export's three tables the hard requirements read (`usHardRequirements`). */
export const loadUsLicenceTables = (
  path = DOL_SOURCE_FILES.licensedOccupations
): UsLicenceTables => {
  if (!existsSync(path)) {
    throw missing(
      path,
      'download WID28LicenseSTallExport202410.zip from https://data.widcenter.org/wfinfodb/License/ and unzip it there.'
    );
  }
  const reader = new MDBReader(readFileSync(path));
  const rows = (name: string): Record<string, unknown>[] =>
    reader.getTable(name).getData() as Record<string, unknown>[];
  const text = (row: Record<string, unknown>, key: string): string => String(row[key] ?? '');
  return {
    license: rows('license').map((row) => ({
      stfips: text(row, 'stfips'),
      licenseid: text(row, 'licenseid'),
      lictitle: text(row, 'lictitle'),
      licensetype: text(row, 'licensetype'),
      inactive: text(row, 'inactive')
    })),
    licxocc: rows('licxocc').map((row) => ({
      stfips: text(row, 'stfips'),
      licenseid: text(row, 'licenseid'),
      occcode: text(row, 'occcode')
    })),
    licXInd: rows('LicXInd').map((row) => ({
      stfips: text(row, 'stfips'),
      licenseid: text(row, 'licenseid')
    }))
  };
};

/** Where the register's page for one kind of regulation is saved. */
export const rprSnapshotPath = (type: RegulationType, dir = RPR_SOURCE_DIR): string =>
  join(dir, `${type}.html`);

/** The register's three saved search pages, never fetched here. */
export const loadRegulatedProfessionsHtml = (
  dir = RPR_SOURCE_DIR
): Record<RegulationType, string> => {
  const pages = {} as Record<RegulationType, string>;
  for (const type of RPR_REGULATION_TYPES) {
    const path = rprSnapshotPath(type, dir);
    if (!existsSync(path)) {
      throw missing(path, 'run `pnpm import:esco -- --fetch-rpr` first.');
    }
    pages[type] = readFileSync(path, 'utf8');
  }
  return pages;
};
