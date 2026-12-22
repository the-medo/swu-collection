import { wsCompanionRoute } from './ws/companion.ts';
import { wsCrossfireInvitations } from './ws/crossfire-invitations.ts';
import { wsAppEventsRoute } from './ws/events.ts';
import { Hono } from 'hono';
import type { AuthExtension } from '../auth/auth.ts';
import { wsGameResultsRoute } from './ws/game-results.ts';
import { wsLiveTournamentsRoute } from './ws/live-tournaments.ts';

export const wsRoute = new Hono<AuthExtension>()
  .route('/companion', wsCompanionRoute)
  .route('/events', wsAppEventsRoute)
  .route('/invitations/crossfire', wsCrossfireInvitations)
  .route('/game-results', wsGameResultsRoute)
  .route('/live-tournaments', wsLiveTournamentsRoute);
