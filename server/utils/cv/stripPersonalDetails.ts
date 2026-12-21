// cspell:ignore ACCA ACMA behance CGMA CIMA CIPD CSCS dribbble FCCA FCIOB FHEA FRCS FRICS Hons linktr MCIOB MCIPD MCIPS MCMI MIET MRCGP MRICS PGCE stackoverflow
/**
 * Deterministic personal-details stripping before any AI sees a CV (openspec cv-upload, design
 * Layer 4; spec Core engine Step 1). Pure functions, checked against every fake CV in
 * docs/user-login-feature/cv-model-test-pack.md.
 */

/** The fixed token that stands for the candidate: never their display name (Step 1). */
export const CANDIDATE_TOKEN = '[Candidate]';

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
// UK numbers (+44, 0044 or 0 then 9–10 digits, single spaces or hyphens between; or an area code
// in brackets, like `(020) 7946 0958`) and other international numbers. A leading digit or £ rules
// out salaries and long numbers.
const PHONE =
  /(?<![\d£.])(?:(?:\+44|0044)[\s-]?(?:\(0\)[\s-]?)?\d(?:[\s-]?\d){8,9}|0\d(?:[\s-]?\d){8,9}|\(0\d{1,4}\)[\s-]?\d(?:[\s-]?\d){4,8}|\+(?!44)\d(?:[\s-]?\(?\d\)?){7,14})(?![\d])/g;
// In any case (`ls6 2ab`, `Sw1a 1aa`), but not a lowercase ordinal, so `B2B 2nd quarter` survives
const FULL_POSTCODE = /\b[A-Za-z]{1,2}\d[A-Za-z\d]?\s*\d(?!(?:st|nd|rd|th)\b)[A-Za-z]{2}\b/g;
const PROTOCOL_URL = /\bhttps?:\/\/[^\s<>)"'|]+/gi;
const WWW_URL = /\bwww\.[^\s<>)"'|]+/gi;
const PROFILE_URL =
  /\b(?:[a-z]{2,3}\.)?(?:linkedin\.com|github\.com|gitlab\.com|behance\.net|dribbble\.com|twitter\.com|x\.com|medium\.com|linktr\.ee|notion\.site|stackoverflow\.com|instagram\.com|facebook\.com|youtube\.com)\/[^\s|,;)"']+/gi;
// Only applied in the contact block: in body text `ASP.NET` or `Socket.io` look just like this.
// `.js` is never an ending, so `Node.js` is safe everywhere.
const BARE_DOMAIN =
  /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]+)*\.(?:com|co\.uk|org\.uk|uk|org|net|dev|io|me|app|design|studio|tech|ai|xyz|info|site|online|portfolio|page|cc)\b(?:\/[^\s|,;)"']*)?/gi;
const STREET =
  /\b\d{1,4}[A-Z]?,?\s+(?:[A-Z][a-z]+\s+){1,3}(?:Road|Rd|Street|St|Avenue|Ave|Lane|Ln|Drive|Dr|Close|Cl|Way|Court|Ct|Place|Pl|Crescent|Gardens|Terrace|Square|Grove|Mews|Walk|Row|Hill|Park)\b\.?/g;
// An outward code alone (`BS5`, `CF14`): only in the contact block, only for real UK areas. A
// standard like `BS 7671` (space) or `PL-300` (hyphen) never matches.
const OUTWARD_POSTCODE = /\b([A-Z]{1,2})\d[A-Z\d]?\b/g;
const UK_POSTCODE_AREAS = new Set(
  (
    'AB AL B BA BB BD BH BL BN BR BS BT CA CB CF CH CM CO CR CT CV CW DA DD DE DG DH DL DN DT DY ' +
    'E EC EH EN EX FK FY G GL GU HA HD HG HP HR HS HU HX IG IP IV KA KT KW KY L LA LD LE LL LN LS ' +
    'LU M ME MK ML N NE NG NN NP NR NW OL OX PA PE PH PL PO PR RG RH RM S SA SE SG SK SL SM SN SO ' +
    'SP SR SS ST SW SY TA TD TF TN TQ TR TS TW UB W WA WC WD WF WN WR WS WV YO ZE'
  ).split(' ')
);

/** Lines this close to a line with an email, phone, link or full postcode form its contact block. */
const CONTACT_BLOCK_REACH = 2;
const REMOVED = '\u0000';
/** A removed link: unlike other removed details it leaves a marker, so the read can see it. */
const REMOVED_LINK = '\u0001';
/** What a removed link leaves in the text: never the URL (openspec cv-score, project links). */
export const LINK_TOKEN = '[Link]';
const SEPARATOR = String.raw`[\s|•·,/–—-]`;
const AROUND_REMOVED = new RegExp(
  `${SEPARATOR}*${REMOVED}(?:${SEPARATOR}*${REMOVED})*${SEPARATOR}*`,
  'g'
);

const removeAll = (line: string, pattern: RegExp): string => line.replace(pattern, REMOVED);
const removeLinks = (line: string, pattern: RegExp): string => line.replace(pattern, REMOVED_LINK);

const removeOutwardPostcodes = (line: string): string =>
  line.replace(OUTWARD_POSTCODE, (match, area: string) =>
    UK_POSTCODE_AREAS.has(area) ? REMOVED : match
  );

/**
 * Drop the removed spots and the separators left around them; join what's left with ` · `. A
 * removed link stays as `[Link]` where it was.
 */
const tidyLine = (line: string): string => {
  if (!line.includes(REMOVED)) {
    return line.replaceAll(REMOVED_LINK, LINK_TOKEN);
  }
  const collapsed = line.replace(AROUND_REMOVED, REMOVED);
  return collapsed
    .replace(new RegExp(`^${REMOVED}|${REMOVED}$`, 'g'), '')
    .replaceAll(REMOVED, ' · ')
    .replaceAll(REMOVED_LINK, LINK_TOKEN)
    .trim();
};

/**
 * Remove emails, phone numbers, postcodes, street addresses and links. Emails, phones, full
 * postcodes and URLs go wherever they are; outward postcodes, bare domains and street addresses
 * only from the contact block, where they can't be confused with ordinary CV text. Every removed
 * link leaves `[Link]`.
 */
export const stripContactDetails = (text: string): string => {
  const lines = text.split('\n');
  const firstPass = lines.map((line) =>
    [EMAIL, PHONE, FULL_POSTCODE].reduce(
      removeAll,
      [PROTOCOL_URL, WWW_URL, PROFILE_URL].reduce(removeLinks, line)
    )
  );
  const inBlock = new Set<number>();
  firstPass.forEach((line, index) => {
    if (line.includes(REMOVED) || line.includes(REMOVED_LINK)) {
      for (let near = index - CONTACT_BLOCK_REACH; near <= index + CONTACT_BLOCK_REACH; near++) {
        inBlock.add(near);
      }
    }
  });
  return firstPass
    .map((line, index) =>
      inBlock.has(index)
        ? removeOutwardPostcodes(removeLinks(removeAll(line, STREET), BARE_DOMAIN))
        : line
    )
    .map(tidyLine)
    .join('\n');
};

const GENERIC_TITLES = new Set(['cv', 'c.v.', 'curriculum vitae', 'resume', 'résumé']);
const POST_NOMINALS = new Set(
  (
    'BSc BA MSc MA MEng BEng PhD LLB LLM MBA Hons PGCE QTS ACA FCA ACCA FCCA CIMA ACMA CGMA AAT ' +
    'CIPD MCIPD MCIOB FCIOB CEng IEng MIET MIMechE MRICS FRICS RN RMN RGN RM MBBS BDS MRCGP FRCS ' +
    'FHEA CMgr DipPFS CFA MCIPS MCMI'
  )
    .split(' ')
    .map((word) => word.toLowerCase())
);
const MAX_NAME_WORDS = 5;
/**
 * Words a section heading is made of. A top line made only of these (`Professional Profile`,
 * `Personal Statement`, `Contact Details`) is a heading on a CV with no name, never a name.
 */
const HEADING_WORDS = new Set(
  (
    'profile professional personal statement summary career objective about me contact details ' +
    'information experience skills key core education introduction overview'
  ).split(' ')
);
const isSectionHeading = (line: string): boolean => {
  const words = line.toLowerCase().match(/[a-z]+/g) ?? [];
  return words.length > 0 && words.every((word) => HEADING_WORDS.has(word));
};

const isPostNominal = (word: string): boolean =>
  POST_NOMINALS.has(word.replace(/[(),.]/g, '').toLowerCase());

/**
 * The candidate's name from the top of the CV, for the user to confirm or correct, or null. Cut
 * at a gap of three or more spaces (a sidebar heading on the name line, CV 11), then at a title
 * separator with spaces both sides (`Tom Fletcher - Junior Web Developer`, CV 5; hyphenated names
 * stay whole), then trailing post-nominals (`Daniel Hughes BSc PGCE QTS`, CV 7). A CV that opens
 * with a section heading has no name to propose (CV 22): the user types it instead.
 */
export const proposeCandidateName = (text: string): string | null => {
  const first = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '' && !GENERIC_TITLES.has(line.toLowerCase()));
  if (!first || isSectionHeading(first)) {
    return null;
  }
  const words = first
    .replace(/\s{3,}.*$/, '')
    .replace(/\s+[-–—|•·]\s+.*$/, '')
    .split(/\s+/);
  while (words.length > 0 && isPostNominal(words[words.length - 1]!)) {
    words.pop();
  }
  const name = words.join(' ').replace(/,$/, '').trim();
  // checked again once trimmed: `Profile - Financial Services` trims to the heading `Profile`
  if (!name || /[\d@]/.test(name) || words.length > MAX_NAME_WORDS || isSectionHeading(name)) {
    return null;
  }
  return name;
};

/**
 * Name parts that are also ordinary words: replacing one alone would change "surgical ward" or
 * "CSCS Black Card" (Step 1's guard). The full name is still replaced.
 */
export const COMMON_NAME_WORDS = new Set(
  (
    'ward mark black grace turner parker brown white green cook baker smith mason taylor lane hill ' +
    'wood hall king young long grant may march june read reed cash price field ford banks wells ' +
    'west north south east day lead care home shop work team bank fold loop bright swift summer ' +
    'winter spring autumn rose hope faith joy dawn robin page carter fisher porter hunter miller ' +
    'archer bishop knight marshall chase rich sharp wise little short new love bell moss rice ' +
    // particles that are words of their own in other contexts
    'de da di del du la le van von st ' +
    // two-letter words, titles and CV acronyms: a short name part like `Do` or `He` would
    // otherwise replace every `do` or `he` (short surnames such as Li, Ng or Wu are still replaced)
    'am an as at be by do go he if in is it me my no of on or so to up us we ' +
    'mr ms dr ai bi hr it ml pm pr qa ui ux'
  ).split(' ')
);
const MIN_PART_LENGTH = 2;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const wholeWord = (phrase: string): RegExp =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])${phrase.split(/\s+/).map(escapeRegExp).join('\\s+')}(?![\\p{L}\\p{N}])`,
    'giu'
  );

/**
 * Replace the confirmed name with `[Candidate]`: the full name first, then each part on its own
 * (a hyphenated part whole, then its pieces), as whole words, skipping parts that are common
 * words. An empty name replaces nothing.
 */
export const replaceCandidateName = (text: string, confirmedName: string | null): string => {
  const name = confirmedName?.trim().replace(/\s+/g, ' ') ?? '';
  if (!name) {
    return text;
  }
  const parts = name
    .split(' ')
    .flatMap((part) => (part.includes('-') ? [part, ...part.split('-')] : [part]));
  const replaceable = parts.filter(
    (part) => part.length >= MIN_PART_LENGTH && !COMMON_NAME_WORDS.has(part.toLowerCase())
  );
  return [name, ...replaceable].reduce(
    (current, phrase) =>
      current.replace(wholeWord(phrase), (match: string, offset: number) =>
        // a name like `Sam Candidate` must not turn an earlier `[Candidate]` into `[[Candidate]]`
        current[offset - 1] === '[' && current[offset + match.length] === ']'
          ? match
          : CANDIDATE_TOKEN
      ),
    text
  );
};
