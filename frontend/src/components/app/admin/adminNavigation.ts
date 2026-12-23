import {
  CalendarDays,
  ChartNoAxesCombined,
  CircleDollarSign,
  Database,
  FileJson,
  Flag,
  Gauge,
  Gamepad2,
  Group,
  Image,
  Inbox,
  Layers,
  Palette,
  ListChecks,
  ScanSearch,
  Sparkles,
  UserRoundCheck,
  Wrench,
} from 'lucide-react';

export const adminSections = [
  {
    title: 'Crossfire',
    items: [
      { id: 'crossfire-access', label: 'Player access', icon: UserRoundCheck },
      { id: 'crossfire-cards', label: 'Card releases', icon: Layers },
      { id: 'crossfire-operations', label: 'Operations', icon: Gauge },
    ],
  },
  {
    title: 'Tournaments',
    items: [
      { id: 'metas', label: 'Metas', icon: ChartNoAxesCombined },
      { id: 'tournament-groups', label: 'Groups', icon: Group },
      { id: 'tournament-weekends', label: 'Weekends', icon: CalendarDays },
      { id: 'resource-submissions', label: 'Resource submissions', icon: Inbox },
      { id: 'tournament-results', label: 'Results', icon: ListChecks },
      { id: 'pq-tools', label: 'PQ tools', icon: Flag },
      { id: 'album-moderation', label: 'Album moderation', icon: Image },
      { id: 'event-highlights', label: 'Event highlights', icon: Image },
    ],
  },
  {
    title: 'Cards',
    items: [
      { id: 'sets', label: 'Sets', icon: Database },
      { id: 'card-groups', label: 'Card groups', icon: Layers },
      { id: 'preview-cards', label: 'Preview cards', icon: Sparkles },
      { id: 'artists', label: 'Artist showcase', icon: Palette },
      { id: 'card-prices', label: 'Prices', icon: CircleDollarSign },
      { id: 'variant-checker', label: 'Variant checker', icon: ScanSearch },
    ],
  },
  {
    title: 'Users',
    items: [
      { id: 'credits', label: 'User currencies', icon: CircleDollarSign },
      { id: 'image-gallery', label: 'Image gallery', icon: Image },
      { id: 'user-reports', label: 'User reports', icon: Flag },
      { id: 'patreon', label: 'Patreon supporters', icon: CircleDollarSign },
    ],
  },
  {
    title: 'Operations',
    items: [
      { id: 'creator-imports', label: 'Creator imports', icon: FileJson },
      { id: 'creation-reports', label: 'Video reports', icon: Flag },
      { id: 'deck-thumbnails', label: 'Deck thumbnails', icon: Image },
      { id: 'companion', label: 'Companion', icon: Gamepad2 },
      { id: 'special-actions', label: 'Maintenance', icon: Wrench },
    ],
  },
] as const;

export const adminPageIds = adminSections.flatMap(section => section.items.map(item => item.id));
export type AdminPageId = (typeof adminPageIds)[number];
