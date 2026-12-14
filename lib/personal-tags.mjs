import { HttpError, validateTags } from './validation.mjs';

export function personalTags(db, transaction, publishedJoin) {
  const list = db.prepare(`
    SELECT tags.app_id AS appId, tags.tags ${publishedJoin}
    JOIN personal_app_tags AS tags ON tags.app_id = apps.id
    WHERE tags.subject = ?
  `);
  const visible = db.prepare(`SELECT 1 ${publishedJoin} WHERE apps.id = ?`);
  const save = db.prepare(`
    INSERT INTO personal_app_tags (subject, app_id, tags) VALUES (?, ?, ?)
    ON CONFLICT(subject, app_id) DO UPDATE SET tags = excluded.tags
  `);
  const remove = db.prepare('DELETE FROM personal_app_tags WHERE subject = ? AND app_id = ?');
  const get = (subject, admin) => list.all(Number(admin), subject)
    .map(({ appId, tags }) => ({ appId, tags: JSON.parse(tags) }));

  return {
    get,
    update(subject, admin, { appId, tags: input }) {
      if (typeof appId !== 'string') throw new HttpError(400, 'Choose an app to tag.');
      const tags = validateTags(input);
      return transaction(() => {
        if (!visible.get(Number(admin), appId)) throw new HttpError(404, 'App was not found.');
        if (tags.length) save.run(subject, appId, JSON.stringify(tags));
        else remove.run(subject, appId);
        return get(subject, admin);
      });
    },
  };
}
