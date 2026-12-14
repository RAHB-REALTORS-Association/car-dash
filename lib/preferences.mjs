import { HttpError, validateUrl } from './validation.mjs';

const maxFavorites = 500;
const appearances = ['system', 'light', 'dark'];

function appearance(value) {
  if (!appearances.includes(value)) throw new HttpError(400, 'Choose System, Light, or Dark.');
  return value;
}

export function userPreferences(db, transaction, visibleLinks) {
  const read = db.prepare('SELECT appearance, favorites FROM user_preferences WHERE subject = ?');
  const write = db.prepare(
    'INSERT INTO user_preferences (subject, appearance, favorites) VALUES (?, ?, ?) ' +
    'ON CONFLICT(subject) DO UPDATE SET appearance = excluded.appearance, favorites = excluded.favorites',
  );

  function display(row, visible) {
    if (!row) return null;
    const keys = new Set(JSON.parse(row.favorites));
    return {
      appearance: row.appearance,
      favoriteIds: visible.filter(({ id, url }) => keys.has(id) || keys.has(url)).map(({ id }) => id),
    };
  }

  return {
    get: (subject, admin) => display(read.get(subject), visibleLinks(admin)),
    update(subject, admin, input) {
      return transaction(() => {
        const current = read.get(subject);
        const visible = visibleLinks(admin);
        const keys = new Set(current ? JSON.parse(current.favorites) : []);
        let mode = current?.appearance ?? 'system';

        switch (input.action) {
          case 'import': {
            if (current) return display(current, visible);
            mode = appearance(input.appearance ?? 'system');
            const urls = input.favoriteUrls ?? [];
            if (!Array.isArray(urls) || urls.length > maxFavorites) throw new HttpError(400, 'Too many saved apps to import.');
            const ids = new Map(visible.map(({ id, url }) => [url, id]));
            for (const value of urls) {
              const url = validateUrl(value);
              // Retain URLs for cards that are currently unpublished so their stars can return.
              keys.add(ids.get(url) ?? url);
            }
            break;
          }
          case 'appearance':
            mode = appearance(input.appearance);
            break;
          case 'favorite': {
            if (typeof input.appId !== 'string' || typeof input.saved !== 'boolean') throw new HttpError(400, 'Choose a valid app and saved state.');
            const app = visible.find(({ id }) => id === input.appId);
            if (!app) throw new HttpError(404, 'App was not found.');
            keys.delete(app.url);
            if (input.saved) keys.add(app.id);
            else keys.delete(app.id);
            if (keys.size > maxFavorites) throw new HttpError(400, 'You can save up to 500 apps.');
            break;
          }
          default:
            throw new HttpError(400, 'Choose a setting to update.');
        }

        const row = { appearance: mode, favorites: JSON.stringify([...keys]) };
        write.run(subject, row.appearance, row.favorites);
        return display(row, visible);
      });
    },
  };
}
