import { openDirectory } from './lib/database.mjs';
import { validateCard } from './lib/validation.mjs';
import { readJson } from './lib/http.mjs';
import { backup } from 'node:sqlite';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';

const [, , command, ...args] = process.argv;
let directory;
try {
  const path = process.env.DATABASE_PATH ?? '/app/data/car-dash.sqlite';
  if (!['list', 'add', 'import', 'backup'].includes(command)) {
    throw new Error('Usage: node cli.mjs list | add [--publish] | import [--publish] | backup DESTINATION');
  }
  await access(path);
  directory = openDirectory(path);
  if (command === 'list') {
    if (args.length) throw new Error('Usage: node cli.mjs list');
    console.log(JSON.stringify(directory.listApps().map(({ logo, ...app }) => app), null, 2));
  } else if (command === 'backup') {
    if (args.length !== 1 || resolve(args[0]) === resolve(path)) throw new Error('Provide a new backup file path.');
    await access(args[0]).then(() => { throw new Error('The backup destination already exists.'); }, (error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await backup(directory.db, args[0]);
    console.log('Backup created.');
  } else {
    if (args.length > 1 || (args.length === 1 && args[0] !== '--publish')) throw new Error('The only option is --publish.');
    const publish = args[0] === '--publish';
    const input = await readJson(process.stdin, 4 * 1024 * 1024);
    const items = command === 'add' ? [input] : input;
    if (!Array.isArray(items) || !items.length || items.length > 200 ||
        items.some((item) => item === null || typeof item !== 'object' || Array.isArray(item))) {
      throw new Error('Supply valid app records as JSON, up to 200 per import.');
    }
    const cards = items.map((item) => validateCard(item, publish));
    const results = directory.importApps(cards, { mode: publish ? 'publish' : 'draft', actor: 'operator:cli' });
    console.log(JSON.stringify(results, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  directory?.close();
}
