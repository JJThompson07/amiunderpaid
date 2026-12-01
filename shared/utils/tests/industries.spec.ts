import { describe, expect, it } from 'vitest';
import {
  DROPPED_INDUSTRY_REDIRECTS,
  getIndustriesForCountry,
  getIndustryByTag,
  INDUSTRIES,
  listingCategory,
  normalizeIndustryCountry,
  resolveDroppedIndustryRedirect,
  resolveIndustryCountryGap
} from '../industries';

const UK_ONLY = ['property-jobs', 'public-sector-jobs', 'agriculture-jobs'];

describe('industries', () => {
  it('has 19 UK and 16 US industries', () => {
    expect(INDUSTRIES).toHaveLength(19);
    expect(getIndustriesForCountry('gb')).toHaveLength(19);
    expect(getIndustriesForCountry('us')).toHaveLength(16);
  });

  it('keeps property, public sector and agriculture UK-only', () => {
    const us = getIndustriesForCountry('us').map((i) => i.tag);
    for (const tag of UK_ONLY) {
      expect(us).not.toContain(tag);
      expect(getIndustryByTag(tag)?.uk).not.toBeNull();
    }
  });

  it('gives every UK industry a full CDID triplet and every US one a CES series', () => {
    for (const industry of getIndustriesForCountry('gb')) {
      expect(industry.uk?.aweCdid).toMatch(/^K5\w{2}$/);
      expect(industry.uk?.bonusCdid).toMatch(/^K5\w{2}$/);
      expect(industry.uk?.arrearsCdid).toMatch(/^K5\w{2}$/);
    }
    for (const industry of getIndustriesForCountry('us')) {
      expect(industry.us?.cesSeriesId).toMatch(/^CES\d{8}11$/);
    }
    expect(getIndustryByTag('manufacturing-jobs')?.uk?.workbook).toBe('earn02');
    expect(getIndustryByTag('it-jobs')?.uk?.workbook).toBe('earn03');
  });

  it('flags the US private-sector and broader-series notes', () => {
    expect(getIndustryByTag('teaching-jobs')?.us?.privateSectorNote).toBe(true);
    expect(getIndustryByTag('healthcare-nursing-jobs')?.us?.privateSectorNote).toBe(true);
    expect(getIndustryByTag('it-jobs')?.us?.privateSectorNote).toBeUndefined();
    expect(getIndustryByTag('accounting-finance-jobs')?.us?.broaderSeriesLabel).toBe(
      'Financial Activities'
    );
    expect(getIndustryByTag('teaching-jobs')?.us?.broaderSeriesLabel).toBe(
      'Private Education & Health Services'
    );
    expect(getIndustryByTag('healthcare-nursing-jobs')?.us?.broaderSeriesLabel).toBeUndefined();
  });

  it('uses unique tags, none of them also a dropped slug', () => {
    const tags = INDUSTRIES.map((i) => i.tag);
    expect(new Set(tags).size).toBe(tags.length);
    for (const tag of tags) {
      expect(DROPPED_INDUSTRY_REDIRECTS[tag]).toBeUndefined();
    }
  });

  it.each([
    ['engineering-jobs', '/insights/industry-trends/professional-services-jobs'],
    ['legal-jobs', '/insights/industry-trends/professional-services-jobs'],
    ['consultancy-jobs', '/insights/industry-trends/professional-services-jobs'],
    ['scientific-qa-jobs', '/insights/industry-trends/professional-services-jobs'],
    ['pr-advertising-marketing-jobs', '/insights/industry-trends/professional-services-jobs'],
    ['creative-design-jobs', '/insights/industry-trends/arts-entertainment-jobs'],
    ['social-work-jobs', '/insights/industry-trends/healthcare-nursing-jobs'],
    ['travel-jobs', '/insights/industry-trends/hospitality-catering-jobs'],
    ['maintenance-jobs', '/insights/industry-trends/trade-construction-jobs'],
    ['admin-jobs', '/insights/industry-trends/business-support-jobs'],
    ['domestic-help-cleaning-jobs', '/insights/industry-trends/business-support-jobs'],
    ['sales-jobs', '/insights/industry-trends'],
    ['customer-services-jobs', '/insights/industry-trends'],
    ['hr-jobs', '/insights/industry-trends'],
    ['graduate-jobs', '/insights/industry-trends'],
    ['part-time-jobs', '/insights/industry-trends'],
    ['other-general-jobs', '/insights/industry-trends'],
    ['unknown', '/insights/industry-trends']
  ])('redirects dropped slug %s to %s', (slug, target) => {
    expect(resolveDroppedIndustryRedirect(slug)).toBe(target);
  });

  it('does not resolve Object.prototype property names as dropped slugs', () => {
    for (const tag of ['constructor', 'toString', '__proto__']) {
      expect(resolveDroppedIndustryRedirect(tag)).toBeNull();
    }
  });

  it('has exactly 18 dropped slugs, each pointing at the hub or a surviving industry', () => {
    expect(Object.keys(DROPPED_INDUSTRY_REDIRECTS)).toHaveLength(18);
    for (const target of Object.values(DROPPED_INDUSTRY_REDIRECTS)) {
      const tag = target.replace('/insights/industry-trends', '').replace(/^\//, '');
      if (tag) {
        expect(getIndustryByTag(tag)).not.toBeNull();
      }
    }
  });

  it('does not redirect surviving, unknown or empty slugs', () => {
    expect(resolveDroppedIndustryRedirect('it-jobs')).toBeNull();
    expect(resolveDroppedIndustryRedirect('made-up-jobs')).toBeNull();
    expect(resolveDroppedIndustryRedirect(null)).toBeNull();
    expect(resolveDroppedIndustryRedirect('')).toBeNull();
  });

  it('sends a UK-only industry to the hub on a US host only', () => {
    for (const tag of UK_ONLY) {
      expect(resolveIndustryCountryGap(tag, 'us')).toBe('/insights/industry-trends');
      expect(resolveIndustryCountryGap(tag, 'USA')).toBe('/insights/industry-trends');
      expect(resolveIndustryCountryGap(tag, 'gb')).toBeNull();
    }
    expect(resolveIndustryCountryGap('it-jobs', 'us')).toBeNull();
    expect(resolveIndustryCountryGap('made-up-jobs', 'us')).toBeNull();
    expect(resolveIndustryCountryGap('it-jobs', 'fr')).toBeNull();
  });

  it.each([
    ['gb', 'gb'],
    ['uk', 'gb'],
    ['UK', 'gb'],
    [' us ', 'us'],
    ['usa', 'us'],
    ['USA', 'us'],
    ['fr', null],
    ['', null],
    [null, null],
    [undefined, null]
  ])('normalizes country %p to %p', (input, expected) => {
    expect(normalizeIndustryCountry(input)).toBe(expected);
  });

  it('returns no industries for an unknown country', () => {
    expect(getIndustriesForCountry('fr')).toEqual([]);
    expect(getIndustriesForCountry(null)).toEqual([]);
  });

  it('returns null for an unknown or empty tag', () => {
    expect(getIndustryByTag('made-up-jobs')).toBeNull();
    expect(getIndustryByTag(undefined)).toBeNull();
    expect(getIndustryByTag('')).toBeNull();
  });
});

describe('listingCategory', () => {
  it('tags a listing with the requested industry', () => {
    expect(listingCategory('it-jobs')).toEqual({ label: 'IT & Communications', tag: 'it-jobs' });
  });

  it('tags a listing unknown when no or an unknown industry was requested', () => {
    expect(listingCategory(undefined)).toEqual({ label: 'Unknown', tag: 'unknown' });
    expect(listingCategory('sales-jobs')).toEqual({ label: 'Unknown', tag: 'unknown' });
  });
});
