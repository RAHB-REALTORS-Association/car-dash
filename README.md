# Cornerstone Staff Dashboard

A shared app directory for staff who sign in through Cloudflare Access. Search by name, task, hostname, or tag, filter by category, and star frequently used apps. Choose **My tags** on any visible card to add private tags that you can search or filter by. Saved apps, appearance, and private tags follow each signed-in user across browsers. First use imports this browser's existing preferences when the account has no stored settings. The apps linked from the directory apply their own access rules.

## Manage the directory

Staff can use **My shortcuts** in the app directory to add private web links. Shortcuts follow each signed-in user across browsers and appear in directory search.

**Administration** includes link stats, user shortcuts, and user counts. Stats count opens through CAR Dash from the start of tracking and store totals per link. User links lists titles and URLs for maintenance. The Users tab shows sign-in emails and shortcut counts for accounts CAR Dash has seen since tracking began. These screens do not show which shortcut belongs to a specific user. Promoting a shortcut publishes it for all signed-in staff in the chosen category, transfers its click total, and removes the original shortcut in the same operation.

The **Stats** table sorts by link, type, or clicks. Choose shared apps or user links and an optional date range to filter the table and clicks-over-time chart. Date boundaries are inclusive in Toronto time. The database stores one total per link per day. The chart starts with the first dated click, and earlier counts are retained in all-time totals.

In **Add an app**, paste the URL staff should open. **Find app details** looks for page metadata and a declared icon or favicon. Public HTTPS pages on IPv4 are supported. For sign-in pages or missing metadata, choose **Enter details manually**, edit the card, and optionally upload a raster logo. Choose **All signed-in staff** or **Admins only** for directory visibility. **Save draft** keeps the currently published card and its visibility intact. **Publish** applies the saved audience, and **Unpublish** hides the card while keeping its draft and publication history. Linked tools enforce their own access rules.

**Administrator access** grants and revokes rights by the email in the user's Cloudflare Access assertion. The initial admin comes from the runtime variable ADMIN_EMAIL and is managed in Coolify. The dashboard records grants, revocations, saves and publications in SQLite.

Use **Manage categories** to add, rename, reorder, and retire directory categories. Retiring an assigned category requires an active replacement. Drafts and published cards use the replacement immediately, and their visibility and revision history are preserved.

## Deploy and operate

- Coolify source is RAHB-REALTORS-Association/car-dash, branch main, Dockerfile at the repository root. The internal port is 8080. Use the existing private origin and Cloudflare Tunnel.
- Mount a persistent volume at /app/data. A new named volume takes its permissions from the image. The database directory must be writable by the image's node user (UID 1000). Use one app replica and retain the volume across app releases and rollbacks.
- Set ADMIN_EMAIL, CLOUDFLARE_TEAM_DOMAIN, CLOUDFLARE_ACCESS_AUD and PUBLIC_BASE_URL as runtime environment variables. See [.env.example](.env.example). The Access audience comes from the self-hosted application's settings in Cloudflare Zero Trust.
- GET /healthz is an unauthenticated container probe. Every application page and staff/admin API requires a valid, app-scoped Cloudflare JWT. Keep the origin private. Browser writes must originate from PUBLIC_BASE_URL.
- The first startup creates an empty directory with the default categories. Schema version 3 preserves existing category assignments and enables category management. The runtime never imports initial app records from source.

### Operator CLI

Run these commands in the dashboard container or on a trusted host with explicit access to the same SQLite database. DATABASE_PATH defaults to /app/data/car-dash.sqlite. Use Publish only for records ready for staff.

    node cli.mjs list
    node cli.mjs add < app.json
    node cli.mjs import --publish < apps.json
    node cli.mjs backup /app/data/car-dash-backup.sqlite

An app record is a JSON object with url, title, description, and category. Use an active category ID from the authenticated GET /api/categories response. The default IDs are operations, productivity, documents, and it. Set the optional visibility field to admins to restrict a card to administrators. It defaults to staff. The import command accepts an array of records. It skips duplicate launch URLs and reports what it added, so an interrupted operator session can safely retry. Without --publish, both write commands create drafts. The CLI uses an operator audit identity.

### Backup and rollback

Use the CLI's SQLite online backup and copy the resulting standalone backup to protected storage outside the dashboard volume. Treat the backup as staff data. To restore, stop the app, keep a recoverable copy of the existing database and its WAL and SHM files, and replace the database with a verified backup using the original volume ownership. Remove old sidecar files once the app is stopped and their recovery copies are secured. Start the app and verify sign-in, admin access and the published app directory. For a code-only rollback, retain the data volume and redeploy a known-good commit that supports the current schema.

### Development

Use Node.js 24. Run npm ci and npm test. To run a local origin with Access credentials, copy the configuration in .env.example and start with node --env-file=.env server.mjs. Automated tests use disposable databases and generated signing keys.

### Staff team membership

The dashboard looks up the full Cloudflare Access identity for the verified CAR Dash session. It matches Entra group Object IDs to the departments listed in `lib/teams.mjs`. Staff see their matched teams in the dashboard header. The response contains only matched team labels and CAR Dash team IDs. Unavailable identity or a non-Entra login leaves team membership unverified. Team membership reflects the groups Cloudflare captured at sign-in. [Cloudflare Access identity](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/application-token/#user-identity)

## Contributing and security

See the [contribution guide](.github/CONTRIBUTING.md), [code of conduct](.github/CODE_OF_CONDUCT.md), and [security policy](.github/SECURITY.md). Use issues for bugs and feature requests; report vulnerabilities privately.

## License

[MIT](LICENSE) © 2026 Cornerstone Association of REALTORS®. Third-party dependencies and assets retain their own licenses.
