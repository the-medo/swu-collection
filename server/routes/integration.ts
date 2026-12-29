import { Hono } from 'hono';
import type { AuthExtension } from '../auth/auth.ts';
import { linkCreatePostRoute } from './integration/link-create/post.ts';
import { linkConfirmPostRoute } from './integration/link-confirm/post.ts';
import { refreshTokenPostRoute } from './integration/refresh-token/post.ts';
import { unlinkPostRoute } from './integration/unlink/post.ts';
import { karabastConnectionRoute } from './integration/karabast/connection.ts';
import { karabastGameResultPostRoute } from './integration/karabast/game-result/post.ts';
import { karabastGameResultGetRoute } from './integration/karabast/game-result/get.ts';
import { karabastMockGameResultPostRoute } from './integration/karabast/mock/post.ts';
import { createMeleeConnectionRouter } from './integration/melee/router.ts';
import { meleeConnectionService } from '../lib/melee/connection.ts';
import { patreonWebhookRoute } from './integration/patreon/webhook.ts';
import { stripeWebhookRoute } from './integration/stripe/webhook.ts';

export const integrationRoute = new Hono<AuthExtension>()
  .route('/stripe/webhook', stripeWebhookRoute)
  .route('/patreon/webhook', patreonWebhookRoute)
  .route('/melee', createMeleeConnectionRouter(meleeConnectionService))
  .route('/link-create', linkCreatePostRoute)
  .route('/link-confirm', linkConfirmPostRoute)
  .route('/refresh-token', refreshTokenPostRoute)
  .route('/unlink', unlinkPostRoute)
  .route('/karabast/connection', karabastConnectionRoute)
  .route('/karabast/game-result', karabastGameResultPostRoute)
  .route('/karabast/game-result', karabastGameResultGetRoute)
  .route('/karabast/mock', karabastMockGameResultPostRoute);
