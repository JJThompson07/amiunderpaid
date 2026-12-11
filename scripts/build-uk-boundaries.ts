// Builds the regional explorer's map boundaries (openspec recruiter-deprecation-and-regional-explorer,
// design D5): public/geo/uk-regions-2025.json (England's 9 regions plus Wales, Scotland and
// Northern Ireland as whole countries: the 12 areas ASHE's regional tables use) and
// public/geo/uk-ctyua-2025.json (the 218 counties and unitary authorities). Every feature carries
// only { gss, name }; the explorer joins data to it by GSS code, never by name. Run manually when
// ONS publishes a new boundary vintage, then commit the output: builds and requests never fetch it.
//
//   pnpm dlx tsx scripts/build-uk-boundaries.ts
//
// Simplification uses mapshaper through `pnpm dlx` (a dev-time tool, not a dependency).
//
// Sources: ONS Geoportal, Open Government Licence v3
// (https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/). Source: Office for
// National Statistics licensed under the Open Government Licence v3.0. Contains OS data © Crown
// copyright and database right 2026.
// * Regions (December 2025) Boundaries EN BUC
// * Countries (December 2025) Boundaries UK BUC
// * Counties and Unitary Authorities (December 2025) Boundaries UK BUC
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GEOPORTAL = 'https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services';
const MAPSHAPER = 'mapshaper@0.7.101';
const OUT_DIR = path.join(process.cwd(), 'public/geo');
const MAX_BYTES = 400 * 1024;

type Feature = {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: unknown;
};
type FeatureCollection = { type: 'FeatureCollection'; features: Feature[] };

type Layer = { service: string; code: string; name: string };

const REGIONS: Layer = {
  service: 'Regions_December_2025_Boundaries_EN_BUC',
  code: 'RGN25CD',
  name: 'RGN25NM'
};
const COUNTRIES: Layer = {
  service: 'Countries_December_2025_Boundaries_UK_BUC',
  code: 'CTRY25CD',
  name: 'CTRY25NM'
};
const CTYUA: Layer = {
  service: 'Counties_and_Unitary_Authorities_December_2025_Boundaries_UK_BUC',
  code: 'CTYUA25CD',
  name: 'CTYUA25NM'
};

// Countries with no ONS regions below them, mapped as one region each
const COUNTRY_AS_REGION = new Set(['W92000004', 'S92000003', 'N92000002']);

const fetchLayer = async ({ service, code, name }: Layer): Promise<Feature[]> => {
  const query = new URLSearchParams({
    where: '1=1',
    outFields: `${code},${name}`,
    outSR: '4326',
    f: 'geojson'
  });
  const response = await fetch(`${GEOPORTAL}/${service}/FeatureServer/0/query?${query}`);
  if (!response.ok) {
    throw new Error(`${service}: HTTP ${response.status}`);
  }
  const body = (await response.json()) as FeatureCollection & {
    properties?: { exceededTransferLimit?: boolean };
  };
  if (body.properties?.exceededTransferLimit) {
    throw new Error(`${service}: result was truncated`);
  }
  return body.features.map((feature) => ({
    type: 'Feature',
    properties: { gss: String(feature.properties[code]), name: String(feature.properties[name]) },
    geometry: feature.geometry
  }));
};

const simplify = (features: Feature[], file: string, percentage: string): void => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uk-boundaries-'));
  const input = path.join(dir, 'input.json');
  const output = path.join(OUT_DIR, file);
  try {
    fs.writeFileSync(input, JSON.stringify({ type: 'FeatureCollection', features }));
    execFileSync(
      'pnpm',
      [
        'dlx',
        MAPSHAPER,
        input,
        '-simplify',
        percentage,
        'keep-shapes',
        '-o',
        output,
        'format=geojson',
        'precision=0.001'
      ],
      { stdio: 'inherit' }
    );
  } finally {
    // a failed mapshaper run still leaves no temp files behind
    fs.rmSync(dir, { recursive: true, force: true });
  }

  const { size } = fs.statSync(output);
  const written = JSON.parse(fs.readFileSync(output, 'utf8')) as FeatureCollection;
  if (written.features.length !== features.length) {
    throw new Error(`${file}: ${written.features.length} of ${features.length} features written`);
  }
  if (size > MAX_BYTES) {
    throw new Error(`${file}: ${size} bytes, over the ${MAX_BYTES} byte budget`);
  }
  console.log(`${file}: ${written.features.length} features, ${(size / 1024).toFixed(0)} KB`);
};

const main = async (): Promise<void> => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const [regions, countries, ctyua] = await Promise.all([
    fetchLayer(REGIONS),
    fetchLayer(COUNTRIES),
    fetchLayer(CTYUA)
  ]);

  const regionLevel = [
    ...regions,
    ...countries.filter((feature) => COUNTRY_AS_REGION.has(String(feature.properties.gss)))
  ];
  if (regionLevel.length !== 12) {
    throw new Error(`Expected 12 region-level areas, got ${regionLevel.length}`);
  }

  simplify(regionLevel, 'uk-regions-2025.json', '20%');
  simplify(ctyua, 'uk-ctyua-2025.json', '25%');
};

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
