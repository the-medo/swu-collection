import { Plus } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useIsMutating } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { SidebarMenuAction, useSidebar } from '@/components/ui/sidebar';
import { useCanvasActions } from '@/api/canvases';
import { toast } from '@/hooks/use-toast';
export function NewCanvasButton({ sidebar = false }: { sidebar?: boolean }) {
  const { create } = useCanvasActions();
  const busy = useIsMutating({ mutationKey: ['create-canvas'] }) > 0;
  const navigate = useNavigate();
  const { setOpenMobile } = useSidebar();
  const onClick = () =>
    create.mutate(undefined, {
      onSuccess: ({ id }) => {
        setOpenMobile(false);
        void navigate({ to: '/canvas/$canvasId', params: { canvasId: id } });
      },
      onError: error =>
        toast({
          title: 'Could not create canvas',
          description: error.message,
          variant: 'destructive',
        }),
    });
  return sidebar ? (
    <SidebarMenuAction aria-label="New canvas" title="New canvas" disabled={busy} onClick={onClick}>
      <Plus />
    </SidebarMenuAction>
  ) : (
    <Button className="rounded-xl" disabled={busy} onClick={onClick}>
      <Plus /> {busy ? 'Creating…' : 'New canvas'}
    </Button>
  );
}
