import { Link } from '@tanstack/react-router';
import {
  ArrowUpRight,
  Check,
  Copy,
  Database,
  Download,
  FileJson,
  Github,
  Terminal,
} from 'lucide-react';
import { useState } from 'react';
import { useUser } from '@/hooks/useUser';
import { Helmet } from 'react-helmet-async';
import { useDevelopmentDump } from '@/api/developers/useDevelopmentDump';
import SignInWrapper from '@/components/app/auth/SignInWrapper';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { DISCORD_LINK, GITHUB_LINK } from '../../../../../shared/consts/constants';

const guide = `${GITHUB_LINK}/blob/main`;

function Command({ children }: { children: string }) {
  const [copied, setCopied] = useState(false);
  const { toast } = useToast();

  async function copy() {
    try {
      await navigator.clipboard.writeText(children);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: 'Select the command and copy it manually.', variant: 'destructive' });
    }
  }

  return (
    <div className="flex items-center gap-2 rounded-lg bg-slate-950 p-2 pl-4 text-slate-100">
      <span aria-hidden className="font-mono text-emerald-300">
        $
      </span>
      <code className="min-w-0 flex-1 text-[13px] [overflow-wrap:anywhere]">{children}</code>
      <Button
        variant="ghost"
        size="icon"
        className="shrink-0 hover:bg-slate-800 hover:text-white"
        aria-label={copied ? 'Copied' : `Copy ${children}`}
        onClick={copy}
      >
        {copied ? <Check className="text-emerald-300" /> : <Copy />}
      </Button>
    </div>
  );
}

function DatabaseLinks() {
  const { data, isPending, isError, refetch } = useDevelopmentDump();
  if (isPending) return <p role="status">Checking the latest export…</p>;
  if (isError)
    return (
      <div role="alert">
        Couldn’t load the latest export.{' '}
        <Button variant="link" className="p-0" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground">
        Exported{' '}
        <time dateTime={data.generatedAt}>{new Date(data.generatedAt).toLocaleDateString()}</time>
        {' · '}
        {(data.sizeBytes / 1_000_000).toFixed(1)} MB
      </p>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <a href={data.artifactUrl}>
            <Download /> Download dump
          </a>
        </Button>
        <Button asChild variant="outline">
          <a href={data.manifestUrl} target="_blank" rel="noopener noreferrer">
            <FileJson /> Manifest
          </a>
        </Button>
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">SHA-256 checksum</summary>
        <code className="mt-1 block break-all text-xs">{data.sha256}</code>
      </details>
      <Link
        to="/settings"
        search={{ page: 'development' }}
        className="inline-block underline underline-offset-4"
      >
        Manage data sharing
      </Link>
    </div>
  );
}

const resources = [
  ['Contribution guide', `${guide}/CONTRIBUTING.md`],
  ['Worktree reference', `${guide}/scripts/worktree-dev/README.md`],
  ['Open issues', `${GITHUB_LINK}/issues`],
  ['Community Discord', DISCORD_LINK],
];

export function DevelopersPage() {
  const user = useUser();
  return (
    <main className="@container mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 sm:py-12">
      <Helmet title="Developers | SWUBase" />
      <header className="mb-8 flex flex-wrap items-center justify-between gap-5">
        <div>
          <h1 className="m-0! border-0! p-0! text-4xl! font-semibold! tracking-tight">
            Developers
          </h1>
          <p className="mt-2 text-muted-foreground">
            Run SWUBase locally and contribute on GitHub.
          </p>
        </div>
        <Button variant="outline" asChild>
          <a href={GITHUB_LINK} target="_blank" rel="noopener noreferrer">
            <Github /> View repository <ArrowUpRight />
          </a>
        </Button>
      </header>
      <div className="grid items-start gap-8 @4xl:grid-cols-[1.4fr_1fr] @4xl:gap-12">
        <section className="min-w-0">
          <h2 className="m-0! flex items-center gap-2 border-0! p-0! text-xl! font-semibold!">
            <Terminal className="size-5" /> Local setup
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            On Linux or WSL, install Git, Bun, Node.js and Docker. Run these commands from a fresh
            checkout.
          </p>
          <ol className="mt-6 grid list-none gap-6 p-0!">
            {[
              [
                'Prepare a worktree',
                'Install dependencies and restore a verified PostgreSQL 16 database. Agents can run this step unattended.',
                'scripts/worktree-dev/bootstrap-worktree.sh',
              ],
              [
                'Start the app',
                'Create a development-only .env using .env.example first. The launcher prints the local URL and Google callback.',
                'scripts/worktree-dev/swubase-worktree-dev up',
              ],
              [
                'Stop the app',
                'Your database stays available for the next run.',
                'scripts/worktree-dev/swubase-worktree-dev down',
              ],
            ].map(([label, hint, command], index) => (
              <li key={command} className="flex min-w-0 gap-3">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted font-mono text-xs font-semibold">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-3">
                  <h3 className="m-0! p-0! text-base! font-semibold!">{label}</h3>
                  <p className="text-sm text-muted-foreground">{hint}</p>
                  <Command>{command}</Command>
                </div>
              </li>
            ))}
          </ol>
        </section>
        <aside className="min-w-0 space-y-6">
          <section className="space-y-4 rounded-2xl border bg-card p-5 text-sm text-card-foreground sm:p-6">
            <h2 className="m-0! flex items-center gap-2 border-0! p-0! text-xl! font-semibold!">
              <Database className="size-5 shrink-0" /> Development database
            </h2>
            <p>
              New worktrees download the latest sanitized snapshot automatically.
              {!user && ' Sign in to see the manual download links.'}
            </p>
            <p className="text-muted-foreground">
              The files are public. Anyone with a link can download them. Snapshots include email
              addresses and data from users who opted in. Sharing your own data is optional.
            </p>
            <SignInWrapper text="Sign in to see downloads">
              <DatabaseLinks />
            </SignInWrapper>
          </section>
          <nav aria-label="Developer resources" className="divide-y border-y">
            {resources.map(([label, url]) => (
              <a
                key={url}
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between py-3 text-sm font-medium hover:underline"
              >
                {label} <ArrowUpRight className="size-4 text-muted-foreground" />
              </a>
            ))}
          </nav>
        </aside>
      </div>
    </main>
  );
}
