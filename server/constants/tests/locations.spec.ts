import { describe, expect, it } from 'vitest';
import { REED_LOCATION_MAP } from '../locations';

describe('server/constants/locations', () => {
  it('exports a Reed location map keyed by the UI region slugs', () => {
    expect(REED_LOCATION_MAP.london).toBe('London');
    expect(REED_LOCATION_MAP['yorkshire-and-the-humber']).toBe('Yorkshire');
    expect(Object.keys(REED_LOCATION_MAP)).toHaveLength(12);
  });
});
