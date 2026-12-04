## ADDED Requirements

### Requirement: Live weighting and confidence count priced listings

The live tier's weight and the confidence score MUST be based on the number of listings that had a salary and were used for the live percentile, not on every relevant listing.

#### Scenario: Few priced listings among many

- **WHEN** a live search returns 160 relevant listings, of which 4 have a salary
- **THEN** the live tier is weighted and scored for confidence as a 4-listing sample

### Requirement: UK regional confidence needs regional data

A UK benchmark MUST receive the regional-data confidence credit only when a regional occupation baseline was used.

#### Scenario: National-only UK result

- **WHEN** a UK benchmark has a national occupation baseline but no regional one
- **THEN** its confidence score does not include the regional credit

### Requirement: Live percentile at a single salary bucket

When every priced listing falls in one salary bucket, a salary equal to that bucket's value MUST score the 50th percentile.

#### Scenario: Salary at the only bucket

- **WHEN** the live histogram is a single bucket at 50,000 and the salary is 50,000
- **THEN** the live percentile is 50
