import { describe, expect, it } from 'vitest';
import { REED_LOCATION_MAP } from '../locations';
import { UK_REGIONS } from '../../../shared/utils/gbRegions';

const slug = (name: string): string => name.toLowerCase().trim().replace(/\s+/g, '-');

describe('server/constants/locations', () => {
  it('exports a Reed location map keyed by the UI region slugs', () => {
    expect(REED_LOCATION_MAP.london).toBe('London');
    expect(REED_LOCATION_MAP['yorkshire-and-the-humber']).toBe('Yorkshire');
    expect(Object.keys(REED_LOCATION_MAP)).toHaveLength(13);
  });

  it('maps the slug of every one of the 12 UK regions an account can save', () => {
    for (const region of UK_REGIONS) {
      expect(REED_LOCATION_MAP[slug(region.name)], region.name).toBeTruthy();
    }
  });

  it('keeps the older east slug alongside east-of-england', () => {
    expect(REED_LOCATION_MAP.east).toBe('East Anglia');
    expect(REED_LOCATION_MAP['east-of-england']).toBe('East Anglia');
  });
});
