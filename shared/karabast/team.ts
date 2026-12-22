import { z } from 'zod';

export const series = z.union([z.literal(1), z.literal(3)]);
export const matchFormat = z.string().regex(/^[a-zA-Z0-9_-]{1,60}$/);
const card = z.string().regex(/^[a-zA-Z0-9_-]{1,120}$/);
export const matchDetails = z.strictObject({
  bestOf: series,
  format: matchFormat,
  round: z.int().min(1).max(500).optional(),
  game: z.int().min(1).max(100).optional(),
  leader: card.optional(),
  base: card.optional(),
});
export const activity = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('offline') }),
  z.strictObject({ state: z.literal('available') }),
  z.strictObject({ state: z.literal('busy') }),
  z.strictObject({ state: z.literal('playing'), details: matchDetails.optional() }),
]);
const invite = z.strictObject({ id: z.uuid() });
const command = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('spectate'),
    target: z.string().min(1).max(256),
    key: z.uuid(),
  }),
  z.strictObject({
    type: z.literal('invite'),
    target: z.string().min(1).max(256),
    bestOf: series,
    format: matchFormat,
  }),
  invite.extend({ type: z.literal('accept') }),
  invite.extend({ type: z.literal('decline') }),
  invite.extend({ type: z.literal('cancel') }),
  invite.extend({ type: z.literal('open') }),
  invite.extend({ type: z.literal('lobby'), lobbyId: z.uuid() }),
  invite.extend({ type: z.literal('joined'), lobbyId: z.uuid() }),
]);
export const teamSync = z
  .strictObject({
    teamId: z.guid(),
    client: z.uuid(),
    activity,
    spectateLobbyId: z.uuid().optional(),
    focused: z.boolean().optional(),
    command: command.optional(),
  })
  .refine(data => !data.spectateLobbyId || data.activity.state === 'playing', {
    path: ['spectateLobbyId'],
    message: 'Spectating requires a live game.',
  });
export type TeamSync = z.infer<typeof teamSync>;
export type Activity = z.infer<typeof activity>;
export type TeamCommand = z.infer<typeof command>;
export type TeamInfo = { id: string; name: string };
export type Member = { id: string; name: string; image: string | null };
export type Teammate = Member & Activity & { spectateKey?: string };
export type Invitation = {
  id: string;
  other: Teammate;
  host: boolean;
  bestOf: 1 | 3;
  format: string;
  status:
    | 'pending'
    | 'accepted'
    | 'opening'
    | 'ready'
    | 'joined'
    | 'cancelled'
    | 'declined'
    | 'expired';
  lobbyId?: string;
};
export type TeamMaintenance = {
  serverNow?: number;
  deadline: number;
  expiresAt: number;
  paused: boolean;
};
export type TeamView = {
  maintenance?: TeamMaintenance;
  team: TeamInfo;
  members: Teammate[];
  invitation?: Invitation;
  spectateLobbyId?: string;
  error?: string;
};

// One connection belongs to exactly one Karabast tab. Authenticate the
// connection in the first frame so the ticket never enters a URL or access log.
export const teamSocketScope = z.strictObject({ teamId: z.guid(), client: z.uuid() });
export const teamSocketMessage = z.discriminatedUnion('type', [
  z.strictObject({ v: z.literal(1), type: z.literal('team.connect'), ticket: z.uuid() }),
  z.strictObject({ v: z.literal(1), type: z.literal('team.sync'), input: teamSync }),
  z.strictObject({ v: z.literal(1), type: z.literal('team.ping') }),
]);
export type TeamSocketMessage = z.infer<typeof teamSocketMessage>;
export type TeamSocketEvent = { v: 1 } & (
  | { type: 'team.connected' | 'team.pong' }
  | { type: 'team.reply' | 'team.changed'; data: TeamView }
);
