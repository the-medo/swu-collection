import { useState } from 'react';
import { ImagePlus, RotateCcw } from 'lucide-react';
import { useUploadUserFile } from '@/api/user-files/useUploadUserFile';
import { UploadedImagePicker } from '@/components/app/global/UploadedImagePicker';
import SignIn from '@/components/app/auth/SignIn';
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from '@/components/ui/dialog';
import { useUser } from '@/hooks/useUser';
import { DECK_IMAGE_FALLBACK } from '@/lib/deckImageStyle';
import { Action } from './Action';
import type { Editor } from './useEditor';

export function BackgroundOptions({ e }: { e: Editor }) {
  const [open, setOpen] = useState(false);
  const user = useUser();
  const upload = useUploadUserFile();
  const { color, imageId } = e.page.background;
  return (
    <div className="flex items-center gap-2 text-xs">
      <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2 hover:bg-muted">
        <input
          type="color"
          aria-label="Background color"
          className="size-5 cursor-pointer bg-transparent"
          value={color ?? DECK_IMAGE_FALLBACK}
          onBlur={e.editor.endMerge}
          onChange={ev =>
            e.setBackground(
              { color: ev.target.value, grain: false, aspects: [] },
              false,
              undefined,
              'color-' + e.page.id,
            )
          }
        />
        Color
      </label>
      <Dialog
        open={open}
        onOpenChange={next => {
          if (!upload.isPending) setOpen(next);
        }}
      >
        <DialogTrigger asChild>
          <button
            type="button"
            className="flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border px-1 hover:bg-muted"
          >
            <ImagePlus className="size-4" />
            {imageId ? 'Replace image' : 'Choose image'}
          </button>
        </DialogTrigger>
        <DialogContent className="@container max-h-[90dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Background image</DialogTitle>
            <DialogDescription>
              {user
                ? 'Reusing an image across slides or canvases uses no extra storage.'
                : 'Sign in to choose a background from your uploads or add an image.'}
            </DialogDescription>
          </DialogHeader>
          {user ? (
            <UploadedImagePicker
              userId={user.id}
              upload={upload}
              purpose="background"
              selectedId={imageId}
              disabled={false}
              onSelect={file => {
                e.setBackground({ imageId: file.id, grain: false, aspects: [] }, false, file.url);
                setOpen(false);
              }}
            />
          ) : (
            <SignIn forceTextButton />
          )}
        </DialogContent>
      </Dialog>
      <Action
        label="Reset background"
        onClick={() => e.setBackground({ grain: true, aspects: [] })}
      >
        <RotateCcw />
      </Action>
    </div>
  );
}
