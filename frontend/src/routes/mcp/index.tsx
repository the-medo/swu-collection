import { createFileRoute, lazyRouteComponent } from '@tanstack/react-router';
import { mcpGuideSearch } from '@/components/app/mcp/guide/search';

export const Route = createFileRoute('/mcp/')({
  validateSearch: mcpGuideSearch,
  component: lazyRouteComponent(() => import('@/components/app/mcp/guide/McpPage')),
});
