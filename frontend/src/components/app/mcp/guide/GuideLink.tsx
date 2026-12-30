import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { guideSearch, type Example, type Section } from './search';

type Props = {
  section: Section;
  example?: Example;
  current?: boolean;
  className?: string;
  children: ReactNode;
};

export function GuideLink({ section, example, current, className, children }: Props) {
  return (
    <Link
      from="/mcp"
      to="/mcp"
      activeOptions={{ exact: true }}
      search={previous => ({ ...previous, ...guideSearch(section, example) })}
      resetScroll={false}
      aria-current={current ? 'page' : undefined}
      className={className}
    >
      {children}
    </Link>
  );
}
