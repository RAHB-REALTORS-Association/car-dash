import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { accessIdentity } from '../lib/access.mjs';
import { openDirectory } from '../lib/database.mjs';
import { createDashboard } from '../lib/http.mjs';
import { extractMetadata } from '../lib/metadata.mjs';
import { accessTeams } from '../lib/teams.mjs';

const teamDomain = 'test.cloudflareaccess.com';
const issuer = 'https://' + teamDomain;
const audience = 'a'.repeat(64);
const origin = 'https://apps.example.com';
const bootstrap = 'admin@example.com';
const delegate = 'staff@example.com';
const card = {
  url: 'https://test-app.example.com/',
  title: 'Example App',
  description: 'An app for the directory.',
  category: 'operations',
};

test('Access validates the issuer, audience, signature, time, type and email', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const stranger = await generateKeyPair('RS256');
  const identity = accessIdentity({ teamDomain, audience }, createLocalJWKSet({
    keys: [{ ...await exportJWK(publicKey), kid: 'test' }],
  }));
  const sign = ({ email = 'Admin@Example.com', type = 'app', intended = audience, from = issuer,
    expiry = '1h', starts = '0s', key = privateKey } = {}) => new SignJWT({ email, type })
    .setProtectedHeader({ alg: 'RS256', kid: 'test' }).setAudience(intended).setIssuer(from)
    .setSubject('identity').setExpirationTime(expiry).setNotBefore(starts).sign(key);
  assert.deepEqual(await identity(await sign()), { email: bootstrap, subject: 'identity' });
  for (const options of [
    { intended: 'different' }, { from: 'https://example.com' },
    { expiry: '1h ago', starts: '2h ago' }, { starts: '1h' }, { email: {} },
    { type: 'org' }, { key: stranger.privateKey },
  ]) {
    assert.equal(await identity(await sign(options)), null);
  }
  assert.equal(await identity(), null);
});

test('team membership comes from the same verified Access user and known Entra group IDs', async () => {
  const itGroup = '14cb3d2b-0530-4ace-bb84-b4355053f549';
  const testGroups = [
    ['finance', 'Finance', 'db13c5a5-8281-482d-857c-42b44a0819a9'],
    ['it', 'Information Technology', itGroup],
  ];
  const provider = 'test-entra-provider';
  const person = { subject: 'verified-user', email: delegate };
  const profile = {
    user_uuid: person.subject, email: 'Staff@Example.COM', idp: { type: 'azureAD', id: provider },
    groups: [{ id: itGroup.toUpperCase(), name: 'Renamed team' }, { id: 'different-id', name: 'Finance' }],
  };
  let upstream = Response.json(profile);
  const resolve = accessTeams(teamDomain, {
    provider, teams: testGroups,
    fetchIdentity: async (endpoint, init) => {
      assert.equal(endpoint.href, issuer + '/cdn-cgi/access/get-identity');
      assert.equal(init.headers.Cookie, 'CF_Authorization=validated-token');
      assert.equal(init.redirect, 'error');
      return upstream;
    },
  });
  assert.deepEqual(await resolve('validated-token', person), [{ id: 'it', name: 'Information Technology' }]);
  upstream = Response.json({ ...profile, groups: [] });
  assert.deepEqual(await resolve('validated-token', person), []);
  for (const change of [
    { user_uuid: 'another-user' }, { email: bootstrap }, { groups: undefined },
    { idp: { type: 'onetimepin', id: provider } }, { idp: { type: 'azureAD', id: 'other-tenant' } },
  ]) {
    upstream = Response.json({ ...profile, ...change });
    assert.equal(await resolve('validated-token', person), null);
  }
  upstream = new Response('Unavailable', { status: 503 });
  assert.equal(await resolve('validated-token', person), null);
});

test('routes enforce access and persist drafts, publications and delegated administrators', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'car-dash-test-'));
  const file = join(dir, 'db.sqlite');
  const directory = openDirectory(file);
  const server = createDashboard({
    directory, bootstrap, origin,
    identity: async (token) => {
      const email = new Map([['bootstrap', bootstrap], ['delegate', delegate], ['staff', 'employee@example.com']]).get(token);
      return email ? { email, subject: token } : null;
    },
    lookup: async () => ({ title: 'Fetched App' }),
    resolveTeams: async (token, { subject }) => token === subject && subject === 'staff'
      ? [{ id: 'it', name: 'Information Technology' }] : null,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await once(server, 'close');
    directory.close();
    await rm(dir, { force: true, recursive: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function get(path, token) {
    return fetch(base + path, { headers: token ? { 'CF-Access-Jwt-Assertion': token } : {} });
  }
  async function post(path, body, { token = 'bootstrap', source = origin } = {}) {
    return fetch(base + '/api/admin/' + path, {
      method: 'POST',
      headers: { 'CF-Access-Jwt-Assertion': token, Origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function savePersonal(path, body, { token = 'staff', source = origin } = {}) {
    return fetch(base + '/api/' + path, {
      method: 'POST',
      headers: { 'CF-Access-Jwt-Assertion': token, Origin: source, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  const savePreferences = (body, options) => savePersonal('preferences', body, options);
  const saveTags = (appId, tags, options) => savePersonal('personal-tags', { appId, tags }, options);
  const saveShortcut = (input, options) => savePersonal('shortcuts', input, options);
  const launch = (kind, id, token, headers = {}) => fetch(base + '/launch/' + kind + '/' + id, {
    redirect: 'manual', headers: { 'CF-Access-Jwt-Assertion': token, ...headers },
  });

  assert.equal((await get('/healthz')).status, 200);
  assert.equal((await get('/')).status, 401);
  assert.equal((await get('/api/teams')).status, 401);
  assert.deepEqual(await (await get('/api/teams', 'staff')).json(), { teams: [{ id: 'it', name: 'Information Technology' }] });
  assert.deepEqual(await (await get('/api/teams', 'bootstrap')).json(), { teams: null });
  assert.equal((await get('/api/preferences')).status, 401);
  assert.equal((await get('/api/personal-tags')).status, 401);
  assert.equal((await get('/api/shortcuts')).status, 401);
  const newShortcut = { action: 'create', title: '  My reports ', url: 'https://reports.example.com/monthly#latest' };
  assert.equal((await saveShortcut(newShortcut, { source: 'https://different.example.com' })).status, 403);
  for (const url of ['javascript:alert(1)', 'data:text/html,test', 'https://user:secret@example.com']) {
    assert.equal((await saveShortcut({ ...newShortcut, url })).status, 400);
  }
  const [originalShortcut] = await (await saveShortcut({ ...newShortcut, subject: 'bootstrap' })).json();
  assert.equal(originalShortcut.title, 'My reports');
  assert.deepEqual(await (await saveShortcut(newShortcut)).json(), [originalShortcut]);
  assert.deepEqual(await (await get('/api/shortcuts', 'bootstrap')).json(), []);
  assert.equal((await saveShortcut({ ...originalShortcut, action: 'edit' }, { token: 'bootstrap' })).status, 404);
  assert.equal((await saveShortcut({ ...originalShortcut, action: 'remove' }, { token: 'delegate' })).status, 404);
  const edit = { ...originalShortcut, action: 'edit', title: 'Weekly reports', url: 'http://reports.example.com:8080/weekly' };
  const [editedShortcut] = await (await saveShortcut(edit)).json();
  assert.deepEqual(editedShortcut, { id: originalShortcut.id, version: 2, title: edit.title, url: edit.url });
  assert.equal((await saveShortcut(edit)).status, 409);
  assert.equal((await saveShortcut({ ...originalShortcut, action: 'remove' })).status, 409);
  assert.deepEqual(await (await get('/api/shortcuts', 'staff')).json(), [editedShortcut]);
  assert.equal((await get('/api/session', 'staff')).status, 200);
  assert.equal((await launch('shortcut', editedShortcut.id, 'bootstrap')).status, 404);
  const shortcutLaunch = await launch('shortcut', editedShortcut.id, 'staff');
  assert.equal(shortcutLaunch.status, 302);
  assert.equal(shortcutLaunch.headers.get('location'), editedShortcut.url);
  assert.equal((await launch('shortcut', editedShortcut.id, 'staff', { 'Sec-Purpose': 'prefetch' })).status, 302);
  for (const path of ['stats', 'shortcuts', 'users']) {
    assert.equal((await get('/api/admin/' + path, 'staff')).status, 403);
  }
  assert.deepEqual(await (await get('/api/admin/shortcuts', 'bootstrap')).json(), [{ ...editedShortcut, clicks: 1 }]);
  assert.deepEqual(await (await get('/api/admin/users', 'bootstrap')).json(), [
    { email: 'employee@example.com', shortcutCount: 1 },
  ]);
  assert.equal((await get('/', 'delegate')).status, 200);
  assert.deepEqual(await (await get('/api/apps', 'delegate')).json(), []);
  assert.equal((await get('/api/admin/apps', 'delegate')).status, 403);
  assert.equal((await get('/api/admin/categories', 'staff')).status, 403);
  assert.equal((await post('categories', { action: 'create', name: 'Membership' }, { token: 'staff' })).status, 403);
  const createdCategory = await (await post('categories', { action: 'create', name: 'Membership' })).json();
  assert.equal(createdCategory.at(-1).name, 'Membership');
  const publicCategories = await (await get('/api/categories', 'staff')).json();
  assert.deepEqual(publicCategories.at(-1), { id: createdCategory.at(-1).id, name: 'Membership' });
  assert.equal((await post('metadata', card, { token: 'delegate' })).status, 403);
  assert.equal(await (await get('/api/session', 'bootstrap')).json().then((session) => session.admin), true);
  assert.equal((await post('grant', { email: delegate }, { source: 'https://different.example.com' })).status, 403);
  assert.equal((await post('grant', { email: [] })).status, 400);
  assert.equal((await post('grant', { email: 'Staff@Example.COM' })).status, 200);
  assert.equal((await post('metadata', card, { token: 'delegate' })).status, 200);
  assert.equal((await post('revoke', { email: bootstrap }, { token: 'delegate' })).status, 409);

  assert.equal((await post('apps', { ...card, logo: 'data:image/png;base64,xxxx', mode: 'publish' })).status, 400);
  assert.equal((await post('apps', { ...card, mode: 'draft', tags: 'Reporting' })).status, 400);
  assert.equal((await post('apps', { ...card, mode: 'draft', tags: ['a,b'] })).status, 400);
  const draft = await (await post('apps', {
    ...card, mode: 'draft', tags: [' Reporting ', 'reporting', 'Market   data'],
  }, { token: 'delegate' })).json();
  assert.ok(draft.id);
  assert.deepEqual(draft.tags, ['Reporting', 'Market data']);
  assert.deepEqual(await (await get('/api/apps', 'delegate')).json(), []);
  const publish = await post('apps', { ...draft, mode: 'publish' }, { token: 'delegate' });
  assert.equal(publish.status, 200);
  const published = await publish.json();
  const openedApp = await launch('app', published.id, 'staff');
  assert.equal(openedApp.status, 302);
  assert.equal(openedApp.headers.get('location'), card.url);
  assert.equal((await saveTags(published.id, ['Private'], { source: 'https://other.example.com' })).status, 403);
  assert.equal((await saveTags(published.id, ['No, commas'])).status, 400);
  const privateTags = [{ appId: published.id, tags: ['Daily Work'] }];
  assert.deepEqual(await (await saveTags(published.id, [' Daily  Work ', 'daily work'])).json(), privateTags);
  assert.deepEqual(await (await get('/api/personal-tags', 'staff')).json(), privateTags);
  assert.deepEqual(await (await get('/api/personal-tags', 'bootstrap')).json(), []);
  assert.deepEqual(await (await get('/api/apps', 'staff')).json().then(([app]) => app.tags), ['Reporting', 'Market data']);
  assert.equal(await (await get('/api/preferences', 'staff')).json(), null);
  assert.equal((await savePreferences({ action: 'appearance', appearance: 'dark' }, { source: 'https://other.example.com' })).status, 403);
  const imported = { appearance: 'dark', favoriteIds: [published.id] };
  assert.deepEqual(await (await savePreferences({
    action: 'import', appearance: 'dark', favoriteUrls: [card.url],
  })).json(), imported);
  assert.deepEqual(await (await savePreferences({
    action: 'import', appearance: 'light', favoriteUrls: [],
  })).json(), imported);
  assert.equal(await (await get('/api/preferences', 'delegate')).json(), null);
  assert.deepEqual(await (await savePreferences({ action: 'appearance', appearance: 'light' })).json(), {
    appearance: 'light', favoriteIds: [published.id],
  });
  assert.deepEqual(await (await savePreferences({ action: 'favorite', appId: published.id, saved: false })).json(), {
    appearance: 'light', favoriteIds: [],
  });
  const settings = { appearance: 'light', favoriteIds: [published.id] };
  assert.deepEqual(await (await savePreferences({ action: 'favorite', appId: published.id, saved: true })).json(), settings);
  assert.deepEqual(await (await get('/api/preferences', 'staff')).json(), settings);
  assert.equal((await post('apps', { ...draft, mode: 'draft' })).status, 409);
  assert.equal((await post('apps', { ...card, mode: 'publish' })).status, 409);
  const revised = await (await post('apps', {
    ...published, title: 'Updated draft', tags: ['Draft tag'], mode: 'draft',
  })).json();
  const staffCard = (await (await get('/api/apps', 'staff')).json())[0];
  assert.equal(staffCard.title, card.title);
  assert.deepEqual(staffCard.tags, ['Reporting', 'Market data']);
  assert.equal(revised.title, 'Updated draft');

  const secondConnection = openDirectory(file);
  try {
    assert.deepEqual(secondConnection.shortcuts.get('staff').map((link) => ({ ...link })), [editedShortcut]);
    assert.deepEqual(secondConnection.privateTags.get('staff', false), privateTags);
    assert.deepEqual(secondConnection.preferences.get('staff', false), settings);
    assert.equal(secondConnection.isAdmin(delegate, bootstrap), true);
    assert.equal(secondConnection.listApps()[0].title, 'Updated draft');
    assert.equal(secondConnection.published()[0].title, card.title);
    assert.equal(secondConnection.db.prepare('SELECT count(*) AS count FROM audit_events').get().count, 5);
    assert.deepEqual(secondConnection.importApps([card], { mode: 'publish', actor: 'operator:cli' }), {
      added: [], skipped: [card.url],
    });
  } finally {
    secondConnection.close();
  }
  const unpublished = await (await post('unpublish', { id: revised.id, version: revised.version })).json();
  assert.deepEqual(await (await get('/api/personal-tags', 'staff')).json(), []);
  assert.equal((await saveTags(revised.id, ['Private'])).status, 404);
  assert.equal(unpublished.published, false);
  assert.deepEqual(await (await get('/api/apps', 'delegate')).json(), []);
  assert.equal((await post('publish', { id: revised.id, version: revised.version })).status, 409);
  const republished = await (await post('publish', { id: unpublished.id, version: unpublished.version })).json();
  assert.equal(republished.published, true);
  assert.deepEqual(await (await get('/api/personal-tags', 'staff')).json(), privateTags);
  assert.deepEqual(await (await saveTags(republished.id, [])).json(), []);
  const updatedCard = (await (await get('/api/apps', 'staff')).json())[0];
  assert.equal(updatedCard.title, 'Updated draft');
  assert.deepEqual(updatedCard.tags, ['Draft tag']);
  assert.equal((await post('apps', { ...republished, mode: 'publish', visibility: 'other' })).status, 400);
  const restrictedDraft = await (await post('apps', { ...republished, mode: 'draft', visibility: 'admins' })).json();
  assert.equal(restrictedDraft.visibility, 'admins');
  assert.equal(restrictedDraft.publishedVisibility, 'staff');
  assert.equal((await (await get('/api/apps', 'staff')).json())[0].title, 'Updated draft');
  const restricted = await (await post('apps', { ...restrictedDraft, mode: 'publish' })).json();
  assert.equal((await launch('app', restricted.id, 'staff')).status, 404);
  assert.equal((await launch('app', restricted.id, 'delegate')).status, 302);
  assert.equal((await get('/api/admin/stats', 'bootstrap').then((response) => response.json())).apps[0].clicks, 2);
  assert.equal(restricted.publishedVisibility, 'admins');
  assert.deepEqual(await (await get('/api/apps', 'staff')).json(), []);
  assert.deepEqual(await (await get('/api/preferences', 'staff')).json(), { appearance: 'light', favoriteIds: [] });
  assert.equal((await savePreferences({ action: 'favorite', appId: restricted.id, saved: true })).status, 404);
  assert.equal((await saveTags(restricted.id, ['Private'])).status, 404);
  assert.deepEqual(await (await saveTags(restricted.id, ['Private'], { token: 'delegate' })).json(), [
    { appId: restricted.id, tags: ['Private'] },
  ]);
  assert.deepEqual(await (await savePreferences({ action: 'favorite', appId: restricted.id, saved: true }, { token: 'delegate' })).json(), {
    appearance: 'system', favoriteIds: [restricted.id],
  });
  assert.equal((await (await get('/api/apps', 'delegate')).json())[0].visibility, 'admins');
  assert.equal(directory.db.prepare('SELECT count(*) AS count FROM apps JOIN revisions ON revisions.id = apps.active_revision').get().count, 0);
  const hidden = await (await post('unpublish', { id: restricted.id, version: restricted.version })).json();
  assert.deepEqual(await (await get('/api/apps', 'bootstrap')).json(), []);
  const restored = await (await post('publish', { id: hidden.id, version: hidden.version })).json();
  assert.equal(restored.publishedVisibility, 'admins');
  assert.equal((await post('revoke', { email: delegate })).status, 200);
  assert.equal((await post('unpublish', { id: restored.id, version: restored.version }, { token: 'delegate' })).status, 403);
  assert.equal((await get('/api/admin/apps', 'delegate')).status, 403);
  assert.deepEqual(await (await get('/api/apps', 'delegate')).json(), []);
  assert.deepEqual(await (await get('/api/preferences', 'delegate')).json(), { appearance: 'system', favoriteIds: [] });
  assert.deepEqual(await (await get('/api/personal-tags', 'delegate')).json(), []);
  const manage = (fields, options) => post('shortcuts', { ...editedShortcut, ...fields }, options);
  const adminEdit = { action: 'edit', title: 'Staff reports', url: 'https://reports.example.com/weekly' };
  assert.equal((await manage(adminEdit, { token: 'staff' })).status, 403);
  assert.equal((await manage(adminEdit, { source: 'https://other.example.com' })).status, 403);
  const { shortcuts: [managed] } = await (await manage(adminEdit)).json();
  assert.deepEqual(managed, { id: editedShortcut.id, title: adminEdit.title, url: adminEdit.url, clicks: 1, version: 3 });
  const promotion = { ...managed, action: 'promote', category: 'operations' };
  assert.equal((await manage({ ...promotion, version: 2 })).status, 409);
  assert.equal((await manage({ ...promotion, category: 'invalid' })).status, 400);
  assert.equal((await manage({ ...promotion, url: card.url })).status, 409);
  assert.equal((await (await get('/api/shortcuts', 'staff')).json())[0].id, managed.id);
  const promoted = await (await manage(promotion)).json();
  assert.deepEqual(promoted.shortcuts, []);
  assert.deepEqual(await (await get('/api/shortcuts', 'staff')).json(), []);
  assert.equal((await launch('shortcut', managed.id, 'staff')).status, 404);
  assert.equal((await launch('app', promoted.appId, 'staff')).headers.get('location'), adminEdit.url);
  const stats = await (await get('/api/admin/stats', 'bootstrap')).json();
  assert.deepEqual(stats.apps.find(({ id }) => id === promoted.appId), {
    id: promoted.appId, title: adminEdit.title, url: adminEdit.url, clicks: 2, visibility: 'staff',
  });
  assert.deepEqual(stats.timeline, [{ day: stats.today, clicks: 4 }]);
  // Version 7 recorded totals without dates. Keep them in all-time totals only.
  directory.db.prepare('UPDATE apps SET clicks = clicks + 5 WHERE id = ?').run(promoted.appId);
  const dateQuery = '/api/admin/stats?kind=app&from=' + stats.today + '&to=' + stats.today;
  const dates = await (await get(dateQuery, 'bootstrap')).json();
  assert.equal(dates.apps.find(({ id }) => id === promoted.appId).clicks, 2);
  assert.deepEqual(dates.timeline, [{ day: stats.today, clicks: 4 }]);
  assert.deepEqual(dates.shortcuts, []);
  const past = await (await get('/api/admin/stats?to=2000-01-01', 'bootstrap')).json();
  assert.ok(past.apps.every(({ clicks }) => clicks === 0));
  assert.deepEqual(past.timeline, []);
  assert.equal((await get('/api/admin/stats?from=2026-02-30', 'bootstrap')).status, 400);
  assert.equal((await get('/api/admin/stats?from=2026-12-15&to=2026-12-14', 'bootstrap')).status, 400);
  assert.equal((await get('/api/admin/stats?kind=other', 'bootstrap')).status, 400);
  assert.equal((await get(dateQuery, 'staff')).status, 403);
  assert.equal((await (await get('/api/admin/users', 'bootstrap')).json()).find((user) => user.email === 'employee@example.com').shortcutCount, 0);
  const [temporary] = await (await saveShortcut({ action: 'create', title: 'Remove me', url: 'https://example.com/' })).json();
  assert.equal((await launch('shortcut', temporary.id, 'staff')).status, 302);
  const privateStats = await (await get('/api/admin/stats?kind=shortcut', 'bootstrap')).json();
  assert.deepEqual(privateStats.apps, []);
  assert.deepEqual(privateStats.timeline, [{ day: stats.today, clicks: 1 }]);
  assert.deepEqual(privateStats.shortcuts, [{ id: temporary.id, title: temporary.title, url: temporary.url, clicks: 1 }]);
  const lifetime = await (await get('/api/admin/stats?kind=app', 'bootstrap')).json();
  assert.equal(lifetime.apps.find(({ id }) => id === promoted.appId).clicks, 7);
  assert.equal((await manage({ ...temporary, action: 'remove' })).status, 200);
  assert.deepEqual((await (await get('/api/admin/stats?kind=shortcut', 'bootstrap')).json()).timeline, []);
  assert.deepEqual(await (await get('/api/shortcuts', 'staff')).json(), []);
});

test('existing version 1 app snapshots remain available to staff after migration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'car-dash-migration-'));
  const file = join(dir, 'db.sqlite');
  let directory = openDirectory(file);
  try {
    const saved = directory.saveApp(card, { mode: 'publish', actor: bootstrap });
    directory.db.exec(`
      DROP TABLE link_click_days;
      DROP TABLE dashboard_users;
      DROP TABLE personal_links;
      DROP TABLE personal_app_tags;
      DROP TABLE user_preferences;
      DROP TABLE categories;
      ALTER TABLE apps DROP COLUMN admin_revision;
      ALTER TABLE apps DROP COLUMN clicks;
      PRAGMA user_version = 1;
    `);
    directory.close();
    directory = openDirectory(file);
    assert.equal(directory.db.prepare('PRAGMA user_version').get().user_version, 8);
    assert.deepEqual(directory.published(), [{ ...card, id: saved.id, visibility: 'staff', tags: [] }]);
    assert.equal(directory.listApps()[0].visibility, 'staff');
    assert.equal(directory.listApps()[0].publishedVisibility, 'staff');
    assert.deepEqual(directory.listApps()[0].tags, []);
  } finally {
    directory.close();
    await rm(dir, { force: true, recursive: true });
  }
});

test('category retirement requires a replacement and preserves the publication and draft', () => {
  const directory = openDirectory(':memory:');
  try {
    const change = (input) => directory.changeCategory(input, bootstrap);
    const [operations, productivity, documents, it] = directory.listCategories();
    const shared = directory.saveApp(card, { mode: 'publish', actor: bootstrap });
    directory.saveApp({ ...card, category: productivity.id }, {
      id: shared.id, version: shared.version, mode: 'draft', actor: bootstrap,
    });
    const restricted = directory.saveApp({ ...card, url: 'https://admin.example.com/', visibility: 'admins' }, {
      mode: 'publish', actor: bootstrap,
    });
    const draftOnly = directory.saveApp({ ...card, url: 'https://draft.example.com/', category: documents.id }, {
      mode: 'draft', actor: bootstrap,
    });
    assert.throws(() => change({ action: 'retire', id: operations.id }), /different active category/);
    assert.throws(() => change({ action: 'retire', id: operations.id, replacementId: operations.id }), /different active category/);
    assert.throws(() => change({ action: 'retire', id: documents.id }), /different active category/);
    assert.throws(() => change({ action: 'rename', id: documents.id, name: ' operations ' }), /already exists/);
    const renamed = change({ action: 'rename', id: it.id, name: 'Infrastructure' });
    assert.equal(renamed.at(-1).name, 'Infrastructure');
    assert.equal(change({ action: 'move', id: it.id, direction: -1 }).at(-2).id, it.id);
    const rows = change({ action: 'retire', id: operations.id, replacementId: it.id });
    assert.equal(rows.find((item) => item.id === it.id).appCount, 2);
    assert.deepEqual(directory.published().map(({ id, category }) => [id, category]), [[shared.id, it.id]]);
    assert.deepEqual(directory.published(true).map(({ id, category }) => [id, category]), [[shared.id, it.id], [restricted.id, it.id]]);
    assert.equal(directory.listApps().find(({ id }) => id === shared.id).category, productivity.id);
    assert.equal(directory.db.prepare('SELECT count(*) AS count FROM revisions').get().count, 2);
    assert.throws(() => directory.saveApp(card, { mode: 'publish', actor: bootstrap }), /active app category/);
    change({ action: 'retire', id: it.id, replacementId: documents.id });
    assert.equal(directory.published()[0].category, documents.id);
    change({ action: 'retire', id: documents.id, replacementId: productivity.id });
    assert.equal(directory.publish(draftOnly.id, draftOnly.version, bootstrap).category, productivity.id);
    const spare = change({ action: 'create', name: 'Unused' }).at(-1);
    assert.equal(change({ action: 'retire', id: spare.id }).some((item) => item.id === spare.id), false);
  } finally {
    directory.close();
  }
});

test('extracts public homepage metadata and prefers touch icons', () => {
  const details = extractMetadata('<head><title>Fallback</title><meta content="Apps &amp; Tools" property="og:title"><meta name="description" content="Search apps"><link href="/small.png" rel="icon"><link href="/touch.png" rel="apple-touch-icon"></head><body><meta property="og:description" content="Ignore"></body>');
  assert.deepEqual(details, { title: 'Apps & Tools', description: 'Search apps', icons: ['/touch.png', '/small.png'] });
});
