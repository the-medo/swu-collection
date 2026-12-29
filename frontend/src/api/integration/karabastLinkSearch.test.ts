import { expect, test } from 'bun:test';
import { karabastLinkSearch } from './karabastLinkSearch.ts';

test('Karabast approval accepts only the expected callback before creating a link', () => {
  const request = {
    response_type: 'code' as const,
    client_id: 'fixture',
    karabast_user_id: 'fixture-player',
    scope: 'decks email profile teams',
    redirect_uri: 'https://karabast.net/api/swubase',
  };
  const production = karabastLinkSearch(false);
  expect(production.parse(request)).toEqual(request);
  const local = { ...request, redirect_uri: 'http://localhost:3000/api/swubase' };
  expect(karabastLinkSearch(true).parse(local)).toEqual(local);
  expect(production.safeParse(local).success).toBe(false);
  for (const redirect_uri of [
    'http://karabast.net/api/swubase',
    'https://karabast.net.example.org/api/swubase',
    'https://karabast.net/other',
    'https://karabast.net/api/swubase?next=other',
    'javascript:void(0)',
  ])
    expect(production.safeParse({ ...request, redirect_uri }).success).toBe(false);
});
