// Confirming a CV's AI read as a career profile (openspec cv-score-confirm): matching each role's
// title to a job group, and saving the read as a version straight from /account/score. The
// profile form matches titles with the same code, so both pages fill in the same groups.
// Separate from useConfirmedCvProfile so the pages that only read versions don't pull in the job
// dictionary (useRegion, Algolia).
import { matchedRoleOption, profileFromCvRead } from '~/helpers/confirmProfileForm';
import type { JobCountry, JobDictionaryResult, RoleGroupOption } from './useJobDictionary';
import {
  type ConfirmedCvProfile,
  type CvVersion,
  normalizeConfirmedCvProfile
} from '~~/shared/utils/cvConfirm';
import type { SavedCv } from '~~/shared/utils/cvUpload';

export type CvReadConfirmApi = {
  /** The group a title matches by itself, or null (too short, unclear, or the lookup failed). */
  matchRoleTitle: (title: string, country?: JobCountry) => Promise<RoleGroupOption | null>;
  /** The profile with every role that has no group yet matched where the title is clear. */
  matchProfileRoles: (
    profile: ConfirmedCvProfile,
    country?: JobCountry
  ) => Promise<ConfirmedCvProfile>;
  /**
   * Save a read CV as the next version, scored on save. `'invalid-profile'` when the read doesn't
   * make a valid profile: nothing is sent, and the user checks it on /account/profile.
   */
  confirmAndSaveCvRead: (
    cv: SavedCv,
    options: { displayName: string; jobCountry: JobCountry }
  ) => Promise<CvVersion | 'invalid-profile'>;
};

export const useCvReadConfirm = (): CvReadConfirmApi => {
  const { resolveJobId } = useJobDictionary();
  const { saveVersion } = useConfirmedCvProfile();
  // one lookup per title and country; a failed one isn't kept, so the next try looks again
  const lookups = new Map<string, Promise<JobDictionaryResult>>();

  const matchRoleTitle = async (
    title: string,
    country?: JobCountry
  ): Promise<RoleGroupOption | null> => {
    const trimmed = title.trim();
    if (trimmed.length < 2) {
      return null;
    }
    const key = `${country ?? ''}:${trimmed.toLowerCase()}`;
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = resolveJobId(trimmed, country).then(
        (result) => {
          if (result.type === 'error') {
            lookups.delete(key);
          }
          return result;
        },
        (caught: unknown) => {
          lookups.delete(key);
          throw caught;
        }
      );
      lookups.set(key, lookup);
    }
    return matchedRoleOption(await lookup);
  };

  const matchProfileRoles = async (
    profile: ConfirmedCvProfile,
    country?: JobCountry
  ): Promise<ConfirmedCvProfile> => ({
    ...profile,
    roles: await Promise.all(
      profile.roles.map(async (role) => {
        if (role.socCode) {
          return role;
        }
        const option = await matchRoleTitle(role.title, country).catch(() => null);
        return option ? { ...role, socCode: option.id_code, matchedRole: option.group_name } : role;
      })
    )
  });

  const confirmAndSaveCvRead = async (
    cv: SavedCv,
    { displayName, jobCountry }: { displayName: string; jobCountry: JobCountry }
  ): Promise<CvVersion | 'invalid-profile'> => {
    if (!cv.read) {
      throw new Error('This CV has no AI read to confirm.');
    }
    const profile = await matchProfileRoles(
      profileFromCvRead(cv.read.data, displayName),
      jobCountry
    );
    // the server checks it all again; this only catches a bad date before the round trip
    if (!normalizeConfirmedCvProfile(profile)) {
      return 'invalid-profile';
    }
    // an uploaded CV's read already had the AI consent: no aiConsent here
    return saveVersion({ source: 'cv_read', sourceCvId: cv.id, profile });
  };

  return { matchRoleTitle, matchProfileRoles, confirmAndSaveCvRead };
};
