# Cornerstone Staff Dashboard

This first deployment serves a placeholder landing page at `/` and a process health check at `/healthz`. It has zero package dependencies and serves no staff data.

## Run locally

Use Node.js 24 and run `node server.mjs`. Open [localhost:8080](http://localhost:8080). The local default binds to the loopback interface.

## First Coolify deployment

- Repository: `RAHB-REALTORS-Association/car-dash`
- Branch: `main`
- Source: organization GitHub App with access to this private repository
- Build pack: Dockerfile
- Base directory: `/`
- Dockerfile: `/Dockerfile`
- Internal port: `8080`
- Health check: `GET /healthz`

Keep the origin private and point Cloudflare Tunnel at the app's internal HTTP address. Configure the staff Cloudflare Access policy before publishing the hostname. The placeholder has no app-level authentication. Add validated Cloudflare Access identity and server-side `ADMIN_EMAILS` authorization before introducing the staff directory or admin actions.

If Smart Scan cannot read the repository after `main` is pushed, check that the Coolify GitHub App installation includes `car-dash` and that the resource selects `main`.

## Dashboard direction

Start with a shared, searchable staff launcher using the Cornerstone navy shell and compact app cards. Admins should paste a launch URL, review suggested titles, descriptions and icons, and publish the card when ready. Keep the launch URL when a sign-in page blocks discovery and let the admin supply the missing details. Individual apps continue to enforce their own access.
