import {
  Boxes,
  CirclePlay,
  Layers3,
  PanelsTopLeft,
  Search,
  Swords,
  type LucideIcon,
} from 'lucide-react';
import type { Example } from './search';

type Conversation = {
  id: Example;
  label: string;
  detail: string;
  icon: LucideIcon;
  prompt: string;
  tools: string[];
};

export const conversations: Conversation[] = [
  {
    id: 'lando',
    label: 'Make me a deck',
    detail: 'Lando vs. pilots',
    icon: Swords,
    prompt:
      'I’m expecting a lot of Vader and Boba Fett pilots at locals. Compare my latest Lando deck with recent winning Lando lists in the same format. Ask me for the winning deck links if you need them. Show the differences, then suggest exact swaps for each matchup. Draft a new list and leave my original untouched.',
    tools: ['get_deck', 'list_my_decks', 'get_cards'],
  },
  {
    id: 'sabine',
    label: 'Finish a deck',
    detail: 'Make a trade list',
    icon: Layers3,
    prompt:
      'I’m taking my Sabine deck to locals. Check my collection against the main deck and sideboard. Make a trade list with the exact copies I’m missing.',
    tools: ['get_deck_missing_cards', 'list_my_decks', 'get_deck'],
  },
  {
    id: 'trade',
    label: 'Check a trade',
    detail: 'Keep a full playset',
    icon: Boxes,
    prompt:
      'Can I trade my foil Millennium Falcon, Piece of Junk and still have three copies? Check all my collections, including my trade binder.',
    tools: ['get_card_ownership', 'search_cards'],
  },
  {
    id: 'upgrades',
    label: 'Beat upgrades',
    detail: 'Pick a sideboard card',
    icon: Search,
    prompt:
      'My opponent stacks upgrades on one unit. Compare red events that cost 2 or less to remove them. Which should I put in my sideboard?',
    tools: ['search_cards'],
  },
  {
    id: 'canvas',
    label: 'Test a matchup',
    detail: 'Sabine vs. Vader',
    icon: PanelsTopLeft,
    prompt:
      'We’re testing Sabine against Vader tonight. Preview a Canvas with a turn-one play for each deck and one thing to track over five games. Leave it unsaved.',
    tools: ['preview_canvas', 'search_cards', 'prepare_canvas'],
  },
  {
    id: 'replay',
    label: 'Review a loss',
    detail: 'Spot a missed win',
    icon: CirclePlay,
    prompt:
      'Review the last round of my most recent Crossfire loss. Did I miss a chance to win? Show the exact action and the damage math.',
    tools: [],
  },
];
