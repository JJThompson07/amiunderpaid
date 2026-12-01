// The code-owned industry taxonomy that replaced Adzuna's `/categories` list (openspec
// remove-adzuna-official-industry-trends, design D2). Each industry is a UK SIC 2007 section
// with its ONS regular-pay CDIDs and/or a US NAICS sector with its BLS CES series. A side is
// null when that country publishes no official series for the industry.
//
// UK CDIDs: ONS EARN03 sheet "1. NSA ind monthly figs" (EARN02 "4. NSA sect monthly figs" for
// manufacturing), checked 2026-11-29 against the November 2026 workbooks. US series: BLS CES
// seasonally adjusted Average Weekly Earnings of All Employees, checked 2026-11-29.

export type IndustryCountry = 'gb' | 'us';

export type UkIndustrySeries = {
  sicSection: string;
  aweCdid: string;
  bonusCdid: string;
  arrearsCdid: string;
  workbook: 'earn03' | 'earn02';
};

export type UsIndustrySeries = {
  naicsLabel: string;
  cesSeriesId: string;
  /** BLS CES covers private employers only; shown as a chart note for public-heavy sectors. */
  privateSectorNote?: true;
  /** Set when BLS has no series for the sector alone and a broader supersector stands in. */
  broaderSeriesLabel?: string;
};

export type IndustryDefinition = {
  tag: string;
  label: string;
  uk: UkIndustrySeries | null;
  us: UsIndustrySeries | null;
};

const uk = (
  sicSection: string,
  aweCdid: string,
  bonusCdid: string,
  arrearsCdid: string,
  workbook: 'earn03' | 'earn02' = 'earn03'
): UkIndustrySeries => ({ sicSection, aweCdid, bonusCdid, arrearsCdid, workbook });

export const INDUSTRIES: readonly IndustryDefinition[] = [
  {
    tag: 'it-jobs',
    label: 'IT & Communications',
    uk: uk('J', 'K5E9', 'K5EA', 'K5EB'),
    us: { naicsLabel: 'Information', cesSeriesId: 'CES5000000011' }
  },
  {
    tag: 'accounting-finance-jobs',
    label: 'Finance & Insurance',
    uk: uk('K', 'K58I', 'K58J', 'K58K'),
    us: {
      naicsLabel: 'Financial Activities',
      cesSeriesId: 'CES5500000011',
      broaderSeriesLabel: 'Financial Activities'
    }
  },
  {
    tag: 'professional-services-jobs',
    label: 'Professional, Scientific & Technical',
    uk: uk('M', 'K5EC', 'K5ED', 'K5EE'),
    us: { naicsLabel: 'Professional & Technical Services', cesSeriesId: 'CES6054000011' }
  },
  {
    tag: 'healthcare-nursing-jobs',
    label: 'Healthcare & Social Assistance',
    uk: uk('Q', 'K58U', 'K58V', 'K58W'),
    us: {
      naicsLabel: 'Health Care & Social Assistance',
      cesSeriesId: 'CES6562000011',
      privateSectorNote: true
    }
  },
  {
    tag: 'teaching-jobs',
    label: 'Education',
    uk: uk('P', 'K58R', 'K58S', 'K58T'),
    us: {
      naicsLabel: 'Private Education & Health Services',
      cesSeriesId: 'CES6500000011',
      privateSectorNote: true,
      broaderSeriesLabel: 'Private Education & Health Services'
    }
  },
  {
    tag: 'trade-construction-jobs',
    label: 'Construction & Trades',
    uk: uk('F', 'K583', 'K584', 'K585'),
    us: { naicsLabel: 'Construction', cesSeriesId: 'CES2000000011' }
  },
  {
    tag: 'manufacturing-jobs',
    label: 'Manufacturing',
    uk: uk('C', 'K55I', 'K55J', 'K55K', 'earn02'),
    us: { naicsLabel: 'Manufacturing', cesSeriesId: 'CES3000000011' }
  },
  {
    tag: 'retail-jobs',
    label: 'Retail Trade',
    uk: uk('G (45, 47)', 'K589', 'K58A', 'K58B'),
    us: { naicsLabel: 'Retail Trade', cesSeriesId: 'CES4200000011' }
  },
  {
    tag: 'wholesale-jobs',
    label: 'Wholesale Trade',
    uk: uk('G (46)', 'K586', 'K587', 'K588'),
    us: { naicsLabel: 'Wholesale Trade', cesSeriesId: 'CES4142000011' }
  },
  {
    tag: 'logistics-warehouse-jobs',
    label: 'Transport & Warehousing',
    uk: uk('H', 'K58F', 'K58G', 'K58H'),
    us: { naicsLabel: 'Transportation & Warehousing', cesSeriesId: 'CES4300000011' }
  },
  {
    tag: 'hospitality-catering-jobs',
    label: 'Hospitality & Food Services',
    uk: uk('I', 'K58C', 'K58D', 'K58E'),
    us: { naicsLabel: 'Accommodation & Food Services', cesSeriesId: 'CES7072000011' }
  },
  {
    tag: 'property-jobs',
    label: 'Real Estate & Property',
    uk: uk('L', 'K58L', 'K58M', 'K58N'),
    us: null
  },
  {
    tag: 'energy-oil-gas-jobs',
    label: 'Mining, Oil & Gas',
    uk: uk('B', 'K57D', 'K57E', 'K57F'),
    us: { naicsLabel: 'Mining, Quarrying, and Oil & Gas', cesSeriesId: 'CES1021000011' }
  },
  {
    tag: 'utilities-jobs',
    label: 'Energy & Utilities',
    uk: uk('D & E', 'K57Y', 'K57Z', 'K582'),
    us: { naicsLabel: 'Utilities', cesSeriesId: 'CES4422000011' }
  },
  {
    tag: 'arts-entertainment-jobs',
    label: 'Arts, Entertainment & Recreation',
    uk: uk('R', 'K5EI', 'K5EJ', 'K5EK'),
    us: { naicsLabel: 'Arts, Entertainment & Recreation', cesSeriesId: 'CES7071000011' }
  },
  {
    tag: 'business-support-jobs',
    label: 'Administrative & Support Services',
    uk: uk('N', 'K5EF', 'K5EG', 'K5EH'),
    us: { naicsLabel: 'Administrative & Support Services', cesSeriesId: 'CES6056000011' }
  },
  {
    tag: 'charity-voluntary-jobs',
    label: 'Non-Profit & Other Services',
    uk: uk('S', 'K58X', 'K58Y', 'K58Z'),
    us: { naicsLabel: 'Other Services', cesSeriesId: 'CES8000000011' }
  },
  {
    tag: 'public-sector-jobs',
    label: 'Public Administration & Defence',
    uk: uk('O', 'K58O', 'K58P', 'K58Q'),
    us: null
  },
  {
    tag: 'agriculture-jobs',
    label: 'Agriculture, Forestry & Fishing',
    uk: uk('A', 'K57A', 'K57B', 'K57C'),
    us: null
  }
];

const HUB = '/insights/industry-trends';
const PROFESSIONAL = `${HUB}/professional-services-jobs`;
const BUSINESS_SUPPORT = `${HUB}/business-support-jobs`;

/** Adzuna category slugs that no longer exist, and where their trends pages now 301 to. */
export const DROPPED_INDUSTRY_REDIRECTS: Readonly<Record<string, string>> = {
  'engineering-jobs': PROFESSIONAL,
  'legal-jobs': PROFESSIONAL,
  'consultancy-jobs': PROFESSIONAL,
  'scientific-qa-jobs': PROFESSIONAL,
  'pr-advertising-marketing-jobs': PROFESSIONAL,
  'creative-design-jobs': `${HUB}/arts-entertainment-jobs`,
  'social-work-jobs': `${HUB}/healthcare-nursing-jobs`,
  'travel-jobs': `${HUB}/hospitality-catering-jobs`,
  'maintenance-jobs': `${HUB}/trade-construction-jobs`,
  'admin-jobs': BUSINESS_SUPPORT,
  'domestic-help-cleaning-jobs': BUSINESS_SUPPORT,
  'sales-jobs': HUB,
  'customer-services-jobs': HUB,
  'hr-jobs': HUB,
  'graduate-jobs': HUB,
  'part-time-jobs': HUB,
  'other-general-jobs': HUB,
  unknown: HUB
};

/** Accepts the country spellings used across the app: `gb`/`uk`/`UK` and `us`/`usa`/`USA`. */
export const normalizeIndustryCountry = (
  country: string | null | undefined
): IndustryCountry | null => {
  const value = country?.trim().toLowerCase();
  if (value === 'gb' || value === 'uk') {
    return 'gb';
  }
  if (value === 'us' || value === 'usa') {
    return 'us';
  }
  return null;
};

const hasDataFor = (industry: IndustryDefinition, country: IndustryCountry): boolean =>
  country === 'gb' ? industry.uk !== null : industry.us !== null;

export const getIndustriesForCountry = (
  country: string | null | undefined
): IndustryDefinition[] => {
  const normalized = normalizeIndustryCountry(country);
  if (!normalized) {
    return [];
  }
  return INDUSTRIES.filter((industry) => hasDataFor(industry, normalized));
};

export const getIndustryByTag = (tag: string | null | undefined): IndustryDefinition | null =>
  (tag && INDUSTRIES.find((industry) => industry.tag === tag)) || null;

export const resolveDroppedIndustryRedirect = (tag: string | null | undefined): string | null =>
  (tag && Object.hasOwn(DROPPED_INDUSTRY_REDIRECTS, tag) && DROPPED_INDUSTRY_REDIRECTS[tag]) ||
  null;

/** The hub path when a surviving industry has no official series for this country. */
export const resolveIndustryCountryGap = (
  tag: string | null | undefined,
  country: string | null | undefined
): string | null => {
  const industry = getIndustryByTag(tag);
  const normalized = normalizeIndustryCountry(country);
  if (!industry || !normalized) {
    return null;
  }
  return hasDataFor(industry, normalized) ? null : HUB;
};

/** The category a provider listing carries: the requested industry, or `unknown` when none. */
export const listingCategory = (tag: string | null | undefined): { label: string; tag: string } => {
  const industry = getIndustryByTag(tag);
  return industry
    ? { label: industry.label, tag: industry.tag }
    : { label: 'Unknown', tag: 'unknown' };
};
