import { useState } from 'react';
import { Swords, ZoomIn, ZoomOut } from 'lucide-react';
import { cn } from '@/lib/utils';
import { CopyButton } from './GuideActions';
import type { Example } from './search';
import falcon from './art/falcon.webp';
import powerFailure from './art/power-failure.webp';
import systemShock from './art/system-shock.webp';
import sabine from './art/sabine.webp';
import vader from './art/vader.webp';

const changes = [
  ['Disruptive Burst', 0, '2 / 2 / 1', 2],
  ['Power Failure', 1, '2 / 3 / 2', 2],
  ['Pillage', 2, '0 / 0 / 1', 0],
  ['System Shock', 2, '1 / 0 / 1', 1],
] as const;

function Lando() {
  return (
    <>
      <p>
        For <b>Lando Calrissian, Buying Time</b> with a red base, I’d keep your main deck and change
        three sideboard slots.
      </p>
      <table className="w-full text-center text-xs tabular-nums @xl:text-[13px]">
        <caption className="pb-2 text-left text-xs text-muted-foreground">
          Sample comparison · Three recent tournament winners
        </caption>
        <thead className="text-muted-foreground">
          <tr>
            <th className="text-left">Sideboard</th>
            <th>Yours</th>
            <th>A / B / C</th>
            <th>Try</th>
          </tr>
        </thead>
        <tbody>
          {changes.map(([card, owned, lists, proposed]) => (
            <tr key={card} className="border-t">
              <th className="py-2 text-left font-medium">{card}</th>
              <td>{owned}</td>
              <td className="whitespace-nowrap text-muted-foreground">{lists}</td>
              <td
                className={cn(
                  'font-bold',
                  proposed > owned ? 'text-(--mcp-accent)' : 'text-(--mcp-gold)',
                )}
              >
                {proposed}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        <b>Vader</b> · Cut both Pillages for Disruptive Burst. Its −1/−1 clears unbuffed TIE Fighter
        tokens after Vader deploys as a pilot.
      </p>
      <p>
        <b>Boba Fett</b> · Swap one System Shock for Power Failure. It can remove a leader pilot,
        though it can’t undo Boba’s deployment damage.
      </p>
      <p className="rounded-lg bg-(--mcp-sage) p-2.5 text-xs">
        Three lists show what other players chose. There are too few recorded pilot matchups here to
        estimate a win rate. I’ve left your deck unchanged.
      </p>
    </>
  );
}

const missing = [
  ['Fleet Lieutenant', 'Main deck', 2, 3],
  ['For a Cause I Believe In', 'Main deck', 1, 3],
  ['Power Failure', 'Sideboard', 0, 2],
] as const;

function TradeList() {
  const list = [
    'Looking for these cards for locals',
    ...missing.map(([name, , have, need]) => `${need - have}× ${name}`),
  ].join('\n');
  return (
    <>
      <p>
        You’re missing <b>5 copies</b> for locals. Three go in your main deck and two in the
        sideboard.
      </p>
      <div className="divide-y rounded-xl border px-3 text-xs">
        <div className="flex items-center gap-3 py-3">
          <img className="w-24 rounded-md" src={sabine} alt="" />
          <div className="flex-1">
            <b>Sabine Wren</b>
            <p>52 of 57 cards owned</p>
            <progress
              className="mt-1 h-1 w-full accent-primary"
              value={52}
              max={57}
              aria-label="Cards owned"
            />
          </div>
        </div>
        {missing.map(([card, board, have, need]) => (
          <div key={card} className="flex items-center gap-3 py-2">
            <span className="flex-1">
              <b>{card}</b>
              <span className="block text-muted-foreground">{board}</span>
            </span>
            <span className="text-muted-foreground">
              {have} of {need} owned
            </span>
            <b>+{need - have}</b>
          </div>
        ))}
      </div>
      <p className="rounded-lg bg-(--mcp-sage) p-2.5 text-xs">
        I found standard non-foil printings for all five. Four have prices totaling €3.40. One has
        no quote. Should I save a private “Sabine for locals” wantlist and send you the link?
      </p>
      <CopyButton text={list} label="Copy trade list" />
    </>
  );
}

function RemovalOptions() {
  const [selected, select] = useState<string>();
  const cards = [
    {
      name: 'Power Failure',
      art: powerFailure,
      detail: 'Spend 2 to remove any number of upgrades from one unit.',
    },
    {
      name: 'System Shock',
      art: systemShock,
      detail: 'Spend 1 to remove a non-leader upgrade, then deal 1 damage to that unit.',
    },
  ];
  return (
    <>
      <p>
        Sideboard <b>Power Failure</b> for stacked upgrades. Against a single non-leader upgrade,
        System Shock costs less and adds damage.
      </p>
      <div className={cn('grid gap-2', !selected && 'grid-cols-2')}>
        {cards.map(({ name, art, detail }) => (
          <button
            key={name}
            hidden={!!selected && name !== selected}
            className="mcp-choice rounded-xl border p-2 text-xs"
            aria-expanded={name === selected}
            onClick={() => select(selected ? undefined : name)}
          >
            <img
              className={cn('mx-auto rounded-md', selected ? 'w-60' : 'w-20')}
              src={art}
              alt=""
            />
            <span className="my-2 flex items-center justify-center gap-1 font-bold">
              {selected ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
              {name}
            </span>
            {selected ? 'Back to comparison' : detail}
          </button>
        ))}
      </div>
    </>
  );
}

export function ExampleAnswer({ example }: { example: Example }) {
  switch (example) {
    case 'lando':
      return <Lando />;
    case 'sabine':
      return <TradeList />;
    case 'upgrades':
      return <RemovalOptions />;
    case 'trade':
      return (
        <>
          <p>
            <b>Keep the foil for now.</b> It’s your third copy. Trading it would leave you with two,
            one short of a playset.
          </p>
          <div className="flex items-center gap-5 rounded-xl border p-4">
            <img
              className="w-1/3 max-w-28 rounded-lg"
              src={falcon}
              alt="Millennium Falcon, Piece of Junk"
            />
            <dl className="text-xs">
              <dt className="font-bold">Playset binder</dt>
              <dd className="mb-4">2 non-foil · SOR 193</dd>
              <dt className="font-bold">Trade binder</dt>
              <dd>1 foil · SOR 455</dd>
            </dl>
          </div>
        </>
      );
    case 'canvas':
      return (
        <>
          <p>
            <b>Sabine vs. Vader</b> · Unsaved preview
          </p>
          <div className="grid items-start gap-3 rounded-xl border p-4 text-xs @md:grid-cols-[1fr_auto_1fr]">
            <div>
              <img className="mb-2 w-full max-w-44 rounded" src={sabine} alt="Sabine Wren" />
              Play Green Squadron A-Wing. Use Sabine to deal 1 to each base.
            </div>
            <Swords className="m-auto size-5 text-(--mcp-gold)" />
            <div>
              <img className="mb-2 w-full max-w-44 rounded" src={vader} alt="Darth Vader" />
              Play a TIE/ln Fighter. Spend 1 on Vader to hit the A-Wing and Sabine’s base.
            </div>
          </div>
          <p>
            For five games, record how much damage the A-Wing deals to Vader’s base by the end of
            round 3.
          </p>
        </>
      );
    case 'replay':
      return (
        <>
          <p>
            <b>Review round 4, position 26.</b> Their base had 3 HP left. Your Green Squadron A-Wing
            was ready when you took initiative.
          </p>
          <ol className="space-y-4 border-l-2 border-(--mcp-edge) pl-3">
            {[
              'Your opponent played a ground unit.',
              'You claimed initiative. Your A-Wing was still ready.',
              'Your opponent destroyed your base.',
            ].map((action, i) => (
              <li key={action}>
                <span className="block text-xs text-muted-foreground">
                  Round 4 · Position {25 + i}
                </span>
                {action}
              </li>
            ))}
          </ol>
          <p className="rounded-lg bg-(--mcp-sage) p-2.5 text-xs">
            One line to test is attacking first. With Raid 2 the A-Wing could deal 3 damage if it
            can reach the base. Check targeting restrictions and effects at position 25 before
            calling this a missed win.
          </p>
        </>
      );
  }
}
