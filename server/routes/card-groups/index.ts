import { getBatchPriceHistory } from '../../lib/card-prices/getSetBatchPriceHistory.ts';
import { cardGroupService } from '../../lib/card-groups/service.ts';
import { createCardGroupsRouter } from './router.ts';
export const cardGroupsRoute = createCardGroupsRouter(cardGroupService, getBatchPriceHistory);
