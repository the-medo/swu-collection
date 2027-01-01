import { useRef, useState } from 'react';
import { Flag, LogOut, ChevronRight, ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './CrossfireDialog.tsx';
import { useLeaveGame } from '@/api/crossfire/useLeaveGame.ts';
import type { CrossfireExit } from '../../../../../shared/types/crossfire.ts';
import type { CrossfireConnection } from './connection.ts';
import { ToolbarButton } from './ToolbarButton.tsx';
import { crossfireError } from './presentation.ts';

export function LeaveGameButton({
  sessionId,
  lobbyId,
  bestOf = 1,
  compatible = true,
  exit,
  compact = false,
  connection,
  onLeft,
}: {
  sessionId: string;
  lobbyId: string;
  bestOf?: 1 | 3;
  compatible?: boolean;
  exit?: CrossfireExit | null;
  compact?: boolean;
  connection?: CrossfireConnection;
  onLeft?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const mutation = useLeaveGame(sessionId, lobbyId, onLeft);
  if (exit && exit.status !== 'pending') return null;
  const pending = mutation.isPending || (exit?.status === 'pending' && compatible);
  const concede =
    bestOf === 3 &&
    connection?.store.state.status === 'connected' &&
    !connection.store.state.pending &&
    connection.store.state.view?.phase !== 'ended';
  const leave = () => mutation.mutate(undefined, { onSuccess: () => setOpen(false) });
  const match = compatible && bestOf === 3;
  return (
    <>
      {compact ? (
        <ToolbarButton
          buttonRef={trigger}
          label={pending ? 'Leaving game…' : 'Leave game'}
          icon={<LogOut size={16} />}
          disabled={pending}
          onClick={() => setOpen(true)}
        />
      ) : (
        <Button
          ref={trigger}
          size="sm"
          variant="outline"
          disabled={pending}
          onClick={() => setOpen(true)}
        >
          <LogOut size={15} className="mr-2" />
          {pending ? 'Leaving…' : 'Leave game'}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={value => {
          if (!mutation.isPending) setOpen(value);
        }}
      >
        <DialogContent
          className={match ? 'cf-leave-match max-w-[500px] sm:p-7' : 'max-w-md'}
          onCloseAutoFocus={event => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {compatible
                ? bestOf === 3
                  ? 'Leave the match?'
                  : 'Leave this game?'
                : 'Close this unavailable game?'}
            </DialogTitle>
            <DialogDescription>
              {!compatible
                ? 'This game uses an older Crossfire version and cannot be resumed. It will be marked abandoned, with no winner, and removed from both players’ games in progress. Its saved data will be kept.'
                : bestOf === 3
                  ? concede
                    ? 'Choose what to concede. Your games and replays will be saved.'
                    : 'Forfeiting ends the entire best-of-three match. Your games and replays will be saved.'
                  : 'Your opponent will win by concession. The game and its replay will be kept.'}
            </DialogDescription>
          </DialogHeader>
          {match && (
            <div className="grid gap-3">
              {concede && (
                <button
                  type="button"
                  className="cf-exit-choice"
                  aria-label="Concede current game"
                  aria-describedby="cf-concede-help"
                  disabled={pending}
                  onClick={() => {
                    connection.concede();
                    setOpen(false);
                  }}
                >
                  <span>
                    <Flag size={19} />
                  </span>
                  <span>
                    <strong>Concede current game</strong>
                    <small id="cf-concede-help">
                      Your opponent wins this game. If neither player has two wins, you can
                      sideboard and play on.
                    </small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              )}
              <button
                type="button"
                className="cf-exit-choice cf-forfeit"
                aria-label={mutation.isPending ? 'Leaving…' : 'Forfeit entire match'}
                aria-describedby="cf-forfeit-help"
                disabled={pending}
                onClick={leave}
              >
                <span>
                  <LogOut size={19} />
                </span>
                <span>
                  <strong>{mutation.isPending ? 'Leaving…' : 'Forfeit entire match'}</strong>
                  <small id="cf-forfeit-help">
                    Your opponent wins the match immediately, regardless of the current score.
                  </small>
                </span>
                <ChevronRight size={17} />
              </button>
            </div>
          )}
          {mutation.error && (
            <p role="alert" className="text-sm text-destructive">
              {crossfireError(mutation.error)}
            </p>
          )}
          {match ? (
            <Button
              variant="outline"
              type="button"
              className="w-full bg-white/5"
              disabled={mutation.isPending}
              onClick={() => setOpen(false)}
            >
              <ArrowLeft />
              Stay in match
            </Button>
          ) : (
            <DialogFooter>
              <Button variant="ghost" disabled={mutation.isPending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={mutation.isPending} onClick={leave}>
                {mutation.isPending ? 'Leaving…' : compatible ? 'Leave game' : 'Close game'}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
