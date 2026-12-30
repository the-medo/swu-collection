import { ArrowUpRight, Braces, Lightbulb, LockKeyhole } from 'lucide-react';
import type { McpTool } from '@/api/mcp/useMcpDirectory';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { CopyButton } from './GuideActions';
import { conversations } from './prompts';

export function ToolAccess({ tool }: { tool: McpTool }) {
  return (
    <span
      className={cn(
        'inline-block rounded-md px-1.5 py-0.5 text-[11px] font-semibold',
        tool.readOnly
          ? 'bg-(--mcp-sage) text-(--mcp-accent)'
          : 'bg-(--mcp-gold-bg) text-(--mcp-gold)',
      )}
    >
      {tool.readOnly ? 'Read' : 'Write'}
    </span>
  );
}

export function ToolDetails({ tool, showExample }: { tool: McpTool; showExample?: boolean }) {
  const example = showExample && conversations.find(c => c.tools.includes(tool.name));
  return (
    <div className="min-w-0 space-y-5 divide-y text-sm wrap-anywhere [&>div]:pb-5">
      <p className="pb-5 text-muted-foreground">{tool.description}</p>
      <div>
        <h3 className="flex items-center gap-2 text-sm!">
          <LockKeyhole size={15} />
          Permissions
        </h3>
        <div className="mt-3 flex flex-wrap gap-1">
          {tool.scopes.map(scope => (
            <code key={scope} className="rounded bg-(--mcp-sage) p-1.5 text-xs text-(--mcp-accent)">
              {scope}
            </code>
          ))}
        </div>
        {tool.conditional && (
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {tool.conditions.map(text => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3 className="flex items-center gap-2 text-sm!">
          <Braces size={15} />
          Input fields
        </h3>
        <div className="mt-3 flex flex-wrap gap-1">
          {tool.fields.length
            ? tool.fields.map(field => (
                <code key={field} className="rounded bg-muted/60 p-1.5 text-xs">
                  {field}
                </code>
              ))
            : 'No input fields.'}
        </div>
      </div>
      {tool.example && (
        <div>
          <h3 className="mb-2 text-sm!">Example input</h3>
          <pre className="rounded-lg bg-muted/50 p-3 text-xs whitespace-pre-wrap break-words">
            {JSON.stringify(tool.example, null, 2)}
          </pre>
        </div>
      )}
      {example && (
        <section>
          <h3 className="flex items-center gap-2 text-sm!">
            <Lightbulb size={15} />
            Example prompt
          </h3>
          <p className="my-3 text-muted-foreground">{example.prompt}</p>
          <CopyButton text={example.prompt} label="Copy prompt" />
        </section>
      )}
    </div>
  );
}

export function ToolButton({ tool }: { tool: McpTool }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          size="xs"
          variant="secondary"
          className="h-auto max-w-full gap-1 rounded-lg bg-muted/50 py-1.5 text-[11px] whitespace-normal"
        >
          <code className="wrap-anywhere">{tool.name}</code>
          <ArrowUpRight />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            <code>{tool.name}</code>
          </DialogTitle>
          <DialogDescription>{tool.readOnly ? 'Read-only tool' : 'Write tool'}</DialogDescription>
        </DialogHeader>
        <ToolDetails tool={tool} />
      </DialogContent>
    </Dialog>
  );
}
