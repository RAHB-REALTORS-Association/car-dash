# Cornerstone Staff Dashboard

A shared app directory for staff who sign in through Cloudflare Access. Search by name, task, hostname, or tag, filter by category, and star frequently used apps. Choose **My tags** on any visible card to add private tags that you can search or filter by. Saved apps, appearance, and private tags follow each signed-in user across browsers. First use imports this browser's existing preferences when the account has no stored settings. The apps linked from the directory apply their own access rules.

## Manage the directory

Staff can use **My shortcuts** in the app directory to add private web links. Shortcuts follow each signed-in user across browsers and appear in directory search.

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

Cornerstone Signatures reads Microsoft Entra’s `department` field and displays it as Team in the staff directory. CAR Dash can read that same field for the signed-in user using a separate, single-tenant Graph reader app. Set `ENTRA_TEAM_TENANT_ID`, `ENTRA_TEAM_CLIENT_ID`, and `ENTRA_TEAM_CLIENT_SECRET` in Coolify after provisioning a dedicated app with Microsoft Graph application permission `User.Read.All`. The reader requests only the department, account status, email, and user principal name for an exact match. Keep the client secret in runtime configuration. The staff directory refreshes on its own sync schedule. [Cornerstone Signatures directory synchronization](https://github.com/RAHB-REALTORS-Association/cornerstone-signatures#directory-synchronization) · [Microsoft Graph permissions](https://learn.microsoft.com/en-us/graph/api/user-list?view=graph-rest-1.0#permissions)

With all reader settings empty, CAR Dash continues to use the Entra group IDs in the full Cloudflare Access identity. With the reader configured, a missing, ambiguous, or unavailable profile leaves the team unverified. Team lookup runs independently of sign-in and app visibility. Verify a real Executive Office account after configuration and before relying on team membership for app audiences.
