import { SwuArena, SwuAspect, SwuRarity, SwuSet } from '../../types/enums.ts';

export interface ParsedCardData {
  swuId: number | string;
  cardId: string;
  cardUid: string[];
  updatedAt: string;
  title: string;
  subtitle?: string;
  name: string;
  artist: string;
  cardNo: number;
  hp: number | null;
  power: number | null;
  upgradeHp: number | null;
  upgradePower: number | null;
  text: string | null;
  rules: string | null;
  deployBox: string | null;
  epicAction: string | null;
  front: {
    horizontal?: boolean;
    image: string;
  };
  back: {
    horizontal?: boolean;
    image: string;
    type: string;
  } | null;
  set: SwuSet;
  aspects: SwuAspect[];
  type: string;
  cost: number | null;
  traits: string[];
  keywords: string[];
  arenas: SwuArena[];
  rarity: SwuRarity;
}

export interface CardVariant {
  variantId: string;
  // Retain numeric IDs for migrated printings. New printings only have a string ID.
  swuId: number | string;
  set: SwuSet;
  fullSetName: string;
  cardNo: number;
  baseSet: boolean;
  hasNonfoil: boolean;
  hasFoil: boolean;
  variantName: string;
  artist: string;
  image: {
    front: string;
    back: string | null;
  };
  front?: {
    horizontal?: boolean;
  };
  back?: {
    horizontal?: boolean;
  };
  preview?: boolean;
}

export interface CardDataWithVariants<T = CardVariant[]> {
  cardId: string;
  cardUid: string[];
  updatedAt: string;
  variants: T;
  title: string;
  subtitle?: string;
  name: string;
  hp: number | null;
  power: number | null;
  upgradeHp: number | null;
  upgradePower: number | null;
  text: string | null;
  rules: string | null;
  deployBox: string | null;
  epicAction: string | null;
  front: {
    horizontal?: boolean;
  };
  back: {
    horizontal?: boolean;
    type: string;
  } | null;
  aspects: SwuAspect[];
  type: string;
  cost: number | null;
  traits: string[];
  keywords: string[];
  arenas: SwuArena[];
  rarity: SwuRarity;
  set: SwuSet;
  aspectMap?: Partial<Record<SwuAspect, number | undefined>>;
  arenaMap?: Partial<Record<SwuArena, boolean>>;
  traitMap?: Record<string, boolean> | undefined;
  keywordMap?: Record<string, boolean> | undefined;
  variantMap?: Record<string, string | undefined> | undefined;
  preview?: boolean;
  previewStatus?: 'active';
  // Intentionally snake_case: preview cards may need Karabast's temporary external IDs.
  karabast_id?: string;
  // Scalar inbound Karabast ID that resolves to this SWUBase cardId.
  karabast_id_to_swubase_id?: string;
  // Transient API flag; do not persist in the cached official/preview card lists.
  karabast_unimplemented?: true;
}

export type CardListVariants = Record<string, CardVariant | undefined>;
export type CardList = Record<string, CardDataWithVariants<CardListVariants> | undefined>;

export type CardsBySetAndNumber = Partial<
  Record<SwuSet, Record<number, { variant: CardVariant; cardId: string }> | undefined>
>;
