import { createFileRoute } from '@tanstack/react-router';
import { CanvasGallery } from '@/components/app/canvas/CanvasGallery';
export const Route = createFileRoute('/_authenticated/canvas/')({ component: CanvasGallery });
