/**
 * The PDF's words on the server (openspec report-framework): the same `account.*` strings the
 * pages use, read from the en-GB locale (consumer accounts are UK-only, Platform decision 7), with
 * vue-i18n's `{name}` values and `a | b` plurals. One copy of the wording, never a second one here.
 */
import account from '../../../i18n/locales/en-GB/account.json';
import type { Translate } from '../../../shared/utils/cvScoreMessages';

const MESSAGES: Record<string, unknown> = { account };

const lookup = (key: string): string | null => {
  let node: unknown = MESSAGES;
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

/** Translate like vue-i18n's `t`; an unknown key comes back as itself, as vue-i18n does. */
export const serverTranslate: Translate = (key, named = {}, plural) => {
  const message = lookup(key);
  if (message === null) {
    return key;
  }
  return pick(message, plural).replace(/\{(\w+)\}/g, (match, name: string) =>
    name in named ? String(named[name]) : match
  );
};
