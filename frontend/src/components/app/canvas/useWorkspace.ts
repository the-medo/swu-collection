import { useState } from 'react';
import { z } from 'zod';

const schema = z.object({
  snapping: z.boolean().catch(true),
  controls: z.enum(['strip', 'side', 'split']).catch('split'),
  content: z.enum(['toolbar', 'menu', 'search']).catch('search'),
  objects: z.enum(['layers', 'type', 'grid', 'list']).catch('layers'),
});
export type Workspace = z.infer<typeof schema>;
const storageKey = 'swubase:canvas:workspace:v1';
function read(): Workspace {
  try {
    return schema.parse(JSON.parse(localStorage.getItem(storageKey) ?? '{}'));
  } catch {
    return schema.parse({});
  }
}

// Only layout choices belong to this browser. The document is unchanged.
export function useWorkspace() {
  const [workspace, setWorkspace] = useState(read);
  function configure(change: Partial<Workspace> | 'reset') {
    const next = change === 'reset' ? schema.parse({}) : { ...workspace, ...change };
    setWorkspace(next);
    try {
      if (change === 'reset') localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Canvas also works when storage is disabled.
    }
  }
  return { workspace, configure };
}
