import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { HttpError, normalizeEmail, validateCard, validateUrl } from './validation.mjs';
import { discover } from './metadata.mjs';

const publicAssets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/dashboard.mjs', ['dashboard.mjs', 'text/javascript; charset=utf-8']],
  ['/assets/cornerstone-wordmark.png', ['assets/cornerstone-wordmark.png', 'image/png']],
  ['/assets/car-dash-favicon.ico', ['assets/car-dash-favicon.ico', 'image/x-icon']],
]);

export async function readJson(stream, limit) {
  let length = 0;
  const chunks = [];
  for await (const chunk of stream.iterator({ destroyOnReturn: false })) {
    const bytes = Buffer.from(chunk);
    length += bytes.length;
    if (length > limit) {
      stream.resume();
      throw new HttpError(413, 'The request is too large.');
    }
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'The request must contain valid JSON.');
  }
}

function json(response, result, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(result));
}

function ensureObject(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Send a JSON object.');
  }
  return input;
}

function revisionInput({ id, version }) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !Number.isSafeInteger(version) || version < 1) {
    throw new HttpError(400, 'An app ID and its current version are required.');
  }
  return { id, version };
}

export function createDashboard({ directory, identity, resolveTeams = async () => null, bootstrap, origin, lookup = discover }) {
  const metadataLimits = new Map();
  let activeLookups = 0;
  async function findMetadata(email, url) {
    const time = Date.now();
    for (const [key, record] of metadataLimits) if (record.until < time) metadataLimits.delete(key);
    const quota = metadataLimits.get(email) ?? { until: time + 60000, count: 0 };
    if (quota.count >= 8 || activeLookups >= 4) {
      throw new HttpError(429, 'Lookup is busy. Try again in a minute or enter the app details.');
    }
    quota.count++;
    metadataLimits.set(email, quota);
    activeLookups++;
    try {
      return await lookup(url);
    } finally {
      activeLookups--;
    }
  }

  return createServer({ requestTimeout: 20000, headersTimeout: 10000 }, async (request, response) => {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
    const path = request.url.split('?', 1)[0];
    try {
      if (path === '/healthz' && request.method === 'GET') {
        directory.db.prepare('SELECT 1 FROM apps LIMIT 1').get();
        return json(response, { status: 'ok' });
      }

      const token = request.headers['cf-access-jwt-assertion'];
      const person = await identity(token);
      if (!person) {
        if (path === '/') {
          response.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
          response.end('Sign in through Cloudflare Access to open the Cornerstone app directory.\n');
          return;
        }
        throw new HttpError(401, 'A valid Cloudflare Access session is required.');
      }

      const { email, subject } = person;
      const admin = directory.isAdmin(email, bootstrap);
      if (request.method === 'GET') {
        const launch = /^\/launch\/(app|shortcut)\/([a-f0-9-]{36})$/.exec(path);
        if (launch) {
          const [, kind, id] = launch;
          const speculative = /prefetch|prerender/i.test(request.headers['sec-purpose'] ?? request.headers.purpose ?? '');
          const countClick = !speculative && request.headers['sec-fetch-site'] !== 'cross-site';
          const target = kind === 'app'
            ? directory.launchApp(id, admin, countClick)
            : directory.shortcuts.launch(subject, id, countClick);
          return response.writeHead(302, { Location: target }).end();
        }
        if (path === '/api/session') {
          directory.rememberUser(person);
          return json(response, { email, admin });
        }
        if (path === '/api/teams') return json(response, { teams: await resolveTeams(token, person) });
        if (path === '/api/apps') return json(response, directory.published(admin));
        if (path === '/api/categories') return json(response, directory.listCategories());
        if (path === '/api/preferences') return json(response, directory.preferences.get(subject, admin));
        if (path === '/api/personal-tags') return json(response, directory.privateTags.get(subject, admin));
        if (path === '/api/shortcuts') return json(response, directory.shortcuts.get(subject));
        const asset = publicAssets.get(path);
        if (asset) {
          const [file, type] = asset;
          const content = await readFile(new URL('../public/' + file, import.meta.url));
          response.writeHead(200, { 'Content-Type': type }).end(content);
          return;
        }
      }

      const personal = path === '/api/preferences' || path === '/api/personal-tags' || path === '/api/shortcuts';
      if (!personal && !path.startsWith('/api/admin/')) throw new HttpError(404, 'Page not found.');
      if (!personal && !admin) throw new HttpError(403, 'Administrator access is required.');
      if (request.method === 'GET') {
        if (path === '/api/admin/apps') return json(response, directory.listApps());
        if (path === '/api/admin/categories') return json(response, directory.listCategories(true));
        if (path === '/api/admin/administrators') return json(response, directory.admins(bootstrap));
        if (path === '/api/admin/stats') {
          const query = new URLSearchParams(request.url.slice(path.length + 1));
          return json(response, directory.stats(query));
        }
        if (path === '/api/admin/shortcuts') return json(response, directory.shortcuts.listForAdmin());
        if (path === '/api/admin/users') return json(response, directory.listUsers());
        throw new HttpError(404, 'Page not found.');
      }
      if (request.method !== 'POST') throw new HttpError(405, 'Method not allowed.');
      if (request.headers.origin !== origin || request.headers['sec-fetch-site'] === 'cross-site') {
        throw new HttpError(403, 'Submit changes from the dashboard.');
      }
      if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        throw new HttpError(415, 'Use application/json.');
      }
      const input = ensureObject(await readJson(request, 192 * 1024));
      if (path === '/api/shortcuts') return json(response, directory.shortcuts.update(subject, input));
      // Administrator grants may have changed while the request body was arriving.
      const currentAdmin = directory.isAdmin(email, bootstrap);
      if (path === '/api/preferences') return json(response, directory.preferences.update(subject, currentAdmin, input));
      if (path === '/api/personal-tags') return json(response, directory.privateTags.update(subject, currentAdmin, input));
      if (!currentAdmin) throw new HttpError(403, 'Administrator access is required.');

      switch (path) {
        case '/api/admin/shortcuts':
          return json(response, directory.shortcuts.manage(input, email));
        case '/api/admin/categories':
          return json(response, directory.changeCategory(input, email));
        case '/api/admin/metadata':
          return json(response, await findMetadata(email, validateUrl(input.url)));
        case '/api/admin/apps': {
          const { mode } = input;
          if (mode !== 'draft' && mode !== 'publish') throw new HttpError(400, 'Choose draft or publish.');
          const app = validateCard(input, mode === 'publish');
          const revision = input.id === undefined ? {} : revisionInput(input);
          return json(response, directory.saveApp(app, { ...revision, mode, actor: email }));
        }
        case '/api/admin/publish':
        case '/api/admin/unpublish': {
          const { id, version } = revisionInput(input);
          const app = path === '/api/admin/publish'
            ? directory.publish(id, version, email)
            : directory.unpublish(id, version, email);
          return json(response, app);
        }
        case '/api/admin/grant':
        case '/api/admin/revoke': {
          const target = normalizeEmail(input.email);
          if (!target) throw new HttpError(400, 'Enter a valid sign-in email address.');
          if (path.endsWith('/grant')) directory.grant(target, email, bootstrap);
          else directory.revoke(target, email, bootstrap);
          return json(response, directory.admins(bootstrap));
        }
        default:
          throw new HttpError(404, 'Page not found.');
      }
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof HttpError) {
        request.resume();
        return json(response, { error: error.message }, error.status);
      }
      const reference = randomUUID();
      console.error(JSON.stringify({ level: 'error', event: 'request_failed', reference, code: error.code ?? 'internal' }));
      return json(response, { error: 'The dashboard encountered an error.', reference }, 500);
    }
  });
}
