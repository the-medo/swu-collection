import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpenText,
  Boxes,
  ChevronRight,
  FileJson,
  GalleryVerticalEnd,
  Layers3,
  LayoutGrid,
  Library,
  PanelsTopLeft,
  Search,
  UserRound,
} from 'lucide-react';
import { directoryPath, type McpTool, type useMcpDirectory } from '@/api/mcp/useMcpDirectory';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { CopyButton } from './GuideActions';
import { ToolAccess, ToolDetails } from './ToolDetails';

const groups = {
  'All tools': LayoutGrid,
  Cards: GalleryVerticalEnd,
  Decks: Layers3,
  Collections: Library,
  'Sealed pools': Boxes,
  Canvas: PanelsTopLeft,
  Articles: BookOpenText,
  Account: UserRound,
};

function category(name: string): keyof typeof groups {
  if (name.includes('article')) return 'Articles';
  if (name.includes('canvas')) return 'Canvas';
  if (name.includes('pool')) return 'Sealed pools';
  if (
    name.includes('collection') ||
    name === 'get_card_ownership' ||
    name === 'get_deck_missing_cards'
  )
    return 'Collections';
  if (name.includes('deck')) return 'Decks';
  if (name.includes('mcp')) return 'Account';
  return 'Cards';
}

function ToolBrowser({ tools }: { tools: McpTool[] }) {
  const [group, setGroup] = useState('All tools');
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState('All');
  const [selected, setSelected] = useState<string>();
  const [detail, showDetail] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const needle = query.trim().toLowerCase();
  const matches = tools.filter(
    tool =>
      (group === 'All tools' || category(tool.name) === group) &&
      (mode === 'All' || (mode === 'Read') === tool.readOnly) &&
      [tool.name, tool.description, ...tool.scopes, ...tool.fields].some(value =>
        value.toLowerCase().includes(needle),
      ),
  );
  const current = matches.find(tool => tool.name === selected) ?? matches[0];

  function resetList() {
    list.current?.scrollTo(0, 0);
    setSelected(undefined);
    showDetail(false);
  }

  return (
    <div className="grid min-w-0 overflow-hidden rounded-[20px] border bg-card text-sm @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @min-[60rem]:grid-cols-[200px_minmax(0,1fr)_minmax(0,1.05fr)]">
      <div
        className={cn(
          'flex flex-col gap-1 border-b p-3 @2xl:col-span-2 @min-[60rem]:col-span-1 @min-[60rem]:border-r @min-[60rem]:border-b-0',
          detail && 'hidden @2xl:flex',
        )}
      >
        <h2 className="sr-only p-3! text-xs! tracking-wide! text-muted-foreground uppercase @min-[60rem]:not-sr-only">
          Categories
        </h2>
        <div
          className="flex flex-wrap gap-1 @min-[60rem]:flex-col"
          role="group"
          aria-label="Tool categories"
        >
          {Object.entries(groups).map(([name, Icon]) => (
            <button
              key={name}
              aria-pressed={group === name}
              className="mcp-choice flex items-center gap-2 rounded-lg px-2 py-2 text-xs text-muted-foreground aria-pressed:bg-(--mcp-sage) aria-pressed:font-semibold aria-pressed:text-(--mcp-accent) @min-[60rem]:gap-3 @min-[60rem]:p-3 @min-[60rem]:text-sm"
              onClick={() => {
                setGroup(name);
                resetList();
              }}
            >
              <Icon size={16} />
              {name}
              <small className="ml-auto hidden @min-[60rem]:block">
                {name === 'All tools'
                  ? tools.length
                  : tools.filter(t => category(t.name) === name).length}
              </small>
            </button>
          ))}
        </div>
        <a
          href={directoryPath}
          target="_blank"
          rel="noreferrer"
          className="mt-auto flex w-fit items-center gap-2 p-2 text-xs text-muted-foreground hover:text-foreground"
        >
          <FileJson size={15} />
          Tools JSON
          <ArrowUpRight size={14} />
        </a>
      </div>
      <div className={cn('flex min-w-0 flex-col @2xl:border-r', detail && 'hidden @2xl:flex')}>
        <div className="space-y-2 border-b p-4">
          <Input
            type="search"
            icon={Search}
            aria-label="Search tools"
            placeholder="Search by name, task or scope…"
            value={query}
            onChange={event => {
              setQuery(event.target.value);
              resetList();
            }}
          />
          <div className="flex items-center gap-1" role="group" aria-label="Filter by access">
            {['All', 'Read', 'Write'].map(value => (
              <Button
                key={value}
                variant="ghost"
                size="xs"
                className="text-xs aria-pressed:bg-muted"
                aria-pressed={mode === value}
                onClick={() => {
                  setMode(value);
                  resetList();
                }}
              >
                {value}
              </Button>
            ))}
            <span className="ml-auto text-xs text-muted-foreground" role="status">
              {matches.length} {matches.length === 1 ? 'tool' : 'tools'}
            </span>
          </div>
        </div>
        <div
          ref={list}
          className="max-h-[min(60dvh,600px)] min-h-40 divide-y overflow-y-auto @2xl:min-h-[420px]"
        >
          {matches.map(tool => (
            <button
              key={tool.name}
              ref={tool === current ? selectedButton : undefined}
              aria-pressed={tool === current}
              onClick={() => {
                setSelected(tool.name);
                showDetail(true);
                requestAnimationFrame(() => back.current?.focus());
              }}
              className="mcp-choice flex w-full items-center gap-2 border-l-[3px] border-l-transparent p-4 text-left outline-offset-[-3px]! aria-pressed:border-l-primary aria-pressed:bg-(--mcp-sage)"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <code className="font-semibold wrap-anywhere">{tool.name}</code>
                  <ToolAccess tool={tool} />
                </span>
                <span className="mt-1 block truncate text-[13px] text-muted-foreground">
                  {tool.description}
                </span>
              </span>
              <ChevronRight className="size-4 text-(--mcp-accent)" />
            </button>
          ))}
          {!matches.length && (
            <div className="p-6 text-center">
              <p className="mb-3">No matching tools.</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setGroup('All tools');
                  setQuery('');
                  setMode('All');
                  resetList();
                }}
              >
                Clear filters
              </Button>
            </div>
          )}
        </div>
      </div>
      {current && (
        <section
          className={cn('min-w-0 p-5 @3xl:p-7', !detail && 'hidden @2xl:block')}
          aria-label="Tool details"
        >
          <Button
            ref={back}
            size="sm"
            variant="outline"
            className="mb-4 @2xl:hidden"
            onClick={() => {
              showDetail(false);
              requestAnimationFrame(() => selectedButton.current?.focus());
            }}
          >
            <ArrowLeft />
            Back to tools
          </Button>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            {category(current.name)}
            <ToolAccess tool={current} />
          </div>
          <div className="my-4 flex items-center justify-between gap-2">
            <h2 className="min-w-0 text-xl! wrap-anywhere @4xl:text-2xl!">
              <code>{current.name}</code>
            </h2>
            <CopyButton
              text={current.name}
              label="Copy tool name"
              variant="secondary"
              size="iconMedium"
              iconOnly
              className="shrink-0"
            />
          </div>
          <ToolDetails tool={current} showExample />
        </section>
      )}
    </div>
  );
}

export function ToolDirectory({ directory }: { directory: ReturnType<typeof useMcpDirectory> }) {
  if (directory.isPending)
    return (
      <p className="mcp-panel" role="status">
        Loading tools…
      </p>
    );
  if (!directory.data?.length)
    return (
      <div className="mcp-panel flex flex-wrap items-center gap-3">
        <p role="status">
          {directory.isError ? 'The tool directory couldn’t be loaded.' : 'The directory is empty.'}
        </p>
        <Button
          variant="outline"
          disabled={directory.isFetching}
          onClick={() => directory.refetch()}
        >
          Try again
        </Button>
      </div>
    );
  return <ToolBrowser tools={directory.data} />;
}
