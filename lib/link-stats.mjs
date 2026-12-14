import { HttpError } from './validation.mjs';

export const addDailyStats = `
  CREATE TABLE link_click_days (
    kind TEXT NOT NULL CHECK (kind IN ('app', 'shortcut')),
    link_id TEXT NOT NULL,
    day TEXT NOT NULL,
    clicks INTEGER NOT NULL CHECK (clicks > 0),
    PRIMARY KEY (kind, link_id, day)
  ) STRICT;
  CREATE INDEX link_click_days_date ON link_click_days (day);
  PRAGMA user_version = 8;
`;

const calendar = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
});

function dateInput(value) {
  if (!value) return null;
  const date = new Date(value + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, 'Choose a valid date.');
  }
  return value;
}

export function linkAnalytics(db) {
  const record = db.prepare(`
    INSERT INTO link_click_days (kind, link_id, day, clicks) VALUES (?, ?, ?, 1)
    ON CONFLICT (kind, link_id, day) DO UPDATE SET clicks = clicks + 1
  `);
  const move = db.prepare("UPDATE link_click_days SET kind = 'app', link_id = ? WHERE kind = 'shortcut' AND link_id = ?");
  const remove = db.prepare("DELETE FROM link_click_days WHERE kind = 'shortcut' AND link_id = ?");
  const apps = db.prepare(`
    SELECT apps.id, apps.clicks,
      json_extract(coalesce(revisions.snapshot, apps.draft), '$.title') AS title,
      json_extract(coalesce(revisions.snapshot, apps.draft), '$.url') AS url,
      CASE WHEN apps.admin_revision IS NOT NULL THEN 'admins'
           WHEN apps.active_revision IS NOT NULL THEN 'staff' ELSE 'unpublished' END AS visibility
    FROM apps LEFT JOIN revisions ON revisions.id = coalesce(apps.active_revision, apps.admin_revision)
  `);
  const shortcuts = db.prepare('SELECT id, title, url, clicks FROM personal_links');
  const range = `FROM link_click_days
    WHERE ($kind = 'all' OR kind = $kind) AND ($from IS NULL OR day >= $from) AND ($to IS NULL OR day <= $to)`;
  const series = db.prepare(`SELECT day, sum(clicks) AS clicks ${range} GROUP BY day ORDER BY day`);
  const linkTotals = db.prepare(`SELECT kind, link_id, sum(clicks) AS clicks ${range} GROUP BY kind, link_id`);

  return {
    record: (kind, id) => record.run(kind, id, calendar.format(new Date())),
    promote: (shortcutId, appId) => move.run(appId, shortcutId),
    removeShortcut: (id) => remove.run(id),
    report(query = new URLSearchParams()) {
      const kind = query.get('kind') ?? 'all';
      const from = dateInput(query.get('from'));
      const to = dateInput(query.get('to'));
      if (!['all', 'app', 'shortcut'].includes(kind)) throw new HttpError(400, 'Choose a link type.');
      if (from && to && from > to) throw new HttpError(400, 'The start date must be on or before the end date.');
      const filters = { kind, from, to };
      const dated = Boolean(from || to);
      const totals = new Map(dated ? linkTotals.all(filters).map((row) => [row.kind + ':' + row.link_id, row.clicks]) : []);
      const forKind = (type, list) => list.map((link) => ({
        ...link, clicks: dated ? totals.get(type + ':' + link.id) ?? 0 : link.clicks,
      }));
      return {
        apps: kind === 'shortcut' ? [] : forKind('app', apps.all()),
        shortcuts: kind === 'app' ? [] : forKind('shortcut', shortcuts.all()),
        timeline: series.all(filters),
        today: calendar.format(new Date()),
      };
    },
  };
}
