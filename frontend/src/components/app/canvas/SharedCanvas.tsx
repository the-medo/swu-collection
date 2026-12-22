import { Player } from './Slideshow';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useEffect, useState, useRef } from 'react';
import { Helmet } from 'react-helmet-async';
import { readSharedImage } from '@/api/canvases/sharing';
import { ViewSurface } from './ViewSurface';

function PublicSlide({
  token,
  position,
  refresh,
  revision,
}: {
  token: string;
  position: number;
  refresh: () => void;
  revision?: number;
}) {
  const [url, setURL] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let src: string | undefined;
    const controller = new AbortController();
    void readSharedImage(token, controller.signal, undefined, position)
      .then(data => {
        if (controller.signal.aborted) return;
        if (revision !== undefined && (!data || data.revision !== revision)) {
          refresh();
          return;
        }
        if (!data?.file) {
          setError(true);
          return;
        }
        src = URL.createObjectURL(data.file);
        setURL(src);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => {
      controller.abort();
      if (src) URL.revokeObjectURL(src);
    };
  }, [position, token, revision, refresh]);
  return url ? (
    <img className="size-full" draggable={false} src={url} alt={'Slide ' + (position + 1)} />
  ) : (
    <div role="status">{error ? 'Slide unavailable.' : 'Loading slide…'}</div>
  );
}

export function SharedCanvas({ token }: { token: string }) {
  const [image, setImage] = useState<{
    url: string;
    ratio: number;
    count: number;
    revision?: number;
  }>();
  const refresh = useRef(() => {});
  const [play, setPlay] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let url: string | undefined;
    let revision: number | undefined;
    let timer: number | undefined;
    let loading = false;
    let checkAgain = true;
    const controller = new AbortController();
    const { signal } = controller;
    function schedule() {
      if (!document.hidden) timer = window.setTimeout(() => void open(), 5000);
    }
    function visibility() {
      window.clearTimeout(timer);
      if (!document.hidden && !loading && checkAgain) void open();
    }
    async function open() {
      loading = true;
      try {
        const data = await readSharedImage(token, signal, revision);
        if (signal.aborted) return;
        if (!data) {
          checkAgain = false;
          setImage(undefined);
          setError('This link is invalid or has been removed.');
          if (url) URL.revokeObjectURL(url);
          return;
        }
        if (data.file) {
          const next = URL.createObjectURL(data.file);
          const img = new Image();
          img.src = next;
          try {
            await img.decode();
          } catch (err) {
            URL.revokeObjectURL(next);
            throw err;
          }
          if (signal.aborted) {
            URL.revokeObjectURL(next);
            return;
          }
          if (url) URL.revokeObjectURL(url);
          url = next;
          setImage({
            url,
            count: data.count,
            revision: data.revision,
            ratio: img.naturalWidth / img.naturalHeight,
          });
        }
        revision = data.revision;
        checkAgain = revision !== undefined;
        if (checkAgain) schedule();
      } catch (err) {
        if (!signal.aborted) {
          setError(err instanceof Error ? err.message : 'Could not open this canvas.');
          schedule();
        }
      } finally {
        loading = false;
      }
    }
    refresh.current = visibility;
    document.addEventListener('visibilitychange', visibility);
    void open();
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', visibility);
      window.clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [token]);
  return (
    <div className="amp-block flex h-dvh w-full flex-col items-stretch justify-center bg-[#101112] text-center text-white">
      <Helmet>
        <title>Shared canvas · SWUBase</title>
        <meta name="robots" content="noindex,nofollow" />
        <meta name="referrer" content="no-referrer" />
      </Helmet>
      {image ? (
        <>
          {!!image.count && (
            <Dialog open={play} onOpenChange={setPlay}>
              <Button className="mx-auto my-2" onClick={() => setPlay(true)}>
                Play slideshow
              </Button>
              {play && (
                <Player
                  count={image.count}
                  render={position =>
                    position === 0 ? (
                      <img src={image.url} className="size-full" alt="Slide 1" />
                    ) : (
                      <PublicSlide
                        key={position + '-' + image.revision}
                        token={token}
                        position={position}
                        refresh={refresh.current}
                        revision={image.revision}
                      />
                    )
                  }
                />
              )}
            </Dialog>
          )}
          <ViewSurface ratio={image.ratio}>
            <img
              draggable={false}
              src={image.url}
              className="block size-full"
              alt="Shared canvas"
            />
          </ViewSurface>
        </>
      ) : error ? (
        <div role="alert">{error}</div>
      ) : (
        <div role="status">Opening canvas…</div>
      )}
    </div>
  );
}
