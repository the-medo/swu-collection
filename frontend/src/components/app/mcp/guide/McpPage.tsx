import { useLayoutEffect, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import { BookOpen, Brush, FolderOpen, LayoutGrid, MessageSquareText } from 'lucide-react';
import { Route } from '@/routes/mcp';
import { mcpGuide } from '../../../../../../shared/mcp/publicGuide.ts';
import { useMcpDirectory } from '@/api/mcp/useMcpDirectory';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { PortalThemeProvider } from '@/components/ui/portal-theme';
import emblem from '@/assets/logo-dark-theme.svg';
import threepio from './art/c-3po.webp';
import artoo from './art/r2-d2.webp';
import { AgentButton, ConnectButton } from './GuideActions';
import { GuideLink } from './GuideLink';
import { Overview } from './Overview';
import { Examples } from './Examples';
import { Project } from './Project';
import { ToolDirectory } from './ToolDirectory';
import './guide.css';

function Header() {
  return (
    <header className="mcp-banner">
      {/* Crop just the illustration in each 300 × 418 card frame. */}
      <svg aria-hidden="true" viewBox="50 62 212 105" preserveAspectRatio="xMidYMin slice">
        <image href={threepio} width="300" height="418" preserveAspectRatio="none" />
      </svg>
      <svg aria-hidden="true" viewBox="48 62 220 110" preserveAspectRatio="xMidYMin slice">
        <image href={artoo} width="300" height="418" preserveAspectRatio="none" />
      </svg>
      <div className="flex items-center gap-2.5 @2xl:gap-4">
        <img className="w-[1.36em] brightness-0 invert" src={emblem} alt="" />
        <div>
          <h1 className="mcp-wordmark">
            SWU<b>BASE</b> <span>MCP</span>
          </h1>
          <p>Connect your AI agent to Star Wars Unlimited</p>
        </div>
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="absolute right-1.5 bottom-1 flex min-h-6 items-center gap-1 rounded-md border border-white/20 bg-[#071312ce] px-2 text-[11px] hover:bg-[#071312] @xl:right-2.5 @xl:bottom-2.5 @xl:min-h-7"
            aria-label="Header illustration credits"
          >
            <Brush size={13} /> Illus.
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          className="max-w-[calc(100vw-2rem)] rounded-xl text-sm"
          aria-label="Header illustration credits"
        >
          <b>Illustrations by Aitor Prieto</b>
          <p className="mt-1 text-muted-foreground">
            C-3PO, Protocol Droid
            <br />
            R2-D2, Ignoring Protocol
          </p>
        </PopoverContent>
      </Popover>
    </header>
  );
}

export default function McpPage() {
  const { mcpTab = 'overview', mcpExample = 'lando' } = Route.useSearch();
  const directory = useMcpDirectory();
  const count = directory.data?.tools.length;
  const guide = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    // The app shell retains its scroll position when arriving from the footer.
    guide.current?.scrollIntoView({ block: 'start' });
  }, [mcpTab]);

  const sections = [
    { id: 'overview', name: 'Overview', detail: 'How MCP works', icon: BookOpen },
    { id: 'examples', name: 'Examples', detail: 'Try a conversation', icon: MessageSquareText },
    { id: 'project', name: 'Your project', detail: 'Keep data locally', icon: FolderOpen },
    {
      id: 'tools',
      name: 'Tools',
      detail: count
        ? `${count} ${directory.data?.live ? 'available' : 'documented'} tools`
        : 'Browse tools',
      icon: LayoutGrid,
    },
  ] as const;

  return (
    <PortalThemeProvider value="mcp-guide">
      <Helmet defer={false}>
        <title>{mcpGuide.title}</title>
        <meta name="description" content={mcpGuide.description} />
      </Helmet>
      <div
        ref={guide}
        className="mcp-guide @container mx-auto w-full max-w-[1500px] scroll-mt-2 pb-5 @3xl/main-body:px-2"
      >
        <Header />
        <div className="my-2 flex scroll-mt-2 flex-wrap items-center gap-1.5 rounded-[18px] border bg-card p-1 @2xl:p-1.5">
          <nav className="grid w-full grid-cols-4 gap-1 @4xl:flex-1" aria-label="MCP sections">
            {sections.map(({ id, name, detail, icon: Icon }) => (
              <GuideLink key={id} section={id} current={mcpTab === id} className="mcp-section">
                <span>
                  <Icon size={17} />
                </span>
                <span>
                  {name}
                  <small className="mt-1 hidden text-[11px] font-normal @2xl:block">{detail}</small>
                </span>
              </GuideLink>
            ))}
          </nav>
          <div className="flex w-full items-center gap-2 @4xl:w-auto @4xl:border-l @4xl:pr-1 @4xl:pl-3">
            <AgentButton />
            <ConnectButton />
          </div>
        </div>
        {mcpTab === 'overview' && <Overview count={count} />}
        {mcpTab === 'examples' && <Examples active={mcpExample} tools={directory.data?.tools} />}
        {mcpTab === 'project' && <Project />}
        {mcpTab === 'tools' && <ToolDirectory directory={directory} />}
      </div>
    </PortalThemeProvider>
  );
}
