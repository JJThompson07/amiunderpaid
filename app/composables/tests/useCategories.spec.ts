import { describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';

vi.stubGlobal('ref', ref);

const { useCategories } = await import('../useCategories');

describe('useCategories', () => {
  it('lists 19 UK and 16 USA industries, never loading', () => {
    const { categories, loadingCategories } = useCategories();

    expect(categories.value.filter((c) => c.country === 'UK')).toHaveLength(19);
    expect(categories.value.filter((c) => c.country === 'USA')).toHaveLength(16);
    expect(loadingCategories.value).toBe(false);
  });

  it('keeps the uk-<tag> / usa-<tag> id format the recruiter pages match on', () => {
    const { categories } = useCategories();

    expect(categories.value).toContainEqual({
      id: 'uk-it-jobs',
      tag: 'it-jobs',
      label: 'IT & Communications',
      country: 'UK'
    });
    expect(categories.value).toContainEqual({
      id: 'usa-it-jobs',
      tag: 'it-jobs',
      label: 'IT & Communications',
      country: 'USA'
    });
  });

  it('lists UK-only industries for the UK only', () => {
    const { categories } = useCategories();
    const property = categories.value.filter((c) => c.tag === 'property-jobs');

    expect(property).toEqual([
      {
        id: 'uk-property-jobs',
        tag: 'property-jobs',
        label: 'Real Estate & Property',
        country: 'UK'
      }
    ]);
  });

  it('gives every entry all four fields', () => {
    const { categories } = useCategories();

    for (const entry of categories.value) {
      expect(Object.keys(entry).sort()).toEqual(['country', 'id', 'label', 'tag']);
      expect(entry.id).toBe(`${entry.country.toLowerCase()}-${entry.tag}`);
    }
  });

  it('hands each caller its own copy', () => {
    const first = useCategories().categories;
    first.value[0]!.label = 'changed';

    expect(useCategories().categories.value[0]!.label).toBe('IT & Communications');
  });
});
