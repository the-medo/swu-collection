import { createFileRoute } from '@tanstack/react-router';
import { CanvasEditorPage } from '@/components/app/canvas/CanvasEditorPage';

export const Route = createFileRoute('/_authenticated/canvas/$canvasId')({
  component: EditorRoute,
});
function EditorRoute() {
  const { canvasId } = Route.useParams();
  return <CanvasEditorPage id={canvasId} />;
}
