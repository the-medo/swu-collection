import { test, expect } from 'bun:test';
import { parseHTML } from 'linkedom';
import { decklistIdentity, detailsIdentity, meleeAccountGuid, readEntrant } from './identity.ts';

const guid = '12345678-4321-4321-8123-a123456789ab';
const url = 'https://cdn.melee.gg/userphotos/userprofiles/' + guid + '.jpg?v=42';
const author =
  '<a href="/Profile/Index/New_Name"><img class="decklist-profile-image" alt="new_name" src="' +
  url +
  '"></a>';

test('account IDs come only from the scoped Melee image URL', () => {
  expect(meleeAccountGuid(url.toUpperCase())).toBe(guid);
  for (const src of [
    null,
    {},
    'default.jpg',
    url.replace(guid, '00000000-0000-0000-0000-000000000000'),
    url.replace('cdn.melee.gg', 'cdn.melee.gg.example'),
    url.replace('.jpg', '/file.jpg'),
    url + '#extra',
  ])
    expect(meleeAccountGuid(src)).toBeUndefined();
  expect(detailsIdentity({ username: 'New_Name', profileImageSource: url })).toEqual({
    source: 'details',
    guid,
    username: 'New_Name',
  });
  expect(detailsIdentity({ username: '../invalid', profileImageSource: url })).toBeUndefined();
  expect(readEntrant({ ID: 123, DisplayName: 'Player', Username: 'Handle' })).toEqual({
    entrantId: 123,
    label: 'Player',
    username: 'Handle',
  });
  expect(readEntrant({ ID: -1, DisplayName: 'Handle' }).entrantId).toBeNull();
});

test('deck identity requires one author in the expected tournament, ignoring other avatars', () => {
  const read = (html: string) => decklistIdentity(parseHTML(html).document, '123');
  expect(read('<img class="login-partial-profile-image" src="' + url + '">' + author)).toEqual({
    source: 'decklist',
    guid,
    username: 'New_Name',
  });
  for (const html of [
    author + author,
    author.replace('new_name', 'Somebody'),
    author.replace('/Profile', 'https://bad.example/Profile'),
    author.replace('decklist-profile-image', 'avatar'),
    '<input id="tournament-id-field" value="999">' + author,
  ])
    expect(read(html)).toBeUndefined();
});
