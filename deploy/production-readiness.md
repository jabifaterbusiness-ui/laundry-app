# Production Readiness and OVH Release Procedure

## Release source of truth

- The integration/release line is `friend-work`, not `main`.
- Select and record the exact `friend-work` commit only after its GitHub Actions push CI has completed successfully.
- PR64 (`1437c210`) is merged, but that merge alone is not the current release candidate and is not proof of production deployment.
- PR65, PR66, PR67, PR68 and PR69 are integrated into `friend-work`. PR70 updates this release procedure; PR71 and PR72 add the production migration-storage-key guard and close the lowercase-placeholder gap. PR36 remains the numbered acceptance record for the NEW Phase 2 set of 19 corrections; it stays open until staging/browser acceptance is completed and approved.
- This document is a deployment procedure, not proof that a particular source commit is running in production. Verify the running image/source on the OVH host before and after every release.

## Production assets and configuration

- API image: `Dockerfile`
- Web image: `deploy/web.production.Dockerfile`
- Production compose template: `deploy/compose.production.yml`
- Nginx configuration: `deploy/nginx/production.conf`
- Explicit Prisma migration command: `npm run db:migrate:deploy --workspace=apps/api`
- API startup command in the production compose service: `node dist/server.js`
- Enable background schedulers with `ENABLE_BACKGROUND_SCHEDULERS=true`.

The API server starts the daily, monthly and annual financial-statement scheduler, cloud-backup scheduler, subscription-expiry schedulers, and inventory-reservation expiry scheduler when background scheduling is enabled. Confirm the expected startup log messages in the running API container; source code and environment configuration alone do not prove that a live scheduler is running.

## Migration-upload encryption key

- `MIGRATION_STORAGE_KEY` encrypts uploaded migration source files stored as `*.source.enc` under `MIGRATION_STORAGE_DIR`. The production compose service persists this directory in the `laundryangel_migration_data` volume.
- The API uses AES-256-GCM for these files. A change to `MIGRATION_STORAGE_KEY` makes existing encrypted migration uploads unreadable unless they are re-encrypted with verified integrity.
- Production environment validation rejects the built-in development fallback and replacement placeholders, including uppercase, lowercase, underscore and hyphen variants.
- Before deployment, check the environment-file key status and the running API container's key status without printing either value. Count existing `*.source.enc` files.
- If the current key is a real configured value, preserve it exactly during the release. Do not rotate it as routine deployment housekeeping.
- If the key is missing, a development fallback or a placeholder while encrypted files exist, stop before deployment. Create and verify a protected copy of the migration volume, then perform a controlled re-encryption and verify every file before changing the runtime key.
- Keep `BACKUP_ENCRYPTION_KEY` separate; do not reuse the migration-storage key for automatic cloud-backup encryption.

## OVH reverse-proxy and deployment safety

The generic compose template publishes the web container on host port 80. Do **not** apply that port mapping unchanged on the OVH host where Caddy already owns public ports 80/443. Preserve the existing Caddy reverse-proxy arrangement and use the verified OVH production override that keeps the web container private to the Docker network.

Before changing production:

1. Confirm the exact source SHA, current running containers, compose project, active override files and mounted volumes.
2. Create and verify a fresh PostgreSQL backup and a copy of the deployment configuration. Never remove or recreate production database volumes.
3. Confirm the API private offline-grant key and the matching web public-key build argument. Keep the private key API-only; the public key is build-time web material.
4. Build the API and web images from the same exact release SHA.
5. Run the explicit migration step only after backup verification and migration-plan review.
6. Deploy while preserving Caddy, database and persistent application volumes.
7. Verify API health, web access, scheduler startup, migrations, logs and rollback readiness.
8. Run authenticated acceptance tests with synthetic accounts and data only. Do not use real customer records for release testing.

The API Dockerfile's default command includes Prisma migration execution. The production compose API service overrides that command to start the server only; use the explicit migration step rather than relying on container startup to migrate implicitly.

## Offline authorization keys

- Store `OFFLINE_GRANT_PRIVATE_KEY` only in the API production environment.
- Supply the matching `VITE_OFFLINE_GRANT_PUBLIC_KEY` as a web image build argument.
- The API environment value may store PEM newlines as literal `\\n` sequences; verify the runtime parser handles them.
- Never commit either private key material or real production environment files.

## Business cloud-backup provider policy

For business accounts, the supported OAuth destinations are Google Drive and Dropbox, subject to their server-side credentials and callback configuration:

- Google Drive: `GOOGLE_DRIVE_CLIENT_ID` and `GOOGLE_DRIVE_CLIENT_SECRET`
- Dropbox: `DROPBOX_APP_KEY` and `DROPBOX_APP_SECRET`

OneDrive is restricted to Platform Admin use and is not available through business backup APIs. Business endpoints reject OneDrive connection creation/OAuth, callback completion, verification and backup execution; legacy OneDrive connections are hidden from business connection listings. Do not describe OneDrive as a business-account provider or enable a business OneDrive flow.

Register the exact callback URL derived from `APP_URL`: `/api/v1/migrations/backup/cloud/oauth/callback`. Keep provider secrets in the API secret environment, never in source control.

## Financial-statement delivery policy

Daily, monthly and annual email statement schedules are implemented. Financial-statement WhatsApp delivery remains deliberately disabled until an approved staff statement-template workflow is available. Do not bypass this restriction by reusing customer receipt templates. Email delivery remains the supported channel.

## Release acceptance evidence

For each release, retain:

- Exact source commit and image identifiers.
- Successful push CI for that exact commit, including migration rehearsal, API/web tests, lint, type checks and production builds.
- Verified production backup and migration output.
- Running API/web container versions and health checks.
- Scheduler startup logs and any scheduled-delivery evidence.
- Synthetic-account acceptance results from both advanced and everyday business-user perspectives.
- Rollback procedure and confirmation that persistent database/application volumes were preserved.

A merged pull request, successful CI run, or healthy API endpoint by itself does not establish full production acceptance.
