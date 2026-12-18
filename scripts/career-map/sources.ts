/**
 * Reads the career map test's source files from ~/amiunderpaid-data: the ONS SOC 2020 coding
 * index (units and each entry's ISCO-08 code), ASHE Table 14.7a (full-time median annual pay)
 * and the ESCO v1.2.1 classification (English CSV).
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as XLSX from 'xlsx';
import { csvObjects } from './csv';
import type { EscoOccupation, EscoRelation, IndexEntry, Unit } from './map';
import { normaliseIsco } from './map';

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

type Row = unknown[];

const sheetRows = (workbook: XLSX.WorkBook, name: string): Row[] => {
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

export const escoOccupations = (records: Record<string, string>[]): EscoOccupation[] =>
  records.flatMap((record) => {
    const isco = normaliseIsco(column(record, 'iscoGroup'));
    if (!isco) {
      return [];
    }
    const label = column(record, 'preferredLabel');
    const labels = [label, ...(record.altLabels ?? '').split('\n')]
      .map((label) => label.trim().toLowerCase())
      .filter(Boolean);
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

export const escoSkillLabels = (records: Record<string, string>[]): Map<string, string> =>
  new Map(
    records.map((record) => [column(record, 'conceptUri'), column(record, 'preferredLabel')])
  );

export type Sources = {
  units: Unit[];
  index: IndexCounts;
  medians: Map<string, number | null>;
  occupations: EscoOccupation[];
  relations: EscoRelation[];
  skillLabels: Map<string, string>;
};

const readCsv = (name: string): Record<string, string>[] =>
  csvObjects(readFileSync(join(SOURCE_FILES.esco, name), 'utf8'));

export const loadSources = (): Sources => {
  const codingIndex = XLSX.read(readFileSync(SOURCE_FILES.codingIndex));
  const ashe = XLSX.read(readFileSync(SOURCE_FILES.ashe));
  return {
    units: unitsFromFramework(sheetRows(codingIndex, 'SOC2020 framework')),
    index: countIndex(sheetRows(codingIndex, 'SOC2020 coding index')),
    medians: mediansFromAshe(sheetRows(ashe, 'Full-Time')),
    occupations: escoOccupations(readCsv('occupations_en.csv')),
    relations: escoRelations(readCsv('occupationSkillRelations_en.csv')),
    skillLabels: escoSkillLabels(readCsv('skills_en.csv'))
  };
};
