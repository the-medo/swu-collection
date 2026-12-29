import { Check, ExternalLink } from 'lucide-react';
import {
  useDisconnectKarabast,
  useKarabastConnection,
} from '@/api/integration/useKarabastConnection.ts';
import { ConfirmAppAction } from '@/components/app/integration-apps/ConfirmAppAction.tsx';
import { Button } from '@/components/ui/button.tsx';

export default function KarabastIntegration() {
  const connection = useKarabastConnection();
  const disconnect = useDisconnectKarabast();
  const status = connection.data;
  return (
    <section className="space-y-3 border-t pt-4" aria-labelledby="karabast-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="karabast-heading" className="text-xl! font-semibold">
          Karabast
        </h3>
        {status?.connected && (
          <span className="flex items-center gap-1 text-sm text-muted-foreground">
            <Check className="size-4" /> Connected
          </span>
        )}
      </div>
      {connection.isPending ? (
        <p role="status">Checking your Karabast connection…</p>
      ) : connection.isError ? (
        <div role="alert">
          <p>{connection.error.message}</p>
          <Button variant="outline" onClick={() => void connection.refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {status?.connected
              ? 'Karabast can send game results to your SWUBase statistics.'
              : status?.needsReconnect
                ? 'Your connection is no longer active. Reconnect in Karabast Preferences to resume importing games.'
                : 'Link SWUBase in Karabast Preferences to import game results automatically.'}
          </p>
          <div className="flex flex-wrap gap-2">
            {!status?.connected && (
              <Button variant="outline" asChild>
                <a
                  href="https://karabast.net/Preferences"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {status?.needsReconnect ? 'Reconnect Karabast' : 'Open Karabast Preferences'}
                  <ExternalLink className="size-4" />
                </a>
              </Button>
            )}
            {(status?.connected || status?.needsReconnect) && (
              <ConfirmAppAction
                label="Disconnect Karabast"
                disabled={disconnect.isPending}
                description="This stops imports from your linked Karabast account. Past results stay in your statistics. Companion recording is managed separately."
                onConfirm={() => disconnect.mutate()}
              />
            )}
          </div>
          {disconnect.isError && (
            <p role="alert" className="text-destructive">
              {disconnect.error.message}
            </p>
          )}
        </>
      )}
    </section>
  );
}
