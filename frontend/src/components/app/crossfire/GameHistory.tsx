import { useState } from 'react';
import { LeaderBaseArtwork } from '@/components/app/global/LeaderBaseArtwork.tsx';
import { formatDistanceToNow } from 'date-fns';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';
import { cn } from '@/lib/utils.ts';
import { ReplayButton } from './ReplayButton.tsx';
import { Link } from '@tanstack/react-router';
import { gameNote, gameOutcome, historyRows } from './historyRows.ts';
import { ArrowRight, History, Play } from 'lucide-react';
import { Button } from '@/components/ui/button.tsx';
import { useGameHistory } from '@/api/crossfire/useGameHistory.ts';
export function GameHistory({ sessionId }: { sessionId: string }) {
  const query = useGameHistory(sessionId);
  const games = query.data?.pages.flatMap(page => page.data) ?? [];
  const rows = historyRows(games);
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(10);
  const loadMore = async () => {
    if (rows.length < visibleCount + 10 && query.hasNextPage) {
      const result = await query.fetchNextPage();
      if (result.isError) return;
    }
    setVisibleCount(count => count + 10);
  };
  return (
    <section className={styles.panel} aria-label="Recent games">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className={`${styles.heading} flex items-center gap-2`}>
          <History size={18} className="text-primary" />
          Recent games
        </h2>
        {(rows.length > 3 || query.hasNextPage) && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="text-primary"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show less' : 'View all'}
            <ArrowRight className={expanded ? '-rotate-90' : ''} />
          </Button>
        )}
      </div>
      {query.isPending ? (
        <p role="status">Loading your games…</p>
      ) : query.isError && !games.length ? (
        <div role="alert">
          <p>Could not load your games.</p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          {!games.length && (
            <p className="text-sm text-muted-foreground">
              Your games will appear here when both players join. Open any game to review its
              history.
            </p>
          )}
          <div className="cf-game-list grid divide-y" aria-label="Recent Crossfire games">
            {rows
              .slice(0, expanded ? visibleCount : 3)
              .map(({ game, replays, missingEarlierGames }) => {
                const match = game.match;
                const finished = match?.status === 'complete';
                const abandoned = game.status === 'abandoned';
                const outcome = finished ? match.outcome : null;
                const series = finished && match.bestOf === 3;
                const note = gameNote(game, series);
                return (
                  <article
                    key={game.gameId}
                    className="cf-recent-game-card @container min-w-0 py-3"
                  >
                    <div className="cf-recent-game-content flex min-w-0 items-center gap-2 sm:gap-3">
                      <div
                        className={cn(
                          'w-16 shrink-0 rounded-lg p-1 text-center text-xs font-semibold tabular-nums bg-muted text-muted-foreground',
                          outcome === 'win' &&
                            'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                          outcome === 'loss' && 'bg-red-500/10 text-red-700 dark:text-red-300',
                        )}
                      >
                        {abandoned ? (
                          'Closed'
                        ) : finished ? (
                          <>
                            <span className="block text-[10px] uppercase tracking-wider">
                              {outcome === 'win' ? 'Win' : outcome === 'loss' ? 'Loss' : 'Draw'}
                            </span>
                            <strong
                              className="text-sm"
                              aria-label={`Match score ${match.wins} to ${match.losses}`}
                            >
                              {match.wins} – {match.losses}
                            </strong>
                          </>
                        ) : game.status === 'running' ? (
                          'Live'
                        ) : (
                          (gameOutcome(game) ?? 'Pending')
                        )}
                      </div>
                      <div
                        className="flex items-center gap-2 shrink-0 @max-[435px]:hidden [&_.leader-base-artwork]:w-14 [&_.leader-base-artwork]:h-10"
                        aria-label="Matchup"
                      >
                        <LeaderBaseArtwork
                          leaderId={game.leaders?.[0]}
                          baseKey={game.bases?.[0]}
                          size="compact"
                          portraitClassName="w-12 h-9"
                        />
                        <span className="text-[10px] font-semibold text-muted-foreground">vs</span>
                        <LeaderBaseArtwork
                          leaderId={game.leaders?.[1]}
                          baseKey={game.bases?.[1]}
                          size="compact"
                          portraitClassName="w-12 h-9"
                          side="right"
                        />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p
                          className="truncate text-sm font-semibold"
                          title={`vs. ${game.opponent}`}
                        >
                          <span className="sr-only">vs </span>
                          {game.opponent}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {game.practice && 'Practice from bookmark · '}
                          {game.bestOf && `BO${game.bestOf} · `}
                          <time
                            dateTime={game.startedAt}
                            title={new Date(game.startedAt).toLocaleString()}
                          >
                            {formatDistanceToNow(new Date(game.startedAt), { addSuffix: true })}
                          </time>
                          {note && ` · ${note}`}
                          {game.compatible === false && !abandoned && ' · Older version'}
                        </p>
                      </div>
                      <div className="cf-recent-game-actions ml-auto flex max-w-[32%] shrink-0 flex-wrap justify-end gap-1">
                        {game.status === 'running' && (
                          <Button
                            size="xs"
                            variant="outline"
                            asChild
                            className="@max-[440px]:size-8 @max-[440px]:p-0"
                          >
                            <Link
                              to="/crossfire/$lobbyId"
                              params={{ lobbyId: game.lobbyId }}
                              aria-label="Return to game"
                            >
                              <ArrowRight aria-hidden="true" className="@min-[441px]:hidden" />
                              <span className="@max-[440px]:sr-only">Return</span>
                            </Link>
                          </Button>
                        )}
                        {missingEarlierGames && query.hasNextPage && (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            className="h-auto whitespace-normal"
                            disabled={query.isFetchingNextPage}
                            aria-label={`Load earlier games against ${game.opponent}`}
                            onClick={() => void query.fetchNextPage()}
                          >
                            {query.isFetchingNextPage ? 'Loading…' : 'Earlier games'}
                          </Button>
                        )}
                        {series ? (
                          replays.map(replay => {
                            const result = gameOutcome(replay);
                            const label = `Replay game ${replay.match?.gameNumber} · ${result}`;
                            return replay.compatible !== false && replay.status !== 'abandoned' ? (
                              <Button
                                key={replay.gameId}
                                asChild
                                size="xs"
                                variant="outline"
                                className={cn(
                                  'gap-1 px-2 tabular-nums',
                                  result === 'Won' && 'text-emerald-700 dark:text-emerald-300',
                                  result === 'Lost' && 'text-red-700 dark:text-red-300',
                                )}
                              >
                                <Link
                                  to="/crossfire/replay/$lobbyId"
                                  params={{ lobbyId: replay.lobbyId }}
                                  title={label}
                                  aria-label={label}
                                >
                                  <Play aria-hidden size={12} />
                                  {replay.match?.gameNumber}
                                </Link>
                              </Button>
                            ) : (
                              <span key={replay.gameId} className="text-xs text-muted-foreground">
                                Game {replay.match?.gameNumber} unavailable
                              </span>
                            );
                          })
                        ) : game.compatible !== false && game.status !== 'abandoned' ? (
                          <ReplayButton lobbyId={game.lobbyId} iconOnly />
                        ) : (
                          <span className="self-center text-xs text-muted-foreground @max-[440px]:sr-only">
                            Replay unavailable
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
          </div>
          {query.isError && <p role="alert">Could not load more games. Please try again.</p>}
          {expanded && (rows.length > visibleCount || query.hasNextPage) && (
            <Button
              variant="outline"
              disabled={query.isFetchingNextPage}
              onClick={() => void loadMore()}
            >
              {query.isFetchingNextPage ? 'Loading…' : 'Load 10 more games'}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
