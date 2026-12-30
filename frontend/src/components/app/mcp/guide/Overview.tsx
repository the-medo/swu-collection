import { useState } from 'react';
import { Bot, ChevronLeft, ChevronRight, Link2, PlugZap, SquareTerminal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import emblem from '@/assets/logo-dark-theme.svg';
import luke from './art/luke.webp';
import sabine from './art/sabine.webp';
import { ConnectButton, PermissionsButton, ServerUrl } from './GuideActions';
import { mcpGuide } from '../../../../../../shared/mcp/publicGuide.ts';
import { GuideLink } from './GuideLink';
import { FolderArt } from './Project';

const flow = [
  {
    label: 'Your AI app',
    icon: <Bot size={28} />,
    title: 'Ask in your usual chat',
    text: 'Ask which cards are missing from your Sabine deck. Your assistant chooses the SWUBase tool that can answer.',
  },
  {
    label: 'MCP',
    icon: <PlugZap size={28} />,
    title: 'SWUBase checks your permissions',
    text: 'Your assistant sends a request through MCP. To find missing cards, it needs your permission to read both the deck and your collection.',
  },
  {
    label: 'SWUBase',
    icon: <img alt="" src={emblem} className="w-3/5 brightness-0 invert" />,
    title: 'Get an answer backed by your cards',
    text: 'SWUBase compares the deck with your collection. Your assistant turns the result into a list of cards and quantities.',
  },
];

function ConnectionDiagram() {
  const [active, select] = useState(1);
  return (
    <div className="mcp-diagram">
      <div
        role="group"
        aria-label="How the connection works"
        className="relative mx-auto grid w-full max-w-[610px] grid-cols-3"
      >
        {flow.map(({ label, icon }, i) => (
          <button key={label} aria-pressed={i === active} onClick={() => select(i)}>
            <span>{icon}</span>
            {label}
          </button>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-between gap-1 border-t pt-4 @2xl:mt-7 @2xl:gap-4 @2xl:pt-5">
        <Button
          size="iconMedium"
          variant="ghost"
          className="shrink-0 rounded-full @2xl:border"
          aria-label="Previous step"
          onClick={() => select((active + flow.length - 1) % flow.length)}
        >
          <ChevronLeft />
        </Button>
        <div aria-live="polite" className="max-w-[435px] text-center">
          <h3 className="text-[15px]! font-semibold @2xl:text-[17px]!">{flow[active].title}</h3>
          <p className="mt-1.5 text-xs text-muted-foreground text-pretty @2xl:text-[13px]">
            {flow[active].text}
          </p>
        </div>
        <Button
          size="iconMedium"
          variant="ghost"
          className="shrink-0 rounded-full @2xl:border"
          aria-label="Next step"
          onClick={() => select((active + 1) % flow.length)}
        >
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}

function GetConnected() {
  return (
    <section className="mcp-panel flex flex-col gap-5">
      <h2 className="flex items-center gap-2 text-xl!">
        <Link2 className="size-5 text-(--mcp-accent)" />
        Get connected
      </h2>
      <ol className="mcp-steps flex-1 space-y-4 text-sm">
        <li>
          <b>Add SWUBase to your AI app</b>
          <p>Find its MCP settings and add a remote server using this URL.</p>
          <ServerUrl />
        </li>
        <li>
          <b>Sign in on SWUBase</b>
          <p>Choose what your assistant can access. Start with cards.</p>
        </li>
        <li>
          <b>Ask a question</b>
          <p>Try “{mcpGuide.firstQuestion}”</p>
        </li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <ConnectButton guide />
        <PermissionsButton />
      </div>
    </section>
  );
}

export function Overview({ count }: { count?: number }) {
  const shortcuts = [
    {
      section: 'examples',
      title: 'Try an example',
      detail: 'Tune Lando for your locals',
      icon: (
        <>
          <img src={luke} alt="" className="absolute top-2 left-0 w-14 -rotate-12 rounded" />
          <img
            src={sabine}
            alt=""
            className="absolute right-0 bottom-2 w-14 rotate-12 rounded shadow-lg"
          />
        </>
      ),
    },
    {
      section: 'project',
      title: 'Start a project',
      detail: 'Keep SWU files on your device',
      icon: <FolderArt />,
    },
    {
      section: 'tools',
      title: count ? `Browse ${count} tools` : 'Browse tools',
      detail: 'Check inputs and permissions',
      icon: (
        <span className="grid size-16 rotate-6 place-content-center gap-1 rounded-xl border border-white/10 bg-linear-to-br from-[#395c4a] to-[#1b302c] text-[#dce7a0]">
          <SquareTerminal size={30} />
          <span className="h-px w-9 bg-current opacity-65" />
          <span className="h-px w-6 bg-current opacity-50" />
        </span>
      ),
    },
  ] as const;

  return (
    <div className="grid gap-3.5">
      <div className="grid gap-3.5 @min-[54rem]:grid-cols-[minmax(0,1.78fr)_minmax(340px,1fr)]">
        <section className="mcp-panel mcp-tinted flex flex-col">
          <h2 className="text-[clamp(24px,2.7cqw,35px)]! tracking-[-0.046em]!">What is MCP?</h2>
          <p className="mt-2 max-w-[680px] text-sm text-pretty text-muted-foreground @xl:text-[15px]">
            <strong className="font-semibold text-foreground">Model Context Protocol (MCP)</strong>{' '}
            lets an AI assistant use tools from apps like SWUBase. Ask about your cards, decks or
            collection and get the answer right in your chat.
          </p>
          <ConnectionDiagram />
        </section>
        <GetConnected />
      </div>
      <nav className="grid gap-3.5 @2xl:grid-cols-3" aria-label="Explore SWUBase MCP">
        {shortcuts.map(({ section, title, detail, icon }) => (
          <GuideLink
            key={section}
            section={section}
            className="mcp-choice flex items-center gap-4 rounded-[20px] border bg-card p-4 @4xl:p-5"
          >
            <span
              className="relative grid w-[68px] shrink-0 place-items-center aspect-square @2xl:@max-4xl:hidden"
              aria-hidden="true"
            >
              {icon}
            </span>
            <span className="flex-1 text-[15px] font-semibold">
              {title}
              <small className="mt-1 block text-[13px] font-normal text-muted-foreground">
                {detail}
              </small>
            </span>
            <ChevronRight className="size-4 text-(--mcp-accent)" />
          </GuideLink>
        ))}
      </nav>
    </div>
  );
}
