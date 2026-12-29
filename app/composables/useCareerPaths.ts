// Define Your Path (openspec define-your-path, Phase 6b): the signed-in user's five strongest
// career paths and the locked counts, from `GET /api/account/paths`, cleared with the pay cards
// whenever the profile or salary changes. The per-user state and loading are `useAccountRead`'s.
// 6c (openspec paths-web) adds the two choices the page remembers on this device: the web or the
// list, and on a phone whether the web runs down or across (CODE_STANDARDS §9.8: a choice they
// made, so no consent; the privacy policy lists it).
import type { ComputedRef, Ref } from 'vue';
import type { CareerPathsResponse } from '~~/shared/utils/skills';
import { readStoredOption, writeBrowserStorage } from '~/helpers/utility';
import { useAccountRead } from './useAccountRead';

export const PATH_VIEW_STORAGE_KEY = 'paths_view_mode';
export const PATH_DIRECTION_STORAGE_KEY = 'paths_web_direction';
export const PATH_VIEW_MODES = ['web', 'list'] as const;
export const PATH_WEB_DIRECTIONS = ['down', 'across'] as const;
export type PathViewMode = (typeof PATH_VIEW_MODES)[number];
export type PathWebDirection = (typeof PATH_WEB_DIRECTIONS)[number];

export type CareerPathsApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  careerPaths: ComputedRef<CareerPathsResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadCareerPaths: (force?: boolean) => Promise<CareerPathsResponse>;
  clearCareerPaths: () => void;
  errorMessage: (error: unknown) => string;
  /** The web or the list, the web first; remembered on this device. */
  viewMode: Readonly<Ref<PathViewMode>>;
  setViewMode: (mode: PathViewMode) => void;
  /** On a phone, the web down (the default) or across; desktop is always across. */
  webDirection: Readonly<Ref<PathWebDirection>>;
  setWebDirection: (direction: PathWebDirection) => void;
};

export const useCareerPaths = (): CareerPathsApi => {
  const read = useAccountRead<CareerPathsResponse>('consumer-career-paths', '/api/account/paths');
  const viewMode = useState<PathViewMode>('paths-view-mode', () =>
    readStoredOption(PATH_VIEW_STORAGE_KEY, PATH_VIEW_MODES, 'web')
  );
  const webDirection = useState<PathWebDirection>('paths-web-direction', () =>
    readStoredOption(PATH_DIRECTION_STORAGE_KEY, PATH_WEB_DIRECTIONS, 'down')
  );
  return {
    careerPaths: read.data,
    loaded: read.loaded,
    loading: read.loading,
    loadCareerPaths: read.load,
    clearCareerPaths: read.clear,
    errorMessage: read.errorMessage,
    viewMode,
    setViewMode: (mode): void => {
      viewMode.value = mode;
      writeBrowserStorage(PATH_VIEW_STORAGE_KEY, mode);
    },
    webDirection,
    setWebDirection: (direction): void => {
      webDirection.value = direction;
      writeBrowserStorage(PATH_DIRECTION_STORAGE_KEY, direction);
    }
  };
};
