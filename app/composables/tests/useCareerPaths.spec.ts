import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, type Ref } from 'vue';

const read = {
  data: { value: null },
  loaded: { value: false },
  loading: { value: false },
  load: vi.fn(),
  clear: vi.fn(),
  errorMessage: vi.fn()
};
const useAccountRead = vi.fn(() => read);
vi.mock('../useAccountRead', () => ({ useAccountRead }));

// useState as Nuxt runs it: one value per key, made by the init the first time
const states = new Map<string, Ref<unknown>>();
vi.stubGlobal('useState', (key: string, init: () => unknown) => {
  if (!states.has(key)) {
    states.set(key, ref(init()));
  }
  return states.get(key);
});

const store = new Map<string, string>();
let blocked = false;
const storage = {
  getItem: vi.fn((key: string) => {
    if (blocked) {
      throw new Error('blocked');
    }
    return store.get(key) ?? null;
  }),
  setItem: vi.fn((key: string, value: string) => {
    if (blocked) {
      throw new Error('blocked');
    }
    store.set(key, value);
  })
};
vi.stubGlobal('window', { localStorage: storage });

const { PATH_DIRECTION_STORAGE_KEY, PATH_VIEW_STORAGE_KEY, useCareerPaths } =
  await import('../useCareerPaths');

describe('useCareerPaths', () => {
  beforeEach(() => {
    states.clear();
    store.clear();
    blocked = false;
  });

  it('reads the stored choices over defaults a server render sent in the payload', () => {
    // what a server render leaves: the defaults and an unset flag, with no init run here
    states.set('paths-view-mode', ref('web'));
    states.set('paths-web-direction', ref('down'));
    states.set('paths-view-synced', ref(false));
    store.set(PATH_VIEW_STORAGE_KEY, 'list');
    store.set(PATH_DIRECTION_STORAGE_KEY, 'across');
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('list');
    expect(paths.webDirection.value).toBe('across');
    // read once: a later change in this visit isn't undone by the next call
    paths.setViewMode('web');
    store.set(PATH_VIEW_STORAGE_KEY, 'list');
    expect(useCareerPaths().viewMode.value).toBe('web');
  });

  it('is the shared account read of GET /api/account/paths, under its own key', () => {
    const paths = useCareerPaths();
    expect(useAccountRead).toHaveBeenCalledWith('consumer-career-paths', '/api/account/paths');
    expect(paths).toMatchObject({
      careerPaths: read.data,
      loaded: read.loaded,
      loading: read.loading,
      loadCareerPaths: read.load,
      clearCareerPaths: read.clear,
      errorMessage: read.errorMessage
    });
  });

  it('starts on the web, down, with nothing stored', () => {
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('web');
    expect(paths.webDirection.value).toBe('down');
  });

  it('remembers both choices and reads them back on the next visit', () => {
    const first = useCareerPaths();
    first.setViewMode('list');
    first.setWebDirection('across');
    expect(store.get(PATH_VIEW_STORAGE_KEY)).toBe('list');
    expect(store.get(PATH_DIRECTION_STORAGE_KEY)).toBe('across');
    // a second caller on the same page shares the choice
    expect(useCareerPaths().viewMode.value).toBe('list');
    states.clear();
    const next = useCareerPaths();
    expect(next.viewMode.value).toBe('list');
    expect(next.webDirection.value).toBe('across');
  });

  it('ignores a stored value it does not know', () => {
    store.set(PATH_VIEW_STORAGE_KEY, 'tree');
    store.set(PATH_DIRECTION_STORAGE_KEY, 'sideways');
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('web');
    expect(paths.webDirection.value).toBe('down');
  });

  it('still switches for the visit when storage is blocked', () => {
    blocked = true;
    const paths = useCareerPaths();
    expect(paths.viewMode.value).toBe('web');
    paths.setViewMode('list');
    paths.setWebDirection('across');
    expect(paths.viewMode.value).toBe('list');
    expect(paths.webDirection.value).toBe('across');
  });
});
