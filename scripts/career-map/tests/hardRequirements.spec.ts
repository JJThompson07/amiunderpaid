// cspell:ignore stfips licenseid lictitle licensetype licxocc occcode
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  coversEngland,
  onetCodeOf,
  parseRprSearchHtml,
  RPR_ENTRY_SOCS,
  RPR_REGULATION_TYPES,
  rprSearchUrl,
  UK_EXTRA_REQUIREMENTS,
  UK_PROFESSIONAL_BODY_GROUPS,
  ukHardRequirements,
  US_FEDERAL_LICENCES,
  US_MIN_STATES,
  US_STATE_LICENCE_EXCLUSIONS,
  usHardRequirements
} from '../hardRequirements';
import type { RprEntry, UsLicenceTables } from '../hardRequirements';
import { loadRegulatedProfessionsHtml, loadUsLicenceTables, rprSnapshotPath } from '../sources';

// ---------------------------------------------------------------------------------------------
// US

/** The 50 states and DC, as the export writes their FIPS codes. */
const STATES = [
  1, 2, 4, 5, 6, 8, 9, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
  30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 44, 45, 46, 47, 48, 49, 50, 51, 53, 54, 55, 56
].map((code) => String(code).padStart(2, '0'));

type Licence = {
  id: string;
  title: string;
  occcode: string;
  states: string[];
  inactive?: string;
  licensetype?: string;
  industryOnly?: boolean;
};

const tablesOf = (licences: Licence[]): UsLicenceTables => ({
  license: licences.flatMap((licence) =>
    licence.states.map((stfips) => ({
      stfips,
      licenseid: licence.id,
      lictitle: `${licence.title} `,
      licensetype: licence.licensetype ?? '0',
      inactive: licence.inactive ?? '0'
    }))
  ),
  licxocc: licences.flatMap((licence) =>
    licence.states.map((stfips) => ({
      stfips,
      licenseid: licence.id,
      occcode: `${licence.occcode}  `
    }))
  ),
  licXInd: licences
    .filter((licence) => licence.industryOnly)
    .flatMap((licence) => licence.states.map((stfips) => ({ stfips, licenseid: licence.id })))
});

const GROUPS = [
  '29-1141',
  '29-1215',
  '29-1210',
  '41-2031',
  '53-2011',
  '31-9092',
  '17-2051',
  '15-1252',
  '15-1250',
  '15-1251',
  '15-1253'
].map((soc) => ({ soc }));

const onetToSoc = new Map([
  ['29-1141.00', '29-1141'],
  ['29-1215.00', '29-1215'],
  ['53-2011.00', '53-2011']
]);

describe('onetCodeOf', () => {
  it('reads the export’s 8-digit codes, padded or not', () => {
    expect(onetCodeOf('53201100  ')).toBe('53-2011.00');
    expect(onetCodeOf('29122901')).toBe('29-1229.01');
    expect(onetCodeOf('5320110')).toBeNull();
    expect(onetCodeOf('')).toBeNull();
  });
});

describe('usHardRequirements', () => {
  it('flags a job licensed in more than half the states, and not one licensed in fewer', () => {
    const report = usHardRequirements(
      tablesOf([
        { id: 'RN', title: 'Registered Nurse', occcode: '29114100', states: STATES },
        {
          id: 'DLR',
          title: 'Auto Dealer',
          occcode: '41203100',
          states: STATES.slice(0, US_MIN_STATES - 1)
        }
      ]),
      onetToSoc,
      GROUPS
    );
    expect(report.sources.get('29-1141')).toEqual([
      'Licensed in 51 of 51 (the 50 states and DC), e.g. Registered Nurse'
    ]);
    expect(report.statesBySoc.get('41-2031')).toBe(US_MIN_STATES - 1);
    expect(report.sources.has('41-2031')).toBe(false);
  });

  it('counts only active, personal licences that aren’t limited to one industry', () => {
    const many = STATES.slice(0, US_MIN_STATES);
    const report = usHardRequirements(
      tablesOf([
        { id: 'A', title: 'Old', occcode: '41203100', states: many, inactive: '3' },
        { id: 'B', title: 'Business', occcode: '41203100', states: many, licensetype: '2' },
        { id: 'C', title: 'Casino', occcode: '41203100', states: many, industryOnly: true }
      ]),
      onetToSoc,
      GROUPS
    );
    expect(report.sources.has('41-2031')).toBe(false);
    expect(report.statesBySoc.has('41-2031')).toBe(false);
  });

  it('never counts territories, and maps an unknown O*NET code by its first six digits', () => {
    const report = usHardRequirements(
      tablesOf([
        {
          id: 'X',
          title: 'Dealer',
          occcode: '41203100',
          states: [...STATES.slice(0, US_MIN_STATES - 1), '60', '66', '72']
        },
        { id: 'Z', title: 'Nothing', occcode: '99999900', states: STATES }
      ]),
      onetToSoc,
      GROUPS
    );
    expect(report.statesBySoc.get('41-2031')).toBe(US_MIN_STATES - 1);
    expect(report.unmappedCodes).toEqual(['99999900']);
  });

  it('counts a listed federal licence, and ignores an unlisted one', () => {
    expect(US_FEDERAL_LICENCES['02']).toMatch(/pilot/i);
    expect(US_FEDERAL_LICENCES['47']).toBeUndefined();
    const report = usHardRequirements(
      tablesOf([
        { id: '02', title: 'Airline Transport Pilot', occcode: '53201100', states: ['00'] },
        // the export's typo: a ship's engineer licence coded to medical assistants
        { id: '47', title: 'First Assistant Engineer', occcode: '31909200', states: ['00'] }
      ]),
      onetToSoc,
      GROUPS
    );
    expect(report.sources.get('53-2011')).toEqual([
      'Federal: FAA airline transport pilot certificate'
    ]);
    expect(report.sources.has('31-9092')).toBe(false);
    expect(report.federal).toEqual([
      { id: '02', title: 'Airline Transport Pilot', socs: ['53-2011'], listed: true },
      { id: '47', title: 'First Assistant Engineer', socs: ['31-9092'], listed: false }
    ]);
  });

  it('drops a hand-checked group’s state count', () => {
    expect(US_STATE_LICENCE_EXCLUSIONS['17-2051']).toMatch(/engineer/);
    const report = usHardRequirements(
      tablesOf([
        { id: 'PE', title: 'Professional Engineer', occcode: '17205100', states: STATES },
        { id: 'MA', title: 'Unlicensed Assistant', occcode: '31909200', states: STATES }
      ]),
      onetToSoc,
      GROUPS
    );
    expect(report.sources.has('17-2051')).toBe(false);
    expect(report.sources.has('31-9092')).toBe(false);
    expect(report.statesBySoc.get('17-2051')).toBe(STATES.length);
  });

  it('flags an umbrella group when at least half its jobs are flagged', () => {
    const half = usHardRequirements(
      tablesOf([{ id: 'S', title: 'Software', occcode: '15125100', states: STATES }]),
      onetToSoc,
      GROUPS
    );
    // 1 of its 3 jobs is under half
    expect(half.sources.has('15-1250')).toBe(false);
    const most = usHardRequirements(
      tablesOf([
        { id: 'S', title: 'Software', occcode: '15125100', states: STATES },
        { id: 'T', title: 'Testing', occcode: '15125300', states: STATES }
      ]),
      onetToSoc,
      GROUPS
    );
    expect(most.sources.get('15-1250')).toEqual(['2 of its 3 jobs need a licence']);
    // the physicians' minor group 29-1210 takes its share from 29-1215
    const doctors = usHardRequirements(
      tablesOf([{ id: 'MD', title: 'Physician', occcode: '29121500', states: STATES }]),
      onetToSoc,
      GROUPS
    );
    expect(doctors.sources.get('29-1210')).toEqual(['1 of its 1 jobs need a licence']);
  });

  it('reads the export’s three tables, and says how to get the file when it’s missing', () => {
    expect(() => loadUsLicenceTables(join(tmpdir(), 'no-such-export.mdb'))).toThrow(
      /data\.widcenter\.org/
    );
  });
});

// ---------------------------------------------------------------------------------------------
// UK

/** A register search page in the live markup (checked 30 Dec 2026). */
const page = (
  cards: { slug: string; name: string; nations: string; regulators?: string[] }[]
): string =>
  `<html><body>${cards
    .map(
      (card) => `<div>
            <h2>
              <a class="govuk-link govuk-heading-l rpr-listing__profession-title" href="/professions/${card.slug}">${card.name}<br>
                <span class="govuk-caption-l">${card.nations}</span></a>
            </h2>
<dl class="govuk-summary-list">
  <div class="govuk-summary-list__row">
    <dt class="govuk-summary-list__key">
      Regulators
    </dt>
    <dd class="govuk-summary-list__value">
      <ul class="govuk-list">${(card.regulators ?? ['A Council']).map((name) => `<li>${name}</li>`).join('')}</ul>
    </dd>
  </div>
  <div class="govuk-summary-list__row">
    <dt class="govuk-summary-list__key">
      Sectors
    </dt>
    <dd class="govuk-summary-list__value">
      <ul class="govuk-list"><li>Health &amp; care</li></ul>
    </dd>
  </div>
</dl></div>`
    )
    .join('')}</body></html>`;

const entry = (
  slug: string,
  regulationType: RprEntry['regulationType'],
  nations = ['United Kingdom']
): RprEntry => ({ slug, name: slug, nations, regulators: [], sectors: [], regulationType });

const KNOWN = new Set([
  '2121',
  '2211',
  '2212',
  '2221',
  '2421',
  '2435',
  '2454',
  '5315',
  '6135',
  '8211',
  '8212',
  '8213',
  '9231'
]);

describe('parseRprSearchHtml', () => {
  it('reads each entry’s slug, name, nations, regulators and sectors', () => {
    const html = page([
      {
        slug: 'door-supervisor',
        name: 'Door Supervisor',
        nations: 'United Kingdom',
        regulators: ['Security Industry Authority']
      },
      {
        slug: 'adult-care-worker',
        name: 'Adult Care &amp; Worker',
        nations: 'Wales, Northern Ireland'
      }
    ]);
    expect(parseRprSearchHtml(html, 'licensing')).toEqual([
      {
        slug: 'door-supervisor',
        name: 'Door Supervisor',
        nations: ['United Kingdom'],
        regulators: ['Security Industry Authority'],
        sectors: ['Health & care'],
        regulationType: 'licensing'
      },
      {
        slug: 'adult-care-worker',
        name: 'Adult Care & Worker',
        nations: ['Wales', 'Northern Ireland'],
        regulators: ['A Council'],
        sectors: ['Health & care'],
        regulationType: 'licensing'
      }
    ]);
  });

  it('refuses a page with no entries or a changed layout', () => {
    expect(() => parseRprSearchHtml('<html>Service unavailable</html>', 'licensing')).toThrow(
      'lists no professions'
    );
    expect(() =>
      parseRprSearchHtml(
        '<a class="govuk-link govuk-heading-l rpr-listing__profession-title" data-x="1">X</a>',
        'certification'
      )
    ).toThrow('unexpected layout');
  });

  it('builds each kind’s search address', () => {
    expect(RPR_REGULATION_TYPES).toEqual(['licensing', 'certification', 'accreditation']);
    expect(rprSearchUrl('licensing')).toBe(
      'https://www.regulated-professions.service.gov.uk/professions/search?regulationTypes%5B%5D=licensing'
    );
  });
});

describe('ukHardRequirements', () => {
  it('flags a licence that covers its whole group, England or the UK only', () => {
    expect(coversEngland({ nations: ['England', 'Wales'] })).toBe(true);
    expect(coversEngland({ nations: ['Wales'] })).toBe(false);
    const report = ukHardRequirements(
      [
        entry('door-supervisor', 'licensing'),
        entry('medical-practitioner', 'licensing'),
        entry('adult-care-worker', 'licensing', ['Wales'])
      ],
      KNOWN,
      'now'
    );
    expect(report.sources.get('9231')).toEqual([
      'Licence: door-supervisor (Regulated Professions Register)'
    ]);
    expect(report.sources.has('2211') && report.sources.has('2212')).toBe(true);
    // devolved-only care registrations never flag home carers, and need no table row
    expect(report.sources.has('6135')).toBe(false);
    expect(report.unmatched).toEqual([]);
  });

  it('lists a requirement covering only some of a group’s jobs without flagging it', () => {
    expect(RPR_ENTRY_SOCS['registered-gas-engineer']?.coverage).toBe('part');
    const report = ukHardRequirements(
      [entry('registered-gas-engineer', 'licensing')],
      KNOWN,
      'now'
    );
    expect(report.sources.has('5315')).toBe(false);
    expect(report.partial.map((item) => item.entry.slug)).toEqual(['registered-gas-engineer']);
  });

  it('counts a protected title only where it defines the group', () => {
    const report = ukHardRequirements(
      [
        entry('chartered-civil-engineer', 'certification'),
        entry('physiotherapist', 'certification')
      ],
      KNOWN,
      'now'
    );
    expect(report.sources.has('2121')).toBe(false);
    expect(report.sources.get('2221')).toEqual([
      'Protected title: physiotherapist (Regulated Professions Register)'
    ]);
  });

  it('never flags from accreditation, and adds the licences and bodies the register leaves out', () => {
    const report = ukHardRequirements([entry('chartered-manager', 'accreditation')], KNOWN, 'now');
    expect(report.unmatched).toEqual([]);
    for (const soc of Object.keys(UK_EXTRA_REQUIREMENTS)) {
      expect(report.sources.get(soc)?.[0]).toMatch(/gov\.uk/);
    }
    for (const soc of Object.keys(UK_PROFESSIONAL_BODY_GROUPS)) {
      expect(report.sources.get(soc)?.[0]).toMatch(/^Professional body/);
    }
    expect(report.docs).toEqual([
      {
        id: 'uk-chartered-manager-2026',
        data: {
          country: 'uk',
          slug: 'chartered-manager',
          name: 'chartered-manager',
          nations: ['United Kingdom'],
          regulators: [],
          sectors: [],
          regulationType: 'accreditation',
          matchedSocs: [],
          dataYear: 2026,
          importedAt: 'now'
        }
      }
    ]);
  });

  it('lists an entry the table doesn’t know, so the dry run shows it', () => {
    const report = ukHardRequirements([entry('new-profession', 'licensing')], KNOWN, 'now');
    expect(report.unmatched.map((item) => item.slug)).toEqual(['new-profession']);
  });

  it('refuses a group that doesn’t exist, and the same entry twice', () => {
    expect(() => ukHardRequirements([], new Set(['9231']), 'now')).toThrow(/unknown UK SOC/);
    expect(() =>
      ukHardRequirements(
        [entry('door-supervisor', 'licensing'), entry('door-supervisor', 'licensing')],
        KNOWN,
        'now'
      )
    ).toThrow('the same profession twice');
  });

  it('matches only SOC 2020 codes, each entry once', () => {
    for (const match of Object.values(RPR_ENTRY_SOCS)) {
      expect(match.socs.every((soc) => /^\d{4}$/.test(soc))).toBe(true);
    }
  });

  it('reads the three saved pages, and says how to save them when one is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpr-'));
    expect(() => loadRegulatedProfessionsHtml(dir)).toThrow(/--fetch-rpr/);
    for (const type of RPR_REGULATION_TYPES) {
      writeFileSync(rprSnapshotPath(type, dir), `<p>${type}</p>`);
    }
    expect(loadRegulatedProfessionsHtml(dir).certification).toBe('<p>certification</p>');
  });
});
