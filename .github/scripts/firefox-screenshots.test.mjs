import assert from 'node:assert/strict';
import test from 'node:test';
import { addScreenshots } from './firefox-screenshots.mjs';
import { guid, mozillaApi } from './firefox-store.mjs';

const base = 'https://addons.mozilla.org/api/v5/addons/addon/companion@swubase.com/';
const env = { AMO_JWT_ISSUER: 'test', AMO_JWT_SECRET: 'mock'.repeat(10) };

test('wait for thumbnails, recover missing captions on known IDs and avoid duplicate writes', async () => {
  const previews = [];
  const files = [];
  let reads = 0;
  let edits = 0;
  const amo = mozillaApi(env, async (url, { method, headers, body }) => {
    assert.match(headers.Authorization, /^JWT /);
    if (method === 'GET') {
      assert.equal(url, base);
      reads++;
      if (reads === 3) for (const p of previews) p.thumbnail_size = [533, 333];
      return Response.json({ guid, previews });
    }
    if (method === 'POST') {
      assert.equal(url, base + 'previews/');
      assert.equal(body.get('position'), String(previews.length));
      const image = body.get('image');
      assert.equal(image.type, 'image/png');
      const bytes = Buffer.from(await image.arrayBuffer());
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1280, 800]);
      const id = 507739 + files.length;
      files.push(image.name);
      previews.push({ id, image_size: [1280, 800] });
      return Response.json({ id }, { status: 201 });
    }
    assert.equal(method, 'PATCH');
    const current = previews[edits++];
    assert.equal(url, base + 'previews/' + current.id + '/');
    assert.ok(current.thumbnail_size);
    assert.equal(current.caption, undefined);
    current.caption = JSON.parse(body).caption;
    assert.ok(current.caption['en-US'].length > 0 && current.caption['en-US'].length <= 280);
    if (edits === 2) throw Error('Interrupted after second caption');
    return Response.json(current);
  });
  await assert.rejects(addScreenshots(amo, []), /Interrupted/);
  await addScreenshots(amo);
  previews[0].caption = previews[0].caption['en-US'];
  await addScreenshots(amo);
  assert.equal(edits, 4);
  assert.deepEqual(files, ['01-companion.png', '02-karabast.png', '03-decks.png', '04-replay.png']);
});

test('reject another add-on, a missing or unfamiliar gallery and manual caption changes', async () => {
  const known = [507739, 507740, 507741, 507742].map(id => ({ id, caption: null }));
  for (const listing of [
    { guid: 'another-id', previews: known },
    { guid, previews: [] },
    { guid, previews: known.slice(0, 3) },
    { guid, previews: [...known, { id: 5 }] },
    { guid, previews: [...known].reverse() },
    {
      guid,
      previews: [...known.slice(0, 3), { id: 507742, caption: { 'en-US': 'Manual upload' } }],
    },
  ]) {
    await assert.rejects(
      addScreenshots(async method => {
        assert.equal(method, 'GET');
        return listing;
      }),
      /Could not verify|Unexpected screenshots/,
    );
  }
});

test('leave the whole gallery alone when a caption changes while resizing', async () => {
  const previews = [507739, 507740, 507741, 507742].map(id => ({
    id,
    caption: null,
    image_size: [1280, 800],
    thumbnail_size: [533, 333],
  }));
  let reads = 0;
  await assert.rejects(
    addScreenshots(async method => {
      assert.equal(method, 'GET');
      if (++reads === 2) previews[3].caption = { 'en-US': 'Manual change' };
      return { guid, previews };
    }),
    /Unexpected caption/,
  );
});
