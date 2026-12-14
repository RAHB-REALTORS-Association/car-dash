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

export function personalLinks(db, transaction) {
  const list = db.prepare('SELECT id, title, url, version FROM personal_links WHERE subject = ?');
  const find = db.prepare('SELECT version FROM personal_links WHERE subject = ? AND id = ?');
  const duplicate = db.prepare('SELECT id, title FROM personal_links WHERE subject = ? AND url = ?');
  const insert = db.prepare('INSERT INTO personal_links (id, subject, title, url) VALUES (?, ?, ?, ?)');
  const change = db.prepare('UPDATE personal_links SET title = ?, url = ?, version = version + 1 WHERE subject = ? AND id = ?');
  const remove = db.prepare('DELETE FROM personal_links WHERE subject = ? AND id = ?');
  const get = (subject) => list.all(subject);

  return {
    get,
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
        if (action === 'remove') remove.run(subject, id);
        else {
          const { title, url } = validateLink(input);
          const existing = duplicate.get(subject, url);
          if (existing && existing.id !== id) throw new HttpError(409, 'You already have a shortcut to that address.');
          change.run(title, url, subject, id);
        }
        return get(subject);
      });
    },
  };
}
