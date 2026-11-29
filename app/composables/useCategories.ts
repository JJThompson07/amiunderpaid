import type { Ref } from 'vue';
import { INDUSTRIES } from '~~/shared/utils/industries';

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

const CATEGORY_ENTRIES: CategoryEntry[] = INDUSTRIES.flatMap(({ tag, label, uk, us }) => [
  ...(uk ? [{ id: `uk-${tag}`, tag, label, country: 'UK' as const }] : []),
  ...(us ? [{ id: `usa-${tag}`, tag, label, country: 'USA' as const }] : [])
]);

export const useCategories = (): {
  categories: Ref<CategoryEntry[]>;
  loadingCategories: Ref<boolean>;
} => ({
  // The list is code-owned (shared/utils/industries.ts), so it is never loading.
  categories: ref(CATEGORY_ENTRIES.map((entry) => ({ ...entry }))),
  loadingCategories: ref(false)
});
