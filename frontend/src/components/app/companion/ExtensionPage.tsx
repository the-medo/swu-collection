import { useLocation } from '@tanstack/react-router';
import { useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { ArrowUpRight, Check, Chrome, Copy, Download, Layers, Video, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { companionDownload, useCompanionRelease } from '@/api/companion/useCompanionRelease';
import skyline from '../../../../../extension/skyline.svg';

const extensionsUrl = 'chrome://extensions';

function ChromeAddress() {
  const [copy, setCopy] = useState<'Copy' | 'Copied' | 'Select and copy'>('Copy');
  return (
    <div className="mt-2 flex w-fit max-w-full flex-wrap items-center gap-x-2 rounded-lg border bg-muted/40 py-1 pl-3 pr-1">
      <code className="select-all text-sm text-foreground">{extensionsUrl}</code>
      <Button
        size="xs"
        variant="ghost"
        aria-live="polite"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(extensionsUrl);
            setCopy('Copied');
          } catch {
            setCopy('Select and copy');
          }
        }}
      >
        {copy === 'Copied' ? <Check /> : <Copy />} {copy}
      </Button>
    </div>
  );
}

const steps = [
  [
    'Extract the ZIP',
    <>Unzip the download into a folder you can keep. Chrome will load the extension from there.</>,
  ],
  [
    'Open Chrome’s extensions page',
    <>
      Paste this address into a new tab and press Enter.
      <ChromeAddress />
    </>,
  ],
  [
    'Load the folder',
    <>
      Turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and select the
      folder containing <code>manifest.json</code>.
    </>,
  ],
  [
    'Check your account',
    <>
      Pin Companion in Chrome’s extensions menu. Sign in to SWUBASE in the same Chrome profile and
      check your name in the popup. Refresh any open Karabast tabs.
    </>,
  ],
] as const;

const tips = [
  [
    Users,
    'Team sharing is on',
    'Teammates can see your status and match details, invite you and spectate games that allow it, including private games. Adjust sharing in the popup before opening Karabast.',
  ],
  [
    Layers,
    'Choose a deck',
    'Pick a SWUBASE deck on Karabast. Karabast can read the list, even if it’s private. Your last choice loads automatically next time.',
  ],
  [
    Video,
    'Results and replays start on',
    'Games count from round 2. Team replays show your hand and resources. Turn off Game recording to keep results and card stats without replays. Turn off Save game results to stop both.',
  ],
] as const;

export default function ExtensionPage() {
  const release = useCompanionRelease();
  const updating = useLocation({ select: location => location.hash === 'update' });
  if (release.isPending)
    return (
      <p className="p-8" role="status">
        Loading…
      </p>
    );
  if (release.isError)
    return (
      <div role="alert" className="flex items-center justify-center gap-3 p-8">
        Couldn’t load this page.
        <Button variant="outline" onClick={() => void release.refetch()}>
          Retry
        </Button>
      </div>
    );
  const { version, bytes } = release.data;
  return (
    <article className="mx-auto w-full max-w-5xl space-y-7 px-1 pb-10 sm:px-5 sm:pt-4">
      <Helmet>
        <title>SWUBASE Companion</title>
      </Helmet>
      <header className="relative isolate overflow-hidden rounded-2xl bg-[#10251f] px-6 py-7 text-white sm:px-10 sm:py-10">
        <img
          src={skyline}
          alt=""
          className="absolute inset-0 -z-10 size-full object-cover object-[72%_62%] opacity-40 sm:opacity-100"
        />
        <div className="flex items-center gap-2 text-sm font-medium text-[#c8dfb9]">
          <Chrome className="size-4" /> Chrome for desktop <span aria-hidden>·</span> Unlisted beta
        </div>
        <h1 className="mt-4 max-sm:text-3xl!">SWUBASE Companion</h1>
        <p className="max-w-md text-base text-white/90">
          Play your SWUBASE decks on Karabast, invite teammates and replay games from personal or
          team statistics.
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
          {bytes ? (
            <>
              <Button
                asChild
                size="lg"
                className="bg-[#bdd9ac] px-5 font-semibold text-[#10251f] hover:bg-[#d4ecc6]"
              >
                <a href={companionDownload} download>
                  <Download />
                  Download ZIP
                </a>
              </Button>
              <span className="text-sm text-white/85">
                v{version} · {Math.ceil(bytes / 1024)} KB
              </span>
              <a className="text-sm underline underline-offset-4" href="/companion#privacy">
                Privacy and sharing
              </a>
            </>
          ) : (
            <>
              <span role="alert">Download temporarily unavailable.</span>
              <Button
                variant="ghost"
                disabled={release.isFetching}
                onClick={() => void release.refetch()}
              >
                Retry
              </Button>
            </>
          )}
        </div>
      </header>
      <div className="grid items-start gap-8 lg:grid-cols-[1.4fr_1fr] lg:gap-12">
        <section className="min-w-0">
          <h2 className="mb-4! text-2xl!">Install in Chrome</h2>
          <ol className="space-y-5">
            {steps.map(([title, detail], i) => (
              <li key={title} className="flex gap-3">
                <span
                  aria-hidden
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#bdd9ac] text-sm font-bold text-[#17352e]"
                >
                  {i + 1}
                </span>
                <div className="min-w-0">
                  <h3 className="mb-1! text-xl!">{title}</h3>
                  <div className="text-sm leading-6 text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground">
                    {detail}
                  </div>
                </div>
              </li>
            ))}
          </ol>
          <Accordion
            id="update"
            type="single"
            defaultValue={updating ? 'update' : undefined}
            collapsible
            className="mt-5 border-t"
          >
            <AccordionItem value="update">
              <AccordionTrigger className="pt-4 text-base text-left">
                Updating an existing installation
              </AccordionTrigger>
              <AccordionContent className="leading-6 text-muted-foreground">
                For this ZIP, updates are manual. Finish your game and wait for pending uploads to
                complete. Download the latest ZIP, replace the files in the original folder, then
                click Reload on Companion in <code>{extensionsUrl}</code>. Refresh Karabast and
                SWUBASE.
              </AccordionContent>
            </AccordionItem>
          </Accordion>
        </section>
        <aside className="rounded-xl border bg-card p-5 sm:p-6">
          <h2 className="mb-4! text-2xl!">Before your first game</h2>
          <div className="space-y-5">
            {tips.map(([Icon, title, detail]) => (
              <div key={title} className="flex items-start gap-3">
                <Icon className="mt-1 size-5 shrink-0 text-[#37694d] dark:text-[#bdd9ac]" />
                <div>
                  <h3 className="mb-1! text-lg!">{title}</h3>
                  <p className="text-sm leading-6! text-muted-foreground">{detail}</p>
                </div>
              </div>
            ))}
          </div>
          <Button variant="outline" asChild className="mt-6 w-full">
            <a href="https://karabast.net/" target="_blank" rel="noreferrer">
              Open Karabast <ArrowUpRight />
            </a>
          </Button>
        </aside>
      </div>
    </article>
  );
}
