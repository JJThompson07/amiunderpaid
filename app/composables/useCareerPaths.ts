// Define Your Path (openspec define-your-path, Phase 6b): the signed-in user's five strongest
// career paths and the locked counts, from `GET /api/account/paths`, cleared with the pay cards
// whenever the profile or salary changes. The per-user state and loading are `useAccountRead`'s.
import type { ComputedRef, Ref } from 'vue';
import type { CareerPathsResponse } from '~~/shared/utils/skills';
import { useAccountRead } from './useAccountRead';

export type CareerPathsApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  careerPaths: ComputedRef<CareerPathsResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadCareerPaths: (force?: boolean) => Promise<CareerPathsResponse>;
  clearCareerPaths: () => void;
  errorMessage: (error: unknown) => string;
};

export const useCareerPaths = (): CareerPathsApi => {
  const read = useAccountRead<CareerPathsResponse>('consumer-career-paths', '/api/account/paths');
  return {
    careerPaths: read.data,
    loaded: read.loaded,
    loading: read.loading,
    loadCareerPaths: read.load,
    clearCareerPaths: read.clear,
    errorMessage: read.errorMessage
  };
};
