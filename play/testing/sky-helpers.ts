import catalog from '../cards/sky/catalog.json';
import type { GameState } from '../engine/model.ts';
import { step } from './ic27-helpers.ts';

export const sky = (no: number) => catalog.find(row => row.cardNo === no)!.cardId;
export const mode = (s: GameState, id: string) =>
  step(s, i => i.kind === 'choose-mode' && i.mode === id);
export const accept = (s: GameState, ...ids: string[]) => step(s, 'accept-effect', ids);
export const attach = (s: GameState, card: string, host: string) =>
  step(s, i => i.kind === 'play' && i.card === card && i.target === host);
export const selection = (s: GameState) => s.execution.decision!.selection!;
