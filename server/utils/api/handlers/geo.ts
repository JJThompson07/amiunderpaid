/**
 * GET /v1/geo/{location}/economics (openspec api-keys-metering-billing, public-api spec): a UK
 * place, outcode or postcode's region, CPIH inflation and average private rent, or 404 when the
 * location isn't recognised.
 */
import type { H3Event } from 'h3';
import { getGeoEconomics } from '../../economics';
import type { GeoEconomics } from '../../economics';
import type { ApiContext, ApiResponse } from '../auth';
import { ok, sendApiError } from '../envelope';
import type { ApiSource } from '../envelope';
import { SOURCES } from './benchmark';

export type GeoData = {
  location: { name: string; gss: string; level: string; region: string | null };
  cpih: GeoEconomics['cpih'];
  rent: GeoEconomics['rent'];
};

const MAX_LOCATION = 100;

export const geoEconomicsHandler = async (
  event: H3Event,
  { requestId, params }: ApiContext
): Promise<ApiResponse<GeoData>> => {
  const location = typeof params.location === 'string' ? params.location.trim() : '';
  if (!location || location.length > MAX_LOCATION) {
    return sendApiError(event, 'invalid_request', requestId, {
      param: 'location',
      reason: 'required, up to 100 characters'
    });
  }

  const economics = await getGeoEconomics(location);
  if (!economics) {
    return sendApiError(event, 'not_found', requestId, { param: 'location' });
  }

  const sources: ApiSource[] = [];
  if (economics.cpih) {
    sources.push(SOURCES.cpih);
  }
  if (economics.rent) {
    sources.push(SOURCES.rents);
  }
  const { name, gss, level, regionName } = economics.location;
  return ok(
    {
      location: { name, gss, level, region: regionName },
      cpih: economics.cpih,
      rent: economics.rent
    },
    { requestId, sources }
  );
};
