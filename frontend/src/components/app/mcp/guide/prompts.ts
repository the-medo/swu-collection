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
      'I’m expecting a lot of Vader and Boba Fett pilots at locals. Find recent winning Lando lists in my format. Link the events, compare those lists with my latest Lando deck and check the matchup sample sizes. Suggest exact swaps for each matchup. Preview the changes and leave my original untouched.',
    tools: [
      'search_tournament_decks',
      'list_my_decks',
      'get_deck',
      'compare_decks',
      'get_matchup_stats',
      'preview_deck_edit',
    ],
  },
  {
    id: 'sabine',
    label: 'Finish a deck',
    detail: 'Make a trade list',
    icon: Layers3,
    prompt:
      'I’m taking my Sabine deck to locals. Check my collection against the main deck and sideboard. Preview a private wantlist for the missing copies. Show me the printings and estimated cost. Once I confirm, create it and give me the link.',
    tools: ['preview_deck_wantlist', 'get_card_prices', 'apply_collection_edit'],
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
    detail: 'Review a close finish',
    icon: CirclePlay,
    prompt:
      'Review my latest recorded loss from Crossfire or Karabast. Find a decision in the last round worth revisiting. Link the replay, cite the position and separate what happened from what I could try next time.',
    tools: ['list_my_replays', 'analyze_replay', 'get_replay_timeline'],
  },
];
