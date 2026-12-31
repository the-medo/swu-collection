import assert from 'node:assert/strict';
import test from 'node:test';
import { listing, publish } from './firefox-store.mjs';

const guid = 'companion@swubase.com';
const manifest = {
  browser_specific_settings: { gecko: { id: guid } },
  version: '0.16.0',
  name: 'SWUBASE Companion',
  description: 'Decks on Karabast',
};
const email = 'tester@example.invalid';
const password = 'private-test-value';
const env = {
  AMO_JWT_ISSUER: 'test',
  AMO_JWT_SECRET: 'mock'.repeat(10),
  AMO_REVIEWER_EMAIL: email,
  AMO_REVIEWER_PASSWORD: password,
};
const uuid = '11111111-2222-4333-8444-555555555555';
const base = '/api/v5/addons/';
const addon = 'addon/' + guid + '/';

function fixture({ first = true, role = 'user', valid = true, reject = false } = {}) {
  const calls = [];
  const input = {
    env,
    manifest,
    policy: 'Public privacy policy',
    metadata: first ? listing(manifest, 'Description', 'License') : undefined,
    addon: new File(['build'], 'addon.zip'),
    source: new File(['sources'], 'source.zip'),
    async request(address, { method, headers, body, redirect }) {
      const url = new URL(address);
      assert.equal(redirect, 'error');
      if (url.origin === 'https://swubase.com') {
        assert.equal(headers.Authorization, undefined);
        if (url.pathname === '/api/auth/sign-in/email') {
          assert.deepEqual(JSON.parse(body), { email, password, rememberMe: false });
          calls.push('login');
          return Response.json(
            { user: { role, emailVerified: true, email } },
            { headers: { 'set-cookie': 'sid=test; Secure' } },
          );
        }
        assert.equal(url.pathname, '/api/auth/sign-out');
        assert.equal(headers.Cookie, 'sid=test');
        calls.push('logout');
        return Response.json({});
      }
      assert.equal(url.origin, 'https://addons.mozilla.org');
      assert.match(headers.Authorization, /^JWT /);
      assert.equal(headers.Cookie, undefined);
      assert.ok(url.pathname.startsWith(base));
      const path = url.pathname.slice(base.length);
      calls.push(method + ' ' + path);
      if (path === addon) return Response.json({ id: 851, guid });
      if (path === 'upload/') {
        assert.equal(body.get('channel'), 'listed');
        assert.equal(await body.get('upload').text(), 'build');
        return Response.json({ uuid });
      }
      if (path === 'upload/' + uuid + '/') {
        assert.equal(url.searchParams.get('full_check'), 'true');
        assert.equal(url.searchParams.get('addon'), first ? null : '851');
        return Response.json({
          processed: true,
          valid,
          validation: {
            messages: [
              { type: 'error', id: ['submission', 'duplicate_addon_id'], message: password },
            ],
          },
          version: manifest.version,
          channel: 'listed',
        });
      }
      if (method === 'POST') {
        assert.equal(path, first ? 'addon/' : addon + 'versions/');
        const payload = JSON.parse(body);
        const version = first ? payload.version : payload;
        assert.equal(version.upload, uuid);
        assert.deepEqual(version.compatibility, ['firefox']);
        assert.ok(
          version.approval_notes.includes(email) && version.approval_notes.includes(password),
        );
        delete version.approval_notes;
        assert.ok(
          !JSON.stringify(payload).includes(email) && !JSON.stringify(payload).includes(password),
        );
        if (first) {
          assert.deepEqual(payload.categories, { firefox: ['games-entertainment'] });
          assert.ok(version.custom_license.name['en-US'].includes('or later'));
        } else {
          assert.deepEqual(Object.keys(payload).sort(), ['compatibility', 'upload']);
        }
        if (reject)
          return Response.json({ version: { approval_notes: [password] } }, { status: 400 });
        return Response.json(first ? { version: { id: 123 } } : { id: 123 });
      }
      if (path.endsWith('eula_policy/')) {
        assert.deepEqual(JSON.parse(body), { privacy_policy: { 'en-US': input.policy } });
      } else {
        assert.equal(await body.get('source').text(), 'sources');
      }
      return Response.json({});
    },
  };
  return { input, calls };
}

for (const first of [true, false]) {
  test(
    first ? 'create a public desktop listing' : 'update without replacing the public listing',
    async () => {
      const { input, calls } = fixture({ first });
      await publish(input);
      assert.deepEqual(calls, [
        'login',
        'logout',
        ...(first ? [] : ['GET ' + addon]),
        'POST upload/',
        'GET upload/' + uuid + '/',
        'POST ' + (first ? 'addon/' : addon + 'versions/'),
        'PATCH ' + addon + 'versions/123/',
        'PATCH ' + addon + 'eula_policy/',
      ]);
    },
  );
}

test('stop before upload if credentials are missing or the reviewer has staff access', async () => {
  const { input, calls } = fixture({ role: 'admin' });
  await assert.rejects(
    publish({ ...input, env: { ...env, AMO_REVIEWER_PASSWORD: '' } }),
    /Missing/,
  );
  assert.deepEqual(calls, []);
  await assert.rejects(publish(input), /ordinary/);
  assert.deepEqual(calls, ['login', 'logout']);
});

test('reject invalid uploads before creation', async () => {
  const { input, calls } = fixture({ valid: false });
  await assert.rejects(
    publish(input),
    err => err.message.includes('submission.duplicate_addon_id') && !err.message.includes(password),
  );
  assert.equal(calls.length, 4);
});

test('never echo review credentials from a failed creation or retry a write', async () => {
  const { input, calls } = fixture({ reject: true });
  await assert.rejects(
    publish(input),
    err => err.message.includes('HTTP 400') && !err.message.includes(password),
  );
  assert.equal(calls.filter(c => c === 'POST addon/').length, 1);
});
