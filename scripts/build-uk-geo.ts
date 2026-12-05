// Builds shared/data/uk-geo.json, the static UK location lookup behind resolveUkLocation()
// (openspec uk-geo-economics-ingestion, design D3). Run manually when boundaries change (at most
// annually), then commit the output: builds and requests never fetch it.
//
//   pnpm dlx tsx scripts/build-uk-geo.ts
//
// Sources, all Open Government Licence v3 (https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/),
// which permits redistributing derived data with attribution:
// * ONS ASHE Table 7.7a (Work Geography), whose Code column gives every ONS_LOCATIONS gov_name
//   its GSS code. Contains National Statistics data © Crown copyright and database right 2026.
// * ONS Geoportal LAD25→RGN25 and LAD25→CTYUA25 lookups (ArcGIS feature services). Source: Office for National Statistics licensed under the OGL v3.0.
// * OS Code-Point Open (GB postcodes → local authority district),
//   https://api.os.uk/downloads/v1/products/CodePointOpen/downloads?area=GB&format=CSV&redirect,
//   under the OS OpenData licence (OGL v3). Contains OS data © Crown copyright and database
//   right 2026. Contains Royal Mail data © Royal Mail copyright and database right 2026.
//   Contains National Statistics data © Crown copyright and database right 2026.
//
// Northern Ireland postcode data is licensed separately (Land & Property Services, not OGL), so
// none is used: every BT outcode resolves to Northern Ireland by rule in resolveUkLocation().
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { ONS_LOCATIONS } from '../utils/locations/uk';
import { normalisePlaceKey } from '../shared/utils/gbRegions';
import type { UkGeoData, UkGeoLevel, UkGeoPlace } from '../shared/utils/gbRegions';

const TABLE_7_ZIP =
  'https://www.ons.gov.uk/file?uri=/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/placeofworkbylocalauthorityashetable7/2026provisional/ashetable72026provisional.zip';
const CODE_POINT_ZIP =
  'https://api.os.uk/downloads/v1/products/CodePointOpen/downloads?area=GB&format=CSV&redirect';
const GEOPORTAL = 'https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services';
const VERSION = '2026-11';
const OUTPUT = path.join(process.cwd(), 'shared/data/uk-geo.json');

// Entries that aren't places, so they have nothing to resolve to
const IGNORED_LOCATIONS = new Set(['Not Classified']);

const COUNTRIES: Record<string, string> = {
  K02000001: 'United Kingdom',
  K03000001: 'Great Britain',
  K04000001: 'England and Wales',
  E92000001: 'England'
};
// Wales, Scotland and Northern Ireland are their own region in the occupation data
const NATIONS: Record<string, string> = {
  W92000004: 'Wales',
  S92000003: 'Scotland',
  N92000002: 'Northern Ireland'
};
// Groupings ASHE publishes that aren't in the Geoportal lookups: metropolitan counties and
// Inner/Outer London
const AREA_REGIONS: Record<string, string> = {
  E11000001: 'E12000002', // Greater Manchester
  E11000002: 'E12000002', // Merseyside
  E11000003: 'E12000003', // South Yorkshire
  E11000005: 'E12000005', // West Midlands
  E11000006: 'E12000003', // West Yorkshire
  E11000007: 'E12000001', // Tyne and Wear
  E13000001: 'E12000007', // Inner London
  E13000002: 'E12000007' // Outer London
};

type Attributes = Record<string, string>;

const download = async (url: string, file: string): Promise<void> => {
  const response = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } });
  if (!response.ok) {
    throw new Error(`Download failed (${response.status}): ${url}`);
  }
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
};

const unzip = (zip: string, dir: string): void => {
  execFileSync('unzip', ['-oq', zip, '-d', dir]);
};

const findFile = (dir: string, test: (name: string) => boolean): string => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && test(entry.name)) {
      return path.join(entry.parentPath, entry.name);
    }
  }
  throw new Error(`No matching file in ${dir}`);
};

const lookup = async (service: string, fields: string): Promise<Attributes[]> => {
  const url = `${GEOPORTAL}/${service}/FeatureServer/0/query?where=1%3D1&outFields=${fields}&returnDistinctValues=true&resultRecordCount=5000&f=json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Geoportal lookup ${service} failed: HTTP ${response.status}`);
  }
  const body = (await response.json()) as {
    features?: { attributes: Attributes }[];
    exceededTransferLimit?: boolean;
  };
  if (!body.features?.length || body.exceededTransferLimit) {
    throw new Error(`Geoportal lookup ${service} returned no rows or was truncated`);
  }
  return body.features.map((feature) => feature.attributes);
};

// ASHE Table 7.7a: gov_name → GSS code
const readTable7 = (file: string): Map<string, string> => {
  const workbook = XLSX.read(fs.readFileSync(file));
  const sheet = workbook.Sheets['Full-Time'];
  if (!sheet) {
    throw new Error('Table 7.7a has no Full-Time sheet');
  }
  const rows = XLSX.utils.sheet_to_json<(string | number)[]>(sheet, { header: 1, defval: '' });
  const header = rows.findIndex((row) => row.includes('Description') && row.includes('Code'));
  if (header === -1) {
    throw new Error('Table 7.7a has no Description/Code header row');
  }
  const codes = new Map<string, string>();
  for (const row of rows.slice(header + 1)) {
    const code = String(row[1] ?? '')
      .trim()
      .replace(/^'+/, '');
    if (code) {
      codes.set(String(row[0]).trim(), code);
    }
  }
  return codes;
};

// Code-Point Open: each outcode's majority local authority district
const readOutcodes = (dir: string): Record<string, string> => {
  const counts = new Map<string, Map<string, number>>();
  const csvDir = path.join(dir, 'Data', 'CSV');
  for (const file of fs.readdirSync(csvDir)) {
    for (const line of fs.readFileSync(path.join(csvDir, file), 'utf8').split('\n')) {
      const cols = line.split(',').map((col) => col.replace(/"/g, '').trim());
      const postcode = cols[0];
      const lad = cols[8];
      if (!postcode || !lad || postcode.length < 5) {
        continue;
      }
      // the inward code is always the last 3 characters
      const outcode = postcode.slice(0, -3).trim();
      const perLad = counts.get(outcode) ?? new Map<string, number>();
      perLad.set(lad, (perLad.get(lad) ?? 0) + 1);
      counts.set(outcode, perLad);
    }
  }
  const outcodes: Record<string, string> = {};
  for (const outcode of [...counts.keys()].sort()) {
    const ranked = [...counts.get(outcode)!].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
    );
    outcodes[outcode] = ranked[0]![0];
  }
  return outcodes;
};

const LEVEL_RANK: Record<UkGeoLevel, number> = { country: 5, region: 4, area: 3, ctyua: 2, lad: 1 };

const build = async (tmp: string): Promise<void> => {
  console.log(`Downloading sources into ${tmp}...`);
  await Promise.all([
    download(TABLE_7_ZIP, path.join(tmp, 't7.zip')),
    download(CODE_POINT_ZIP, path.join(tmp, 'codepo.zip'))
  ]);
  unzip(path.join(tmp, 't7.zip'), path.join(tmp, 't7'));
  unzip(path.join(tmp, 'codepo.zip'), path.join(tmp, 'codepo'));

  const [ladRegions, ladCtyua] = await Promise.all([
    lookup('LAD25_RGN25_EN_LU_v2', 'LAD25CD,LAD25NM,RGN25CD,RGN25NM'),
    lookup('LAD25_CTYUA25_UK_LU_v2', 'LAD25CD,LAD25NM,CTYUA25CD,CTYUA25NM')
  ]);

  const regions: Record<string, string> = { ...NATIONS };
  const regionOf = new Map<string, string>();
  for (const row of ladRegions) {
    regions[row.RGN25CD!] = row.RGN25NM!;
    regionOf.set(row.LAD25CD!, row.RGN25CD!);
  }
  const nationRegion = (gss: string): string | null =>
    gss.startsWith('W')
      ? 'W92000004'
      : gss.startsWith('S')
        ? 'S92000003'
        : gss.startsWith('N')
          ? 'N92000002'
          : null;

  const lads: UkGeoData['lads'] = {};
  for (const row of ladCtyua) {
    const gss = row.LAD25CD!;
    const rgn = regionOf.get(gss) ?? nationRegion(gss);
    if (!rgn) {
      throw new Error(`No region for LAD ${gss} ${row.LAD25NM}`);
    }
    // English two-tier districts' upper tier is their county; every other LAD is its own
    lads[gss] = { name: row.LAD25NM!, ctyua: row.CTYUA25CD!, rgn };
    regionOf.set(row.CTYUA25CD!, rgn);
  }

  const describe = (gss: string): { level: UkGeoLevel; rgn: string | null } | null => {
    if (COUNTRIES[gss]) {
      return { level: 'country', rgn: null };
    }
    if (regions[gss]) {
      return { level: 'region', rgn: gss };
    }
    if (AREA_REGIONS[gss]) {
      return { level: 'area', rgn: AREA_REGIONS[gss] };
    }
    if (lads[gss]) {
      return { level: 'lad', rgn: lads[gss].rgn };
    }
    if (gss.startsWith('E10') && regionOf.has(gss)) {
      return { level: 'ctyua', rgn: regionOf.get(gss)! };
    }
    return null;
  };

  const table7 = readTable7(
    findFile(path.join(tmp, 't7'), (name) => /7\.7a\s+Annual pay - Gross/.test(name))
  );

  const places: Record<string, UkGeoPlace> = {};
  const unmatched: string[] = [];
  const addKey = (key: string, place: UkGeoPlace): void => {
    const existing = places[key];
    // "West Midlands" is both a region and a metropolitan county: the wider area wins
    if (!existing || LEVEL_RANK[place.level] > LEVEL_RANK[existing.level]) {
      places[key] = place;
    }
  };

  for (const location of ONS_LOCATIONS) {
    if (IGNORED_LOCATIONS.has(location.gov_name)) {
      continue;
    }
    const gss = table7.get(location.gov_name.trim());
    const described = gss ? describe(gss) : null;
    if (!gss || !described) {
      unmatched.push(`${location.id} ${location.gov_name}${gss ? ` (${gss})` : ''}`);
      continue;
    }
    const place: UkGeoPlace = {
      name: location.name,
      gss,
      level: described.level,
      rgn: described.rgn
    };
    // the site's name, ONS's name, and each side of a bilingual "Cardiff / Caerdydd"
    const keys = new Set([location.name, location.gov_name, ...location.gov_name.split(' / ')]);
    for (const key of keys) {
      addKey(normalisePlaceKey(key), place);
    }
  }

  // Official region and district names too ("East of England", "Warwick"), for API callers whose
  // wording differs from the site's; they never replace a key the site's own list set
  for (const [gss, name] of Object.entries(regions)) {
    places[normalisePlaceKey(name)] ??= { name, gss, level: 'region', rgn: gss };
  }
  for (const [gss, lad] of Object.entries(lads)) {
    places[normalisePlaceKey(lad.name)] ??= { name: lad.name, gss, level: 'lad', rgn: lad.rgn };
  }

  if (unmatched.length > 0) {
    console.error(`❌ ${unmatched.length} ONS_LOCATIONS entries could not be matched:`);
    for (const entry of unmatched) {
      console.error(`   ${entry}`);
    }
    console.error(
      'Add them to AREA_REGIONS (or IGNORED_LOCATIONS) and re-run. Nothing was written.'
    );
    // exitCode rather than exit(), so main's finally still removes the temp files
    process.exitCode = 1;
    return;
  }

  const outcodes = readOutcodes(path.join(tmp, 'codepo'));
  const unknownLads = [...new Set(Object.values(outcodes))].filter((lad) => !lads[lad]);
  if (unknownLads.length > 0) {
    console.error(
      `❌ Code-Point Open uses LAD codes missing from the lookups: ${unknownLads.join(', ')}`
    );
    // exitCode rather than exit(), so main's finally still removes the temp files
    process.exitCode = 1;
    return;
  }

  const data: UkGeoData = { version: VERSION, regions, lads, places, outcodes };
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, `${JSON.stringify(data)}\n`);
  console.log(
    `✅ Wrote ${OUTPUT}: ${Object.keys(regions).length} regions, ${Object.keys(lads).length} LADs, ${Object.keys(places).length} place keys, ${Object.keys(outcodes).length} outcodes`
  );
};

const main = async (): Promise<void> => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'uk-geo-'));
  try {
    await build(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
