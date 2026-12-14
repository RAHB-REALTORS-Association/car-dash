import { accessIdentity } from './lib/access.mjs';
import { openDirectory } from './lib/database.mjs';
import { createDashboard } from './lib/http.mjs';
import { normalizeEmail } from './lib/validation.mjs';
import { accessTeams, entraTeams } from './lib/teams.mjs';

const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '127.0.0.1';
const bootstrap = normalizeEmail(process.env.ADMIN_EMAIL);
const origin = process.env.PUBLIC_BASE_URL;
if (!bootstrap || !origin || URL.parse(origin)?.origin !== origin || !origin.startsWith('https://')) {
  throw new Error('Set ADMIN_EMAIL and an HTTPS PUBLIC_BASE_URL without a trailing slash.');
}
const identity = accessIdentity({
  teamDomain: process.env.CLOUDFLARE_TEAM_DOMAIN,
  audience: process.env.CLOUDFLARE_ACCESS_AUD,
});
const directory = openDirectory(process.env.DATABASE_PATH ?? '/app/data/car-dash.sqlite');
const graph = {
  tenantId: process.env.ENTRA_TEAM_TENANT_ID,
  clientId: process.env.ENTRA_TEAM_CLIENT_ID,
  clientSecret: process.env.ENTRA_TEAM_CLIENT_SECRET,
};
const resolveTeams = Object.values(graph).some(Boolean)
  ? entraTeams(graph)
  : accessTeams(process.env.CLOUDFLARE_TEAM_DOMAIN);
const server = createDashboard({ directory, identity, resolveTeams, bootstrap, origin });
server.listen(port, host, () => console.log(JSON.stringify({ event: 'dashboard_listening', port: server.address().port })));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close(() => directory.close()));
