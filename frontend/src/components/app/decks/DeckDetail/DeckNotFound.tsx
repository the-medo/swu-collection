import { Helmet } from 'react-helmet-async';
import Error404 from '@/components/app/pages/error/Error404.tsx';
import OwnDiscussionComments from '@/components/app/discussions/OwnDiscussionComments.tsx';

export default function DeckNotFound({ deckId }: { deckId: string }) {
  return (
    <>
      <Helmet title="Deck not found | SWUBase" />
      <Error404
        title="Deck not found"
        description="The deck you are looking for does not exist. It is possible that it was deleted or it is not public."
      />
      <OwnDiscussionComments
        key={deckId}
        target={{ attachmentType: 'deck', attachmentId: deckId }}
        title="Your comments on this deck"
        description="You can remove your comments even though this deck is unavailable."
      />
    </>
  );
}
