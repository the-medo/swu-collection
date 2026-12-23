import { createContext, useContext, useEffect, useState } from 'react';

export const HoveredFolder = createContext<string | undefined>(undefined);

export function useFolder(id: string | undefined) {
  const [closed, setClosed] = useState(false);
  const hovered = useContext(HoveredFolder);
  useEffect(() => {
    if (!closed || !id || hovered !== id) return;
    const timer = setTimeout(() => setClosed(false), 550);
    return () => clearTimeout(timer);
  }, [closed, hovered, id]);
  return { closed, toggle: () => setClosed(value => !value) };
}
