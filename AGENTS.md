# CAR Dash operations

- Staff URL is https://apps.cornerstone.inc/. The existing CAR Dash Coolify resource in Cornerstone Association tracks main and builds the repository Dockerfile.
- Keep /app/data attached. It holds the SQLite directory, categories, drafts, published revisions, delegated admin grants, personal preferences, private tags, private shortcuts, link totals by day, dashboard users and audit events. Current schema version is 8. Admin-only publications use a separate revision pointer so older readers cannot list their content. The directory starts empty.
- Cloudflare Access is required at the origin. Read the configured issuer and audience from runtime configuration. ADMIN_EMAIL is the protected bootstrap administrator. Leave values in Coolify.
- Use the operator CLI in the app container to import records and make SQLite backups. Keep inventory files and backup databases outside source control.
- Before deployment, run npm test and build the container. After deployment, verify health, staff sign-in and the Administrator access screen.
