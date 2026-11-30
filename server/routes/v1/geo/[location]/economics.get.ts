// GET https://api.benchmarkmyrole.com/v1/geo/{location}/economics (openspec api-keys-metering-billing)
import { withApi } from '../../../../utils/api/auth';
import { geoEconomicsHandler } from '../../../../utils/api/handlers/geo';

export default withApi(geoEconomicsHandler);
