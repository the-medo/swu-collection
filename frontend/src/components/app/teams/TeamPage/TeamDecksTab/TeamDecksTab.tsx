import * as React from 'react';
import { useState, useMemo } from 'react';
import { useInfiniteQueryScroll } from '@/hooks/useInfiniteQueryScroll.ts';
import { BookOpen, Link2, Loader2, Plus } from 'lucide-react';
import { useTeamDecks } from '@/api/teams/useTeamDecks.ts';
import { useApproveTeamDeck } from '@/api/teams/useApproveTeamDeck.ts';
import { useAddTeamDeck } from '@/api/teams/useAddTeamDeck.ts';
import { useRemoveTeamDeck } from '@/api/teams/useRemoveTeamDeck.ts';
import { useGetDecks } from '@/api/decks/useGetDecks.ts';
import { useUser } from '@/hooks/useUser.ts';
import { Button } from '@/components/ui/button.tsx';
import { Input } from '@/components/ui/input.tsx';
import { Skeleton } from '@/components/ui/skeleton.tsx';
import { toast } from '@/hooks/use-toast.ts';
import DeckListItem from '@/components/app/teams/TeamPage/TeamDecksTab/DeckListItem.tsx';
import DebouncedInput from '@/components/app/global/DebouncedInput/DebouncedInput.tsx';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog.tsx';
import { Alert } from '@/components/ui/alert.tsx';

interface TeamDecksTabProps {
  teamId: string;
}

const UUID_REGEX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const parseDeckId = (input: string): string | null => {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = trimmed.match(UUID_REGEX);
  return match ? match[0] : null;
};

const TeamDecksTab: React.FC<TeamDecksTabProps> = ({ teamId }) => {
  const user = useUser();
  const [quickFilter, setQuickFilter] = useState<string | undefined>(undefined);
  const {
    data: teamDecksData,
    isLoading: isLoadingTeamDecks,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useTeamDecks(teamId, quickFilter);

  const { observerTarget } = useInfiniteQueryScroll({
    fetchNextPage,
    hasNextPage: !!hasNextPage,
    isFetchingNextPage,
    isLoading: isLoadingTeamDecks,
  });

  const teamDecks = useMemo(() => {
    if (!teamDecksData) return undefined;
    return teamDecksData.pages.flatMap(page => page.data || []);
  }, [teamDecksData]);
  const approval = useApproveTeamDeck(teamId);
  const addDeckMutation = useAddTeamDeck(teamId);
  const removeDeckMutation = useRemoveTeamDeck(teamId);

  const [linkInput, setLinkInput] = useState('');
  const [deckToRemove, setDeckToRemove] = useState<{ id: string; name: string } | null>(null);

  const { data: recentDecksData, isLoading: isLoadingRecent } = useGetDecks({
    userId: user?.id,
    sort: 'deck.updated_at',
    order: 'desc',
  });

  const recentDecks = useMemo(() => {
    if (!recentDecksData) return [];
    return recentDecksData.pages.flatMap(page => page.data || []);
  }, [recentDecksData]);

  const teamDeckIds = useMemo(() => {
    return new Set(teamDecks?.map(td => td.deck.id) ?? []);
  }, [teamDecks]);
  const hasQuickFilter = !!quickFilter?.trim();

  const availableRecentDecks = useMemo(() => {
    return recentDecks.filter(d => !teamDeckIds.has(d.deck.id));
  }, [recentDecks, teamDeckIds]);

  const handleAddByLink = () => {
    const deckId = parseDeckId(linkInput);
    if (!deckId) {
      toast({
        variant: 'destructive',
        title: 'Invalid deck link',
        description: 'Please paste a valid deck link or deck ID.',
      });
      return;
    }
    addDeckMutation.mutate(deckId, {
      onSuccess: () => {
        setLinkInput('');
        toast({ title: 'Deck added to team', description: 'Team statistics include all versions of this deck.' });
      },
    });
  };

  const handleAddRecent = (deckId: string) => {
    addDeckMutation.mutate(deckId, {
      onSuccess: () => {
        toast({ title: 'Deck added to team' });
      },
    });
  };

  const handleRemove = () => {
    if (!deckToRemove) return;
    removeDeckMutation.mutate(deckToRemove.id, {
      onSuccess: () => {
        toast({ title: 'Deck removed from team' });
        setDeckToRemove(null);
      },
    });
  };

  return (
    <div className="grid grid-cols-1 @min-[640px]/team-decks:grid-cols-2 gap-6 py-4">
      {/* Left: Team Decks List */}
      <div>
        <div className="flex gap-4 justify-between items-center">
          <h3 className="text-lg font-semibold mb-3">Team decks</h3>
          <Alert variant="warning" size="xs" className="text-xs flex flex-1 p">
            Removing decks form team will also remove them from team statistics (even historical
            ones).
          </Alert>
        </div>
        <div className="flex items-center gap-2 mb-3">
          <span className="text-sm font-medium whitespace-nowrap">Quick filter:</span>
          <DebouncedInput
            type="text"
            value={quickFilter}
            onChange={setQuickFilter}
            width="full"
            placeholder="Deck name, leader or base"
          />
        </div>
        {isLoadingTeamDecks ? (
          <div className="flex flex-col gap-3">
            {[1, 2, 3].map(i => (
              <div key={i} className="flex items-center gap-3 rounded-lg border bg-card p-2.5">
                <Skeleton className="h-12 w-17 shrink-0 rounded-lg" />
                <Skeleton className="h-4 w-[150px]" />
              </div>
            ))}
          </div>
        ) : !teamDecks || teamDecks.length === 0 ? (
          <div className="flex flex-col items-center gap-4 py-12 text-center border rounded-lg">
            <BookOpen className="w-12 h-12 text-muted-foreground" />
            <p className="text-muted-foreground">
              {hasQuickFilter
                ? 'No decks match this quick filter.'
                : 'No decks added to the team yet.'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2 max-h-[600px] overflow-y-auto">
            {teamDecks.map(td => (
              <DeckListItem
                key={td.deck.id}
                variant="team-deck"
                teamId={teamId}
                teamDeck={td}
                onApprove={
                  td.deck.userId === user?.id && !td.deck.cardPoolId && td.deck.public > 0
                    ? ownerApproved => approval.mutate({ deckId: td.deck.id, ownerApproved })
                    : undefined
                }
                approvalPending={approval.isPending}
                onRemove={() => setDeckToRemove({ id: td.deck.id, name: td.deck.name })}
                removeDisabled={removeDeckMutation.isPending}
              />
            ))}
            {isFetchingNextPage && (
              <div className="flex justify-center py-2">
                <Loader2 className="h-4 w-4 animate-spin" />
              </div>
            )}
            <div ref={observerTarget} />
          </div>
        )}
      </div>

      {/* Right: Add Deck Panel */}
      <div>
        <h3 className="text-lg font-semibold mb-3">Add deck to team decks</h3>
        <div className="flex flex-col gap-6">
          {/* Add by link */}
          <div className="flex flex-col gap-2 border rounded-lg p-4">
            <div className="flex items-center gap-2 mb-1">
              <Link2 className="h-4 w-4 text-muted-foreground" />
              <span className="text-sm font-medium">Paste deck or version link</span>
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="Deck or version link or ID"
                value={linkInput}
                onChange={e => setLinkInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter') handleAddByLink();
                }}
              />
              <Button
                onClick={handleAddByLink}
                disabled={addDeckMutation.isPending || !linkInput.trim()}
              >
                {addDeckMutation.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Add
              </Button>
            </div>
          </div>

          {/* Recent decks */}
          <div className="flex flex-col gap-2 border rounded-lg p-4">
            <span className="text-sm font-medium mb-1">Your recent decks</span>
            {isLoadingRecent ? (
              <div className="flex flex-col gap-2">
                {[1, 2, 3].map(i => (
                  <div key={i} className="flex items-center gap-3 p-2">
                    <Skeleton className="h-12 w-17 shrink-0 rounded-lg" />
                    <Skeleton className="h-4 w-[120px]" />
                  </div>
                ))}
              </div>
            ) : availableRecentDecks.length === 0 ? (
              <p className="text-sm text-muted-foreground py-2">
                {recentDecks.length === 0
                  ? 'You have no decks yet.'
                  : 'All your recent decks are already in this team.'}
              </p>
            ) : (
              <div className="flex flex-col gap-2 max-h-[400px] overflow-y-auto">
                {availableRecentDecks.map(d => (
                  <DeckListItem
                    key={d.deck.id}
                    variant="add-deck"
                    teamId={teamId}
                    deck={d.deck}
                    onAdd={() => handleAddRecent(d.deck.id)}
                    addDisabled={addDeckMutation.isPending}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      <AlertDialog
        open={!!deckToRemove}
        onOpenChange={open => {
          if (!open) setDeckToRemove(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove deck from team</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to remove <strong>{deckToRemove?.name}</strong> from this team?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleRemove} disabled={removeDeckMutation.isPending}>
              {removeDeckMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin mr-1" />
              ) : null}
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default TeamDecksTab;
