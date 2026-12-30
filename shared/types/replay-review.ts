/** The replay readers produce only these permitted observations. Never include
 * journal or instance identifiers, private annotations or opponent card zones. */
export type Perspective = 'you' | 'opponent';
export type ReplayObservation = {
  kind:
    | 'attack'
    | 'play'
    | 'ability'
    | 'pass'
    | 'initiative'
    | 'resource'
    | 'exhausted'
    | 'draw'
    | 'damage'
    | 'defeat'
    | 'mulligan'
    | 'sideboard'
    | 'base damage'
    | 'base healing';
  actor: Perspective | null;
  cardId?: string;
  targets?: string[];
  amount?: number;
  paid?: number;
  readyBefore?: number;
  choice?: 'redraw' | 'keep' | 'in' | 'out';
  certainty: 'observed' | 'inferred';
};
export type PlayerSupplies = {
  hand: number;
  resources: number;
  ready: number;
  baseDamage: number | null;
  baseHp: number | null;
};
export type ReviewStep = {
  position: number;
  sequence?: number;
  phase: 'setup' | 'action' | 'regroup' | 'ended';
  round: number | null;
  roundSource: 'observed' | 'inferred' | 'unknown';
  initiative: Perspective | null;
  claimed: boolean;
  active: Perspective | null;
  you: PlayerSupplies;
  opponent: PlayerSupplies;
  bookmark: boolean;
  events: ReplayObservation[];
};
export type PositionCards = {
  yourHand: string[];
  yourResources: string[];
  board: {
    cardId: string;
    zone: string;
    controller: Perspective;
    damage: number | null;
    exhausted: boolean | null;
  }[];
};
export const nativeReviewLimit = 750;
export type ParticipantReview = {
  truncated?: boolean;
  steps: ReviewStep[];
  cards?: PositionCards;
  limitations: string[];
};
