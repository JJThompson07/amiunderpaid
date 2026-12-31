/**
 * The PDF's words on the server (openspec report-framework): the same `account.*` strings the
 * pages use, with vue-i18n's `{name}` values and `a | b` plurals. One copy of the wording, never a
 * second one here. A US account's PDFs read the en-US locale and a UK one's en-GB (openspec
 * paths-gaps-and-report): "license", dollars and US dates.
 */
import accountGb from '../../../i18n/locales/en-GB/account.json';
import accountUs from '../../../i18n/locales/en-US/account.json';
import type { ConsumerCountry } from '../../../shared/utils/consumerAccount';
import type { Translate } from '../../../shared/utils/cvScoreMessages';

const MESSAGES: Record<ConsumerCountry, Record<string, unknown>> = {
  uk: { account: accountGb },
  usa: { account: accountUs }
};

const lookup = (messages: Record<string, unknown>, key: string): string | null => {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) {
      return null;
    }
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : null;
};

/** vue-i18n's choice: two forms are one / many, three are none / one / many. */
const pick = (message: string, count: number | undefined): string => {
  const forms = message.split(' | ');
  if (count === undefined || forms.length === 1) {
    return forms[0]!;
  }
  if (forms.length === 2) {
    return forms[count === 1 ? 0 : 1]!;
  }
  return forms[Math.min(count, 2)]!;
};

/** Translate like vue-i18n's `t` in a country's locale; an unknown key comes back as itself. */
export const serverTranslateFor =
  (country: ConsumerCountry): Translate =>
  (key, named = {}, plural) => {
    const message = lookup(MESSAGES[country], key);
    if (message === null) {
      return key;
    }
    return pick(message, plural).replace(/\{(\w+)\}/g, (match, name: string) =>
      name in named ? String(named[name]) : match
    );
  };

/** The en-GB translator. */
export const serverTranslate: Translate = serverTranslateFor('uk');
