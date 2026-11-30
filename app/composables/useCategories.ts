import type { Ref } from 'vue';
import { getIndustriesForCountry } from '~~/shared/utils/industries';

/**
 * One industry per country it has an official series for, in the shape the old
 * `adzuna_categories` docs had (id `uk-<tag>` / `usa-<tag>`), so the recruiter
 * territory pages that filter on `country` and match on `id` or `label` keep working.
 */
export type CategoryEntry = {
  id: string;
  tag: string;
  label: string;
  country: 'UK' | 'USA';
};

const entriesFor = (country: CategoryEntry['country']): CategoryEntry[] =>
  getIndustriesForCountry(country).map(({ tag, label }) => ({
    id: `${country.toLowerCase()}-${tag}`,
    tag,
    label,
    country
  }));

const CATEGORY_ENTRIES: CategoryEntry[] = [...entriesFor('UK'), ...entriesFor('USA')];

export const useCategories = (): {
  categories: Ref<CategoryEntry[]>;
  loadingCategories: Ref<boolean>;
} => ({
  // The list is code-owned (shared/utils/industries.ts), so it is never loading.
  categories: ref(CATEGORY_ENTRIES.map((entry) => ({ ...entry }))),
  loadingCategories: ref(false)
});
