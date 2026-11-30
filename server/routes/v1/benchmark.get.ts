// GET https://api.benchmarkmyrole.com/v1/benchmark (openspec api-keys-metering-billing). The logic
// lives in server/utils/api/handlers so the developer playground can run it in-process.
import { withApi } from '../../utils/api/auth';
import { benchmarkHandler } from '../../utils/api/handlers/benchmark';

export default withApi(benchmarkHandler);
