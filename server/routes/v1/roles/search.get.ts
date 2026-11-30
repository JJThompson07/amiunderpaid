// GET https://api.benchmarkmyrole.com/v1/roles/search (openspec api-keys-metering-billing)
import { withApi } from '../../../utils/api/auth';
import { rolesSearchHandler } from '../../../utils/api/handlers/roles';

export default withApi(rolesSearchHandler);
