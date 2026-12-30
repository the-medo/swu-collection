import { useLocation } from '@tanstack/react-router';
import { creatorResultsReturnToSchema, creatorReturnToSchema } from './creatorNavigationSearch.ts';

export function useCreatorReturnTo(target: 'profile' | 'publication') {
  const schema = target === 'profile' ? creatorResultsReturnToSchema : creatorReturnToSchema;
  return useLocation({ select: location => schema.parse(location.href) });
}
