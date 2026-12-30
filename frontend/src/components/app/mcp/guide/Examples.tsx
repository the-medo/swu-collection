import { ChevronRight, FolderOpen, Link2, MessageSquareText, UserRound } from 'lucide-react';
import type { McpTool } from '@/api/mcp/useMcpDirectory';
import { Button } from '@/components/ui/button';
import emblem from '@/assets/logo-dark-theme.svg';
import { ConnectButton, CopyButton, PermissionsButton, ServerUrl } from './GuideActions';
import { ExampleAnswer } from './ExampleAnswer';
import { GuideLink } from './GuideLink';
import { FolderArt } from './Project';
import { ToolButton } from './ToolDetails';
import { conversations } from './prompts';
import type { Example } from './search';

export function Examples({ active, tools }: { active: Example; tools?: McpTool[] }) {
  const example = conversations.find(item => item.id === active) ?? conversations[0];
  const planned = example.id === 'replay';
  return (
    <div className="grid gap-3.5 @5xl:grid-cols-[minmax(0,1fr)_288px]">
      <section className="mcp-panel mcp-tinted p-4! @2xl:p-5!">
        <h2 className="flex flex-wrap items-center gap-2 text-xl!">
          <MessageSquareText className="size-5 text-(--mcp-accent)" />
          Ask your agent
          <small className="text-xs font-normal tracking-normal text-muted-foreground">
            Interactive examples
          </small>
        </h2>
        <div className="mt-4 grid items-start gap-3 @2xl:grid-cols-[minmax(175px,26%)_minmax(0,1fr)]">
          <div>
            <nav
              className="grid grid-cols-2 gap-1 @md:grid-cols-3 @2xl:grid-cols-1"
              aria-label="Example conversations"
            >
              {conversations.map(({ id, icon: Icon, label, detail }) => (
                <GuideLink
                  key={id}
                  section="examples"
                  example={id}
                  current={active === id}
                  className="mcp-choice flex items-center gap-2 rounded-xl border border-transparent px-2 py-2.5 @2xl:py-3"
                >
                  <Icon className="hidden size-4 shrink-0 @xs:block @2xl:box-content @2xl:rounded-lg @2xl:border @2xl:bg-card @2xl:p-2" />
                  <span className="flex-1 text-[13px] font-semibold">
                    {label}
                    <small className="mt-0.5 block text-[11px] font-normal">
                      {id === 'replay' ? 'Planned' : detail}
                    </small>
                  </span>
                  <ChevronRight className="hidden size-3.5 @3xl:block" />
                </GuideLink>
              ))}
            </nav>
            <p className="mt-3 border-t px-2 pt-3 text-xs text-muted-foreground">
              Sample answers only. No account data or live calls.
            </p>
          </div>
          <div className="@container min-w-0 overflow-hidden rounded-2xl border bg-card text-sm">
            <div className="flex flex-wrap items-center justify-between gap-1 border-b bg-muted/15 px-3 py-2">
              <span className="flex items-center gap-2 text-xs font-medium">
                <span className="size-2 rounded-full bg-(--mcp-accent) ring-4 ring-(--mcp-sage)" />
                {planned ? 'Planned example' : 'Sample conversation'}
              </span>
              {!planned && (
                <CopyButton
                  text={example.prompt}
                  label="Copy prompt"
                  variant="secondary"
                  className="bg-(--mcp-sage) text-(--mcp-accent)"
                  size="xs"
                />
              )}
            </div>
            <div className="space-y-4 p-3 @md:p-4">
              <div className="ml-auto flex max-w-[94%] items-start gap-2">
                <p className="flex-1 rounded-2xl rounded-tr-sm border border-(--mcp-edge) bg-(--mcp-sage) p-3">
                  {example.prompt}
                </p>
                <UserRound className="hidden size-4 shrink-0 text-(--mcp-accent) @xs:box-content @xs:block @xs:rounded-full @xs:bg-(--mcp-sage) @xs:p-2" />
              </div>
              <div className="flex items-start gap-3">
                <span className="hidden shrink-0 rounded-lg bg-[#17352e] p-1.5 @xs:block">
                  <img alt="" className="size-5 brightness-0 invert" src={emblem} />
                </span>
                <div className="min-w-0 flex-1 space-y-3">
                  {planned ? (
                    <p className="text-xs font-semibold text-(--mcp-gold)">
                      Replay analysis isn’t available yet.
                    </p>
                  ) : (
                    <div
                      className="flex flex-wrap gap-1.5"
                      aria-label="Tools for this example"
                      role="group"
                    >
                      {example.tools.map(name => {
                        const tool = tools?.find(item => item.name === name);
                        return tool ? (
                          <ToolButton key={name} tool={tool} />
                        ) : (
                          <code key={name} className="text-xs wrap-anywhere">
                            {name}
                          </code>
                        );
                      })}
                    </div>
                  )}
                  <ExampleAnswer key={example.id} example={example.id} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <aside className="grid gap-3.5 @2xl:grid-cols-2 @5xl:grid-cols-1 @5xl:grid-rows-[1fr_auto]">
        <section className="mcp-panel flex flex-col gap-4 p-4!">
          <h2 className="flex items-center gap-2 text-lg!">
            <FolderOpen className="size-5 text-(--mcp-accent)" />
            Your SWU project
          </h2>
          <div className="m-auto w-2/3 max-w-[200px] @5xl:w-4/5">
            <FolderArt />
          </div>
          <p className="text-sm text-muted-foreground">
            Keep cards, results and notes in a dedicated folder your agent can reuse.
          </p>
          <Button asChild variant="outline" className="mt-auto rounded-lg text-[13px]">
            <GuideLink section="project">
              Explore the project
              <ChevronRight />
            </GuideLink>
          </Button>
        </section>
        <section className="mcp-panel space-y-4 p-4!">
          <h2 className="flex items-center gap-2 text-lg!">
            <Link2 className="size-5 text-(--mcp-accent)" />
            Connect an agent
          </h2>
          <ServerUrl />
          <div className="flex flex-wrap items-center">
            <ConnectButton guide />
            <PermissionsButton />
          </div>
        </section>
      </aside>
    </div>
  );
}
