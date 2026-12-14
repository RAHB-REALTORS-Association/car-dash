const icons = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  star: '<path d="m12 3 2.75 5.57 6.15.89-4.45 4.34 1.05 6.13L12 17.04l-5.5 2.89 1.05-6.13L3.1 9.46l6.15-.89z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  categories: '<path d="M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10"/>',
  users: '<circle cx="9" cy="7" r="3"/><path d="M2 20v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M17 4a3 3 0 0 1 0 6m2 4a4 4 0 0 1 3 4v2"/>',
  contrast: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
  clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1" fill="var(--surface)"/><path d="m9 14 2 2 4-4"/>',
  chat: '<path d="M20 11a8 8 0 0 1-8 8H4l1.5-4A8 8 0 1 1 20 11Z"/><path d="M8 11h8"/>',
  pen: '<path d="m4 20 4-.8L20 7l-3-3L5 16l-1 4Zm11-14 3 3"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v5h4m-9 5h6m-6 4h6"/>',
  scan: '<path d="M9 4H4v5m11-5h5v5m0 6v5h-5m-6 0H4v-5m0-3h16"/>',
  calendar: '<rect x="4" y="6" width="16" height="14" rx="2"/><path d="M8 4v4m8-4v4M4 10h16"/>',
  swap: '<path d="M4 8h15l-4-4m5 12H5l4 4"/>',
  audio: '<path d="M4 13h3l2-6 4 11 3-8 1 3h3"/>',
  link: '<path d="m10 13 4-4m-7 6-2 2a3 3 0 0 0 4 4l4-4a3 3 0 0 0 0-4m4-4 2-2a3 3 0 0 0-4-4l-4 4a3 3 0 0 0 0 4"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v2"/>',
  chart: '<path d="M4 4v16h16M8 16v-4m5 4V9m5 7V6"/>',
  monitor: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v3m-4 0h8"/>',
};
const $ = (selector) => document.querySelector(selector);
const make = (tag, text = '', className = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
};
function draw(name) {
  const span = make('span');
  span.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' + icons[name] + '</svg>';
  return span;
}
document.querySelectorAll('[data-icon]').forEach((element) => element.append(draw(element.dataset.icon)));

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem('car-dash-' + key)) ?? fallback; }
  catch { return fallback; }
}
const prefersDark = matchMedia('(prefers-color-scheme: dark)');
const theme = $('#theme');
const preferenceStatus = $('#preference-status');
let preferencesReady = false;
let savedAppearance = 'system';
let favoriteIds = new Set();
const savingFavorites = new Set();
let preferenceQueue = Promise.resolve();
function renderTheme() {
  document.documentElement.dataset.theme = theme.value === 'system' ? (prefersDark.matches ? 'dark' : 'light') : theme.value;
}
theme.addEventListener('change', async () => {
  theme.disabled = true;
  renderTheme();
  await savePreference({ action: 'appearance', appearance: theme.value });
  theme.value = savedAppearance;
  renderTheme();
  theme.disabled = false;
  if (!$('#browse').hidden) renderCards();
});
prefersDark.addEventListener('change', renderTheme);
renderTheme();

const appNameOrder = new Intl.Collator('en-CA', { numeric: true, sensitivity: 'base' });
let categories = new Map();
let published = [];
let directoryMessage = 'Loading apps…';
let view = 'directory';
let category = 'all';
const search = $('#search');
const tagFilter = $('#tag-filter');
const cards = $('#cards');
const savedCards = $('#saved-cards');
const empty = $('#empty');
let personalTags;
const filterButtons = [];
const viewLabels = {
  directory: 'App directory', saved: 'Saved apps', overview: 'Administration', stats: 'Link stats',
  'user-links': 'User links', users: 'Users', add: 'Add an app', access: 'Administrator access',
  manage: 'Manage apps', categories: 'Manage categories',
};

function card(app, preview = false) {
  const tile = make('article', '', 'card');
  const top = make('div', '', 'card-top');
  const mark = make('div', '', 'app-mark');
  mark.dataset.category = app.category;
  const initials = app.title.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]).join('').toUpperCase();
  const fallback = () => mark.replaceChildren(app.icon ? draw(app.icon) : make('span', initials || '·'));
  fallback();
  if (app.logo) {
    const image = make('img');
    image.alt = '';
    image.addEventListener('load', () => mark.replaceChildren(image), { once: true });
    image.src = app.logo;
  }

  const heading = make('h3');
  if (preview) heading.textContent = app.title || 'App name';
  else {
    const launch = make('a', app.title, 'launch');
    launch.href = '/launch/app/' + app.id;
    launch.target = '_blank';
    launch.rel = 'noopener noreferrer';
    launch.append(make('span', ' (opens in a new tab)', 'sr-only'));
    heading.append(launch);
  }
  const title = make('div');
  const categoryName = categories.get(app.category) ?? '';
  title.append(heading, make('p', app.visibility === 'admins' ? categoryName + ' · Admins only' : categoryName, 'category'));
  top.append(mark, title);
  tile.append(top);
  if (!preview) {
    tile.dataset.appId = app.id;
    const favorite = make('button', '', 'icon-button favorite');
    favorite.type = 'button';
    favorite.setAttribute('aria-label', 'Save ' + app.title);
    favorite.setAttribute('aria-pressed', String(favoriteIds.has(app.id)));
    favorite.disabled = !preferencesReady || savingFavorites.has(app.id);
    favorite.append(draw('star'));
    favorite.addEventListener('click', async () => {
      const neighbour = tile.nextElementSibling ?? tile.previousElementSibling;
      const originalView = view;
      const saved = !favoriteIds.has(app.id);
      const hadFocus = document.activeElement === favorite;
      savingFavorites.add(app.id);
      favorite.disabled = true;
      const updated = await savePreference({ action: 'favorite', appId: app.id, saved });
      savingFavorites.delete(app.id);
      if ($('#browse').hidden) return;
      const restoreFocus = hadFocus && view === originalView &&
        (document.activeElement === document.body || document.activeElement === favorite);
      renderCards();
      if (restoreFocus) {
        const focusId = updated && view === 'saved' ? neighbour?.dataset.appId : app.id;
        const matching = [...savedCards.children, ...cards.children].find((item) => item.dataset.appId === focusId);
        (matching?.querySelector('.favorite') ?? search).focus();
      }
    });
    tile.append(favorite);
  }
  const foot = make('div', '', 'card-domain');
  foot.append(make('span', app.url ? new URL(app.url).hostname : 'App website'));
  if (!preview) {
    const editTags = make('button', 'My tags', 'edit-personal-tags');
    editTags.type = 'button';
    editTags.setAttribute('aria-label', 'Edit my tags for ' + app.title);
    editTags.disabled = !personalTags;
    editTags.addEventListener('click', () => editPersonalTags(app));
    foot.append(editTags);
  }
  foot.append(draw('arrow'));
  tile.append(make('p', app.description || (preview ? 'The description will appear here.' : ''), 'card-description'));
  if (app.tags?.length) {
    const tags = make('ul', '', 'card-tags');
    tags.setAttribute('aria-label', 'Tags');
    tags.append(...app.tags.map((tag) => make('li', tag)));
    tile.append(tags);
  }
  const mine = preview ? [] : tagsFor(app);
  if (mine.length) {
    const tags = make('ul', '', 'card-tags');
    tags.setAttribute('aria-label', 'My private tags');
    for (const label of mine) {
      const tag = make('li', '', 'private-tag');
      tag.append(draw('lock'), make('span', label));
      tags.append(tag);
    }
    tile.append(tags);
  }
  tile.append(foot);
  return tile;
}

const categoryIcons = new Map([
  ['all', 'grid'], ['operations', 'clipboard'], ['productivity', 'calendar'],
  ['documents', 'file'], ['it', 'monitor'],
]);

function renderCategoryControls(list) {
  categories = new Map(list.map(({ id, name }) => [id, name]));
  if (!categories.has(category)) category = 'all';
  filterButtons.length = 0;
  for (const [value, label] of [['all', 'All apps'], ...categories]) {
    const filter = make('button');
    filter.type = 'button';
    filter.dataset.category = value;
    filter.append(draw(categoryIcons.get(value) ?? 'categories'), make('span', label));
    filter.addEventListener('click', () => {
      category = value;
      renderCards();
    });
    filterButtons.push(filter);
  }
  $('#filters').replaceChildren(...filterButtons);
  const chosen = appCategory.value;
  appCategory.replaceChildren(new Option('Choose a category', ''), ...list.map(({ id, name }) => new Option(name, id)));
  appCategory.value = categories.has(chosen) ? chosen : '';
}

const tagKey = (label) => label.normalize('NFC').toLowerCase();
const tagsFor = (app) => personalTags?.get(app.id) ?? [];

function renderTagOptions(apps) {
  const active = tagFilter.value;
  tagFilter.replaceChildren(new Option('All tags', ''));
  for (const [source, label, getTags] of [
    ['shared', 'Shared tags', (app) => app.tags ?? []],
    ['private', 'My tags', tagsFor],
  ]) {
    const labels = new Map();
    for (const app of apps) {
      for (const tag of getTags(app)) {
        const key = tagKey(tag);
        if (!labels.has(key)) labels.set(key, tag);
      }
    }
    if (!labels.size) continue;
    const group = make('optgroup');
    group.label = label;
    const sorted = [...labels].sort((first, second) => appNameOrder.compare(first[1], second[1]));
    group.append(...sorted.map(([value, title]) => new Option(title, source + ':' + value)));
    tagFilter.append(group);
  }
  tagFilter.value = active;
  if (tagFilter.selectedIndex < 0) tagFilter.selectedIndex = 0;
  $('#tag-control').hidden = tagFilter.options.length === 1;
}

function renderCards() {
  const source = view === 'saved' ? published.filter((app) => favoriteIds.has(app.id)) : published;
  renderTagOptions(source);
  const tag = tagFilter.value;
  const query = tagKey(search.value.trim()).split(/\s+/);
  const shortcutCount = renderShortcuts(view === 'directory', query);
  const visible = source.filter((app) => {
    const shared = app.tags ?? [];
    const mine = tagsFor(app);
    const searchable = tagKey([app.title, app.description, app.url, categories.get(app.category), ...shared, ...mine].join(' '));
    return (category === 'all' || category === app.category) &&
      (!tag || shared.some((label) => 'shared:' + tagKey(label) === tag) ||
        mine.some((label) => 'private:' + tagKey(label) === tag)) &&
      query.every((word) => searchable.includes(word));
  });
  for (const button of filterButtons) button.setAttribute('aria-pressed', String(button.dataset.category === category));
  const saved = [];
  const other = [];
  for (const app of visible) {
    const section = view === 'directory' && favoriteIds.has(app.id) ? saved : other;
    section.push(card(app));
  }
  savedCards.replaceChildren(...saved);
  cards.replaceChildren(...other);
  $('#saved-section').hidden = !saved.length;
  $('#other-section').hidden = !other.length;
  $('#other-title').hidden = !saved.length && !shortcutCount;
  const linkCount = shortcutCount ? ' · ' + shortcutCount + (shortcutCount === 1 ? ' shortcut' : ' shortcuts') : '';
  $('#result-count').textContent = visible.length + (visible.length === 1 ? ' app' : ' apps') + linkCount;
  empty.hidden = visible.length + shortcutCount > 0;
  empty.textContent = directoryMessage || (view === 'saved' && !favoriteIds.size
    ? 'Save apps with the star on each card to see them here.'
    : published.length || (view === 'directory' && shortcuts.length)
      ? 'No results match. Try a different search or filter.'
      : 'The directory has no published apps yet.');
}
search.addEventListener('input', renderCards);
tagFilter.addEventListener('change', renderCards);

const shortcutSection = $('#shortcuts-section');
const shortcutCards = $('#shortcut-cards');
const addShortcut = $('#add-shortcut');
const shortcutStatus = $('#shortcut-status');
const shortcutDialog = $('#shortcut-dialog');
const shortcutForm = $('#shortcut-form');
const shortcutName = $('#shortcut-name');
const shortcutUrl = $('#shortcut-url');
const shortcutError = $('#shortcut-error');
const saveShortcut = $('#save-shortcut');
const cancelShortcut = $('#cancel-shortcut');
const removeShortcut = $('#start-shortcut-removal');
let shortcuts = [];
let editingShortcut;

function shortcutCard(shortcut) {
  const tile = make('article', '', 'shortcut-card');
  tile.dataset.shortcutId = shortcut.id;
  const mark = make('span', '', 'app-mark');
  mark.append(draw('link'));
  const heading = make('h3');
  const launch = make('a', shortcut.title, 'launch');
  launch.href = '/launch/shortcut/' + shortcut.id;
  launch.target = '_blank';
  launch.rel = 'noopener noreferrer';
  launch.append(make('span', ' (opens in a new tab)', 'sr-only'));
  heading.append(launch);
  const details = make('div');
  details.append(heading, make('p', new URL(shortcut.url).host));
  const edit = make('button', '', 'icon-button');
  edit.type = 'button';
  edit.title = 'Edit shortcut';
  edit.setAttribute('aria-label', 'Edit shortcut ' + shortcut.title);
  edit.append(draw('pen'));
  edit.addEventListener('click', () => openShortcut(shortcut));
  tile.append(mark, details, edit);
  return tile;
}

function renderShortcuts(show, query) {
  shortcutSection.hidden = !show;
  if (!show) return 0;
  const matches = shortcuts.filter(({ title, url }) => {
    const searchable = tagKey(title + ' ' + url);
    return query.every((word) => searchable.includes(word));
  });
  shortcutCards.replaceChildren(...matches.map(shortcutCard));
  shortcutCards.hidden = !matches.length;
  return matches.length;
}

function applyShortcuts(links) {
  shortcuts = links.sort((a, b) => appNameOrder.compare(a.title, b.title));
  if (!$('#browse').hidden) renderCards();
}

async function loadShortcuts() {
  try {
    applyShortcuts(await api('shortcuts'));
    addShortcut.disabled = false;
  } catch {
    shortcutStatus.textContent = 'Could not load your shortcuts. Reload to try again.';
  }
}

function confirmShortcutRemoval(confirming) {
  shortcutForm.noValidate = confirming;
  $('#shortcut-dialog-title').textContent = confirming ? 'Remove shortcut' : editingShortcut ? 'Edit shortcut' : 'Add shortcut';
  $('#shortcut-fields').hidden = $('#shortcut-help').hidden = confirming;
  const help = $('#shortcut-remove-help');
  help.hidden = !confirming;
  help.textContent = confirming ? 'Remove “' + editingShortcut.title + '” from your shortcuts?' : '';
  removeShortcut.hidden = confirming || !editingShortcut;
  saveShortcut.textContent = confirming ? 'Remove shortcut' : 'Save shortcut';
  shortcutError.textContent = '';
}

function openShortcut(shortcut) {
  editingShortcut = shortcut;
  shortcutName.value = shortcut?.title ?? '';
  shortcutUrl.value = shortcut?.url ?? '';
  shortcutStatus.textContent = '';
  confirmShortcutRemoval(false);
  shortcutDialog.showModal();
  shortcutName.focus();
}

addShortcut.addEventListener('click', () => openShortcut());
removeShortcut.addEventListener('click', () => {
  confirmShortcutRemoval(true);
  cancelShortcut.focus();
});
cancelShortcut.addEventListener('click', () => {
  if (!shortcutForm.noValidate) shortcutDialog.close();
  else {
    confirmShortcutRemoval(false);
    removeShortcut.focus();
  }
});
shortcutDialog.addEventListener('cancel', (event) => {
  if (saveShortcut.disabled) event.preventDefault();
});
shortcutForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saveShortcut.disabled) return;
  const action = shortcutForm.noValidate ? 'remove' : editingShortcut ? 'edit' : 'create';
  const input = {
    action, id: editingShortcut?.id, version: editingShortcut?.version,
    title: shortcutName.value, url: shortcutUrl.value,
  };
  shortcutError.textContent = '';
  saveShortcut.disabled = cancelShortcut.disabled = removeShortcut.disabled = true;
  shortcutName.readOnly = shortcutUrl.readOnly = true;
  try {
    applyShortcuts(await api('shortcuts', input));
    shortcutDialog.close();
    const tile = [...shortcutCards.children].find((item) => item.dataset.shortcutId === input.id);
    (tile?.querySelector('button') ?? addShortcut).focus();
    shortcutStatus.textContent = action === 'remove' ? 'Shortcut removed.' : 'Shortcut saved.';
  } catch (error) {
    shortcutError.textContent = error.message;
  } finally {
    saveShortcut.disabled = cancelShortcut.disabled = removeShortcut.disabled = false;
    shortcutName.readOnly = shortcutUrl.readOnly = false;
    if (shortcutDialog.open) (shortcutForm.noValidate ? cancelShortcut : shortcutName).focus();
  }
});

const personalTagDialog = $('#personal-tag-dialog');
const personalTagInput = $('#personal-tag-input');
const personalTagError = $('#personal-tag-error');
const personalTagStatus = $('#personal-tag-status');
const savePersonalTags = $('#save-personal-tags');
const cancelPersonalTags = $('#cancel-personal-tags');
let taggingApp;

function editPersonalTags(app) {
  taggingApp = app.id;
  $('#personal-tag-title').textContent = 'My tags for ' + app.title;
  personalTagInput.value = tagsFor(app).join(', ');
  personalTagError.textContent = '';
  personalTagStatus.textContent = '';
  personalTagDialog.showModal();
  personalTagInput.focus();
}

function applyPersonalTags(entries) {
  personalTags = new Map(entries.map(({ appId, tags }) => [appId, tags]));
  if (!$('#browse').hidden) renderCards();
}

async function loadPersonalTags() {
  try {
    applyPersonalTags(await api('personal-tags'));
  } catch {
    personalTagStatus.textContent = 'Could not load your private tags. Reload to try again.';
  }
}

cancelPersonalTags.addEventListener('click', () => personalTagDialog.close());
personalTagDialog.addEventListener('cancel', (event) => {
  if (savePersonalTags.disabled) event.preventDefault();
});
$('#personal-tag-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (savePersonalTags.disabled) return;
  const tags = personalTagInput.value.split(',').map((tag) => tag.trim()).filter(Boolean);
  personalTagError.textContent = '';
  savePersonalTags.disabled = cancelPersonalTags.disabled = personalTagInput.disabled = true;
  try {
    applyPersonalTags(await api('personal-tags', { appId: taggingApp, tags }));
    personalTagDialog.close();
    const tile = [...savedCards.children, ...cards.children].find((item) => item.dataset.appId === taggingApp);
    (tile?.querySelector('.edit-personal-tags') ?? search).focus();
    personalTagStatus.textContent = 'Private tags saved.';
  } catch (error) {
    personalTagError.textContent = error.message;
  } finally {
    savePersonalTags.disabled = cancelPersonalTags.disabled = personalTagInput.disabled = false;
    if (personalTagDialog.open) personalTagInput.focus();
  }
});

const sidebar = $('#sidebar');
const menu = $('#menu');
const backdrop = $('.backdrop');
function navigation(open, restoreFocus = true) {
  sidebar.classList.toggle('open', open);
  $('.workspace').inert = open;
  menu.setAttribute('aria-expanded', String(open));
  backdrop.hidden = !open;
  if (open) $('.side-close').focus();
  else if (restoreFocus) menu.focus();
}
menu.addEventListener('click', () => navigation(!sidebar.classList.contains('open')));
$('.side-close').addEventListener('click', () => navigation(false));
backdrop.addEventListener('click', () => navigation(false));
matchMedia('(min-width: 801px)').addEventListener('change', () => navigation(false, false));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && sidebar.classList.contains('open')) navigation(false);
  if (event.key === '/' && !event.altKey && !event.ctrlKey && !event.metaKey &&
      !event.target.closest('input, select, textarea, [contenteditable]') && !$('#browse').hidden) {
    event.preventDefault();
    search.focus();
  }
});

function show(next, focus = false) {
  view = next;
  const browse = view === 'directory' || view === 'saved';
  $('#browse').hidden = !browse;
  $('#admin-nav').hidden = browse;
  $('#overview').hidden = view !== 'overview';
  $('#stats').hidden = view !== 'stats';
  $('#user-links').hidden = view !== 'user-links';
  $('#users').hidden = view !== 'users';
  $('#add').hidden = view !== 'add';
  $('#access').hidden = view !== 'access';
  $('#manage').hidden = view !== 'manage';
  $('#categories').hidden = view !== 'categories';
  if (view === 'manage') loadManagedApps();
  if (view === 'categories') loadManagedCategories();
  if (view === 'access') loadAdmins();
  if (view === 'overview' || view === 'stats') loadLinkStats(view);
  if (view === 'user-links') loadUserLinks();
  if (view === 'users') loadUsers();
  $('#breadcrumb').textContent = viewLabels[view];
  document.querySelectorAll('[data-nav]').forEach((button) => {
    const adminRoot = button.dataset.view === 'overview' && button.closest('[data-admin]');
    if (button.dataset.view === view || (adminRoot && !browse)) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (browse) {
    category = 'all';
    search.value = '';
    tagFilter.value = '';
    $('#directory-title').textContent = viewLabels[view];
    $('#directory-description').textContent = view === 'saved' ? 'Open your saved apps.' : 'Find and open the tools you use at Cornerstone.';
    renderCards();
  }
  navigation(false, false);
  if (focus) $('#content').focus();
}
document.querySelectorAll('[data-nav]').forEach((button) => button.addEventListener('click', () => {
  if (button.dataset.view === 'add' && editing) resetEditor();
  show(button.dataset.view, true);
}));
$('#nav-shortcuts').addEventListener('click', () => {
  show('directory');
  $('#shortcuts-title').focus();
});

const lookup = $('#lookup');
const urlField = $('#lookup-url');
const draft = $('#draft');
const titleField = $('#app-title');
const description = $('#app-description');
const appCategory = $('#app-category');
const appTags = $('#app-tags');
const appVisibility = $('#app-visibility');
const upload = $('#app-logo');
const logoStatus = $('#draft-status');
let activeUrl = '';
let logo = '';
let editing = null;
let lookupVersion = 0;
let savingApp = false;
const lookupStatus = $('#lookup-status');
const lookupButton = lookup.querySelector('button');

async function api(path, body) {
  const options = body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const response = await fetch('/api/' + path, options);
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(result.error || 'Could not reach the dashboard. Reload if your session has expired.');
  }
  return result;
}

function applyPreferences(settings) {
  savedAppearance = settings?.appearance ?? 'system';
  favoriteIds = new Set(settings?.favoriteIds ?? []);
  theme.value = savedAppearance;
  renderTheme();
}

function savePreference(update) {
  const result = preferenceQueue.then(async () => {
    preferenceStatus.textContent = '';
    try {
      applyPreferences(await api('preferences', update));
      return true;
    } catch (error) {
      preferenceStatus.textContent = error.message;
      return false;
    }
  });
  preferenceQueue = result;
  return result;
}

async function loadPreferences() {
  try {
    let settings = await api('preferences');
    if (!settings) {
      const oldMode = read('theme', null);
      const oldFavorites = read('favorites', null);
      const appearance = ['system', 'light', 'dark'].includes(oldMode) ? oldMode : null;
      const favoriteUrls = Array.isArray(oldFavorites) ? [...new Set(oldFavorites.filter((value) => {
        if (typeof value !== 'string' || value.length > 2048) return false;
        const url = URL.parse(value);
        return url?.protocol === 'https:' && !url.username && !url.password && !url.port &&
          url.hostname.includes('.') && url.href.length <= 2048;
      }))].slice(0, 500) : null;
      if (appearance || favoriteUrls) {
        settings = await api('preferences', { action: 'import', appearance, favoriteUrls });
      }
    }
    applyPreferences(settings);
    if (settings) {
      try {
        localStorage.removeItem('car-dash-theme');
        localStorage.removeItem('car-dash-favorites');
      } catch {
        // Browser storage is optional after the server has settings.
      }
    }
    preferencesReady = true;
    theme.disabled = false;
  } catch {
    preferenceStatus.textContent = 'Could not load your saved apps and appearance. Reload to try again.';
  }
  if (!$('#browse').hidden) renderCards();
}

async function loadDirectory() {
  try {
    const [apps, list] = await Promise.all([api('apps'), api('categories')]);
    published = apps;
    renderCategoryControls(list);
    published.sort((first, second) => appNameOrder.compare(first.title, second.title));
    directoryMessage = '';
  } catch (error) {
    directoryMessage = error.message;
  }
  if (!$('#browse').hidden) renderCards();
}

function entry(url = activeUrl) {
  return {
    url, title: titleField.value.trim(), description: description.value.trim(),
    category: appCategory.value, visibility: appVisibility.value,
    tags: appTags.value.split(',').map((tag) => tag.trim()).filter(Boolean), logo,
  };
}
function renderDraft() {
  $('#card-preview').replaceChildren(card(entry(), true));
  $('#reset-logo').hidden = !logo;
}
function openDraft(app) {
  editing = app.id ? { id: app.id, version: app.version } : null;
  activeUrl = app.url;
  urlField.value = activeUrl;
  titleField.value = app.title || '';
  description.value = app.description || '';
  const defaultCategory = categories.has('productivity') ? 'productivity' : categories.keys().next().value ?? '';
  appCategory.value = categories.has(app.category) ? app.category : app.category ? '' : defaultCategory;
  appTags.value = (app.tags ?? []).join(', ');
  appVisibility.value = app.visibility || 'staff';
  logo = app.logo || '';
  upload.value = '';
  draft.hidden = false;
  logoStatus.textContent = '';
  $('#editor-title').textContent = editing ? 'Edit app' : 'Add an app';
  renderDraft();
}
function resetEditor() {
  ++lookupVersion;
  lookupButton.disabled = false;
  openDraft({ url: '' });
  lookupStatus.textContent = '';
  draft.hidden = true;
}

function launchUrl() {
  const value = urlField.value.trim();
  const url = value && URL.parse(value.includes('://') ? value : 'https://' + value);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || !url.hostname.includes('.')) {
    throw new Error('Enter an HTTPS URL without credentials or a custom port.');
  }
  return url.href;
}

lookup.addEventListener('submit', async (event) => {
  event.preventDefault();
  const current = ++lookupVersion;
  let url;
  try {
    url = launchUrl();
  } catch (error) {
    lookupStatus.textContent = error.message;
    return;
  }
  lookupStatus.textContent = 'Looking up app details…';
  lookupButton.disabled = true;
  try {
    const details = await api('admin/metadata', { url });
    if (current !== lookupVersion) return;
    const app = draft.hidden ? {} : entry();
    openDraft({
      ...details, ...app, ...editing, url,
      title: app.title || details.title, description: app.description || details.description, logo: app.logo || details.logo,
    });
    lookupStatus.textContent = details.message;
  } catch (error) {
    if (current !== lookupVersion) return;
    if (draft.hidden) openDraft({ url });
    lookupStatus.textContent = error.message;
  } finally {
    if (current === lookupVersion) lookupButton.disabled = false;
  }
});
urlField.addEventListener('input', () => {
  ++lookupVersion;
  lookupButton.disabled = false;
  lookupStatus.textContent = '';
});
$('#manual').addEventListener('click', () => {
  try {
    const url = launchUrl();
    ++lookupVersion;
    lookupButton.disabled = false;
    openDraft({ ...(draft.hidden ? {} : entry()), ...editing, url });
    lookupStatus.textContent = '';
    titleField.focus();
  } catch (error) {
    lookupStatus.textContent = error.message;
    urlField.focus();
  }
});
draft.addEventListener('input', (event) => {
  if (event.target !== upload) renderDraft();
});
upload.addEventListener('change', () => {
  const [file] = upload.files;
  if (!file) return;
  const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/x-icon', 'image/vnd.microsoft.icon'];
  if (!allowed.includes(file.type) || file.size > 128 * 1024) {
    logoStatus.textContent = 'Choose a PNG, JPEG, WebP, GIF or ICO file up to 128 KB.';
    upload.value = '';
    return;
  }
  const reader = new FileReader();
  reader.addEventListener('load', () => {
    if (upload.files[0] !== file) return;
    logo = reader.result;
    logoStatus.textContent = '';
    renderDraft();
  }, { once: true });
  reader.readAsDataURL(file);
});
$('#reset-logo').addEventListener('click', () => {
  logo = '';
  upload.value = '';
  renderDraft();
  upload.focus();
});
async function saveApp(mode) {
  if (savingApp) return;
  savingApp = true;
  const buttons = [...draft.querySelectorAll('.actions button')];
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const app = await api('admin/apps', { ...entry(launchUrl()), ...editing, mode });
    openDraft(app);
    logoStatus.textContent = mode === 'publish' ? 'Published to the staff directory.' : 'Draft saved.';
    if (mode === 'publish') await loadDirectory();
  } catch (error) {
    logoStatus.textContent = error.message;
  } finally {
    savingApp = false;
    buttons.forEach((button) => { button.disabled = false; });
  }
}
$('#save-draft').addEventListener('click', () => saveApp('draft'));
draft.addEventListener('submit', (event) => {
  event.preventDefault();
  saveApp('publish');
});

async function loadManagedApps(message = '', focusId = null) {
  const status = $('#manage-status');
  const list = $('#managed-apps');
  status.textContent = 'Loading apps…';
  list.replaceChildren();
  try {
    const apps = await api('admin/apps');
    status.textContent = apps.length ? message : 'No apps have been added yet.';
    for (const app of apps) {
      const row = make('li');
      const name = app.title || new URL(app.url).hostname;
      const label = make('div', name);
      const state = app.published ? (app.dirty ? 'Published · draft changes' : 'Published') : 'Unpublished';
      const publication = make('small', state, 'publication');
      publication.dataset.published = String(app.published);
      label.append(publication);
      const visibilityLabel = (visibility) => visibility === 'admins' ? 'Admins only' : 'All signed-in staff';
      if (app.published && app.visibility !== app.publishedVisibility) {
        label.append(make('small', visibilityLabel(app.publishedVisibility) + ' · Draft: ' + visibilityLabel(app.visibility)));
      } else if (app.visibility === 'admins') {
        label.append(make('small', 'Admins only'));
      }
      const actions = make('div', '', 'row-actions');
      const edit = make('button', 'Edit', 'secondary');
      edit.addEventListener('click', () => {
        resetEditor();
        openDraft(app);
        show('add', true);
      });
      const action = app.published ? 'Unpublish' : 'Publish';
      const toggle = make('button', action, app.published ? 'subtle' : 'primary');
      toggle.setAttribute('aria-label', action + ' ' + name);
      toggle.disabled = !app.published && !app.title;
      if (toggle.disabled) {
        const hint = make('small', 'Add a name to publish.');
        hint.id = 'publish-hint-' + app.id;
        toggle.setAttribute('aria-describedby', hint.id);
        label.append(hint);
      }
      toggle.addEventListener('click', async () => {
        if (app.published && !confirm('Remove ' + name + ' from the staff directory? Its draft will be kept.')) return;
        toggle.disabled = true;
        edit.disabled = true;
        try {
          await api('admin/' + action.toLowerCase(), { id: app.id, version: app.version });
          const message = app.published
            ? name + ' is now hidden from staff.'
            : name + ' is now visible to staff.';
          await Promise.all([loadDirectory(), loadManagedApps(message, app.id)]);
        } catch (error) {
          status.textContent = error.message;
          toggle.disabled = false;
          edit.disabled = false;
        }
      });
      actions.append(edit, toggle);
      row.append(label, actions);
      list.append(row);
      if (focusId === app.id && view === 'manage') (toggle.disabled ? edit : toggle).focus();
    }
  } catch (error) {
    status.textContent = error.message;
  }
}


const categoryStatus = $('#category-status');
const categoryDialog = $('#category-dialog');
const categoryNameField = $('#rename-category-name');
const replacementField = $('#replacement-category');
const submitCategory = $('#submit-category');
let categoryEdit;
let categoryBusy = false;

function openCategoryDialog(action, category, categories) {
  categoryEdit = { action, id: category.id };
  const retiring = action === 'retire';
  const needsReplacement = retiring && category.appCount > 0;
  $('#category-dialog-title').textContent = (retiring ? 'Retire ' : 'Rename ') + category.name;
  $('#category-dialog-help').textContent = needsReplacement
    ? 'Choose a replacement for the ' + category.appCount + ' assigned ' + (category.appCount === 1 ? 'app.' : 'apps.')
    : retiring ? 'This category will be removed from the directory filters.' : '';
  $('#category-rename-field').hidden = retiring;
  categoryNameField.required = !retiring;
  categoryNameField.value = category.name;
  $('#category-replacement-field').hidden = !needsReplacement;
  replacementField.required = needsReplacement;
  replacementField.replaceChildren(new Option('Choose a category', ''));
  if (needsReplacement) {
    for (const other of categories) if (other.id !== category.id) replacementField.add(new Option(other.name, other.id));
    if (replacementField.options.length < 2) $('#category-dialog-help').textContent = 'Add a replacement category before retiring this one.';
  }
  $('#category-dialog-error').textContent = '';
  submitCategory.disabled = needsReplacement && replacementField.options.length < 2;
  submitCategory.textContent = retiring ? 'Retire category' : 'Save name';
  categoryDialog.showModal();
  if (retiring && !needsReplacement) $('#cancel-category').focus();
  else (retiring ? replacementField : categoryNameField).focus();
}

function renderManagedCategories(list) {
  const rows = $('#category-list');
  rows.replaceChildren();
  list.forEach((entry, index) => {
    const row = make('li');
    const title = make('div', entry.name);
    title.append(make('small', entry.appCount + (entry.appCount === 1 ? ' app' : ' apps')));
    const actions = make('div', '', 'row-actions');
    for (const [label, direction] of [['Move up', -1], ['Move down', 1]]) {
      const button = make('button', label, 'subtle');
      button.setAttribute('aria-label', label + ' ' + entry.name);
      button.disabled = index + direction < 0 || index + direction >= list.length;
      button.addEventListener('click', async () => {
        if (await saveCategory({ action: 'move', id: entry.id, direction }, 'Category order updated.', categoryStatus)) {
          const updated = [...rows.children].find((item) => item.dataset.categoryId === entry.id);
          updated?.querySelector('button:not(:disabled)')?.focus();
        }
      });
      actions.append(button);
    }
    for (const [label, action] of [['Rename', 'rename'], ['Retire', 'retire']]) {
      const button = make('button', label, 'secondary');
      button.setAttribute('aria-label', label + ' ' + entry.name);
      button.addEventListener('click', () => openCategoryDialog(action, entry, list));
      actions.append(button);
    }
    row.dataset.categoryId = entry.id;
    row.append(title, actions);
    rows.append(row);
  });
}

async function loadManagedCategories() {
  categoryStatus.textContent = 'Loading categories…';
  try {
    const list = await api('admin/categories');
    renderManagedCategories(list);
    categoryStatus.textContent = list.length ? '' : 'No active categories.';
  } catch (error) {
    categoryStatus.textContent = error.message;
  }
}

async function saveCategory(input, message, status) {
  if (categoryBusy) return false;
  categoryBusy = true;
  try {
    const list = await api('admin/categories', input);
    renderManagedCategories(list);
    categoryStatus.textContent = message;
    await loadDirectory();
    return true;
  } catch (error) {
    status.textContent = error.message;
    return false;
  } finally {
    categoryBusy = false;
  }
}

$('#add-category').addEventListener('submit', async (event) => {
  event.preventDefault();
  const field = $('#new-category-name');
  if (await saveCategory({ action: 'create', name: field.value }, 'Category added.', categoryStatus)) {
    field.value = '';
    field.focus();
  }
});
$('#cancel-category').addEventListener('click', () => categoryDialog.close());
$('#category-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const retiring = categoryEdit.action === 'retire';
  const input = retiring ? { replacementId: replacementField.value } : { name: categoryNameField.value };
  if (await saveCategory({ ...categoryEdit, ...input }, retiring ? 'Category retired.' : 'Category renamed.', $('#category-dialog-error'))) {
    categoryDialog.close();
    $('#new-category-name').focus();
  }
});

const adminStatus = $('#admin-status');

const countFormat = new Intl.NumberFormat('en-CA');
const linkTypes = { staff: 'Staff app', admins: 'Admins only', unpublished: 'Unpublished app' };
const statType = (link) => linkTypes[link.visibility] ?? 'Private shortcut';
let adminStats = [];
let managedShortcuts = [];
let knownUsers = [];
const linkMatches = (link, input) => tagKey(link.title + ' ' + link.url).includes(tagKey(input.value.trim()));
const statsSortButtons = document.querySelectorAll('[data-stat-sort]');
let statsSort = 'clicks';
let statsDirection = -1;
let statsRequest = 0;
const statsFrom = $('#stats-from');
const statsTo = $('#stats-to');
const statsKind = $('#stats-kind');
const dayLength = 86_400_000;
const statDay = (value) => Date.parse(value + 'T00:00:00Z') / dayLength;
const chartDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
});

function linkCell(link) {
  const cell = make('td');
  cell.append(make('strong', link.title || 'Untitled app'), make('small', link.url));
  return cell;
}

function tableRows(target, rows, columns, emptyLabel) {
  if (!rows.length) {
    const row = make('tr');
    const cell = make('td', emptyLabel);
    cell.colSpan = columns;
    row.append(cell);
    rows.push(row);
  }
  target.replaceChildren(...rows);
}

function renderLinkStats() {
  const sortValue = (link) => statsSort === 'type' ? statType(link) : link[statsSort];
  const rows = adminStats.filter((link) => linkMatches(link, $('#stats-search')))
    .sort((first, second) => {
      const order = statsSort === 'clicks' ? first.clicks - second.clicks : appNameOrder.compare(sortValue(first), sortValue(second));
      return order * statsDirection || appNameOrder.compare(first.title, second.title);
    })
    .map((link) => {
      const row = make('tr');
      row.append(linkCell(link), make('td', statType(link)), make('td', countFormat.format(link.clicks), 'number'));
      return row;
    });
  tableRows($('#stats-rows'), rows, 3, 'No links match.');
}

function renderClickChart({ timeline, today }, from, to) {
  const first = statDay(from || timeline[0]?.day || to || today);
  const last = Math.max(first, statDay(to || today));
  const span = last - first + 1;
  const step = span <= 45 ? 1 : span <= 315 ? 7 : Math.ceil(span / 1350) * 30;
  const counts = Array.from({ length: Math.ceil(span / step) }, () => 0);
  for (const { day, clicks } of timeline) counts[Math.floor((statDay(day) - first) / step)] += clicks;
  const peak = Math.max(1, ...counts);
  const recorded = counts.reduce((total, clicks) => total + clicks, 0);
  const older = adminStats.reduce((total, link) => total + link.clicks, 0) - recorded;
  const unit = step === 1 ? 'Daily totals' : 'Totals per ' + step + ' days';
  $('#chart-summary').textContent = (
    recorded ? countFormat.format(recorded) + (recorded === 1 ? ' dated click. ' : ' dated clicks. ') + unit + '.'
      : 'No dated clicks in this range.'
  ) + (older > 0 && !from && !to ? ' Earlier clicks appear only in the all-time link totals.' : '');
  $('#chart-plot').hidden = $('#chart-details').hidden = !recorded;
  $('#chart-max').textContent = countFormat.format(peak);
  const label = (day) => chartDate.format(day * dayLength);
  $('#chart-dates').replaceChildren(make('span', label(first)), make('span', label(last)));
  const bars = [];
  const rows = [];
  for (const [index, clicks] of counts.entries()) {
    const start = first + index * step;
    const end = Math.min(last, start + step - 1);
    const date = start === end ? label(start) : label(start) + ' – ' + label(end);
    const text = countFormat.format(clicks);
    const bar = make('div', '', 'chart-bar');
    bar.title = date + ' · ' + text + (clicks === 1 ? ' click' : ' clicks');
    const fill = make('span');
    fill.style.setProperty('--click-height', (clicks / peak * 100) + '%');
    bar.append(fill);
    bars.push(bar);
    const row = make('tr');
    row.append(make('td', date), make('td', text, 'number'));
    rows.push(row);
  }
  $('#chart-bars').replaceChildren(...bars);
  $('#chart-rows').replaceChildren(...rows);
}

async function loadLinkStats(section) {
  const status = $('#' + section + '-status');
  status.textContent = 'Loading link stats…';
  const filtered = section === 'stats';
  const request = filtered ? ++statsRequest : null;
  const from = filtered ? statsFrom.value : '';
  const to = filtered ? statsTo.value : '';
  const query = filtered ? '?' + new URLSearchParams({ from, to, kind: statsKind.value }) : '';
  try {
    const report = await api('admin/stats' + query);
    const { apps, shortcuts } = report;
    const links = [...apps, ...shortcuts];
    if (filtered) {
      if (request !== statsRequest) return;
      adminStats = links;
      renderLinkStats();
      renderClickChart(report, from, to);
    } else {
      const metrics = [
        ['Published apps', apps.filter((app) => app.visibility !== 'unpublished').length],
        ['Private shortcuts', shortcuts.length],
        ['Tracked clicks', links.reduce((sum, link) => sum + link.clicks, 0)],
      ];
      $('#admin-metrics').replaceChildren(...metrics.map(([label, total]) => {
        const metric = make('dl', '', 'panel');
        metric.append(make('dt', label), make('dd', countFormat.format(total)));
        return metric;
      }));
    }
    status.textContent = '';
  } catch (error) {
    if (!filtered || request === statsRequest) status.textContent = error.message;
  }
}

function renderUserLinks() {
  const rows = managedShortcuts.filter((link) => linkMatches(link, $('#user-link-search'))).map((link) => {
    const row = make('tr');
    const controls = make('td');
    const actions = make('div', '', 'admin-row-actions');
    for (const [action, label] of [['edit', 'Edit'], ['promote', 'Promote'], ['remove', 'Remove']]) {
      const button = make('button', label, 'secondary');
      button.type = 'button';
      button.dataset.linkAction = action;
      button.setAttribute('aria-label', label + ' ' + link.title);
      button.addEventListener('click', () => openAdminLink(action, link));
      actions.append(button);
    }
    controls.append(actions);
    row.dataset.managedLinkId = link.id;
    row.append(linkCell(link), make('td', countFormat.format(link.clicks), 'number'), controls);
    return row;
  });
  tableRows($('#user-link-rows'), rows, 3, 'No private shortcuts match.');
}

function applyUserLinks(links) {
  managedShortcuts = links.sort((first, second) => appNameOrder.compare(first.title, second.title));
  renderUserLinks();
}

async function loadUserLinks() {
  const status = $('#user-link-status');
  status.textContent = 'Loading shortcuts…';
  try {
    applyUserLinks(await api('admin/shortcuts'));
    status.textContent = '';
  } catch (error) {
    status.textContent = error.message;
  }
}

function renderUsers() {
  const query = $('#user-search').value.trim().toLowerCase();
  const rows = knownUsers.filter((user) => user.email.includes(query)).map((user) => {
    const row = make('tr');
    row.append(make('td', user.email), make('td', countFormat.format(user.shortcutCount), 'number'));
    return row;
  });
  tableRows($('#user-rows'), rows, 2, 'No users match.');
}

async function loadUsers() {
  const status = $('#user-status');
  status.textContent = 'Loading users…';
  try {
    knownUsers = await api('admin/users');
    renderUsers();
    status.textContent = '';
  } catch (error) {
    status.textContent = error.message;
  }
}

$('#stats-search').addEventListener('input', renderLinkStats);
$('#stats-filters').addEventListener('submit', (event) => {
  event.preventDefault();
  loadLinkStats('stats');
});
statsKind.addEventListener('change', () => loadLinkStats('stats'));
$('#stats-reset').addEventListener('click', () => {
  statsFrom.value = statsTo.value = '';
  loadLinkStats('stats');
});
for (const button of statsSortButtons) {
  button.addEventListener('click', () => {
    const key = button.dataset.statSort;
    statsDirection = statsSort === key ? -statsDirection : key === 'clicks' ? -1 : 1;
    statsSort = key;
    for (const option of statsSortButtons) option.closest('th').removeAttribute('aria-sort');
    button.closest('th').setAttribute('aria-sort', statsDirection === 1 ? 'ascending' : 'descending');
    renderLinkStats();
  });
}
$('#user-link-search').addEventListener('input', renderUserLinks);
$('#user-search').addEventListener('input', renderUsers);

const adminLinkDialog = $('#admin-link-dialog');
const adminLinkName = $('#admin-link-name');
const adminLinkUrl = $('#admin-link-url');
const adminLinkCategory = $('#admin-link-category');
const adminLinkDescription = $('#admin-link-description');
const adminLinkError = $('#admin-link-error');
const saveAdminLink = $('#save-admin-link');
const cancelAdminLink = $('#cancel-admin-link');
let adminLinkEdit;

function openAdminLink(action, link) {
  adminLinkEdit = { action, id: link.id, version: link.version };
  const removing = action === 'remove';
  const publishing = action === 'promote';
  $('#admin-link-title').textContent = removing ? 'Remove private shortcut' : publishing ? 'Promote to shared app' : 'Edit private shortcut';
  $('#admin-link-help').textContent = removing
    ? 'Remove “' + link.title + '” from its owner’s directory?'
    : publishing ? 'This replaces the private shortcut with an app visible to all signed-in staff and carries over its clicks. Review the address before publishing.'
      : 'Changes apply to this shortcut in its owner’s directory.';
  $('#admin-link-fields').hidden = removing;
  $('#admin-link-publish').hidden = !publishing;
  adminLinkName.required = adminLinkUrl.required = !removing;
  adminLinkCategory.required = publishing;
  adminLinkName.value = removing ? '' : link.title;
  adminLinkUrl.value = removing ? '' : link.url;
  adminLinkDescription.value = '';
  adminLinkCategory.replaceChildren(new Option('Choose a category', ''), ...Array.from(categories, ([id, name]) => new Option(name, id)));
  adminLinkError.textContent = '';
  saveAdminLink.textContent = removing ? 'Remove shortcut' : publishing ? 'Publish for all staff' : 'Save changes';
  adminLinkDialog.showModal();
  (removing ? cancelAdminLink : adminLinkName).focus();
}

cancelAdminLink.addEventListener('click', () => adminLinkDialog.close());
adminLinkDialog.addEventListener('cancel', (event) => {
  if (saveAdminLink.disabled) event.preventDefault();
});
$('#admin-link-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saveAdminLink.disabled) return;
  const { action, id } = adminLinkEdit;
  const fields = { title: adminLinkName.value, url: adminLinkUrl.value };
  if (action === 'promote') Object.assign(fields, {
    category: adminLinkCategory.value, description: adminLinkDescription.value,
  });
  saveAdminLink.disabled = cancelAdminLink.disabled = true;
  adminLinkError.textContent = '';
  try {
    const result = await api('admin/shortcuts', { ...adminLinkEdit, ...fields });
    applyUserLinks(result.shortcuts);
    adminLinkDialog.close();
    const editedRow = [...$('#user-link-rows').children].find((row) => row.dataset.managedLinkId === id);
    (editedRow?.querySelector('button') ?? $('#user-link-search')).focus();
    $('#user-link-status').textContent = action === 'promote'
      ? 'Published for all staff.' : action === 'remove' ? 'Shortcut removed.' : 'Shortcut updated.';
    loadShortcuts();
    if (action === 'promote') loadDirectory();
  } catch (error) {
    adminLinkError.textContent = error.message;
  } finally {
    saveAdminLink.disabled = cancelAdminLink.disabled = false;
  }
});

function renderAdmins(admins) {
  const list = $('#admins');
  list.replaceChildren();
  for (const { email, bootstrap } of admins) {
    const row = make('li', email);
    if (bootstrap) row.append(make('small', 'Managed in Coolify'));
    else {
      const remove = make('button', 'Remove', 'subtle');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove ' + email);
      remove.addEventListener('click', async () => {
        if (!confirm('Remove administrator access for ' + email + '?')) return;
        remove.disabled = true;
        try {
          renderAdmins(await api('admin/revoke', { email }));
          if (email === currentEmail) {
            $('#admin-form').hidden = true;
            $('[data-admin]').hidden = true;
            show('directory', true);
          } else {
            adminStatus.textContent = 'Removed ' + email + '.';
            $('#admin-email').focus();
          }
        } catch (error) {
          adminStatus.textContent = error.message;
          remove.disabled = false;
        }
      });
      row.append(remove);
    }
    list.append(row);
  }
}
async function loadAdmins() {
  try {
    renderAdmins(await api('admin/administrators'));
  } catch (error) {
    adminStatus.textContent = error.message;
  }
}
$('#admin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  const field = $('#admin-email');
  const email = field.value.trim().toLowerCase();
  button.disabled = true;
  try {
    renderAdmins(await api('admin/grant', { email }));
    field.value = '';
    adminStatus.textContent = 'Administrator access is set for ' + email + '.';
    field.focus();
  } catch (error) {
    adminStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

let currentEmail = '';
renderDraft();
show('directory');
Promise.all([
  loadDirectory(),
  loadPreferences(),
  loadPersonalTags(),
  loadShortcuts(),
  api('teams').then(({ teams }) => {
    if (!teams?.length) return;
    const membership = $('#directory-teams');
    membership.textContent = (teams.length === 1 ? 'Your team · ' : 'Your teams · ') + teams.map(({ name }) => name).join(', ');
    membership.hidden = false;
  }).catch(() => {}),
  api('session').then(({ email, admin }) => {
    currentEmail = email;
    $('[data-admin]').hidden = !admin;
  }).catch(() => {}),
]);
