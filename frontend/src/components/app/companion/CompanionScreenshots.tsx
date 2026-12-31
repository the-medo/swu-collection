import { Expand, Layers3, Users, Video } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import popup from '../../../../../extension/store/screenshots/01-companion.png';
import lobby from '../../../../../extension/store/screenshots/02-karabast.png';
import decks from '../../../../../extension/store/screenshots/03-decks.png';
import replay from '../../../../../extension/store/screenshots/04-replay.png';

const examples = [
  {
    title: 'Choose a deck',
    icon: Layers3,
    image: decks,
    alt: 'SWUBase deck picker with folders, favorites and saved lists inside Karabast',
    text: 'Pick a saved list or a specific version in the Karabast lobby. Your last choice loads next time.',
  },
  {
    title: 'Play with teammates',
    icon: Users,
    image: lobby,
    alt: 'Karabast lobby with a team roster and the selected Sabine Rush deck',
    text: 'See who’s online, send a private match invite or watch a teammate play when spectators are allowed.',
  },
  {
    title: 'Replay your games',
    icon: Video,
    image: replay,
    alt: 'A recorded game in Crossfire with playback controls and the player’s hand',
    text: 'Jump to a round, revisit your opening hand and see which cards you played or resourced.',
  },
];

function Screenshot({
  title,
  text,
  image,
  alt,
}: {
  title: string;
  text: string;
  image: string;
  alt: string;
}) {
  return (
    <DialogContent className="max-w-[min(94vw,1280px)] gap-3 p-4">
      <DialogTitle className="pr-10">{title}</DialogTitle>
      <img
        src={image}
        alt={alt}
        className="mx-auto max-h-[66dvh] w-full rounded-lg object-contain"
      />
      <DialogDescription>{text}</DialogDescription>
    </DialogContent>
  );
}

export function PopupPreview() {
  return (
    <Dialog>
      <DialogTrigger className="cp-popup" aria-label="Preview Companion settings">
        <img src={popup} alt="Companion popup showing game and team settings" />
      </DialogTrigger>
      <Screenshot
        title="Manage sharing"
        text="Choose whether to save games, appear online or let teammates spectate."
        image={popup}
        alt="The Companion popup with game recording and team privacy switches"
      />
    </Dialog>
  );
}

export function CompanionScreenshots() {
  return (
    <div className="cp-grid">
      {examples.map(({ icon: Icon, ...example }) => (
        <Dialog key={example.title}>
          <DialogTrigger className="cp-card cp-example" aria-label={'Preview ' + example.title}>
            <span className="cp-card-title">
              <Icon />
              {example.title}
              <Expand className="ml-auto" />
            </span>
            <img loading="lazy" src={example.image} width={1280} height={800} alt={example.alt} />
            <span className="text-sm leading-relaxed text-muted-foreground">{example.text}</span>
          </DialogTrigger>
          <Screenshot {...example} />
        </Dialog>
      ))}
    </div>
  );
}
