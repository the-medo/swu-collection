import { Link } from '@tanstack/react-router';
import CardArtCrop from '@/components/app/global/CardArtCrop.tsx';
import { AlertTriangle, ArrowUpRight, CircleHelp } from 'lucide-react';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog.tsx';
import type { CardList } from '../../../../../lib/swu-resources/types.ts';
import type { CrossfireDeckIssue } from '../../../../../shared/types/crossfire.ts';
import { deckCardName, issueLabel, words } from './presentation.ts';
import { groupDeckIssues } from './deckIssues.ts';

export function DeckCheckDialog({
  issues,
  deckId,
  deckName,
  catalog,
}: {
  issues: CrossfireDeckIssue[];
  deckId: string;
  deckName: string;
  catalog?: CardList;
}) {
  const grouped = groupDeckIssues(issues);
  const fixes: Partial<Record<CrossfireDeckIssue['code'], string>> = {
    'unknown-card': 'Replace these entries with cards from the official catalog.',
    'wrong-role': 'Move the card to its correct slot or remove it from this deck.',
    'unsupported-card': 'Choose a replacement until Crossfire supports this card.',
    'missing-card': 'Fill the empty slot before starting a game.',
  };
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" className="cf-deck-attention">
          <AlertTriangle size={17} />
          <span>Deck needs attention</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="cf-home-dialog max-w-xl rounded-2xl p-0 gap-0">
        <DialogHeader className="border-b bg-amber-500/5 p-5 pr-12">
          <div className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
              <AlertTriangle size={22} />
            </span>
            <div className="min-w-0">
              <DialogTitle>Deck check</DialogTitle>
              <DialogDescription className="mt-1 text-[13px] wrap-anywhere" data-deck-check-summary>
                {deckName} ·{' '}
                {[
                  grouped.cardCount
                    ? `${grouped.cardCount} ${grouped.cardCount === 1 ? 'card' : 'cards'}`
                    : '',
                  grouped.deckIssueCount
                    ? `${grouped.deckIssueCount} deck ${grouped.deckIssueCount === 1 ? 'issue' : 'issues'}`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' and ')}{' '}
                to fix before playing
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <div className="grid gap-5 p-5">
          {grouped.groups.map(group => (
            <section key={group.code} data-deck-issue={group.code}>
              <div className="flex items-center gap-2">
                <h3 className="m-0! text-[15px]! font-bold">{issueLabel({ code: group.code })}</h3>
                {group.cardCount > 0 && (
                  <span className="rounded-md bg-amber-500/10 px-2 py-0.5 text-xs text-amber-700 dark:text-amber-300">
                    {group.cardCount}
                  </span>
                )}
              </div>
              {fixes[group.code] && (
                <p className="mt-1 text-xs text-muted-foreground">{fixes[group.code]}</p>
              )}
              {(group.cardCount > 0 || group.issues.some(i => i.zone)) && (
                <ul className="mt-3 divide-y rounded-xl border bg-background/50 px-3">
                  {group.issues.map(issue => {
                    const card = issue.cardId ? catalog?.[issue.cardId] : undefined;
                    return (
                      <li
                        key={`${issue.cardId}:${issue.zone}`}
                        className="flex items-center gap-3 py-2 text-sm"
                      >
                        <span className="grid h-8 w-11 shrink-0 place-items-center overflow-hidden rounded-md border bg-muted text-muted-foreground">
                          {card ? (
                            <CardArtCrop card={card} className="size-full" />
                          ) : (
                            <CircleHelp size={17} />
                          )}
                        </span>
                        <span className="min-w-0 flex-1 font-medium wrap-anywhere">
                          {issue.cardId
                            ? deckCardName(catalog, issue.cardId)
                            : words(issue.zone ?? '')}
                        </span>
                        {issue.cardId && issue.zone && (
                          <span className="rounded bg-muted px-2 py-1 text-xs text-muted-foreground">
                            {words(issue.zone)}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
        <div className="flex items-center justify-end gap-2 border-t p-4">
          <DialogClose asChild>
            <Button variant="ghost">Back</Button>
          </DialogClose>
          <Button asChild>
            <Link to="/decks/$deckId" params={{ deckId }}>
              Open deck <ArrowUpRight />
            </Link>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
