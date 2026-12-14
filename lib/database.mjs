import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { HttpError, validateCard } from './validation.mjs';
import { userPreferences } from './preferences.mjs';
import { personalTags } from './personal-tags.mjs';
import { personalLinks } from './personal-links.mjs';

const createSchema = `
  CREATE TABLE apps (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    draft TEXT NOT NULL,
    active_revision INTEGER REFERENCES revisions(id),
    version INTEGER NOT NULL DEFAULT 1,
    dirty INTEGER NOT NULL DEFAULT 1 CHECK (dirty IN (0, 1))
  ) STRICT;
  CREATE TABLE revisions (
    id INTEGER PRIMARY KEY,
    app_id TEXT NOT NULL REFERENCES apps(id),
    snapshot TEXT NOT NULL,
    published_by TEXT NOT NULL,
    published_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE TABLE administrators (
    email TEXT PRIMARY KEY,
    granted_by TEXT NOT NULL,
    granted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  CREATE TABLE audit_events (
    id INTEGER PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  ) STRICT;
  PRAGMA user_version = 1;
`;

const addAdminVisibility = `
  ALTER TABLE apps ADD COLUMN admin_revision INTEGER REFERENCES revisions(id)
    CHECK (admin_revision IS NULL OR active_revision IS NULL);
  PRAGMA user_version = 2;
`;

const addCategories = `
  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    position INTEGER NOT NULL,
    retired INTEGER NOT NULL DEFAULT 0 CHECK (retired IN (0, 1)),
    replacement_id TEXT REFERENCES categories(id),
    CHECK (replacement_id IS NULL OR (retired = 1 AND replacement_id != id))
  ) STRICT;
  CREATE UNIQUE INDEX categories_active_name ON categories(name_key) WHERE retired = 0;
  INSERT INTO categories (id, name, name_key, position) VALUES
    ('operations', 'Operations', 'operations', 0),
    ('productivity', 'Productivity', 'productivity', 1),
    ('documents', 'Documents', 'documents', 2),
    ('it', 'IT & integrations', 'it & integrations', 3);
  PRAGMA user_version = 3;
`;

const addPreferences = `
  CREATE TABLE user_preferences (
    subject TEXT PRIMARY KEY,
    appearance TEXT NOT NULL CHECK (appearance IN ('system', 'light', 'dark')),
    favorites TEXT NOT NULL CHECK (json_valid(favorites))
  ) STRICT;
  PRAGMA user_version = 4;
`;

const addPersonalTags = `
  CREATE TABLE personal_app_tags (
    subject TEXT NOT NULL,
    app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
    tags TEXT NOT NULL CHECK (json_valid(tags)),
    PRIMARY KEY (subject, app_id)
  ) STRICT;
  PRAGMA user_version = 5;
`;

const addPersonalLinks = `
  CREATE TABLE personal_links (
    id TEXT PRIMARY KEY,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE (subject, url)
  ) STRICT;
  PRAGMA user_version = 6;
`;

const addDirectoryStats = `
  ALTER TABLE apps ADD COLUMN clicks INTEGER NOT NULL DEFAULT 0 CHECK (clicks >= 0);
  ALTER TABLE personal_links ADD COLUMN clicks INTEGER NOT NULL DEFAULT 0 CHECK (clicks >= 0);
  CREATE TABLE dashboard_users (
    subject TEXT PRIMARY KEY,
    email TEXT NOT NULL
  ) STRICT;
  PRAGMA user_version = 7;
`;

export function openDirectory(path) {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = operation();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  transaction(() => {
    const { user_version: version } = db.prepare('PRAGMA user_version').get();
    if (version > 7) throw new Error('Unsupported dashboard database version.');
    if (version === 0) db.exec(createSchema);
    if (version < 2) db.exec(addAdminVisibility);
    if (version < 3) db.exec(addCategories);
    if (version < 4) db.exec(addPreferences);
    if (version < 5) db.exec(addPersonalTags);
    if (version < 6) db.exec(addPersonalLinks);
    if (version < 7) db.exec(addDirectoryStats);
  });

  const find = db.prepare('SELECT * FROM apps WHERE id = ?');
  const findCategory = db.prepare('SELECT * FROM categories WHERE id = ? AND retired = 0');
  const effectiveCategory = db.prepare('SELECT coalesce(replacement_id, id) AS id FROM categories WHERE id = ?');
  const activeCategories = db.prepare('SELECT id, name, position FROM categories WHERE retired = 0 ORDER BY position');
  const categoryByName = db.prepare('SELECT id FROM categories WHERE name_key = ? AND retired = 0');
  const nextPosition = db.prepare('SELECT coalesce(max(position), -1) + 1 AS position FROM categories WHERE retired = 0');
  const appCategories = db.prepare(`
    SELECT
      coalesce(draft_category.replacement_id, draft_category.id) AS draft_id,
      coalesce(published_category.replacement_id, published_category.id) AS published_id
    FROM apps
    LEFT JOIN revisions ON revisions.id = coalesce(apps.active_revision, apps.admin_revision)
    LEFT JOIN categories AS draft_category ON draft_category.id = json_extract(apps.draft, '$.category')
    LEFT JOIN categories AS published_category ON published_category.id = json_extract(revisions.snapshot, '$.category')
  `);
  function readCardJson(json) {
    const card = JSON.parse(json);
    return { ...card, category: effectiveCategory.get(card.category)?.id ?? card.category };
  }
  const manage = (row) => ({
    visibility: 'staff', tags: [], ...readCardJson(row.draft), id: row.id, version: row.version,
    published: row.active_revision !== null || row.admin_revision !== null,
    publishedVisibility: row.admin_revision !== null ? 'admins' : row.active_revision !== null ? 'staff' : null,
    dirty: Boolean(row.dirty),
  });
  const audit = db.prepare('INSERT INTO audit_events (actor, action, target) VALUES (?, ?, ?)');
  const addAdmin = db.prepare('INSERT OR IGNORE INTO administrators (email, granted_by) VALUES (?, ?)');
  const removeAdmin = db.prepare('DELETE FROM administrators WHERE email = ?');
  const getAdmin = db.prepare('SELECT email FROM administrators WHERE email = ?');
  const addApp = db.prepare('INSERT INTO apps (id, url, draft) VALUES (?, ?, ?)');
  const updateApp = db.prepare('UPDATE apps SET url = ?, draft = ?, version = version + 1, dirty = 1 WHERE id = ?');
  const addRevision = db.prepare('INSERT INTO revisions (app_id, snapshot, published_by) VALUES (?, ?, ?)');
  const setActive = db.prepare('UPDATE apps SET active_revision = ?, admin_revision = ?, dirty = ? WHERE id = ?');
  const bumpVersion = db.prepare('UPDATE apps SET version = version + 1 WHERE id = ?');
  const duplicate = db.prepare(`
    SELECT 1 FROM apps LEFT JOIN revisions ON revisions.id = coalesce(apps.active_revision, apps.admin_revision)
    WHERE apps.id != ? AND (apps.url = ? OR json_extract(revisions.snapshot, '$.url') = ?)
  `);
  const publishedJoin = `
    FROM apps JOIN revisions ON revisions.id = coalesce(apps.active_revision, CASE WHEN ? THEN apps.admin_revision END)
  `;
  const visibleLinks = db.prepare(`SELECT apps.id, json_extract(revisions.snapshot, '$.url') AS url ${publishedJoin}`);
  const visibleLink = db.prepare(`SELECT json_extract(revisions.snapshot, '$.url') AS url ${publishedJoin} WHERE apps.id = ?`);
  const trackApp = db.prepare('UPDATE apps SET clicks = clicks + 1 WHERE id = ?');
  const importClicks = db.prepare('UPDATE apps SET clicks = ? WHERE id = ?');
  const seenUser = db.prepare(`
    INSERT INTO dashboard_users (subject, email) VALUES (?, ?)
    ON CONFLICT(subject) DO UPDATE SET email = excluded.email WHERE email != excluded.email
  `);
  const appStats = db.prepare(`
    SELECT apps.id, apps.clicks,
      json_extract(coalesce(revisions.snapshot, apps.draft), '$.title') AS title,
      json_extract(coalesce(revisions.snapshot, apps.draft), '$.url') AS url,
      CASE WHEN apps.admin_revision IS NOT NULL THEN 'admins'
           WHEN apps.active_revision IS NOT NULL THEN 'staff' ELSE 'unpublished' END AS visibility
    FROM apps LEFT JOIN revisions ON revisions.id = coalesce(apps.active_revision, apps.admin_revision)
  `);
  const userStats = db.prepare(`
    SELECT dashboard_users.email, count(personal_links.id) AS shortcutCount
    FROM dashboard_users LEFT JOIN personal_links USING (subject)
    GROUP BY dashboard_users.email ORDER BY dashboard_users.email
  `);
  const preferences = userPreferences(db, transaction, (admin) => visibleLinks.all(Number(admin)));
  const privateTags = personalTags(db, transaction, publishedJoin);
  const shortcuts = personalLinks(db, transaction, audit, (link, input, actor) => {
    const card = validateCard({
      title: input.title, url: input.url, description: input.description ?? '',
      category: input.category, visibility: 'staff',
    }, true);
    const app = save(card, { mode: 'publish', actor });
    importClicks.run(link.clicks, app.id);
    return app.id;
  });

  function requireCurrent(id, version) {
    const row = find.get(id);
    if (!row) throw new HttpError(404, 'App was not found.');
    if (row.version !== version) throw new HttpError(409, 'This app changed. Reopen it before saving.');
    return row;
  }

  function save(card, { id, version, mode, actor }) {
    if (id) requireCurrent(id, version);
    if (!findCategory.get(card.category)) throw new HttpError(400, 'Choose an active app category.');
    if (duplicate.get(id ?? '', card.url, card.url)) {
      throw new HttpError(409, 'This URL is already assigned to an app. Open its existing record to edit it.');
    }
    const snapshot = JSON.stringify(card);
    if (id) updateApp.run(card.url, snapshot, id);
    else {
      id = randomUUID();
      addApp.run(id, card.url, snapshot);
    }
    if (mode === 'publish') {
      const revision = addRevision.run(id, snapshot, actor).lastInsertRowid;
      const restricted = card.visibility === 'admins';
      setActive.run(restricted ? null : revision, restricted ? revision : null, 0, id);
    }
    audit.run(actor, mode === 'publish' ? 'app.publish' : 'app.save_draft', id);
    return manage(find.get(id));
  }

  function listCategories(includeCounts = false) {
    const counts = new Map();
    if (includeCounts) {
      for (const { draft_id, published_id } of appCategories.all()) {
        for (const id of new Set([draft_id, published_id])) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return activeCategories.all().map(({ id, name }) => includeCounts ? { id, name, appCount: counts.get(id) ?? 0 } : { id, name });
  }

  function changeCategory(input, actor) {
    const { action, id, direction, replacementId } = input;
    if (!['create', 'rename', 'move', 'retire'].includes(action)) throw new HttpError(400, 'Choose a category action.');
    const category = typeof id === 'string' ? findCategory.get(id) : null;
    if (action !== 'create' && !category) throw new HttpError(404, 'Active category was not found.');

    if (action === 'create' || action === 'rename') {
      const name = typeof input.name === 'string' ? input.name.normalize('NFC').trim().replace(/\s+/gu, ' ') : '';
      if (!name || name.length > 48 || /[\u0000-\u001f\u007f]/u.test(name)) throw new HttpError(400, 'Enter a category name up to 48 characters.');
      const key = name.toLowerCase();
      const match = categoryByName.get(key);
      if (match && (action === 'create' || match.id !== id)) throw new HttpError(409, 'A category with that name already exists.');
      if (action === 'create') {
        const created = randomUUID();
        db.prepare('INSERT INTO categories (id, name, name_key, position) VALUES (?, ?, ?, ?)')
          .run(created, name, key, nextPosition.get().position);
        audit.run(actor, 'category.create', created);
      } else {
        db.prepare('UPDATE categories SET name = ?, name_key = ? WHERE id = ?').run(name, key, id);
        audit.run(actor, 'category.rename', id);
      }
    } else if (action === 'move') {
      if (direction !== -1 && direction !== 1) throw new HttpError(400, 'Choose Move up or Move down.');
      const ordered = activeCategories.all();
      const adjacent = ordered[ordered.findIndex((entry) => entry.id === id) + direction];
      if (adjacent) {
        const setPosition = db.prepare('UPDATE categories SET position = ? WHERE id = ?');
        setPosition.run(adjacent.position, id);
        setPosition.run(category.position, adjacent.id);
        audit.run(actor, 'category.move', id);
      }
    } else {
      const replacement = typeof replacementId === 'string' && replacementId !== id ? findCategory.get(replacementId) : null;
      if (!replacement && (replacementId || listCategories(true).find((entry) => entry.id === id).appCount)) {
        throw new HttpError(400, 'Choose a different active category for the affected apps.');
      }
      db.prepare('UPDATE categories SET retired = 1, replacement_id = ? WHERE id = ?').run(replacement?.id ?? null, id);
      // Keep replacements direct when a former replacement is retired in turn.
      db.prepare('UPDATE categories SET replacement_id = ? WHERE replacement_id = ?').run(replacement?.id ?? null, id);
      audit.run(actor, 'category.retire', id);
    }
    return listCategories(true);
  }

  return {
    close: () => db.close(),
    db,
    preferences,
    privateTags,
    shortcuts,
    rememberUser: ({ subject, email }) => seenUser.run(subject, email),
    listUsers: () => userStats.all(),
    stats: () => ({ apps: appStats.all(), shortcuts: shortcuts.listForAdmin() }),
    launchApp(id, admin, countClick) {
      return transaction(() => {
        const app = visibleLink.get(Number(admin), id);
        if (!app) throw new HttpError(404, 'App was not found.');
        if (countClick) trackApp.run(id);
        return app.url;
      });
    },
    published: (admin = false) => db.prepare(`
      SELECT apps.id, revisions.snapshot, apps.admin_revision ${publishedJoin}
      ORDER BY apps.rowid
    `).all(Number(admin)).map(({ id, snapshot, admin_revision }) => ({
      tags: [], ...readCardJson(snapshot), id, visibility: admin_revision === null ? 'staff' : 'admins',
    })),
    listCategories,
    changeCategory: (input, actor) => transaction(() => changeCategory(input, actor)),
    listApps: () => db.prepare('SELECT * FROM apps ORDER BY rowid').all().map(manage),
    saveApp(card, options) {
      return transaction(() => save(card, options));
    },
    publish(id, version, actor) {
      return transaction(() => {
        const app = requireCurrent(id, version);
        if (app.active_revision !== null || app.admin_revision !== null) {
          throw new HttpError(409, 'This app is already published.');
        }
        return save(validateCard(readCardJson(app.draft), true), { id, version, mode: 'publish', actor });
      });
    },
    importApps(cards, options) {
      return transaction(() => {
        const added = [];
        const skipped = [];
        for (const card of cards) {
          if (duplicate.get('', card.url, card.url)) skipped.push(card.url);
          else {
            save(card, options);
            added.push(card.url);
          }
        }
        return { added, skipped };
      });
    },
    unpublish(id, version, actor) {
      return transaction(() => {
        const app = requireCurrent(id, version);
        if (app.active_revision !== null || app.admin_revision !== null) {
          setActive.run(null, null, 1, id);
          bumpVersion.run(id);
          audit.run(actor, 'app.unpublish', id);
        }
        return manage(find.get(id));
      });
    },
    isAdmin: (email, bootstrap) => email === bootstrap || Boolean(getAdmin.get(email)),
    admins: (bootstrap) => [
      { email: bootstrap, bootstrap: true },
      ...db.prepare('SELECT email FROM administrators WHERE email != ? ORDER BY email').all(bootstrap),
    ],
    grant(email, actor, bootstrap) {
      return transaction(() => {
        if (email !== bootstrap && addAdmin.run(email, actor).changes) audit.run(actor, 'admin.grant', email);
      });
    },
    revoke(email, actor, bootstrap) {
      return transaction(() => {
        if (email === bootstrap) throw new HttpError(409, 'The environment administrator is managed in Coolify.');
        if (removeAdmin.run(email).changes) audit.run(actor, 'admin.revoke', email);
      });
    },
  };
}
