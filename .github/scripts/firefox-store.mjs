// Mozilla Add-ons API v5. Keep reviewer credentials in memory and API responses out of public logs.
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { SignJWT } from 'jose';

export const guid = 'companion@swubase.com';
const site = 'https://swubase.com';
const english = text => ({ 'en-US': text });
const text = path => readFileSync(path, 'utf8').trim();

export function listing(manifest, description, license) {
  return {
    slug: 'swubase-companion',
    default_locale: 'en-US',
    name: english(manifest.name),
    summary: english(manifest.description),
    description: english(description),
    categories: { firefox: ['games-entertainment'] },
    homepage: english(site + '/companion'),
    support_email: english('info@swubase.com'),
    support_url: english(site + '/companion#help'),
    // AMO's built-in AGPL choice is v3 only. Preserve the repository's "or later" grant.
    version: {
      custom_license: {
        name: english('GNU Affero General Public License v3.0 or later'),
        text: english(license),
      },
    },
  };
}

function notes(email, password) {
  return [
    'Use a fresh desktop Firefox profile. The source ZIP contains README.md with exact rebuild steps.',
    'Open https://swubase.com/companion and sign in by email in this profile.',
    'SWUBASE review email: ' + email,
    'SWUBASE review password: ' + password,
    'Open the popup. Results and replay recording start on. Team settings appear for team members.',
    'Open https://karabast.net/ and choose Quick Match. Search the deck picker, inspect a deck and select it. Reload to check the saved selection. No need to queue to test the picker.',
    'For capture, play with a consenting partner through round 2. Inspect the summary, then open the replay in SWUBASE History. Turn recording off to keep only results and card counts.',
    'Karabast is a separate service. Its own login can be required for private matches.',
  ].join('\n');
}

async function verifyReviewer(request, email, password) {
  const post = (route, body, cookie = '') =>
    request(site + '/api/auth/' + route, {
      method: 'POST',
      redirect: 'error',
      headers: { Origin: site, 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  const result = await post('sign-in/email', { email, password, rememberMe: false });
  if (!result.ok) throw Error('SWUBASE reviewer sign-in failed (HTTP ' + result.status + ').');
  const cookie = result.headers
    .getSetCookie()
    .map(c => c.split(';')[0])
    .join('; ');
  if (!cookie) throw Error('No SWUBASE reviewer session.');
  try {
    const { user } = await result.json();
    if (
      user?.role !== 'user' ||
      !user.emailVerified ||
      user.email.toLowerCase() !== email.toLowerCase()
    )
      throw Error('Use a verified ordinary SWUBASE test account.');
  } finally {
    if (!(await post('sign-out', {}, cookie)).ok) throw Error('Reviewer sign-out failed.');
  }
}

// Do not log error bodies. Validation errors can echo the private notes.
export function mozillaApi(env, request = fetch) {
  const { AMO_JWT_ISSUER: issuer, AMO_JWT_SECRET: secret } = env;
  if (!issuer || !secret) throw Error('Missing Firefox publishing secrets.');
  return async function amo(method, path, body) {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(issuer)
      .setJti(crypto.randomUUID())
      .setIssuedAt()
      .setExpirationTime('60s')
      .sign(new TextEncoder().encode(secret));
    const headers = { Authorization: 'JWT ' + token, Accept: 'application/json' };
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    const result = await request('https://addons.mozilla.org/api/v5/addons/' + path, {
      method,
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
    });
    if (!result.ok) {
      const error = await result.json().catch(() => ({}));
      const fields = [
        'version',
        'custom_license',
        'categories',
        'slug',
        'name',
        'summary',
        'upload',
        'source',
        'description',
        'non_field_errors',
        'privacy_policy',
        'approval_notes',
        'image',
        'position',
        'caption',
      ].filter(key => Object.hasOwn(error || {}, key));
      throw Error(
        'Mozilla ' +
          method +
          ' ' +
          path.split('/')[0] +
          ' failed (HTTP ' +
          result.status +
          '). Fields: ' +
          fields.join(', ') +
          '. Check Developer Hub before retrying.',
      );
    }
    if (method !== 'PATCH') return result.json();
  };
}

export async function publish({ env, manifest, addon, source, metadata, policy, request = fetch }) {
  const amo = mozillaApi(env, request);
  const { AMO_REVIEWER_EMAIL: email, AMO_REVIEWER_PASSWORD: password } = env;
  if (!email || !password) throw Error('Missing Firefox publishing or reviewer secrets.');
  if (manifest.browser_specific_settings?.gecko?.id !== guid || !manifest.version || !policy)
    throw Error('Invalid Firefox package or privacy policy.');
  await verifyReviewer(request, email, password);

  const base = 'addon/' + guid + '/';
  const check = new URLSearchParams({ full_check: 'true' });
  if (!metadata) {
    // The upload validator accepts an AMO ID or slug. The slug can change in Developer Hub.
    const existing = await amo('GET', base);
    if (!Number.isSafeInteger(existing.id) || existing.guid !== guid)
      throw Error('Could not verify the existing Mozilla listing.');
    check.set('addon', String(existing.id));
  }
  const upload = new FormData();
  upload.set('channel', 'listed');
  upload.set('upload', addon);
  const { uuid } = await amo('POST', 'upload/', upload);
  if (!/^[0-9a-f-]{32,36}$/i.test(uuid)) throw Error('Invalid Mozilla upload ID.');
  for (let attempt = 0; ; attempt++) {
    if (attempt === 90) throw Error('Mozilla validation timed out.');
    const status = await amo('GET', 'upload/' + uuid + '/?' + check);
    if (status.processed) {
      if (!status.valid) {
        const codes = (status.validation?.messages ?? [])
          .filter(message => message.type === 'error' && Array.isArray(message.id))
          .map(message => message.id.join('.'))
          .filter(code => /^[a-z0-9._-]{1,100}$/i.test(code));
        throw Error('Mozilla validation failed. ' + codes.join(', '));
      }
      if (status.submitted || status.channel !== 'listed' || status.version !== manifest.version)
        throw Error('Expected an unused upload of the tested version on the listed channel.');
      break;
    }
    await sleep(2000);
  }
  const version = {
    upload: uuid,
    compatibility: ['firefox'],
    approval_notes: notes(email, password),
  };
  // POST creates exactly one resource. A repeat create cannot rewrite an existing listing.
  const submitted = metadata
    ? (await amo('POST', 'addon/', { ...metadata, version: { ...metadata.version, ...version } }))
        .version
    : await amo('POST', base + 'versions/', version);
  if (!Number.isSafeInteger(submitted?.id))
    throw Error('Check the submitted version in Developer Hub.');
  console.log(
    'Mozilla accepted version ' + manifest.version + ' for submission. Attaching source.',
  );
  const data = new FormData();
  data.set('source', source);
  await amo('PATCH', base + 'versions/' + submitted.id + '/', data);
  await amo('PATCH', base + 'eula_policy/', { privacy_policy: english(policy) });
  console.log('Source and privacy policy uploaded. Check Mozilla for review and signing status.');
}

if (import.meta.main) {
  const [mode, addonPath, sourcePath] = process.argv.slice(2);
  if (!['create', 'update'].includes(mode)) throw Error('Choose create or update.');
  const manifest = JSON.parse(text('manifest.json'));
  const zip = path =>
    new File([readFileSync(path)], path.split('/').pop(), { type: 'application/zip' });
  await publish({
    env: process.env,
    manifest,
    addon: zip(addonPath),
    source: zip(sourcePath),
    metadata:
      mode === 'create'
        ? listing(manifest, text('firefox-listing.md'), text('LICENSE.md'))
        : undefined,
    policy: text('privacy.txt'),
  });
}
