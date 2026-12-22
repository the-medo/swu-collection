import { createFileRoute, useLocation } from '@tanstack/react-router';
import { SharedCanvas } from '@/components/app/canvas/SharedCanvas';

export const Route = createFileRoute('/canvas/view')({
  component: SharedCanvasPage,
});

function SharedCanvasPage() {
  const token = useLocation({ select: location => location.hash });
  return <SharedCanvas key={token} token={token} />;
}
