import { randomUUID } from 'node:crypto';
import { HttpError } from './validation.mjs';

function validateLink({ title, url }) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 80) {
    throw new HttpError(400, 'Enter a shortcut name up to 80 characters.');
  }
  const page = typeof url === 'string' && url.length <= 2048 && URL.parse(url.trim());
  if (!page || !['http:', 'https:'].includes(page.protocol) || !page.hostname ||
      page.username || page.password || page.href.length > 2048) {
    throw new HttpError(400, 'Enter an HTTP or HTTPS address without a username or password.');
  }
  return { title: title.trim(), url: page.href };
}

export function personalLinks(db, transaction, audit, analytics, promoteLink) {
  const list = db.prepare('SELECT id, title, url, version FROM personal_links WHERE subject = ?');
  const find = db.prepare('SELECT version FROM personal_links WHERE subject = ? AND id = ?');
  const duplicate = db.prepare('SELECT id, title FROM personal_links WHERE subject = ? AND url = ?');
  const insert = db.prepare('INSERT INTO personal_links (id, subject, title, url) VALUES (?, ?, ?, ?)');
  const change = db.prepare('UPDATE personal_links SET title = ?, url = ?, version = version + 1 WHERE subject = ? AND id = ?');
  const remove = db.prepare('DELETE FROM personal_links WHERE subject = ? AND id = ?');
  const adminList = db.prepare('SELECT id, title, url, version, clicks FROM personal_links');
  const adminFind = db.prepare('SELECT subject, version, clicks FROM personal_links WHERE id = ?');
  const launchable = db.prepare('SELECT url FROM personal_links WHERE subject = ? AND id = ?');
  const track = db.prepare('UPDATE personal_links SET clicks = clicks + 1 WHERE subject = ? AND id = ?');
  const get = (subject) => list.all(subject);
  function deleteShortcut(subject, id) {
    remove.run(subject, id);
    analytics.removeShortcut(id);
  }

  function updateLink(subject, id, input) {
    const { title, url } = validateLink(input);
    const existing = duplicate.get(subject, url);
    if (existing && existing.id !== id) throw new HttpError(409, 'A shortcut already uses that address.');
    change.run(title, url, subject, id);
  }

  return {
    get,
    listForAdmin: () => adminList.all(),
    launch(subject, id, countClick) {
      return transaction(() => {
        const link = launchable.get(subject, id);
        if (!link) throw new HttpError(404, 'Shortcut was not found.');
        if (countClick) {
          track.run(subject, id);
          analytics.record('shortcut', id);
        }
        return link.url;
      });
    },
    manage(input, actor) {
      return transaction(() => {
        const { action, id, version } = input;
        if (typeof id !== 'string' || !Number.isSafeInteger(version) || version < 1) {
          throw new HttpError(400, 'Choose a shortcut and its current version.');
        }
        const link = adminFind.get(id);
        if (!link) throw new HttpError(404, 'Shortcut was not found.');
        if (link.version !== version) throw new HttpError(409, 'This shortcut changed. Refresh the list and try again.');
        let appId;
        switch (action) {
          case 'edit':
            updateLink(link.subject, id, input);
            break;
          case 'promote':
            appId = promoteLink(link, input, actor);
            deleteShortcut(link.subject, id);
            break;
          case 'remove':
            deleteShortcut(link.subject, id);
            break;
          default:
            throw new HttpError(400, 'Choose a shortcut action.');
        }
        audit.run(actor, 'shortcut.' + action, id);
        return { appId, shortcuts: adminList.all() };
      });
    },
    update(subject, input) {
      return transaction(() => {
        const { action, id, version } = input;
        if (action === 'create') {
          const { title, url } = validateLink(input);
          const existing = duplicate.get(subject, url);
          if (!existing) insert.run(randomUUID(), subject, title, url);
          else if (existing.title !== title) throw new HttpError(409, 'You already have a shortcut to that address.');
          return get(subject);
        }
        if (action !== 'edit' && action !== 'remove') throw new HttpError(400, 'Choose a shortcut action.');
        if (typeof id !== 'string' || !Number.isSafeInteger(version) || version < 1) {
          throw new HttpError(400, 'Choose a shortcut and its current version.');
        }
        const current = find.get(subject, id);
        if (!current) throw new HttpError(404, 'Shortcut was not found.');
        if (current.version !== version) throw new HttpError(409, 'This shortcut changed. Reload the page and try again.');
        if (action === 'remove') deleteShortcut(subject, id);
        else updateLink(subject, id, input);
        return get(subject);
      });
    },
  };
}
