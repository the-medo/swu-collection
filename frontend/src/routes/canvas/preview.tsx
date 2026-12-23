import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { EditorWorkspace } from '@/components/app/canvas/CanvasEditorPage';
import { openingHand } from '@/components/app/canvas/example';

export const Route = createFileRoute('/canvas/preview')({
  component: CanvasPreview,
});

function CanvasPreview() {
  const [example] = useState(openingHand);
  return <EditorWorkspace record={{ ...example, id: null, revision: 0 }} />;
}
