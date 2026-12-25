// Verified against Reed API behavior (2026-08-15)
export const REED_LOCATION_MAP: Record<string, string> = {
  east: 'East Anglia',
  // UK_REGIONS names E12000006 "East of England"; its slug is what account links build (9b)
  'east-of-england': 'East Anglia',
  'east-midlands': 'East Midlands',
  london: 'London',
  'north-east': 'North East',
  'north-west': 'North West',
  'south-east': 'South East',
  'south-west': 'South West',
  'west-midlands': 'West Midlands',
  'yorkshire-and-the-humber': 'Yorkshire',
  wales: 'Wales',
  scotland: 'Scotland',
  'northern-ireland': 'Northern Ireland'
};
