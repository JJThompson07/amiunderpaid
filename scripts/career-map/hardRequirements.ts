/**
 * Which jobs can't be done without a licence or a required qualification (openspec
 * paths-whole-tree-data, the "No hard requirements" filter; Josh, 30 Dec 2026). A degree that is
 * only typical doesn't count; trades do.
 *
 * - US: the Department of Labor's licensed-occupations data (CareerOneStop's License Finder, as
 *   ARC publishes it), licences by state coded to O*NET jobs. A job counts when at least
 *   `US_MIN_STATES` of the 50 states and DC license it, or it needs a federal licence on the
 *   hand-checked `US_FEDERAL_LICENCES` list.
 * - UK: the government's Regulated Professions Register (OGL v3.0), matched to SOC 2020 groups by
 *   the hand-checked `RPR_ENTRY_SOCS` table, plus required licences the register leaves out
 *   (`UK_EXTRA_REQUIREMENTS`) and groups where a professional body's qualification defines the job
 *   (`UK_PROFESSIONAL_BODY_GROUPS`). A protected title ("certification") counts only where the
 *   group is defined by the title (Josh, 30 Dec): "Chartered Civil Engineer" doesn't flag 2121.
 *
 * A group counts only when the requirement covers (nearly) the whole group's job. A requirement
 * that covers only some of a group's jobs (`part`) is listed in the dry run for Josh, not flagged.
 */
import {
  isUsUmbrellaSoc,
  titleMatcher,
  ukRegulatedProfessionDocId
} from '../../shared/utils/skills';
import type {
  RegulationType,
  TreeRequirementReason,
  UkRegulatedProfessionDoc
} from '../../shared/utils/skills';
import { DONOR_SHARE, widerPrefixes } from './onet';

// ---------------------------------------------------------------------------------------------
// The example licence

/** One changed example licence, for the dry run (openspec paths-unlock). */
export type ChangedExample = { soc: string; before: string; after: string };

const isAllCaps = (title: string): boolean => /[A-Z]/.test(title) && title === title.toUpperCase();

/**
 * The licence to name as a group's example (openspec paths-unlock): one whose name matches the
 * group's title first (Physician Assistants: "Physician Assistant", not the commoner "Physician"),
 * then the commonest. Among matching names, one held in more than one state wins over a one-off,
 * and a mixed-case name over an ALL-CAPS one. With no name matching, the commonest, as before.
 */
export const pickExampleLicence = (
  groupTitle: string,
  counts: ReadonlyMap<string, number>
): string => {
  const matchOf = titleMatcher(groupTitle);
  const all = [...counts].map(([title, count]) => ({ title, count, ...matchOf(title) }));
  const commonest = [...all].sort((a, b) => b.count - a.count || a.title.localeCompare(b.title));
  let matching = all.filter((entry) => entry.field > 0);
  if (matching.some((entry) => entry.count >= 2)) {
    matching = matching.filter((entry) => entry.count >= 2);
  }
  const best = matching.sort(
    (a, b) =>
      b.field - a.field ||
      b.shared - a.shared ||
      Number(isAllCaps(a.title)) - Number(isAllCaps(b.title)) ||
      b.count - a.count ||
      a.extra - b.extra ||
      a.title.localeCompare(b.title)
  )[0];
  return (best ?? commonest[0])?.title ?? '';
};

const countsOf = (values: readonly string[]): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return counts;
};

// ---------------------------------------------------------------------------------------------
// US

/** Where the US licence data comes from (scripts/career-map/sources.ts), linked from each reason. */
export const US_LICENCE_SOURCE_URL = 'https://data.widcenter.org/wfinfodb/License/';

/** More than half of the 50 states and DC. */
export const US_MIN_STATES = 26;

/** The 50 states and DC by FIPS code: territories (60, 66, 69, 72, 78) don't count. */
const US_STATE_FIPS = new Set(
  [
    1, 2, 4, 5, 6, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
    30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 44, 45, 46, 47, 48, 49, 50, 51, 53, 54, 55,
    56
  ].map((code) => String(code).padStart(2, '0'))
);

const FEDERAL_FIPS = '00';

/**
 * Federal licences a job can't be done without, by the export's licence id, each with why. Every
 * other federal row is ignored: some are niche (customs broker, weather observer, parachute
 * rigger), some sit on the wrong job in the export (a ship's second mate coded as an athlete,
 * assistant engineers as medical assistants), and some are optional for the job (an aircraft
 * mechanic can work under a licensed one). Checked against the 2024-10 export, 30 Dec 2026.
 */
export const US_FEDERAL_LICENCES: Readonly<Record<string, string>> = {
  '02': 'FAA airline transport pilot certificate',
  '08': 'FAA commercial pilot certificate',
  '18': 'FAA air traffic control tower operator certificate',
  '03': 'USCG merchant mariner credential (able seaman)',
  '33': 'USCG merchant mariner credential',
  '34': 'USCG deck officer licence',
  '36': 'USCG master licence',
  '37': 'USCG chief mate licence',
  '39': 'USCG third mate licence',
  '40': 'USCG master licence',
  '44': 'USCG ship pilot licence',
  '45': 'USCG engineering officer licence',
  '46': 'USCG chief engineer licence',
  '50': 'USCG chief engineer licence',
  '51': 'USCG chief engineer licence',
  '53': 'USCG designated duty engineer licence',
  '10': 'NRC nuclear reactor operator licence',
  '60': 'Medical licence',
  '61': 'Nursing licence'
};

const MISCODED = 'its state licences belong to another job (coded to it in the export)';
const PART = "only some of the group's jobs need the licence";
const ENGINEERS =
  'most engineers work without a professional engineer licence (only those who sign off work)';

/**
 * Groups whose state count doesn't stand for a requirement, checked by hand against each flagged
 * group's commonest licences in the 2024-10 export (30 Dec 2026). Federal licences still count.
 */
export const US_STATE_LICENCE_EXCLUSIONS: Readonly<Record<string, string>> = {
  '11-9021': "contractors' licences, held by the business",
  '11-9111': 'only nursing home administrators need one',
  '13-1011': PART,
  '13-1032': MISCODED,
  '13-1041': MISCODED,
  '13-2011': 'only certified public accountants need one',
  '13-2052': 'only advisors who manage investments need one (Josh, 30 Dec 2026)',
  '13-2053': MISCODED,
  '13-2072': 'only mortgage loan officers need one (Josh, 30 Dec 2026)',
  '17-2011': ENGINEERS,
  '17-2021': ENGINEERS,
  '17-2031': ENGINEERS,
  '17-2041': ENGINEERS,
  '17-2051': ENGINEERS,
  '17-2061': ENGINEERS,
  '17-2071': ENGINEERS,
  '17-2072': ENGINEERS,
  '17-2081': ENGINEERS,
  '17-2111': ENGINEERS,
  '17-2112': ENGINEERS,
  '17-2121': ENGINEERS,
  '17-2131': ENGINEERS,
  '17-2141': ENGINEERS,
  '17-2151': ENGINEERS,
  '17-2161': ENGINEERS,
  '17-2171': ENGINEERS,
  '17-2199': ENGINEERS,
  '19-2042': 'only geologists who sign off work need one',
  '19-3032': 'organisational psychologists mostly work unlicensed',
  '19-3039': PART,
  '19-4042': PART,
  '25-1194': PART,
  '25-3011': 'adult education teachers mostly need no teaching licence',
  '27-2021': 'only combat sports and racing license competitors',
  '27-2023': 'only combat sports license officials',
  '29-1299': PART,
  '29-2036': MISCODED,
  '29-2099': MISCODED,
  '29-9021': MISCODED,
  '29-9093': MISCODED,
  '29-9099': PART,
  '31-1131': 'only nursing assistants in nursing homes need certification (Josh, 30 Dec 2026)',
  '31-9091': MISCODED,
  '31-9092': MISCODED,
  '39-9099': PART,
  '43-9041': MISCODED,
  '47-2151': MISCODED,
  '53-3053': 'a CDL is for buses and trucks, not cars'
};

/** The export's licence types that aren't a person's licence to do the job: 2 is tied to a business. */
const US_NOT_A_WORK_LICENCE = new Set(['2']);

/** A `license` row as the import reads it (column names as in the export). */
export type UsLicenceRow = {
  stfips: string;
  licenseid: string;
  lictitle: string;
  licensetype: string;
  inactive: string;
};

/** A `licxocc` row: a licence coded to an O*NET-SOC job (8 digits, e.g. `53201100`). */
export type UsLicenceOccRow = { stfips: string; licenseid: string; occcode: string };

/** A `LicXInd` row: a licence that applies only in one industry. */
export type UsLicenceIndustryRow = { stfips: string; licenseid: string };

export type UsLicenceTables = {
  license: UsLicenceRow[];
  licxocc: UsLicenceOccRow[];
  licXInd: UsLicenceIndustryRow[];
};

/** `53201100` → `53-2011.00`; null for anything else. */
export const onetCodeOf = (occcode: string): string | null => {
  const code = occcode.trim();
  return /^\d{8}$/.test(code) ? `${code.slice(0, 2)}-${code.slice(2, 6)}.${code.slice(6)}` : null;
};

export type UsRequirementReport = {
  /** SOC → why it counts, for every flagged group (umbrella groups included). */
  sources: Map<string, string[]>;
  /** The same reasons as data for the page (detailed groups only: umbrellas are never a step). */
  details: Map<string, TreeRequirementReason[]>;
  /** Groups whose example licence the title match changed. */
  changedExamples: ChangedExample[];
  /** Licences in each state and DC per detailed SOC, before the threshold. */
  statesBySoc: Map<string, number>;
  /** Every federal licence in the export, and whether it counts. */
  federal: { id: string; title: string; socs: string[]; listed: boolean }[];
  /** Licence codes that map to no US job group. */
  unmappedCodes: string[];
};

/**
 * Flags each US job group that needs a licence: at least `US_MIN_STATES` states (or DC) license
 * it (active, a person's licence, not limited to one industry), or it needs a listed federal
 * licence. An O*NET code maps to its 2018 SOC through O*NET's own crosswalk (`onetToSoc2018Map`),
 * or by its first six digits when that is a job group. An umbrella group counts when at least
 * `DONOR_SHARE` of the jobs in its closest wider group with any do (as its skills are borrowed).
 */
export const usHardRequirements = (
  tables: UsLicenceTables,
  onetToSoc: ReadonlyMap<string, string>,
  groups: readonly { soc: string; title?: string }[]
): UsRequirementReport => {
  const allSocs = new Set(groups.map((group) => group.soc));
  const titleOf = new Map(groups.map((group) => [group.soc, group.title ?? '']));
  const key = (stfips: string, id: string): string => `${stfips.trim()}|${id.trim()}`;
  const industryOnly = new Set(tables.licXInd.map((row) => key(row.stfips, row.licenseid)));
  const licences = new Map(tables.license.map((row) => [key(row.stfips, row.licenseid), row]));
  const socOf = (occcode: string): string | null => {
    const onet = onetCodeOf(occcode);
    if (!onet) {
      return null;
    }
    const soc = onetToSoc.get(onet) ?? onet.slice(0, 7);
    return allSocs.has(soc) ? soc : null;
  };
  const states = new Map<string, Map<string, string>>();
  const federalBySoc = new Map<string, Set<string>>();
  const federalSocs = new Map<string, Set<string>>();
  const unmapped = new Set<string>();
  for (const row of tables.licxocc) {
    const id = key(row.stfips, row.licenseid);
    const licence = licences.get(id);
    if (!licence || licence.inactive.trim() !== '0' || industryOnly.has(id)) {
      continue;
    }
    if (US_NOT_A_WORK_LICENCE.has(licence.licensetype.trim())) {
      continue;
    }
    const soc = socOf(row.occcode);
    if (!soc) {
      unmapped.add(row.occcode.trim());
      continue;
    }
    const stfips = row.stfips.trim();
    if (stfips === FEDERAL_FIPS) {
      const licenceId = row.licenseid.trim();
      federalSocs.set(licenceId, (federalSocs.get(licenceId) ?? new Set()).add(soc));
      if (US_FEDERAL_LICENCES[licenceId]) {
        federalBySoc.set(soc, (federalBySoc.get(soc) ?? new Set()).add(licenceId));
      }
    } else if (US_STATE_FIPS.has(stfips)) {
      const bySoc = states.get(soc) ?? new Map<string, string>();
      if (!bySoc.has(stfips)) {
        bySoc.set(stfips, licence.lictitle.trim());
      }
      states.set(soc, bySoc);
    }
  }
  const sources = new Map<string, string[]>();
  const details = new Map<string, TreeRequirementReason[]>();
  const changedExamples: ChangedExample[] = [];
  for (const soc of [...allSocs].sort()) {
    if (isUsUmbrellaSoc(soc, allSocs)) {
      continue;
    }
    const why: string[] = [];
    const reasons: TreeRequirementReason[] = [];
    const inStates = states.get(soc);
    if (inStates && inStates.size >= US_MIN_STATES && !US_STATE_LICENCE_EXCLUSIONS[soc]) {
      const counts = countsOf([...inStates.values()]);
      const before = mostCommon(counts);
      const example = pickExampleLicence(titleOf.get(soc) ?? '', counts);
      if (example !== before) {
        changedExamples.push({ soc, before, after: example });
      }
      why.push(
        `Licensed in ${String(inStates.size)} of 51 (the 50 states and DC), e.g. ${example}`
      );
      reasons.push({ k: 'state', n: example, c: inStates.size, u: US_LICENCE_SOURCE_URL });
    }
    for (const id of [...(federalBySoc.get(soc) ?? [])].sort()) {
      why.push(`Federal: ${US_FEDERAL_LICENCES[id]!}`);
      reasons.push({ k: 'federal', n: US_FEDERAL_LICENCES[id]!, u: US_LICENCE_SOURCE_URL });
    }
    if (why.length > 0) {
      sources.set(soc, why);
      details.set(soc, reasons);
    }
  }
  const detailed = [...allSocs].filter((soc) => !isUsUmbrellaSoc(soc, allSocs)).sort();
  for (const soc of allSocs) {
    if (!isUsUmbrellaSoc(soc, allSocs)) {
      continue;
    }
    for (const prefix of widerPrefixes(soc)) {
      const members = detailed.filter((code) => code.startsWith(prefix));
      if (members.length === 0) {
        continue;
      }
      const flagged = members.filter((code) => sources.has(code));
      if (flagged.length / members.length >= DONOR_SHARE) {
        sources.set(soc, [
          `${String(flagged.length)} of its ${String(members.length)} jobs need a licence`
        ]);
      }
      break;
    }
  }
  return {
    sources,
    details,
    changedExamples,
    statesBySoc: new Map([...states].map(([soc, bySoc]) => [soc, bySoc.size])),
    federal: tables.license
      .filter((row) => row.stfips.trim() === FEDERAL_FIPS)
      .map((row) => ({
        id: row.licenseid.trim(),
        title: row.lictitle.trim(),
        socs: [...(federalSocs.get(row.licenseid.trim()) ?? [])].sort(),
        listed: Boolean(US_FEDERAL_LICENCES[row.licenseid.trim()])
      })),
    unmappedCodes: [...unmapped].sort()
  };
};

const mostCommon = (counts: ReadonlyMap<string, number>): string =>
  [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];

// ---------------------------------------------------------------------------------------------
// UK

export const RPR_URL = 'https://www.regulated-professions.service.gov.uk/professions/search';
export const RPR_REGULATION_TYPES: readonly RegulationType[] = [
  'licensing',
  'certification',
  'accreditation'
];
/** The register's search page for one kind of regulation. */
export const rprSearchUrl = (type: RegulationType): string =>
  `${RPR_URL}?regulationTypes%5B%5D=${type}`;

/** The year the register snapshot was taken, in its docs' ids. */
export const RPR_DATA_YEAR = 2026;

/** One entry of the register as its search page lists it. */
export type RprEntry = {
  slug: string;
  name: string;
  nations: string[];
  regulators: string[];
  sectors: string[];
  regulationType: RegulationType;
};

const decode = (text: string): string =>
  text
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&#x27;|&rsquo;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

const listAfter = (card: string, key: string): string[] => {
  const at = card.search(new RegExp(`summary-list__key">\\s*${key}\\s*<`));
  if (at === -1) {
    return [];
  }
  const value = /<dd[^>]*>([\s\S]*?)<\/dd>/.exec(card.slice(at))?.[1] ?? '';
  return [...value.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((match) => decode(match[1]!));
};

/**
 * The entries of one register search page. Throws when the page has none, so a changed or
 * failed page is never taken for an empty register.
 */
export const parseRprSearchHtml = (html: string, regulationType: RegulationType): RprEntry[] => {
  const marker = 'rpr-listing__profession-title';
  const parts = html.split(`class="govuk-link govuk-heading-l ${marker}"`).slice(1);
  const entries = parts.map((card) => {
    const head =
      /^\s*href="\/professions\/([^"]+)">([\s\S]*?)<br>\s*<span class="govuk-caption-l">([\s\S]*?)<\/span>/.exec(
        card
      );
    if (!head) {
      throw new Error(`A ${regulationType} entry on the register page has an unexpected layout`);
    }
    return {
      slug: head[1]!,
      name: decode(head[2]!),
      nations: decode(head[3]!)
        .split(',')
        .map((nation) => nation.trim())
        .filter(Boolean),
      regulators: listAfter(card, 'Regulators'),
      sectors: listAfter(card, 'Sectors'),
      regulationType
    };
  });
  if (entries.length === 0) {
    throw new Error(`The register's ${regulationType} page lists no professions`);
  }
  return entries;
};

/** An entry that covers England (the UK figures are England-led; devolved-only ones don't count). */
export const coversEngland = (entry: Pick<RprEntry, 'nations'>): boolean =>
  entry.nations.some((nation) => nation === 'United Kingdom' || nation === 'England');

/** `whole`: the group's job needs it; `part`: only some of the group's jobs do (not flagged). */
export type Coverage = 'whole' | 'part';

export type RprMatch = { socs: string[]; coverage: Coverage; note?: string };

/**
 * Every register entry covering England, matched by hand to SOC 2020 groups (30 Dec 2026, with
 * the ONS coding index). An entry with no groups is a niche role inside a wider group, or a
 * protected title that doesn't define its group. Any entry missing here is listed by the dry run.
 */
export const RPR_ENTRY_SOCS: Readonly<Record<string, RprMatch>> = {
  // licensing: the job can't be done without registration
  'aerobatic-pilot': { socs: ['3511'], coverage: 'whole' },
  'agricultural-analyst-1': { socs: [], coverage: 'part', note: 'a niche chemist role' },
  'air-ground-communications-service-operator': { socs: ['3511'], coverage: 'whole' },
  'air-traffic-controller': { socs: ['3511'], coverage: 'whole' },
  'air-traffic-controller-assessor': { socs: ['3511'], coverage: 'whole' },
  'air-traffic-controller-instructor': { socs: ['3511'], coverage: 'whole' },
  'anaesthesia-associates': { socs: ['2259'], coverage: 'part' },
  'appointed-doctor': { socs: [], coverage: 'part', note: 'a niche doctor role' },
  'approved-driving-instructor-1': { socs: ['8215'], coverage: 'whole' },
  'approved-medical-examiner-of-divers': {
    socs: [],
    coverage: 'part',
    note: 'a niche doctor role'
  },
  'barrister-1': { socs: ['2411'], coverage: 'whole' },
  'boat-master-licences': { socs: ['8232'], coverage: 'part', note: 'skippers, not deckhands' },
  'cash-and-valuables-in-transit-operative': { socs: ['9231'], coverage: 'whole' },
  'certified-motorcycle-instructor': { socs: ['8215'], coverage: 'whole' },
  'certifying-staff-continuing-airworthiness-of-aircraft': {
    socs: ['5234'],
    coverage: 'part',
    note: 'only engineers who sign off work'
  },
  'chartered-legal-executive': { socs: ['2419'], coverage: 'part' },
  'chartered-physiotherapist': { socs: ['2221'], coverage: 'whole' },
  chiropractor: { socs: ['2229'], coverage: 'part' },
  'cilex-practitioner': { socs: ['2419'], coverage: 'part' },
  'clinical-dental-technician': { socs: ['3213'], coverage: 'part' },
  'close-protection-operative': { socs: ['9231'], coverage: 'whole' },
  'commercial-aeroplane-pilot': { socs: ['3511'], coverage: 'whole' },
  'commercial-airship-pilot': { socs: ['3511'], coverage: 'whole' },
  'commercial-balloon-pilot': { socs: ['3511'], coverage: 'whole' },
  'commercial-banner-towing-pilot': { socs: ['3511'], coverage: 'whole' },
  'commercial-helicopter-pilot': { socs: ['3511'], coverage: 'whole' },
  'commercial-sailplane-pilot': { socs: ['3511'], coverage: 'whole' },
  'costs-lawyer': { socs: ['2419'], coverage: 'part' },
  'deck-officer-management-level-and-deck-officer-operational-level': {
    socs: ['3512'],
    coverage: 'whole'
  },
  'dental-hygienist': { socs: ['3213'], coverage: 'part' },
  'dental-nurse': { socs: ['6133'], coverage: 'whole' },
  'dental-technician': { socs: ['3213'], coverage: 'part' },
  'dental-therapist': { socs: ['3213'], coverage: 'part' },
  dentist: { socs: ['2253'], coverage: 'whole' },
  'dispensing-optician': { socs: ['3211'], coverage: 'whole' },
  'door-supervisor': { socs: ['9231'], coverage: 'whole' },
  'electro-technical-officer': { socs: ['3512'], coverage: 'whole' },
  'engineer-officer-management-level-and-engineer-officer-operational-level': {
    socs: ['3512'],
    coverage: 'whole'
  },
  farrier: { socs: ['5212'], coverage: 'part' },
  'f-gas-handler-for-air-conditioning-systems-in-motor-vehicles': {
    socs: ['5231'],
    coverage: 'part'
  },
  'f-gas-handler-for-electrical-switchgear': { socs: [], coverage: 'part' },
  'f-gas-handler-for-f-gas-based-solvents': { socs: [], coverage: 'part' },
  'f-gas-handler-for-stationary-fire-protection-systems-and-equipment': {
    socs: [],
    coverage: 'part'
  },
  'f-gas-handler-for-stationary-refrigeration-air-conditioning-and-heat-pump-equipment-and-refrigerated-trucks-and-trailers':
    { socs: ['5225'], coverage: 'whole' },
  'flight-examiner': { socs: ['3511'], coverage: 'whole' },
  'flight-instructor': { socs: ['3511'], coverage: 'whole' },
  'flight-test-pilot': { socs: ['3511'], coverage: 'whole' },
  'food-analyst-1': { socs: [], coverage: 'part', note: 'a niche chemist role' },
  'food-examiner-1': { socs: [], coverage: 'part', note: 'a niche chemist role' },
  'hearing-aid-dispenser': { socs: ['3213'], coverage: 'part' },
  'insolvency-practitioner': { socs: [], coverage: 'part', note: 'a niche accountant role' },
  'level-2-early-years-practitioner': {
    socs: ['6111'],
    coverage: 'part',
    note: 'needed only for staff counted in ratios'
  },
  'level-3-early-years-educator': {
    socs: ['3232'],
    coverage: 'part',
    note: 'needed only for staff counted in ratios'
  },
  'licensed-conveyancer': { socs: ['2419'], coverage: 'part' },
  'licensed-probate-practitioner': { socs: ['2419'], coverage: 'part' },
  'local-public-audit': { socs: [], coverage: 'part', note: 'a niche accountant role' },
  'maritime-labour-convention-ships-cook': { socs: [], coverage: 'part' },
  'medical-practitioner': { socs: ['2211', '2212'], coverage: 'whole' },
  midwife: { socs: ['2231'], coverage: 'whole' },
  'notary-public': { socs: [], coverage: 'part' },
  'nursing-associate': { socs: ['3213'], coverage: 'part' },
  'offshore-medic': { socs: [], coverage: 'part' },
  optometrist: { socs: ['2252'], coverage: 'whole' },
  'orthodontic-therapist': { socs: ['3213'], coverage: 'part' },
  'ozone-depleting-substances-handler': { socs: ['5225'], coverage: 'whole' },
  'patent-attorney': { socs: ['2419'], coverage: 'part' },
  pharmacist: { socs: ['2251'], coverage: 'whole' },
  'physician-associates': { socs: ['2259'], coverage: 'part' },
  'professional-diver': { socs: [], coverage: 'part' },
  'animal-transporter': { socs: [], coverage: 'part' },
  'professional-driver-of-large-vehicles-hgvpsv': { socs: ['8211', '8212'], coverage: 'whole' },
  'public-analyst-1': { socs: [], coverage: 'part', note: 'a niche chemist role' },
  'public-surveillance-operative': { socs: ['9231'], coverage: 'whole' },
  'radiation-protection-adviser': { socs: [], coverage: 'part' },
  'registered-building-inspector': { socs: ['3581'], coverage: 'part' },
  'registered-gas-engineer': {
    socs: ['5315'],
    coverage: 'part',
    note: 'gas work only: plumbers in the same group need none'
  },
  'registered-nurse': {
    socs: ['2232', '2233', '2234', '2235', '2236', '2237'],
    coverage: 'whole'
  },
  'registered-trade-mark-attorney': { socs: ['2419'], coverage: 'part' },
  'registered-veterinary-nurse': { socs: ['3240'], coverage: 'whole' },
  'roadstreet-works-operative': { socs: ['8152'], coverage: 'part', note: 'street works only' },
  'roadstreet-works-supervisor': { socs: ['8152'], coverage: 'part', note: 'street works only' },
  'school-teacher-2': { socs: ['2313', '2314', '2316'], coverage: 'whole' },
  'security-guard': { socs: ['9231'], coverage: 'whole' },
  'slaughterer-2': { socs: ['5431'], coverage: 'part', note: 'slaughter only, not butchery' },
  'social-worker-3': { socs: ['2461'], coverage: 'whole' },
  'solicitor-1': { socs: ['2412'], coverage: 'whole' },
  'statutory-audit': { socs: [], coverage: 'part', note: 'a niche accountant role' },
  'student-dispensing-optician': { socs: ['3211'], coverage: 'whole' },
  'student-optometrist': { socs: ['2252'], coverage: 'whole' },
  'train-driver-1': { socs: ['8231'], coverage: 'whole' },
  'transport-manager': {
    socs: ['1241'],
    coverage: 'part',
    note: "only an operator's nominated transport manager"
  },
  'vessel-traffic-services-operator': { socs: [], coverage: 'part' },
  'veterinary-surgeon': { socs: ['2240'], coverage: 'whole' },
  // certification: a protected title, counted only where the group is defined by it
  'able-seafarer-deck-certificate-and-able-seafarer-engine': { socs: ['8232'], coverage: 'part' },
  'aircraft-cabin-crew': {
    socs: ['6213'],
    coverage: 'part',
    note: 'cabin crew, not ground staff'
  },
  'air-traffic-safety-electronics-personnel': { socs: [], coverage: 'part' },
  architect: { socs: ['2451'], coverage: 'whole' },
  'arts-therapist': { socs: ['2229'], coverage: 'part' },
  'biomedical-scientist': { socs: ['2113'], coverage: 'part', note: 'not biochemists' },
  'chartered-arboriculturist': { socs: [], coverage: 'part' },
  'chartered-civil-engineer': {
    socs: ['2121'],
    coverage: 'part',
    note: 'civil engineers can work without it'
  },
  'chartered-designer': { socs: [], coverage: 'part' },
  'chartered-forester': { socs: [], coverage: 'part' },
  'chartered-infrastructure-engineer': { socs: [], coverage: 'part' },
  'chartered-management-accountant': { socs: ['2421'], coverage: 'whole' },
  chiropodist: { socs: ['2256'], coverage: 'whole' },
  'clinical-scientist': { socs: [], coverage: 'part' },
  'dangerous-goods-driver-training': { socs: [], coverage: 'part' },
  'dangerous-goods-safety-advisor': { socs: [], coverage: 'part' },
  'deck-skipper-of-a-fishing-vessel-and-engineer-officer-of-a-fishing-vessel': {
    socs: [],
    coverage: 'part'
  },
  dietitian: { socs: ['2259'], coverage: 'part' },
  'environmental-health-practitioner': { socs: ['2483'], coverage: 'whole' },
  'flight-information-service-officer': { socs: ['3511'], coverage: 'whole' },
  'occupational-therapist': { socs: ['2222'], coverage: 'whole' },
  'operating-department-practitioner': { socs: ['2259'], coverage: 'part' },
  orthoptist: { socs: ['2229'], coverage: 'part' },
  osteopath: { socs: ['2229'], coverage: 'part' },
  paramedic: { socs: ['2255'], coverage: 'whole' },
  'pharmacy-technician': { socs: ['3212'], coverage: 'whole' },
  physiotherapist: { socs: ['2221'], coverage: 'whole' },
  'practitioner-psychologist': { socs: ['2225', '2226'], coverage: 'whole' },
  prosthetist: { socs: ['2259'], coverage: 'part' },
  radiographer: { socs: ['2254'], coverage: 'whole' },
  'rating-deck-engine-room-rating-electro-tech-rating': { socs: ['8232'], coverage: 'part' },
  'rescue-and-firefighting-personnel': { socs: [], coverage: 'part' },
  'speech-and-language-therapist': { socs: ['2223'], coverage: 'whole' }
};

/** Required licences the register leaves out (driving licences are the DVLA's and councils'). */
export const UK_EXTRA_REQUIREMENTS: Readonly<Record<string, { name: string; url: string }>> = {
  '8211': {
    name: 'HGV driving licence (category C or C+E) and Driver CPC',
    url: 'https://www.gov.uk/become-lorry-bus-driver'
  },
  '8212': {
    name: 'Bus and coach driving licence (category D or D1) and Driver CPC',
    url: 'https://www.gov.uk/become-lorry-bus-driver'
  },
  '8213': {
    name: 'Taxi or private hire driver licence',
    url: 'https://www.gov.uk/taxi-driver-licence'
  }
};

/** A register entry's own page, linked from its reason. */
export const rprEntryUrl = (slug: string): string =>
  `https://www.regulated-professions.service.gov.uk/professions/${slug}`;

/**
 * Groups defined by a professional body's qualification, though the law doesn't require it (the
 * register's "accreditation" entries are voluntary otherwise). Listed apart in the dry run.
 */
export const UK_PROFESSIONAL_BODY_GROUPS: Readonly<Record<string, string>> = {
  '2421': 'chartered or certified accountancy (ACA, ACCA, CIMA, CIPFA)',
  '2435': 'chartered company secretary (CGI)',
  '2454': 'chartered surveyor (RICS)'
};

export type UkRequirementReport = {
  /** SOC → why it counts, the register entry best matching the group's title first. */
  sources: Map<string, string[]>;
  /** The same reasons as data for the page, in the same order. */
  details: Map<string, TreeRequirementReason[]>;
  /** Groups whose first register entry the title match changed. */
  changedExamples: ChangedExample[];
  /** Entries covering England with no row in `RPR_ENTRY_SOCS` (none expected). */
  unmatched: RprEntry[];
  /** Requirements that cover only some of a group's jobs, so don't flag it. */
  partial: { entry: RprEntry; match: RprMatch }[];
  /** The register docs to store, with the groups each flags. */
  docs: { id: string; data: UkRegulatedProfessionDoc }[];
};

/**
 * Flags each UK group that needs a licence or required qualification: register licences and
 * group-defining protected titles that cover the whole group (`RPR_ENTRY_SOCS`), plus
 * `UK_EXTRA_REQUIREMENTS` and `UK_PROFESSIONAL_BODY_GROUPS`. Accreditation entries never flag a
 * group by themselves. Only groups in `knownSocs` are flagged.
 */
export const ukHardRequirements = (
  entries: readonly RprEntry[],
  knownSocs: ReadonlySet<string>,
  importedAt: string,
  titles: ReadonlyMap<string, string> = new Map()
): UkRequirementReport => {
  const found = new Map<string, { why: string; reason: TreeRequirementReason }[]>();
  const add = (soc: string, why: string, reason: TreeRequirementReason): void => {
    if (!knownSocs.has(soc)) {
      throw new Error(`Hard requirement for unknown UK SOC ${soc}`);
    }
    const list = found.get(soc) ?? [];
    if (!list.some((entry) => entry.why === why)) {
      list.push({ why, reason });
    }
    found.set(soc, list);
  };
  const unmatched: RprEntry[] = [];
  const partial: UkRequirementReport['partial'] = [];
  const docs: UkRequirementReport['docs'] = [];
  for (const entry of entries) {
    const match = entry.regulationType === 'accreditation' ? null : RPR_ENTRY_SOCS[entry.slug];
    const flags = match?.coverage === 'whole' && coversEngland(entry) ? match.socs : [];
    if (entry.regulationType !== 'accreditation' && coversEngland(entry)) {
      if (!match) {
        unmatched.push(entry);
      } else if (match.coverage === 'part') {
        partial.push({ entry, match });
      }
    }
    const licence = entry.regulationType === 'licensing';
    for (const soc of flags) {
      add(
        soc,
        `${licence ? 'Licence' : 'Protected title'}: ${entry.name} (Regulated Professions Register)`,
        {
          k: licence ? 'rpr_licence' : 'rpr_title',
          n: entry.name,
          u: rprEntryUrl(entry.slug)
        }
      );
    }
    docs.push({
      id: ukRegulatedProfessionDocId(entry.slug, RPR_DATA_YEAR),
      data: {
        country: 'uk',
        slug: entry.slug,
        name: entry.name,
        nations: entry.nations,
        regulators: entry.regulators,
        sectors: entry.sectors,
        regulationType: entry.regulationType,
        matchedSocs: [...flags],
        dataYear: RPR_DATA_YEAR,
        importedAt
      }
    });
  }
  for (const [soc, { name, url }] of Object.entries(UK_EXTRA_REQUIREMENTS)) {
    add(soc, `${name}: ${url}`, { k: 'govuk_licence', n: name, u: url });
  }
  for (const [soc, name] of Object.entries(UK_PROFESSIONAL_BODY_GROUPS)) {
    add(soc, `Professional body: ${name}`, { k: 'professional_body', n: name });
  }
  const ids = new Set(docs.map((doc) => doc.id));
  if (ids.size !== docs.length) {
    throw new Error('The register lists the same profession twice');
  }
  // the entry best matching the group's title first (Security guards: Security Guard, not Cash and
  // Valuables in Transit Operative), then in the register's order
  const sources = new Map<string, string[]>();
  const details = new Map<string, TreeRequirementReason[]>();
  const changedExamples: ChangedExample[] = [];
  for (const [soc, list] of found) {
    const matchOf = titleMatcher(titles.get(soc) ?? '');
    const ranked = list
      .map((entry, index) => ({ ...entry, index, match: matchOf(entry.reason.n) }))
      .sort(
        (a, b) =>
          b.match.field - a.match.field || b.match.shared - a.match.shared || a.index - b.index
      );
    if (ranked[0]!.index !== 0) {
      changedExamples.push({ soc, before: list[0]!.reason.n, after: ranked[0]!.reason.n });
    }
    sources.set(
      soc,
      ranked.map((entry) => entry.why)
    );
    details.set(
      soc,
      ranked.map((entry) => entry.reason)
    );
  }
  return { sources, details, changedExamples, unmatched, partial, docs };
};
