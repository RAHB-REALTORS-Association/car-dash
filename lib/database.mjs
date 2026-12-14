import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { HttpError, validateCard } from './validation.mjs';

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
    if (version > 2) throw new Error('Unsupported dashboard database version.');
    if (version === 0) db.exec(createSchema);
    if (version < 2) db.exec(addAdminVisibility);
  });

  const find = db.prepare('SELECT * FROM apps WHERE id = ?');
  const manage = (row) => ({
    visibility: 'staff', tags: [], ...JSON.parse(row.draft), id: row.id, version: row.version,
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

  function requireCurrent(id, version) {
    const row = find.get(id);
    if (!row) throw new HttpError(404, 'App was not found.');
    if (row.version !== version) throw new HttpError(409, 'This app changed. Reopen it before saving.');
    return row;
  }

  function save(card, { id, version, mode, actor }) {
    if (id) requireCurrent(id, version);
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

  return {
    close: () => db.close(),
    db,
    published: (admin = false) => db.prepare(`
      SELECT apps.id, revisions.snapshot, apps.admin_revision FROM apps
      JOIN revisions ON revisions.id = coalesce(apps.active_revision, CASE WHEN ? THEN apps.admin_revision END)
      ORDER BY apps.rowid
    `).all(Number(admin)).map(({ id, snapshot, admin_revision }) => ({
      tags: [], ...JSON.parse(snapshot), id, visibility: admin_revision === null ? 'staff' : 'admins',
    })),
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
        return save(validateCard(JSON.parse(app.draft), true), { id, version, mode: 'publish', actor });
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
