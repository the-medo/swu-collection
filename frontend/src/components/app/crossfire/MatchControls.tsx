import { LeaveGameButton } from './LeaveGameButton.tsx';
import { useRef, useState } from 'react';
import { ArrowRight, Flag, Play, Layers, RotateCcw, Trophy } from 'lucide-react';
import { Link } from '@tanstack/react-router';
import { useMatch, useMatchReady } from '@/api/crossfire/useMatch.ts';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from './CrossfireDialog.tsx';
import { crossfireError } from './presentation.ts';
import { ToolbarButton } from './ToolbarButton.tsx';
import { Sideboard } from './Sideboard.tsx';
import './sideboarding.css';
export function MatchControls({
  sessionId,
  lobbyId,
  ended: viewEnded,
  opponent = 'Opponent',
}: {
  sessionId: string;
  lobbyId: string;
  ended?: boolean;
  opponent?: string;
}) {
  const query = useMatch(sessionId, lobbyId),
    mutation = useMatchReady(sessionId, lobbyId);
  const [opened, setOpened] = useState(false);
  const [screen, setScreen] = useState<'result' | 'sideboard'>('result');
  const [dismissedResult, setDismissedResult] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const match = query.data;
  const game = match?.games.find(g => g.lobbyId === lobbyId);
  const ended = viewEnded ?? game?.finished ?? false;
  const open = opened || (ended && !dismissedResult);
  const setOpen = (value: boolean) => {
    setOpened(value);
    if (!value && ended) setDismissedResult(true);
  };
  // Single-game rematches become available only after the current game ends.
  if (!ended && (!match || match.bestOf === 1)) return null;
  const nextId =
    match?.rematchLobbyId ??
    (match && match.currentLobbyId !== lobbyId ? match.currentLobbyId : null);
  const sideboarding = match?.status === 'sideboarding' && !nextId;
  const showSideboard = sideboarding && screen === 'sideboard';
  const matchComplete = match?.bestOf === 3 && match.status === 'complete';
  const forfeit = match?.exit?.status === 'forfeit';
  const rivalSeat = match?.mySeat === 'p1' ? 'p2' : 'p1';
  const winner =
    match?.exit?.status === 'forfeit'
      ? match.exit.seat === 'p1'
        ? 'p2'
        : 'p1'
      : matchComplete
        ? match.score.p1 >= 2
          ? 'p1'
          : 'p2'
        : game?.winner;
  const resultTitle = matchComplete
    ? winner === match.mySeat
      ? 'You won the match'
      : 'Your opponent won the match'
    : game?.finished
      ? !winner
        ? 'Game drawn'
        : winner === match?.mySeat
          ? 'You won this game'
          : 'Your opponent won this game'
      : 'Game finished';
  const controlLabel =
    match?.bestOf === 3 ? `Match ${match.score.p1}–${match.score.p2}` : 'Rematch';
  return (
    <>
      {ended ? (
        <Button
          ref={trigger}
          className="cf-postgame-trigger"
          onClick={() => {
            setScreen('result');
            setOpen(true);
          }}
        >
          <Trophy size={17} /> Post-game <ArrowRight size={16} />
        </Button>
      ) : (
        <ToolbarButton
          buttonRef={trigger}
          label={controlLabel}
          icon={match?.bestOf === 3 ? <Trophy size={17} /> : <RotateCcw size={17} />}
          onClick={() => setOpen(true)}
        >
          {match?.bestOf === 3 ? `${match.score.p1}–${match.score.p2}` : null}
        </ToolbarButton>
      )}
      <Dialog open={open && !showSideboard} onOpenChange={setOpen}>
        <DialogContent
          className={`cf-match-dialog max-w-xl max-h-[90dvh] overflow-y-auto ${forfeit ? 'cf-forfeit-result' : ''}`}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (!showSideboard) trigger.current?.focus();
          }}
        >
          <DialogHeader>
            {forfeit && (
              <span className="mb-1 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-[#7cdde0]">
                <Flag size={15} />
                {match.bestOf === 3 ? 'Best of 3' : 'Best of 1'} · Match over
              </span>
            )}
            <DialogTitle>{ended ? resultTitle : 'Best of three'}</DialogTitle>
            <DialogDescription>
              {match?.exit?.status === 'forfeit'
                ? match.exit.seat === match.mySeat
                  ? 'You forfeited the match. Your game history and replays are saved.'
                  : 'Your opponent forfeited the match. Your game history and replays are saved.'
                : ended && !game?.finished
                  ? 'Saving the result. You can inspect the board while this finishes.'
                  : match?.bestOf === 3
                    ? matchComplete
                      ? 'Two wins settle the match. Play again with your original decks?'
                      : ended
                        ? 'The match continues. Sideboard before the next game; the first to two wins takes the match.'
                        : 'The first player to win two games wins the match. Sideboarding opens between games.'
                    : 'Play again with the same decks? Both players must agree to a rematch.'}
            </DialogDescription>
          </DialogHeader>
          {!match ? (
            query.error ? (
              <div className="space-y-3">
                <p role="alert">{crossfireError(query.error)}</p>
                <Button
                  variant="outline"
                  disabled={query.isFetching}
                  onClick={() => void query.refetch()}
                >
                  Retry match details
                </Button>
              </div>
            ) : (
              <p role="status">Loading the result…</p>
            )
          ) : (
            <>
              {forfeit ? (
                <div className="overflow-hidden rounded-xl border border-white/15 bg-white/5">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 px-4 py-5 text-sm font-semibold">
                    <span className="truncate">You</span>
                    <div className="text-center">
                      <div className="flex items-center justify-center gap-4 text-3xl font-bold tabular-nums">
                        {match.score[match.mySeat]}
                        <span className="text-slate-500">–</span>
                        {match.score[rivalSeat]}
                      </div>
                      <span className="text-[11px] font-medium text-slate-300">Games won</span>
                    </div>
                    <span className="truncate text-right" title={opponent}>
                      {opponent}
                    </span>
                  </div>
                  {match.games.map(g => (
                    <Link
                      key={g.lobbyId}
                      to="/crossfire/replay/$lobbyId"
                      params={{ lobbyId: g.lobbyId }}
                      className="flex flex-wrap items-center gap-3 border-t border-white/10 px-4 py-3 text-xs hover:bg-white/5"
                    >
                      Game {g.number}
                      <span
                        className={
                          g.winner === match.mySeat ? 'text-emerald-300' : 'text-slate-300'
                        }
                      >
                        {!g.finished
                          ? 'Finishing'
                          : !g.winner
                            ? 'Draw'
                            : g.winner === match.mySeat
                              ? 'Won'
                              : 'Lost'}
                      </span>
                      <span className="ml-auto flex items-center gap-2 text-[#91e4f0]">
                        <Play size={13} />
                        Replay
                      </span>
                    </Link>
                  ))}
                </div>
              ) : (
                <>
                  {match.bestOf === 3 && (
                    <div
                      className="cf-match-score"
                      aria-label={`Best of three score: Player 1 ${match.score.p1}, Player 2 ${match.score.p2}`}
                    >
                      <span>Player 1{match.mySeat === 'p1' ? ' · You' : ''}</span>
                      <strong>
                        {match.score.p1} <span>–</span> {match.score.p2}
                      </strong>
                      <span>Player 2{match.mySeat === 'p2' ? ' · You' : ''}</span>
                    </div>
                  )}
                  <div className="flex gap-3 flex-wrap">
                    {match.games.map(game => (
                      <Link
                        key={game.lobbyId}
                        to="/crossfire/replay/$lobbyId"
                        params={{ lobbyId: game.lobbyId }}
                      >
                        Game {game.number}
                        {game.finished
                          ? game.winner
                            ? ` · Player ${game.winner === 'p1' ? '1' : '2'} won`
                            : ' · Draw'
                          : ''}
                      </Link>
                    ))}
                  </div>
                </>
              )}
              {nextId ? (
                <Link
                  className="rounded bg-primary text-primary-foreground px-4 py-2 text-center"
                  to="/crossfire/$lobbyId"
                  params={{ lobbyId: nextId }}
                >
                  Open {match.rematchLobbyId ? 'rematch' : 'next game'}
                </Link>
              ) : match.status === 'sideboarding' ? (
                <div className="cf-sideboard-entry">
                  <div className="flex items-center gap-2 font-semibold">
                    <Layers size={20} /> Prepare for game {match.number + 1}
                  </div>
                  <p>
                    Swap cards between your main deck and sideboard, then confirm when you’re ready.
                  </p>
                  <Button
                    className="cf-sideboard-entry-button"
                    onClick={() => setScreen('sideboard')}
                  >
                    Go to sideboarding <ArrowRight size={18} />
                  </Button>
                  <div className="cf-ready-summary">
                    <span>
                      {match.ready[match.mySeat] ? 'You’re ready' : 'You’re not ready yet'}
                    </span>
                    <span>
                      {match.ready[match.mySeat === 'p1' ? 'p2' : 'p1']
                        ? 'Opponent ready'
                        : 'Opponent sideboarding'}
                    </span>
                  </div>
                </div>
              ) : match.status === 'complete' ? (
                <>
                  {forfeit ? (
                    <div>
                      <h3 className="m-0! text-base! font-semibold">Play again?</h3>
                      <p className="mt-1 text-sm text-slate-300">
                        Start a new match with the original decks and settings. Both players must
                        agree. The rematch counts toward your statistics.
                      </p>
                    </div>
                  ) : (
                    <p>
                      {match.bestOf === 3
                        ? 'A new best-of-three match starts at 0–0 with your original decks and the same visibility settings.'
                        : 'A rematch starts with the original submitted decks and the same visibility settings.'}{' '}
                      Fresh setup and shuffling make this a standard game that counts toward your
                      statistics. Both players must agree.
                    </p>
                  )}
                  {(!forfeit ||
                    match.rematchReady[rivalSeat] ||
                    match.rematchReady[match.mySeat]) && (
                    <p className="text-sm text-slate-300">
                      {match.rematchReady[match.mySeat === 'p1' ? 'p2' : 'p1']
                        ? 'Your opponent wants a rematch.'
                        : 'Waiting for your opponent to accept.'}
                    </p>
                  )}
                  <Button
                    className={
                      forfeit ? 'h-11 bg-[#8ee5cf] text-[#082325] hover:bg-[#aaf6de]' : undefined
                    }
                    disabled={mutation.isPending}
                    onClick={() =>
                      mutation.mutate({ kind: 'rematch', ready: !match.rematchReady[match.mySeat] })
                    }
                  >
                    {forfeit && <RotateCcw size={16} />}
                    {match.rematchReady[match.mySeat]
                      ? 'Cancel rematch request'
                      : 'Rematch with these decks'}
                  </Button>
                </>
              ) : (
                <p>
                  {ended || match.status === 'finishing'
                    ? 'Saving the finished game…'
                    : 'Finish this game to continue the match or request a rematch.'}
                </p>
              )}
              {mutation.error && <p role="alert">{crossfireError(mutation.error)}</p>}
            </>
          )}
          <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
            {match?.bestOf === 3 && match.status !== 'complete' && !nextId && (
              <LeaveGameButton
                sessionId={sessionId}
                lobbyId={lobbyId}
                bestOf={3}
                exit={match.exit}
              />
            )}

            <Button variant="ghost" onClick={() => setOpen(false)}>
              View board
            </Button>
            <Button variant="outline" asChild>
              <Link to="/crossfire">Back to Crossfire</Link>
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {sideboarding && match && (
        <Sideboard
          key={`${match.id}:${match.number}`}
          match={match}
          sessionId={sessionId}
          open={open && showSideboard}
          onOpenChange={setOpen}
          onResult={() => setScreen('result')}
          onViewBoard={() => setOpen(false)}
          returnFocus={() => {
            // Moving back to the result keeps focus inside that dialog.
            if (!open) trigger.current?.focus();
          }}
        />
      )}
    </>
  );
}
