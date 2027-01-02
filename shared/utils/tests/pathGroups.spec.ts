import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateColorScale } from '../color';
import {
  areaKeyOf,
  familyColourNameOf,
  familyColourSeedOf,
  formatFamilyName,
  groupPathRoutes,
  hiddenAreaCount,
  initialGroupedRouteSocs,
  minorGroupCodeOf,
  PALETTE_HEX,
  PATH_AREA_FIRST_ROUTES,
  PATH_FAMILY_COLOURS,
  PATH_WEB_FALLBACK_ROUTES,
  shownAreaRoutes,
  sliceJobFamilies
} from '../pathGroups';
import {
  PATH_GOOD_SCORE,
  PATH_STRONG_SCORE,
  type PathRatingLabel,
  type StoredTreeRoute
} from '../skills';

type ColourMap = {
  palette: { name: string; hex: string }[];
  uk: Record<string, { name: string; colour: string }>;
  us: Record<string, { name: string; colour: string }>;
};
const map = JSON.parse(
  readFileSync(join(process.cwd(), 'docs/user-login-feature/paths-family-colours.json'), 'utf8')
) as ColourMap;

const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

const STRONG = PATH_STRONG_SCORE + 0.05;
const GOOD = PATH_GOOD_SCORE + 0.05;
const POSSIBLE = PATH_GOOD_SCORE - 0.1;
const route = (socs: string[], sc: number): StoredTreeRoute => ({
  s: socs,
  o: socs.map(() => 0.6),
  sc
});

const UK_FAMILIES = {
  '242': 'Finance Professionals',
  '113': 'Functional Managers and Directors',
  '353': 'Finance Associate Professionals',
  '241': 'Legal Professionals'
};

describe('the family colour map', () => {
  it('holds every UK and US family exactly as the decisions file gives it', () => {
    expect(Object.keys(PATH_FAMILY_COLOURS.uk)).toHaveLength(104);
    expect(Object.keys(PATH_FAMILY_COLOURS.usa)).toHaveLength(94);
    for (const [code, entry] of Object.entries(map.uk)) {
      expect(PATH_FAMILY_COLOURS.uk[code]).toBe(entry.colour);
    }
    for (const [code, entry] of Object.entries(map.us)) {
      expect(PATH_FAMILY_COLOURS.usa[code]).toBe(entry.colour);
    }
    expect(Object.entries(PALETTE_HEX)).toEqual(map.palette.map((p) => [p.name, p.hex]));
  });

  it('gives a family its colour and falls back to stone for an unknown family', () => {
    expect(familyColourNameOf('242', 'uk')).toBe(map.uk['242']!.colour);
    expect(familyColourSeedOf('15-1200', 'usa')).toBe(
      PALETTE_HEX[map.us['15-1200']!.colour as keyof typeof PALETTE_HEX]
    );
    expect(familyColourNameOf('999', 'uk')).toBe('stone');
    expect(familyColourSeedOf('99-9000', 'usa')).toBe('#57534e');
  });

  it('keeps every colour readable as a title on its own tint (4.5:1)', () => {
    for (const hex of Object.values(PALETTE_HEX)) {
      expect(contrast(hex, generateColorScale(hex)['50'])).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('minorGroupCodeOf', () => {
  it('maps a UK unit group to its first three digits', () => {
    expect(minorGroupCodeOf('2421', 'uk')).toBe('242');
    expect(minorGroupCodeOf('1131', 'uk')).toBe('113');
    expect(minorGroupCodeOf('24', 'uk')).toBeNull();
  });

  it('maps a US code to XX-XX00 when that is a minor group, else XX-X000', () => {
    expect(minorGroupCodeOf('15-1252', 'usa')).toBe('15-1200');
    expect(minorGroupCodeOf('11-3111', 'usa')).toBe('11-3000');
    expect(minorGroupCodeOf('13-2011', 'usa')).toBe('13-2000');
  });

  it('has no family for a major or root code or an unknown shape', () => {
    expect(minorGroupCodeOf('11-0000', 'usa')).toBeNull();
    expect(minorGroupCodeOf('00-0000', 'usa')).toBeNull();
    expect(minorGroupCodeOf('99-9999', 'usa')).toBeNull();
    expect(minorGroupCodeOf('2421', 'usa')).toBeNull();
  });

  it('checks US codes against the names it is given', () => {
    expect(minorGroupCodeOf('15-1252', 'usa', { '15-1000': 'x' })).toBe('15-1000');
    expect(minorGroupCodeOf('15-1252', 'usa', {})).toBeNull();
  });
});

describe('formatFamilyName', () => {
  it('writes a title-case name in sentence case', () => {
    expect(formatFamilyName('Functional Managers and Directors')).toBe(
      'Functional managers and directors'
    );
    expect(formatFamilyName('  Computer   Occupations ')).toBe('Computer occupations');
  });

  it('keeps acronyms', () => {
    expect(
      formatFamilyName('Research and Development (R&D) and Other Research Professionals')
    ).toBe('Research and development (R&D) and other research professionals');
    expect(
      formatFamilyName('HR, Training and Other Vocational Associate Guidance Professionals')
    ).toBe('HR, training and other vocational associate guidance professionals');
    expect(formatFamilyName('CAD, Drawing and Architectural Technicians')).toBe(
      'CAD, drawing and architectural technicians'
    );
  });
});

describe('groupPathRoutes', () => {
  const options = {
    country: 'uk' as const,
    families: UK_FAMILIES,
    labelOf: (r: StoredTreeRoute): PathRatingLabel =>
      r.sc >= PATH_STRONG_SCORE
        ? ('strong' as const)
        : r.sc >= PATH_GOOD_SCORE
          ? ('good' as const)
          : ('possible' as const),
    endSocOf: (r: StoredTreeRoute): string => r.s.at(-1)!
  };

  it('puts each route in one area by its rating and its end job family, in group order', () => {
    const routes = [
      route(['3534', '2421'], STRONG),
      route(['1131'], GOOD),
      route(['2412'], POSSIBLE),
      route(['2421', '1131'], STRONG),
      route(['3531'], GOOD),
      route(['2423'], STRONG)
    ];
    const groups = groupPathRoutes(routes, options);
    expect(groups.map((g) => g.group)).toEqual(['strong', 'good', 'possible']);
    const strong = groups[0]!;
    // families in the order of their best route; routes keep their order
    expect(strong.areas.map((a) => a.key)).toEqual(['strong:242', 'strong:113']);
    expect(strong.areas[0]!.routes).toEqual([routes[0], routes[5]]);
    expect(strong.areas[0]!.familyName).toBe('Finance Professionals');
    expect(strong.routeCount).toBe(3);
    expect(groups[1]!.areas.map((a) => a.key)).toEqual(['good:113', 'good:353']);
    expect(groups[2]!.areas.map((a) => a.familyCode)).toEqual(['241']);
    expect(groups.flatMap((g) => g.areas.flatMap((a) => a.routes))).toHaveLength(routes.length);
  });

  it('leaves out empty groups', () => {
    const groups = groupPathRoutes([route(['1131'], GOOD)], options);
    expect(groups.map((g) => g.group)).toEqual(['good']);
    expect(groupPathRoutes([], options)).toEqual([]);
  });

  it('keeps a route whose family has no name in an area of its own', () => {
    const [group] = groupPathRoutes([route(['9111'], GOOD), route(['24'], GOOD)], options);
    expect(group!.areas.map((a) => [a.familyCode, a.familyName])).toEqual([
      ['911', ''],
      ['', '']
    ]);
  });

  it('shows the top 5 of an area until expanded', () => {
    const many = Array.from({ length: 8 }, (_, i) => route([`24${String(20 + i)}`], STRONG));
    const { areas } = groupPathRoutes(many, options)[0]!;
    const area = areas[0]!;
    expect(areas).toHaveLength(1);
    expect(shownAreaRoutes(area, false)).toHaveLength(PATH_AREA_FIRST_ROUTES);
    expect(shownAreaRoutes(area, true)).toHaveLength(8);
    // a chosen path ranked past the top 5 stays drawn, after them
    const last = area.routes[7]!;
    expect(shownAreaRoutes(area, false, (path) => path === last)).toEqual([
      ...area.routes.slice(0, PATH_AREA_FIRST_ROUTES),
      last
    ]);
  });

  it('counts the areas a filter emptied', () => {
    const all = groupPathRoutes(
      [route(['2421'], STRONG), route(['1131'], GOOD), route(['2412'], GOOD)],
      options
    );
    const shown = groupPathRoutes([route(['2421'], STRONG)], options);
    expect(hiddenAreaCount(all, shown)).toBe(2);
    expect(hiddenAreaCount(all, all)).toBe(0);
  });

  it('builds area keys from the group and family', () => {
    expect(areaKeyOf('good', '242')).toBe('good:242');
  });
});

describe('sliceJobFamilies', () => {
  it('keeps only the families a tree reaches', () => {
    expect(sliceJobFamilies(UK_FAMILIES, ['2421', '2423', '1131', '9999'], 'uk')).toEqual({
      '242': 'Finance Professionals',
      '113': 'Functional Managers and Directors'
    });
    expect(
      sliceJobFamilies({ '15-1200': 'Computer Occupations', '13-2000': 'x' }, ['15-1252'], 'usa')
    ).toEqual({ '15-1200': 'Computer Occupations' });
  });
});

describe('initialGroupedRouteSocs', () => {
  it('prices every job on each area top 5', () => {
    const routes = [
      ...Array.from({ length: 7 }, (_, i) => route(['3534', `24${String(20 + i)}`], STRONG)),
      route(['1131'], GOOD)
    ];
    const socs = initialGroupedRouteSocs(routes, UK_FAMILIES, 'uk');
    expect(socs).toEqual(['3534', '2420', '2421', '2422', '2423', '2424', '1131']);
  });

  it('prices the strongest 25 while there are no family names', () => {
    const routes = Array.from({ length: 30 }, (_, i) => route([String(1000 + i)], GOOD));
    const socs = initialGroupedRouteSocs(routes, {}, 'uk');
    expect(socs).toHaveLength(PATH_WEB_FALLBACK_ROUTES);
    expect(socs[0]).toBe('1000');
  });
});
