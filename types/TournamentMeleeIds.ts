import { z } from 'zod';

export type WeekendListing = {
  meleeId: string;
  name: string;
  date: string;
  venue: string;
  city: string;
  country: string;
  level: string;
};

export type WeekendMeleeRow = {
  tournamentId: string;
  updatedAt: string;
  name: string;
  date: string;
  venue: string;
  city: string;
  country: string;
  format: string;
  suggestedId: string | null;
  status: 'suggested' | 'review' | 'missing';
  reason: string;
};

export type WeekendMeleePreview = {
  checked: number;
  date: string;
  rows: WeekendMeleeRow[];
  listings: WeekendListing[];
  skipped: number;
  warning: string | null;
};

export const zWeekendMeleeAssignments = z.object({
  date: z.iso.date(),
  assignments: z
    .array(
      z.object({
        tournamentId: z.guid(),
        updatedAt: z.iso.datetime(),
        meleeId: z.string().regex(/^[1-9]\d{0,14}$/),
      }),
    )
    .min(1)
    .max(200)
    .refine(
      rows =>
        new Set(rows.map(row => row.tournamentId.toLowerCase())).size === rows.length &&
        new Set(rows.map(row => row.meleeId)).size === rows.length,
      'Each tournament and Melee ID can be used only once.',
    ),
});

export type WeekendMeleeAssignments = z.infer<typeof zWeekendMeleeAssignments>;
