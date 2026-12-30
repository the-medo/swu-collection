import { mcpGuide } from '../../../../../../shared/mcp/publicGuide.ts';
import { useState } from 'react';
import {
  ArrowDownToLine,
  ArrowRight,
  Check,
  Database,
  FolderOpen,
  Layers3,
  RefreshCw,
  Trophy,
} from 'lucide-react';
import emblem from '@/assets/logo-dark-theme.svg';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AgentButton, ProjectDownload } from './GuideActions';
import luke from './art/luke.webp';
import sabine from './art/sabine.webp';

export function FolderArt() {
  return (
    <div
      className="@container relative mx-auto aspect-square w-full max-w-[310px] -rotate-[8deg]"
      aria-hidden="true"
    >
      <div className="absolute inset-2 rounded-full border border-dashed border-(--mcp-accent)/40" />
      <span className="absolute top-0 left-[8%] text-[10cqw] text-(--mcp-gold)">✳︎</span>
      <span className="absolute top-[38%] -right-[1%] text-[6cqw] text-(--mcp-accent)">✦</span>
      <div className="absolute top-[9%] right-[14%] h-[68%] w-[44%] rotate-[21deg] rounded-[1.5cqw] bg-[#fffdf3] p-[3cqw] text-[3cqw] font-bold text-[#17352e] shadow-md">
        Tournament report
        <span className="mt-[3cqw] flex h-[36%] items-end justify-between border-b border-[#96ae7c]">
          {[32, 54, 38, 72, 50, 86].map(height => (
            <i key={height} className="w-[13%] bg-[#83a37c]" style={{ height: height + '%' }} />
          ))}
        </span>
      </div>
      <img
        src={luke}
        alt=""
        className="absolute top-[15%] left-[5%] w-[52%] -rotate-6 rounded-[2cqw] shadow-md"
      />
      <img
        src={sabine}
        alt=""
        className="absolute top-[33%] right-[8%] w-[52%] rotate-12 rounded-[2cqw] shadow-md"
      />
      <div className="absolute right-[5%] bottom-[5%] left-[5%] flex h-[48%] items-center justify-between rounded-[2cqw] border border-white/30 bg-linear-to-br from-[#d6e4ac] to-[#67945e] px-[6%] text-[#17352e] shadow-xl">
        <span className="rounded-[1cqw] bg-[#fff4d8] p-[3cqw] text-[4cqw] font-bold">
          <span className="block border-b border-[#265146]/35 font-mono text-[2.4cqw] tracking-wider">
            PERSONAL ARCHIVE
          </span>
          My SWU project
        </span>
        <span className="w-[31%] rotate-[23deg] rounded-full border border-[#fff4d8] bg-[#17352e] p-[5%]">
          <img alt="" className="brightness-0 invert" src={emblem} />
        </span>
      </div>
    </div>
  );
}

const steps = [
  {
    label: 'First visit',
    text: 'Save the official cards, selected tournament results and your own game summaries once.',
    status: ['2,559 cards', '10 events', '24 games'],
    action: 'Run sample sync',
  },
  {
    label: 'Return visit',
    text: 'The saved versions still match. Your agent can use your local data without downloading another copy.',
    status: ['Unchanged', 'Unchanged', 'Unchanged'],
    action: 'Simulate a correction',
  },
  {
    label: 'One result changed',
    text: 'A tournament organizer corrected a result. Only that event needs a new download.',
    status: ['Unchanged', '1 event updated', 'Unchanged'],
    action: 'Reset example',
  },
];
const files = [
  { icon: Layers3, name: 'Official cards' },
  { icon: Trophy, name: 'Tournament results' },
  { icon: Database, name: 'Personal statistics' },
];

export function Project() {
  const [index, setIndex] = useState(0);
  const step = steps[index];
  return (
    <div className="overflow-hidden rounded-[20px] border bg-card">
      <section className="grid items-center gap-6 bg-linear-to-br from-card to-(--mcp-sage) px-[6%] py-7 @2xl:grid-cols-[1.3fr_1fr]">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-(--mcp-accent) uppercase">
            <FolderOpen size={16} />
            Your SWU project
          </div>
          <h2 className="mt-3! text-2xl!">Give your agent a folder.</h2>
          <p className="mt-3 max-w-lg text-pretty text-muted-foreground">
            Create a folder just for Star Wars Unlimited. Add these instructions so your agent knows
            where to look for saved cards and tournament results. Save your personal statistics only
            if you choose to.
          </p>
          <div className="mt-5 flex w-fit flex-wrap items-center gap-2">
            <ProjectDownload />
            <AgentButton compact />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Review the rules before adding them to AGENTS.md.
          </p>
          <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-medium text-(--mcp-accent)">
            <a
              className="underline underline-offset-4"
              href={mcpGuide.workspacePath}
              target="_blank"
              rel="noreferrer"
            >
              Setup and offline examples
            </a>
            <a
              className="inline-flex items-center gap-1 underline underline-offset-4"
              href={mcpGuide.starterPath}
              download="swu.mjs"
            >
              <ArrowDownToLine size={14} /> Download starter · Node 22+
            </a>
          </p>
        </div>
        <div className="mx-auto w-3/5 @2xl:w-full">
          <FolderArt />
        </div>
      </section>
      <section className="grid items-center gap-6 border-t p-[6%] @2xl:grid-cols-2 @2xl:gap-[6%]">
        <div>
          <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-(--mcp-accent) uppercase">
            <RefreshCw size={16} />
            Sync demo{' '}
            <span className="rounded-md border px-1.5 py-0.5 text-[10px] text-muted-foreground">
              Sample data
            </span>
          </div>
          <h2 className="mt-4! text-[clamp(25px,3.8cqw,46px)]! tracking-[-.05em]!">
            Keep what you have.
            <br />
            <span className="text-(--mcp-accent)">Fetch what changed.</span>
          </h2>
          <p className="mt-3 text-muted-foreground">{step.text}</p>
          <Button className="mt-5 rounded-lg" onClick={() => setIndex((index + 1) % steps.length)}>
            {step.action}
            <ArrowRight />
          </Button>
        </div>
        <div
          className="divide-y rounded-xl border px-4 py-1 text-[13px] @xl:px-6 @xl:text-sm"
          aria-live="polite"
        >
          <div className="flex flex-wrap items-center gap-2 py-4 font-semibold">
            <FolderOpen size={17} />
            My SWU project{' '}
            <small className="ml-auto font-normal text-muted-foreground">{step.label}</small>
          </div>
          {files.map(({ icon: Icon, name }, i) => {
            const unchanged = step.status[i] === 'Unchanged';
            const Status = unchanged ? Check : ArrowDownToLine;
            return (
              <div key={name} className="flex flex-wrap items-center gap-2 py-4 @2xl:py-6">
                <Icon size={16} className="text-muted-foreground" />
                {name}
                <small
                  className={cn(
                    'ml-auto flex items-center gap-1',
                    unchanged ? 'text-muted-foreground' : 'text-(--mcp-accent)',
                  )}
                >
                  <Status size={14} />
                  {step.status[i]}
                </small>
              </div>
            );
          })}
          <p className="py-4 text-xs text-muted-foreground">
            Sample data only. This demo doesn’t read or save your files.
          </p>
        </div>
      </section>
    </div>
  );
}
