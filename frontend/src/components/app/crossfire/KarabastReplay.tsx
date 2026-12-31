import { useEffect, useMemo, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { Helmet } from 'react-helmet-async';
import {
  NotebookPen,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { Button } from '@/components/ui/button.tsx';
import { useKarabastReplay } from '@/api/crossfire/useKarabastReplay.ts';
import { useCardList } from '@/api/lists/useCardList.ts';
import type { Replay } from '../../../../../shared/karabast/recording.ts';
import { BoardPosition } from './BoardPosition.tsx';
import { GameCatalog } from './gameCatalog.ts';
import { BoardReviewPanel } from './BoardReviewPanel.tsx';
import { karabastView, rounds } from './karabastView.ts';
import './board.css';

function historyLink(teamId?: string) {
  return teamId
    ? { to: '/teams/$teamId/statistics/history' as const, params: { teamId } }
    : { to: '/statistics/history' as const };
}

export default function KarabastReplay({ id, teamId }: { id: string; teamId?: string }) {
  const recording = useKarabastReplay(id, teamId);
  if (recording.isPending)
    return (
      <p className="p-8" role="status">
        Opening recording…
      </p>
    );
  if (recording.isError)
    return (
      <div className="p-8">
        <p role="alert">This recording is unavailable to your account.</p>
        <Link {...historyLink(teamId)}>{teamId ? 'Team history' : 'Back to game history'}</Link>
      </div>
    );
  return <Playback key={id + (teamId ?? '')} replay={recording.data} teamId={teamId} />;
}

function Playback({ replay, teamId }: { replay: Replay; teamId?: string }) {
  const player = teamId ? 'Player' : 'You';
  const catalog = useCardList();
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [timed, setTimed] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [log, setLog] = useState(false);
  const [showNote, setShowNote] = useState(false);
  const bookmarks = useMemo(() => {
    if (replay.version !== 2 || !replay.bookmarks?.length) return [];
    const marks = new Map(replay.bookmarks.map(mark => [mark.sequence, mark.label]));
    return replay.frames.flatMap((frame, index) => {
      if (!marks.has(frame.sequence)) return [];
      const seconds = Math.floor((Date.parse(frame.at) - Date.parse(replay.startedAt)) / 1000);
      return [
        {
          index,
          label:
            (marks.get(frame.sequence) || 'Bookmark') +
            ' · ' +
            Math.floor(seconds / 60) +
            ':' +
            String(seconds % 60).padStart(2, '0') +
            ' · #' +
            (index + 1),
        },
      ];
    });
  }, [replay]);
  const [flip, setFlip] = useState(false);
  const end = replay.frames.length - 1;
  const position = Math.min(index, end);
  const view = useMemo(
    () => karabastView(replay, position, catalog.data?.cards ?? {}),
    [replay, position, catalog.data],
  );
  const numbers = useMemo(() => rounds(replay.frames), [replay]);
  const elapsed =
    replay.version === 2
      ? Date.parse(replay.frames[position].at) - Date.parse(replay.startedAt)
      : null;
  const delay =
    timed && replay.version === 2 && position < end
      ? Date.parse(replay.frames[position + 1].at) - Date.parse(replay.frames[position].at)
      : 1000;
  function seek(target: number) {
    setPlaying(false);
    setIndex(Math.max(0, Math.min(end, target)));
  }
  useEffect(() => {
    if (!playing || position >= end) return;
    const timer = setTimeout(() => setIndex(position + 1), Math.min(2147483647, delay / speed));
    return () => clearTimeout(timer);
  }, [playing, position, end, speed, delay]);
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (
        event.altKey ||
        event.metaKey ||
        event.ctrlKey ||
        (event.target as HTMLElement)?.closest('input,select,button,[role="dialog"]')
      )
        return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      setPlaying(false);
      const offset = (event.shiftKey ? 5 : 1) * (event.key === 'ArrowRight' ? 1 : -1);
      setIndex(value => Math.max(0, Math.min(end, value + offset)));
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [end]);
  const running = playing && position < end;
  const hp = (seat: string) => {
    const base = view.cards.find(c => c.controller === seat && c.face?.kind === 'base');
    return base?.face?.hp == null ? '–' : Math.max(0, base.face.hp - base.damage);
  };
  const controls = [
    { label: 'Go to start', icon: SkipBack, disabled: !position, click: () => seek(0) },
    {
      label: 'Previous position',
      icon: ChevronLeft,
      disabled: !position,
      click: () => seek(position - 1),
    },
    {
      label: running ? 'Pause' : 'Play',
      icon: running ? Pause : Play,
      disabled: end === 0,
      click: () => {
        if (position === end) setIndex(0);
        setPlaying(!running);
      },
    },
    {
      label: 'Next position',
      icon: ChevronRight,
      disabled: position === end,
      click: () => seek(position + 1),
    },
    { label: 'Go to end', icon: SkipForward, disabled: position === end, click: () => seek(end) },
  ];
  return (
    <MotionConfig reducedMotion="always">
      <GameCatalog.Provider value={catalog.data?.cards}>
        <div className="cf-game cf-replay" data-testid="karabast-replay">
          <Helmet>
            <title>Karabast replay | SWUBASE</title>
          </Helmet>
          <div className="cf-board cf-review-board">
            <BoardReviewPanel
              title="Karabast"
              backTo={historyLink(teamId)}
              backLabel={teamId ? 'Team history' : 'History'}
              logOpen={log}
              toggleLog={() => setLog(!log)}
              playback={
                <>
                  <div className="cf-replay-transport">
                    {controls.map(({ label, icon: Icon, disabled, click }) => (
                      <Button
                        variant="ghost"
                        size="icon"
                        key={label}
                        aria-label={label}
                        disabled={disabled}
                        onClick={click}
                      >
                        <Icon />
                      </Button>
                    ))}
                  </div>
                  <span className="text-xs tabular-nums">
                    {position + 1} / {end + 1}
                    {elapsed !== null && (
                      <span className="ml-2 text-cyan-200" aria-label="Elapsed time">
                        {Math.floor(elapsed / 60000)}:
                        {String(Math.floor(elapsed / 1000) % 60).padStart(2, '0')}
                      </span>
                    )}
                  </span>
                  <input
                    className="cf-replay-scrubber"
                    aria-label="Replay position"
                    type="range"
                    min={0}
                    max={end}
                    value={position}
                    onChange={event => seek(Number(event.target.value))}
                  />
                </>
              }
            >
              <div className="cf-review-actions">
                <span className="text-xs text-slate-400">
                  Game {replay.gameNumber} · {replay.format}
                </span>
                <span className="whitespace-nowrap text-xs tabular-nums" aria-label="Base health">
                  <span className="text-cyan-200">
                    {player} {hp('p1')}
                  </span>{' '}
                  · <span className="text-orange-200">Opp. {hp('p2')}</span> HP
                </span>
              </div>
              <div className="cf-replay-options">
                {bookmarks.length > 0 && (
                  <select
                    aria-label="Jump to bookmark"
                    value={bookmarks.some(b => b.index === position) ? position : ''}
                    onChange={event => seek(Number(event.target.value))}
                  >
                    <option disabled value="">
                      Bookmarks ({bookmarks.length})
                    </option>
                    {bookmarks.map(mark => (
                      <option key={mark.index} value={mark.index}>
                        {mark.label}
                      </option>
                    ))}
                  </select>
                )}
                {replay.version === 2 && replay.note && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowNote(open => !open)}
                    aria-expanded={showNote}
                  >
                    <NotebookPen />
                    Private note
                  </Button>
                )}
                {replay.version === 2 && (
                  <label className="cf-replay-follow">
                    <input
                      type="checkbox"
                      checked={timed}
                      onChange={event => setTimed(event.target.checked)}
                    />
                    Recorded timing
                  </label>
                )}
                <select
                  aria-label="Jump to round"
                  value={view.round}
                  onChange={event => seek(numbers.indexOf(Number(event.target.value)))}
                >
                  {[...new Set(numbers)].map(n => (
                    <option key={n} value={n}>
                      Round {n}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Playback speed"
                  value={speed}
                  onChange={e => setSpeed(Number(e.target.value))}
                >
                  {[0.5, 1, 2, 4].map(n => (
                    <option key={n} value={n}>
                      {n}×
                    </option>
                  ))}
                </select>
                <Button variant="ghost" onClick={() => setFlip(!flip)}>
                  Flip board
                </Button>
                <span className="text-xs text-cyan-200">
                  {teamId
                    ? replay.partial
                      ? 'Partial team replay'
                      : 'Team replay'
                    : replay.partial
                      ? 'Partial recording'
                      : 'Personal replay'}
                </span>
              </div>
              {showNote && replay.version === 2 && replay.note && (
                <div className="w-full max-h-24 overflow-auto rounded-md border border-slate-700 bg-slate-900 p-2 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {replay.note}
                </div>
              )}
            </BoardReviewPanel>
            <BoardPosition
              view={view}
              seat={teamId ? undefined : 'p1'}
              playerNames={teamId ? { p1: 'Player', p2: 'Opponent' } : undefined}
              bottomSeat={flip ? 'p2' : 'p1'}
              readOnly
              readOnlyLabel={
                position === end
                  ? { win: player + ' won', loss: player + ' lost', draw: 'Draw' }[replay.outcome]
                  : 'Karabast'
              }
              pending={false}
              logOpen={log}
              closeLog={() => setLog(false)}
            />
          </div>
        </div>
      </GameCatalog.Provider>
    </MotionConfig>
  );
}
