// Other roles for you (openspec other-roles, Phase 6a+): job titles the signed-in user's skills
// fit, from `GET /api/account/other-roles`, cleared with the pay cards whenever the profile or
// salary changes. The per-user state and loading are `useAccountRead`'s.
import type { ComputedRef, Ref } from 'vue';
import type { OtherRolesResponse } from '~~/shared/utils/skills';
import { useAccountRead } from './useAccountRead';

export type OtherRolesApi = {
  /** Null until loaded, and for anyone but the user it was loaded for. */
  otherRoles: ComputedRef<OtherRolesResponse | null>;
  loaded: ComputedRef<boolean>;
  loading: Ref<boolean>;
  loadOtherRoles: (force?: boolean) => Promise<OtherRolesResponse>;
  clearOtherRoles: () => void;
  errorMessage: (error: unknown) => string;
};

export const useOtherRoles = (): OtherRolesApi => {
  const read = useAccountRead<OtherRolesResponse>(
    'consumer-other-roles',
    '/api/account/other-roles'
  );
  return {
    otherRoles: read.data,
    loaded: read.loaded,
    loading: read.loading,
    loadOtherRoles: read.load,
    clearOtherRoles: read.clear,
    errorMessage: read.errorMessage
  };
};
