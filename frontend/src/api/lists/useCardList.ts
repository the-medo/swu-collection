import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { loadCardList } from './loadCardList.ts';
import type {
  CardDataWithVariants,
  CardList,
  CardListVariants,
} from '../../../../lib/swu-resources/types.ts';
import { SwuSet } from '../../../../types/enums.ts';
import { setInfo } from '../../../../lib/swu-resources/set-info.ts';
export type { CardsBySetAndNumber } from '../../../../lib/swu-resources/types.ts';
import type { CardsBySetAndNumber } from '../../../../lib/swu-resources/types.ts';
export type CardsByCardType = Partial<
  Record<string, Record<string, CardDataWithVariants<CardListVariants> | undefined> | undefined>
>;

export type CardListResponse = {
  cards: CardList;
  cardIds: string[];
  cardsByCardNo: CardsBySetAndNumber;
  cardsByCardType: CardsByCardType;
  allTraits: Set<string>;
  allKeywords: Set<string>;
  allVariants: Set<string>;
};

export const useCardList = (): UseQueryResult<CardListResponse> => {
  return useQuery({
    queryKey: ['cardList'],
    queryFn: async () => {
      const { official, preview, karabastUnimplemented } = await loadCardList();

      // Merge: official cards win on collision so preview cards cannot shadow official data.
      const cardListData: CardList = { ...preview, ...official };

      Object.keys(karabastUnimplemented).forEach(cardId => {
        const card = cardListData[cardId];
        if (card) {
          cardListData[cardId] = { ...card, karabast_unimplemented: true };
        }
      });

      const cardIds = Object.keys(cardListData).sort((a, b) => a.localeCompare(b));
      const cardsByCardNo: CardsBySetAndNumber = {};
      const cardsByCardType: CardsByCardType = {};
      const allTraits = new Set<string>();
      const allKeywords = new Set<string>();
      const allVariants = new Set<string>();

      cardIds.forEach(cid => {
        const card = cardListData[cid];
        if (!card) return;
        const variantIds = Object.keys(card.variants ?? {});
        const type = card?.type ?? 'Unknown';

        if (card.traits) {
          if (!card.traitMap) card.traitMap = {};
          card.traits.forEach(trait => {
            allTraits.add(trait);
            card.traitMap![trait] = true;
          });
        }

        if (card.keywords) {
          if (!card.keywordMap) card.keywordMap = {};
          card.keywords.forEach(kw => {
            allKeywords.add(kw);
            card.keywordMap![kw] = true;
          });
        }

        if (card.arenas) {
          if (!card.arenaMap) card.arenaMap = {};
          card.arenas.forEach(a => {
            card.arenaMap![a] = true;
          });
        }

        if (card.aspects) {
          if (!card.aspectMap) card.aspectMap = {};
          card.aspects.forEach(a => {
            if (card.aspectMap![a]) {
              card.aspectMap![a]++;
            } else {
              card.aspectMap![a] = 1;
            }
          });
        }

        if (!cardsByCardType[type]) cardsByCardType[type] = {};
        cardsByCardType[type][cid] = card;

        if (card.type.includes('Token')) return;

        const validCardVariants: Record<string, true | undefined> = {
          Standard: true,
          'Standard Foil': true,
          Hyperspace: true,
          'Hyperspace Foil': true,
          Showcase: true,
          'Standard Prestige': true,
          'Foil Prestige': true,
          'Serialized Prestige': true,
        };

        if (!card.variantMap) card.variantMap = {};
        variantIds.forEach(vid => {
          const v = card?.variants[vid];
          if (!v) return;
          card.variantMap![v.variantName] = vid;
          allVariants.add(v.variantName);

          // Preview sets are validated on the server, but unreleased cards should still
          // be discoverable by card number before their official set sort window opens.
          if (card.preview) {
            if (validCardVariants[v.variantName]) {
              if (!cardsByCardNo[v.set]) cardsByCardNo[v.set] = {};
              cardsByCardNo[v.set]![v.cardNo] = { variant: v, cardId: cid };
            }
            return;
          }

          if (
            v &&
            (v.baseSet || setInfo[v.set].sortValue >= setInfo[SwuSet.JTL].sortValue) &&
            validCardVariants[v.variantName]
          ) {
            if (!cardsByCardNo[v.set]) cardsByCardNo[v.set] = {};
            cardsByCardNo[v.set]![v.cardNo] = {
              variant: v,
              cardId: cid,
            };
          }
        });
      });

      return {
        cards: cardListData,
        cardIds,
        cardsByCardNo,
        cardsByCardType,
        allTraits: new Set([...allTraits].sort((a, b) => a.localeCompare(b))),
        allKeywords: new Set([...allKeywords].sort((a, b) => a.localeCompare(b))),
        allVariants: new Set([...allVariants].sort((a, b) => a.localeCompare(b))),
      };
    },
    staleTime: Infinity,
  });
};
