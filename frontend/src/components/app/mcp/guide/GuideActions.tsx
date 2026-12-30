import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Code2,
  Copy,
  Download,
  FileText,
  KeyRound,
  Link2,
  LockKeyhole,
  ShieldCheck,
} from 'lucide-react';
import { Button, type ButtonProps } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { mcpGuide } from '../../../../../../shared/mcp/publicGuide.ts';

const { endpoint, guidePath, directoryPath, projectPath, firstQuestion } = mcpGuide;
const config = JSON.stringify(
  { mcpServers: { swubase: { type: 'http', url: endpoint } } },
  null,
  2,
);
const connectPrompt = `Help me connect to SWUBase at ${endpoint} using Streamable HTTP. Use the client’s OAuth sign-in and start with card access. Then search the official catalog. ${firstQuestion}`;

type CopyProps = Pick<ButtonProps, 'className' | 'variant' | 'size'> & {
  text: string;
  label: string;
  iconOnly?: boolean;
};

export function CopyButton({
  text,
  label,
  iconOnly,
  size = 'sm',
  variant = 'outline',
  className,
}: CopyProps) {
  const [copied, setCopied] = useState<string>();
  const [manual, setManual] = useState(false);
  const done = copied === text;
  useEffect(() => {
    if (!copied) return;
    const timeout = setTimeout(() => setCopied(undefined), 2000);
    return () => clearTimeout(timeout);
  }, [copied]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch {
      setManual(true);
    }
  }
  return (
    <>
      <Button
        type="button"
        onClick={copy}
        size={size}
        variant={variant}
        className={cn('rounded-lg text-[13px]', className)}
        title={label}
      >
        {done ? <Check /> : <Copy />}
        <span aria-live="polite" className={iconOnly ? 'sr-only' : undefined}>
          {done ? 'Copied' : label}
        </span>
      </Button>
      <Dialog open={manual} onOpenChange={setManual}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>
              Clipboard access is unavailable. Select and copy the text below.
            </DialogDescription>
          </DialogHeader>
          <textarea
            aria-label="Text to copy"
            className="w-full rounded-lg border bg-background p-3 font-mono text-sm"
            readOnly
            rows={5}
            value={text}
            onFocus={event => event.currentTarget.select()}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ServerUrl() {
  return (
    <div className="flex items-center justify-between gap-1 rounded-lg border bg-muted/50 py-0.5 pl-2.5 pr-1">
      <code className="select-all text-xs wrap-anywhere">{endpoint}</code>
      <CopyButton
        text={endpoint}
        label="Copy server URL"
        iconOnly
        size="iconMedium"
        variant="ghost"
        className="shrink-0 text-(--mcp-accent)"
      />
    </div>
  );
}

export function PermissionsButton() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" className="px-2 text-[13px] text-(--mcp-accent)">
          <ShieldCheck /> Permissions
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>What can my agent access?</DialogTitle>
          <DialogDescription>
            Sign in on SWUBase. Never paste passwords or access tokens into a chat.
          </DialogDescription>
        </DialogHeader>
        {[
          {
            icon: KeyRound,
            title: 'Start with cards',
            text: 'Every connection needs cards:read. Approve access to your decks or collections only when a task needs it.',
          },
          {
            icon: LockKeyhole,
            title: 'Decide when to allow edits',
            text: 'Deck history, deck edits and collection edits use separate permissions. Check the preview and destination before saving.',
          },
          {
            icon: FileText,
            title: 'Keep personal data private',
            text: 'Game statistics, team summaries and replays each need permission. A downloaded copy of your games can remain after you disconnect.',
          },
          {
            icon: ShieldCheck,
            title: 'Check your connection',
            text: 'Ask your agent to run get_my_mcp_access. If your AI app reports invalid_scope for a new permission, remove its old SWUBase registration and add the server again.',
          },
          {
            icon: LockKeyhole,
            title: 'Stop access',
            text: 'End the SWUBase session that granted access and disconnect in your AI app. For permanent revocation, contact SWUBase support.',
          },
        ].map(({ icon: Icon, title, text }) => (
          <div className="flex gap-3 text-sm" key={title}>
            <Icon className="mt-0.5 size-5 shrink-0 text-(--mcp-accent)" />
            <div>
              <b>{title}</b>
              <p className="mt-1 text-muted-foreground">{text}</p>
            </div>
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}

export function ConnectButton({ guide = false }: { guide?: boolean }) {
  const [json, setJson] = useState(false);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          size={guide ? 'default' : 'sm'}
          className="flex-1 rounded-[9px] px-3 text-[13px] font-semibold"
        >
          {guide ? (
            <>
              Setup guide <ArrowRight />
            </>
          ) : (
            <>
              <Link2 /> Connect
            </>
          )}
        </Button>
      </DialogTrigger>
      <DialogContent className="gap-5">
        <DialogHeader>
          <DialogTitle>Connect to SWUBase</DialogTitle>
          <DialogDescription>
            Use an AI app that supports remote MCP servers and OAuth. Add a server named SWUBase
            using Streamable HTTP.
          </DialogDescription>
        </DialogHeader>
        <Tabs
          value={json ? 'json' : 'url'}
          onValueChange={format => setJson(format === 'json')}
          className="min-w-0 space-y-3 rounded-xl border bg-muted/40 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-1">
            <TabsList aria-label="Server format" className="h-9">
              <TabsTrigger value="url" className="text-xs">
                Server URL
              </TabsTrigger>
              <TabsTrigger value="json" className="text-xs">
                JSON
              </TabsTrigger>
            </TabsList>
            <CopyButton
              text={json ? config : endpoint}
              label={json ? 'Copy JSON' : 'Copy URL'}
              variant="ghost"
              size="xs"
            />
          </div>
          <TabsContent value="url">
            <code className="select-all text-[13px] wrap-anywhere">{endpoint}</code>
          </TabsContent>
          <TabsContent value="json">
            <pre className="select-all text-[13px] whitespace-pre-wrap wrap-anywhere">{config}</pre>
            <p className="text-xs text-muted-foreground">
              Example configuration. The format depends on your client.
            </p>
          </TabsContent>
        </Tabs>
        <ol className="ml-4 list-decimal space-y-2 text-sm marker:text-(--mcp-accent)">
          <li>Add the server in your AI app’s MCP settings.</li>
          <li>
            Sign in on SWUBase and review the permissions. Card access is enough to get started.
          </li>
          <li>
            Try asking <strong>“{firstQuestion}”</strong>
          </li>
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          <CopyButton text={connectPrompt} label="Copy setup prompt" variant="default" />
          <PermissionsButton />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectDownload() {
  return (
    <Button asChild className="rounded-lg text-[13px]">
      <a href={projectPath} download="AGENTS.md">
        <Download />
        Get project rules
      </a>
    </Button>
  );
}

export function AgentButton({ compact = false }: { compact?: boolean }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          size="sm"
          variant={compact ? 'ghost' : 'outline'}
          className="flex-1 rounded-[9px] text-[13px]"
        >
          <FileText /> {compact ? 'Agent guide' : 'For agents'}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>For agents</DialogTitle>
          <DialogDescription>
            Give your assistant the guide link. It still needs an MCP client and your approval to
            connect.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {[
            {
              href: guidePath,
              icon: FileText,
              name: 'Agent guide',
              detail: 'Connection, permissions and first prompts',
            },
            {
              href: directoryPath,
              icon: Code2,
              name: 'Tool directory',
              detail: 'Public JSON snapshot of tools and inputs',
            },
            {
              href: projectPath,
              icon: Download,
              name: 'Project instructions',
              detail: 'Review these rules before adding AGENTS.md',
            },
            {
              href: mcpGuide.workspacePath,
              icon: Code2,
              name: 'Offline data guide',
              detail: 'Sync cards, results and your own statistics',
            },
          ].map(({ href, icon: Icon, name, detail }) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-3 rounded-xl border p-3 text-sm hover:bg-accent"
            >
              <Icon className="size-5 shrink-0 text-(--mcp-accent)" />
              <span className="flex-1">
                <b>{name}</b>
                <small className="mt-1 block text-muted-foreground">{detail}</small>
              </span>
              <ArrowUpRight size={16} />
            </a>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <CopyButton
            text={new URL(guidePath, window.location.origin).href}
            label="Copy guide link"
            variant="default"
          />
          <CopyButton text={endpoint} label="Copy server URL" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
