import type { CrossfireLobby, CrossfireTeammate } from '../../../../../shared/types/crossfire.ts';
import { OpponentPicker, Teammates } from './Teammates.tsx';
import { MatchupDeck, SwubotPreview } from './MatchupDeck.tsx';
import { RunningGames } from './RunningGames.tsx';
import { GameHistory } from './GameHistory.tsx';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog.tsx';
import { useJoinLobby } from '@/api/crossfire/useJoinLobby.ts';
import { useBattlefieldEditor } from '@/api/battlefield/useBattlefield.ts';
import { BattlefieldPicker } from './BattlefieldPicker.tsx';
import { useEffect, useState } from 'react';
import { useForm } from '@tanstack/react-form';
import { useStore } from '@tanstack/react-store';
import { Link, useNavigate } from '@tanstack/react-router';
import {
  ArrowRight,
  CheckCircle2,
  Link2,
  LoaderCircle,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import { useCardList } from '@/api/lists/useCardList.ts';
import { useCrossfireDeck, useCrossfireDecks } from '@/api/crossfire/useCrossfireDecks.ts';
import { useDeckReadiness } from '@/api/crossfire/useDeckReadiness.ts';
import { useCreateLobby } from '@/api/crossfire/useCreateLobby.ts';
import { Button } from '@/components/ui/button.tsx';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group.tsx';
import { Checkbox } from '@/components/ui/checkbox.tsx';
import { DeckBrowser } from './DeckBrowser.tsx';
import { InvitationStage } from './InvitationStage.tsx';
import { crossfireHomeStyles as styles } from './crossfireHomeStyles.ts';
import { DeckCheckDialog } from './DeckCheckDialog.tsx';
import { crossfireError, deckCardName, linkedId } from './presentation.ts';

export function CrossfirePlayDesk({
  sessionId,
  initialDeck,
  lobby,
}: {
  sessionId: string;
  initialDeck?: string;
  lobby?: CrossfireLobby;
}) {
  const navigate = useNavigate();
  const create = useCreateLobby(sessionId);
  const join = useJoinLobby(sessionId, lobby?.id ?? '');
  const pending = create.isPending || join.isPending;
  const { data: catalog } = useCardList();
  const battlefields = useBattlefieldEditor();
  const [recipient, setRecipient] = useState<CrossfireTeammate>();
  const form = useForm({
    defaultValues: {
      deckId: linkedId(initialDeck ?? '', 'decks') ?? '',
      bestOfThree: (lobby?.bestOf ?? 3) === 3,
      allowSpectators: lobby?.policy.allowSpectators ?? true,
      handsToSpectators: lobby?.policy.handsToSpectators ?? true,
      showLeader: lobby?.showLeader ?? true,
      battlefieldId: '',
    },
    onSubmit: async () => {
      await start(recipient?.id);
    },
  });
  const values = useStore(form.store, s => s.values);
  const choices = battlefields.data?.battlefields ?? [];
  const battlefieldId =
    choices.find(b => b.id === values.battlefieldId)?.id ??
    choices.find(b => b.active)?.id ??
    choices[0]?.id;
  const selectedId = values.deckId || undefined;
  const recent = useCrossfireDecks(sessionId, 'recent', '', !lobby && !selectedId);
  const recentDeckId = recent.data?.pages[0]?.data[0]?.id;
  const own = useCrossfireDecks(
    sessionId,
    'mine',
    '',
    !lobby && !selectedId && recent.isSuccess && !recentDeckId,
  );
  const defaultDeckId =
    recentDeckId ?? (recent.isSuccess ? own.data?.pages[0]?.data[0]?.id : undefined);
  useEffect(() => {
    // Hosts get an initial suggestion; invitees explicitly choose their matchup.
    // A late result must never replace a manual or pasted selection.
    if (!lobby && defaultDeckId && !form.getFieldValue('deckId'))
      form.setFieldValue('deckId', defaultDeckId);
  }, [defaultDeckId, form, lobby]);
  const selected = useCrossfireDeck(sessionId, selectedId);
  const readiness = useDeckReadiness(sessionId, selectedId);
  const deckReady = Boolean(selectedId && readiness.data?.ready && !readiness.isError);
  const canSubmit = deckReady && !readiness.isFetching && !pending && !battlefields.isPending;
  const start = async (recipientId?: string) => {
    if (!canSubmit) return;
    try {
      if (lobby) {
        const joined = await join.mutateAsync({
          deckId: values.deckId,
          acceptedPolicy: lobby.policy,
          acceptedBestOf: lobby.bestOf ?? 1,
          battlefieldId,
        });
        await navigate({ to: '/crossfire/$lobbyId', params: { lobbyId: joined.id } });
      } else {
        const created = await create.mutateAsync({
          deckId: values.deckId,
          bestOf: values.bestOfThree ? 3 : 1,
          showLeader: values.showLeader,
          recipientId,
          battlefieldId,
          policy: {
            allowSpectators: values.allowSpectators,
            handsToPlayers: false,
            handsToSpectators: values.allowSpectators && values.handsToSpectators,
          },
        });
        await navigate({
          to: '/crossfire',
          search: { cfInvite: created.id, cfDeck: values.deckId },
        });
      }
    } catch {
      /* The mutation owns the visible error. */
    }
  };
  const selectDeck = (id: string) => {
    form.setFieldValue('deckId', id);
    create.reset();
    join.reset();
  };

  const deckName = selectedId
    ? selected.isPending
      ? 'Loading deck…'
      : selected.data?.name || (selected.isError ? 'Deck unavailable' : 'Untitled deck')
    : !lobby && (recent.isFetching || own.isFetching)
      ? 'Finding your last deck…'
      : 'Choose a deck to begin.';
  const deckDetail = selected.data
    ? `${deckCardName(catalog?.cards, selected.data.leaderId) || 'No leader'} · ${deckCardName(catalog?.cards, selected.data.baseId) || 'No base'}`
    : 'Choose from the deck browser or use a shared link.';
  const battlefield = (
    <>
      <BattlefieldPicker
        battlefields={choices}
        value={battlefieldId}
        onChange={id => form.setFieldValue('battlefieldId', id)}
        disabled={pending}
      />
      {battlefields.isError && (
        <p className="text-xs text-muted-foreground">
          Could not load battlefield choices. Your current battlefield will be used.
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void battlefields.refetch()}
          >
            Try again
          </Button>
        </p>
      )}
    </>
  );
  const deckCheck = (
    <>
      {selectedId && (
        <div className="cf-deck-readiness text-xs" aria-live="polite">
          {readiness.isFetching ? (
            <span className="flex items-center justify-center gap-2">
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
              Checking this deck…
            </span>
          ) : readiness.isError ? (
            <div role="alert">
              <p>{crossfireError(readiness.error)}</p>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void readiness.refetch()}
              >
                Check again
              </Button>
            </div>
          ) : readiness.data?.ready ? (
            <span
              className="cf-deck-ready flex items-center justify-center gap-1 text-primary"
              title="Ready for Crossfire practice"
            >
              <CheckCircle2 size={16} aria-hidden />
              <span className={lobby ? undefined : 'sr-only'}>Ready for Crossfire practice.</span>
            </span>
          ) : null}
        </div>
      )}
      {selectedId &&
        readiness.data &&
        !readiness.data.ready &&
        !readiness.isFetching &&
        !readiness.isError && (
          <DeckCheckDialog
            deckId={selectedId}
            deckName={deckName}
            issues={readiness.data.issues}
            catalog={catalog?.cards}
          />
        )}
    </>
  );
  const submissionError = (create.isError || join.isError) && (
    <p role="alert" className="text-sm text-destructive">
      {crossfireError(create.error ?? join.error)}
    </p>
  );
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    void form.handleSubmit();
  };

  if (lobby)
    return (
      <>
        <InvitationStage
          lobby={lobby}
          title={`${lobby.host?.name ?? 'Your opponent'} invited you to Crossfire`}
          extra={
            choices.length > 1 || battlefields.isError ? (
              <div className="border-b px-6 py-3">
                <div className="max-w-sm">{battlefield}</div>
              </div>
            ) : null
          }
          actions={
            <form
              aria-label="Review and play"
              aria-current={deckReady ? 'step' : undefined}
              className="flex w-full flex-wrap items-center justify-between gap-3"
              onSubmit={submit}
            >
              <Button asChild variant="ghost">
                <Link to="/crossfire" search={{}}>
                  Leave invitation
                </Link>
              </Button>
              <div className="flex flex-wrap items-center gap-4">
                <div className="text-xs text-muted-foreground" aria-live="polite">
                  {pending
                    ? 'Joining your opponent…'
                    : deckReady
                      ? 'Ready to play'
                      : selectedId
                        ? 'Check your deck before joining.'
                        : 'Choose your deck to continue.'}
                </div>
                <Button type="submit" className="h-11 min-w-56 gap-4" disabled={!canSubmit}>
                  {pending ? 'Preparing game…' : 'Accept invitation and play'}
                  <ArrowRight size={17} />
                </Button>
              </div>
              {submissionError}
            </form>
          }
        >
          <div className="cf-seat" aria-current={!deckReady ? 'step' : undefined}>
            <MatchupDeck
              sessionId={sessionId}
              deck={selected.data}
              selectedId={selectedId}
              disabled={pending}
              onSelect={selectDeck}
              name={selectedId ? deckName : 'Choose your deck'}
              detail={selectedId ? deckDetail : 'Browse your decks, folders and favorites'}
            />
            <div className={styles.launchActions}>{deckCheck}</div>
          </div>
        </InvitationStage>
        {!selectedId && (
          <DeckBrowser sessionId={sessionId} disabled={pending} onSelect={selectDeck} />
        )}
      </>
    );
  const teammates = {
    sessionId,
    recipient,
    disabled: pending,
    onSelect: (player?: CrossfireTeammate) => {
      create.reset();
      setRecipient(player);
    },
  };
  return (
    <>
      <section className="cf-duel" aria-label="Start a game">
        <div className="cf-matchup">
          <div className="cf-seat">
            <MatchupDeck
              sessionId={sessionId}
              deck={selected.data}
              selectedId={selectedId}
              disabled={pending}
              onSelect={selectDeck}
              name={deckName}
              detail={deckDetail}
            />
            <div className={styles.launchActions}>
              {deckCheck}
              {!selectedId && (recent.isError || own.isError) && (
                <div role="alert" className="text-xs">
                  Could not find your last deck. Choose one from the browser or try again.
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => void (recent.isError ? recent.refetch() : own.refetch())}
                  >
                    Try again
                  </Button>
                </div>
              )}
            </div>
          </div>
          <span className="cf-versus">VS</span>
          <div className="cf-seat cf-rival">
            <span className="cf-cap">Opponent</span>
            <OpponentPicker {...teammates} />
            <SwubotPreview sessionId={sessionId} deck={selected.data} disabled={pending} />
          </div>
        </div>
        <form className="bg-card" onSubmit={submit}>
          <div className="cf-match-bar">
            <form.Field name="bestOfThree">
              {field => (
                <RadioGroup
                  aria-label="Match length"
                  orientation="horizontal"
                  value={field.state.value ? '3' : '1'}
                  onValueChange={value => field.handleChange(value === '3')}
                  disabled={pending}
                  className={styles.matchLength}
                >
                  {['1', '3'].map(value => (
                    <label
                      className={styles.matchOption}
                      key={value}
                      title={value === '3' ? 'First to two wins with sideboarding' : 'One game'}
                    >
                      <RadioGroupItem
                        value={value}
                        aria-label={`Best of ${value}`}
                        className="sr-only"
                      />
                      <span>Best of {value}</span>
                    </label>
                  ))}
                </RadioGroup>
              )}
            </form.Field>
            <Dialog>
              <DialogTrigger asChild>
                <Button
                  type="button"
                  className="size-11"
                  variant="outline"
                  aria-label="Game settings"
                  title="Game settings"
                  disabled={pending}
                >
                  <SlidersHorizontal />
                </Button>
              </DialogTrigger>
              <DialogContent aria-describedby={undefined}>
                <DialogTitle>Game settings</DialogTitle>
                <div className="min-w-0 space-y-3">
                  <p className="cf-format-description text-sm text-muted-foreground">
                    {values.bestOfThree
                      ? 'First to two wins · Sideboarding between games'
                      : 'One game decides the winner'}
                  </p>
                  <div className="cf-visibility-options divide-y divide-[color:var(--workspace-border)]">
                    <form.Field name="allowSpectators">
                      {field => (
                        <label className={styles.settingRow}>
                          <Checkbox
                            className="order-2"
                            checked={field.state.value}
                            onCheckedChange={value => field.handleChange(value === true)}
                          />
                          <span>Allow spectators (only with invitation link)</span>
                        </label>
                      )}
                    </form.Field>
                    <form.Field name="handsToSpectators">
                      {field => (
                        <label className={styles.settingRow}>
                          <Checkbox
                            className="order-2"
                            checked={values.allowSpectators && field.state.value}
                            disabled={!values.allowSpectators}
                            onCheckedChange={value => field.handleChange(value === true)}
                          />
                          <span>Let spectators see both hands</span>
                        </label>
                      )}
                    </form.Field>
                    <form.Field name="showLeader">
                      {field => (
                        <label className={styles.settingRow}>
                          <Checkbox
                            className="order-2"
                            checked={field.state.value}
                            onCheckedChange={value => field.handleChange(value === true)}
                          />
                          <span>Show my leader before game</span>
                        </label>
                      )}
                    </form.Field>
                  </div>

                  {battlefield}
                </div>
                <DialogClose asChild>
                  <Button type="button">Done</Button>
                </DialogClose>
              </DialogContent>
            </Dialog>
            <Button
              className="cf-create-invitation min-h-11 min-w-0 rounded-lg text-sm font-semibold"
              type="submit"
              disabled={!canSubmit}
            >
              {recipient ? <Send /> : <Link2 />}
              <span className="truncate">
                {pending
                  ? 'Preparing game…'
                  : recipient
                    ? `Invite ${recipient.name}`
                    : 'Create invite link'}
              </span>
            </Button>
          </div>
          {submissionError}
        </form>
      </section>
      <RunningGames sessionId={sessionId} />
      <div className={styles.activity}>
        <Teammates {...teammates} />
        <GameHistory sessionId={sessionId} />
      </div>
    </>
  );
}
