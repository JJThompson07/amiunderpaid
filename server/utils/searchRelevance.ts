/**
 * Server-side job title relevance scoring, seniority-hierarchy guardrails, and
 * a shared "search anchor phrase" extractor consumed by Reed and
 * Jooble's query builders (see openspec/changes/uk-reed-preference-and-search-refinement).
 */

export type CandidateJob = {
  title: string;
  salary_min?: number;
  salary_max?: number;
};

const STOP_WORDS = new Set(['of', 'and', '&', 'the', 'in', 'for', 'to', 'at', 'by', 'with']);

// Domain stemming: variant word -> canonical form, so e.g. "financial" and
// "finance" are treated as the same token when comparing candidate/search titles.
const DOMAIN_STEMS: Record<string, string> = {
  financial: 'finance',
  accounting: 'accountant',
  development: 'developer',
  // a listing for several posts ("Project Managers - Multiple Roles") is still the job
  managers: 'manager',
  supervisors: 'supervisor',
  controllers: 'controller'
};

type SeniorityTier = 'executive' | 'head_director' | 'manager_lead' | 'mid_core' | 'junior_entry';

const SENIORITY_TIERS: Record<SeniorityTier, string[]> = {
  executive: ['chief', 'cfo', 'ceo', 'cto', 'coo', 'cmo', 'vp', 'president'],
  head_director: ['head', 'director', 'partner', 'principal'],
  manager_lead: ['manager', 'lead', 'supervisor', 'controller'],
  mid_core: [
    'accountant',
    'engineer',
    'analyst',
    'consultant',
    'specialist',
    'developer',
    'designer',
    'officer',
    'auditor',
    'executive',
    // Healthcare / Medical
    'nurse',
    'doctor',
    'physician',
    'therapist',
    'clinician',
    'practitioner',
    'pharmacist',
    'paramedic',
    'optometrist',
    // Education / Academia
    'teacher',
    'lecturer',
    'tutor',
    'instructor',
    'educator',
    'professor',
    'academic',
    // Legal / Compliance
    'lawyer',
    'solicitor',
    'barrister',
    'paralegal',
    'counsel',
    'attorney',
    // Operations / Business / Admin
    'recruiter',
    'coordinator',
    'administrator',
    'advisor',
    'representative',
    'agent',
    'buyer',
    'planner',
    'estimator',
    'underwriter',
    'clerk',
    'scientist',
    'researcher',
    'technician',
    'mechanic',
    'architect',
    'surveyor',
    'economist',
    'statistician',
    // Construction / Trades / Industry
    'electrician',
    'plumber',
    'carpenter',
    'builder',
    'machinist',
    'fitter',
    'welder',
    'operator',
    'operative'
  ],
  junior_entry: ['assistant', 'junior', 'trainee', 'intern', 'graduate', 'apprentice', 'associate']
};

// Scope-modifier denylist for extractSearchAnchorPhrase. Deliberately excludes
// every word already present in SENIORITY_TIERS above (head, chief, director,
// lead, principal, junior, associate) -- those are the signal the anchor scan
// searches FOR, and stripping them would erase the seniority anchor the
// hierarchy guardrail depends on. See design.md sec 2 for the full rationale
// and the live-Reed-data evidence behind each entry.
export const SCOPE_MODIFIERS = new Set([
  // Geographic / territorial
  'global',
  'international',
  'worldwide',
  'regional',
  'national',
  'territory',
  'area',
  'emea',
  'apac',
  'latam',
  'uk',
  'us',
  // Organizational / business scope
  'group',
  'divisional',
  'corporate',
  'enterprise',
  'commercial',
  'central',
  'strategic',
  // Contractual / engagement mode
  'interim',
  'fractional',
  'acting',
  'contract',
  'permanent',
  'freelance',
  // Intensifier
  'senior'
]);

const normalizeWord = (word: string): string => word.toLowerCase().replace(/[^a-z0-9]/gi, '');

const stemToken = (token: string): string => DOMAIN_STEMS[token] ?? token;

/**
 * Lowercases, strips punctuation/stop-words, and applies domain stemming.
 * Retains `#`/`+` as token characters (not just separators) so technical
 * tokens like "c#" and "c++" survive intact instead of collapsing to "c" --
 * without this, a "C# Developer" search would score a plain "C Developer"
 * listing as a 100% title match.
 */
export const tokenize = (title: string): string[] =>
  title
    .toLowerCase()
    .split(/[^a-z0-9&+#]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !STOP_WORDS.has(t))
    .map(stemToken);

export const classifySeniorityTier = (token: string): SeniorityTier | null => {
  const tiers = Object.keys(SENIORITY_TIERS) as SeniorityTier[];
  for (const tier of tiers) {
    if (SENIORITY_TIERS[tier].includes(token)) {
      return tier;
    }
  }
  return null;
};

// The seniority ladder the guardrail compares on (audit C8c, levels agreed 2026-12-03): junior ->
// base -> senior -> lead -> head -> executive. Kept apart from SENIORITY_TIERS, which also drives
// extractSearchAnchorPhrase's provider queries: here `senior` is a level and `principal` sits with
// lead, and role nouns (mid_core: engineer, nurse, ...) are not a level at all. A title with no
// level word is base; `intermediate`/`mid` mark base explicitly.
const LEVEL_RANK: Record<string, number> = Object.fromEntries([
  ...SENIORITY_TIERS.junior_entry.map((word) => [word, 0]),
  ['intermediate', 1],
  ['mid', 1],
  ['senior', 2],
  ...SENIORITY_TIERS.manager_lead.map((word) => [word, 3]),
  ['principal', 3],
  ...SENIORITY_TIERS.head_director.filter((word) => word !== 'principal').map((word) => [word, 4]),
  ...SENIORITY_TIERS.executive.map((word) => [word, 5])
]);
const BASE_LEVEL = 1;
const LEAD_LEVEL = 3;
const HEAD_LEVEL = 4;

// A job name that ends in one of these names the job with it ("Financial Controller", "Project
// Manager"): there it's a role noun, required like any other and not a level, so "Financial
// Controller" doesn't take "Senior Financial Analyst" (decided 2026-12-04). Elsewhere in a title
// ("Manager Finance") it's still the lead level. `lead` stays a level wherever it is.
const ROLE_NOUNS_WHEN_LAST = new Set(['manager', 'supervisor', 'controller']);

// Listings add qualifiers to a title ("Financial Controller - Hybrid", "Project Manager
// (Contract)", "Manager, Finance"), split off at these. A slash isn't one: it sits inside real job
// names ("UI/UX Lead Designer", "C#/.NET Developer").
const TITLE_PART_END = /\s[-\u2013\u2014]\s|[(),|[\]]/;

type TitleTokens = {
  tokens: string[];
  /** Indexes in `tokens` of role nouns: a ROLE_NOUNS_WHEN_LAST word that ends a part. */
  roleNouns: Set<number>;
};

/**
 * A manager, supervisor or controller that ends a part of the title, less any scope words after it
 * ("Financial Controller - Hybrid", "Project Manager UK"), names the job: it's a role noun. Every
 * other word counts towards the level, qualifiers included (decided 2026-12-04): a stray level word
 * ("- Head Office") can make a listing be rejected, but a senior one is never read as junior.
 */
const readTitle = (title: string): TitleTokens => {
  const tokens: string[] = [];
  const roleNouns = new Set<number>();
  for (const part of title.split(TITLE_PART_END)) {
    const words = tokenize(part);
    let named = words.length;
    while (named > 0 && SCOPE_MODIFIERS.has(words[named - 1]!)) {
      named--;
    }
    if (named > 0 && ROLE_NOUNS_WHEN_LAST.has(words[named - 1]!)) {
      roleNouns.add(tokens.length + named - 1);
    }
    tokens.push(...words);
  }
  return { tokens, roleNouns };
};

/** The role nouns a title ends a part with ("manager", "controller"). */
const roleNounWords = ({ tokens, roleNouns }: TitleTokens): Set<string> =>
  new Set([...roleNouns].map((index) => tokens[index]!));

/** The highest level word in a title, or null when it has none. */
const titleLevel = ({ tokens, roleNouns }: TitleTokens): number | null =>
  tokens
    .filter((_token, index) => !roleNouns.has(index))
    .reduce<number | null>((best, token) => {
      const rank = LEVEL_RANK[token];
      return rank === undefined || (best !== null && best >= rank) ? best : rank;
    }, null);

/**
 * A search with a level word accepts its own level and the one step towards base (junior takes
 * base, senior takes base, lead takes senior), never anything further away. Head and executive
 * searches take their own level only, and an explicit base search ("Intermediate ...") takes base.
 * A search with no level word accepts any level, short of head when it ends in a role noun. A
 * listing with no level word that ends in a role noun suits a search short of head for the same
 * role noun, and otherwise reads as lead.
 */
const isSeniorityCompatible = (search: TitleTokens, candidate: TitleTokens): boolean => {
  const searchLevel = titleLevel(search);
  const level = titleLevel(candidate);
  // "Financial Controller" or "Project Manager" with no level word names a job whose level varies
  // from base up to lead. As a search it takes listings short of head ("Financial Controller /
  // Finance Director" is out). As a listing it suits a search short of head for the same job
  // ("Lead Project Manager", "Junior Project Manager"), and for any other job it reads as the lead
  // level it was before, so "Senior Developer" doesn't take "Development Manager"
  if (searchLevel === null) {
    return search.roleNouns.size === 0 || (level ?? BASE_LEVEL) < HEAD_LEVEL;
  }
  if (level === null && candidate.roleNouns.size > 0) {
    const sameJob = [...roleNounWords(candidate)].some((word) => roleNounWords(search).has(word));
    if (sameJob) {
      return searchLevel < HEAD_LEVEL;
    }
  }
  const candidateLevel = level ?? (candidate.roleNouns.size > 0 ? LEAD_LEVEL : BASE_LEVEL);
  if (candidateLevel === searchLevel) {
    return true;
  }
  if (searchLevel >= HEAD_LEVEL || searchLevel === BASE_LEVEL) {
    return false;
  }
  const towardsBase = searchLevel < BASE_LEVEL ? searchLevel + 1 : searchLevel - 1;
  return candidateLevel === towardsBase;
};

/**
 * True for a token whose literal (stemmed) presence in a candidate title is
 * mandatory. Everything is required *except* SCOPE_MODIFIERS (optional --
 * extractSearchAnchorPhrase already treats these as strippable) and the four
 * hierarchy-LEVEL seniority tiers (executive/head_director/manager_lead/
 * junior_entry, e.g. "head"/"director"/"lead"/"junior" -- near-synonyms
 * *within* a tier, so isSeniorityCompatible's tier-rank comparison is the
 * right test for them, not literal identity).
 *
 * `mid_core` is deliberately NOT exempted here even though it's part of
 * SENIORITY_TIERS: it enumerates profession/role nouns (engineer, nurse,
 * analyst, ...), and words within it are not interchangeable with each other
 * just because they share a tier rank -- an "engineer" is not a "nurse". See
 * design.md Decision 1's Reviewer Correction for the worked-example evidence
 * behind this split.
 */
// LEVEL_RANK holds every tier word except the mid_core role nouns, which stay required
const isRequiredToken = (token: string): boolean =>
  LEVEL_RANK[token] === undefined && !SCOPE_MODIFIERS.has(token);

/**
 * Fraction (0-1) of search-title tokens present in the candidate title, after
 * normalization. Returns 0 if any required token (see isRequiredToken) from
 * the search title -- a domain-specific token, or a mid_core role-noun -- is
 * absent from the candidate title, regardless of how many optional
 * (scope-modifier / hierarchy-level) tokens otherwise overlap.
 */
export const calculateTitleRelevanceScore = (candidateTitle: string, searchTitle: string): number =>
  scoreTitle(new Set(tokenize(candidateTitle)), readTitle(searchTitle));

const scoreTitle = (candidateTokens: Set<string>, search: TitleTokens): number => {
  const { tokens: searchTokens, roleNouns } = search;
  if (searchTokens.length === 0) {
    return 0;
  }
  const requiredTokens = searchTokens.filter(
    (token, index) => isRequiredToken(token) || roleNouns.has(index)
  );
  if (requiredTokens.some((t) => !candidateTokens.has(t))) {
    return 0;
  }
  const overlapCount = searchTokens.filter((t) => candidateTokens.has(t)).length;
  return overlapCount / searchTokens.length;
};

/**
 * Filters candidate jobs down to those whose title contains every required
 * search token (see isRequiredToken) and that satisfy the seniority-hierarchy
 * guardrail, then sorts most-relevant first. There is no separate fractional
 * overlap threshold for optional (scope-modifier / hierarchy-level) tokens --
 * once all required tokens match and hierarchy compatibility holds, the
 * candidate is accepted regardless of how many optional tokens differ.
 */
export const filterAndRankJobsByRelevance = <T extends CandidateJob>(
  jobs: T[],
  searchTitle: string
): T[] => {
  const search = readTitle(searchTitle);
  if (search.tokens.length === 0) {
    return jobs;
  }

  // each title parsed once
  return jobs
    .map((job) => {
      const candidate = readTitle(job.title);
      return { job, candidate, score: scoreTitle(new Set(candidate.tokens), search) };
    })
    .filter(({ candidate, score }) => score > 0 && isSeniorityCompatible(search, candidate))
    .sort((a, b) => b.score - a.score)
    .map(({ job }) => job);
};

/**
 * Derives a shortened "anchor phrase" from a full search title by stripping a
 * *leading run* of SCOPE_MODIFIERS tokens up to the first seniority-tier
 * token, returning the remainder verbatim (a valid literal substring of the
 * input, for use in exact-phrase provider queries). If any token before the
 * first seniority-tier token is unrecognized, or no seniority-tier token
 * exists at all, returns the title unchanged rather than guess.
 */
export const extractSearchAnchorPhrase = (searchTitle: string): string => {
  const matches = [...searchTitle.matchAll(/\S+/g)];
  if (matches.length === 0) {
    return searchTitle;
  }

  const normalizedWords = matches.map((m) => normalizeWord(m[0]));
  const seniorityIndex = normalizedWords.findIndex((w) => classifySeniorityTier(w) !== null);
  if (seniorityIndex === -1) {
    return searchTitle;
  }

  const preWords = normalizedWords.slice(0, seniorityIndex);
  const allModifiers = preWords.every((w) => SCOPE_MODIFIERS.has(w));
  if (preWords.length === 0 || !allModifiers) {
    return searchTitle;
  }

  const startCharIndex = matches[seniorityIndex]!.index!;
  return searchTitle.slice(startCharIndex).trim();
};

// Exposed for the regression-guard test (SCOPE_MODIFIERS must never overlap
// with seniority-tier vocabulary -- see searchRelevance.spec.ts).
export const ALL_SENIORITY_WORDS: string[] = Object.values(SENIORITY_TIERS).flat();
