import { describe, expect, it } from 'vitest';
import { ONS_LOCATIONS } from '../locations/uk';

describe('locations/uk', () => {
  it('exports ONS_LOCATIONS with unique ids', () => {
    expect(ONS_LOCATIONS.length).toBeGreaterThan(0);
    expect(new Set(ONS_LOCATIONS.map((l) => l.id)).size).toBe(ONS_LOCATIONS.length);
  });
});
