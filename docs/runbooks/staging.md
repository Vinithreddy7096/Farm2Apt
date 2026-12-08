# Staging release and smoke test

The [Vercel frontend](https://farm2apt.vercel.app) routes its API requests to the [Render backend](https://farm2apt-backend.onrender.com/api/v1/health/). The dedicated [Supabase staging project](https://supabase.com/dashboard/project/bgrzzkffpxeegrpqogcj) runs PostgreSQL 17 in Mumbai. Django owns the tables in the private `farm2apt` schema and uses separate migration and runtime database roles.

## Provisioning

- Use a dedicated staging project and a separate production project before launch. Disable the Data API. Check the staging PostgreSQL major against the local and CI major of 17 before claiming parity.
- Use the direct port 5432 endpoint when reachable or the Session pooler on port 5432 on an IPv4-only network. Use the host and username shown by Supabase. Enable SSL enforcement and set `sslmode=verify-full` and `sslrootcert` in `DATABASE_URL`. Install the project's CA certificate in both runtime and migration containers. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
- Set backend secrets `DATABASE_URL` for runtime, `MIGRATION_DATABASE_URL` for the isolated release job, and `DJANGO_SECRET_KEY` for Django. Set `APP_ENV=staging`, `DJANGO_ALLOWED_HOSTS` to the staging hostname and `DJANGO_CSRF_TRUSTED_ORIGINS` to the full HTTPS origin. Keep all database settings out of the frontend.
- Configure Auth0 with a Single Page Application and an API using RS256. Set `AUTH0_DOMAIN` (tenant domain without scheme) and `AUTH0_AUDIENCE` (API identifier) on Render. Set `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`, and `VITE_AUTH0_AUDIENCE` as Vercel build environment variables. In Auth0, allow the exact Vercel origin for web, callback, and logout URLs, and enable signup on the selected database connection. The Vercel build embeds these public application values; never put client secrets in Vite variables.
- Auth0 signups create Django users without roles or workspace assignments. Assign access through the existing Django role/scope process. Do not link an Auth0 subject to an existing account solely by matching email; link the verified Auth0 subject deliberately through an authorized maintenance process before its first sign-in. For example, in an authorized Django shell, set `user = User.objects.get(username="...")`, then `user.auth0_sub = "auth0|..."` and `user.save(update_fields=["auth0_sub"])`, using the subject from the trusted Auth0 user record.
- Give the migration credential ownership of Django's schema objects. Give runtime schema usage, table privileges needed by the application and usage on needed sequences. It needs to read identity and groups, update last login, and create, read and delete sessions. It does not need DDL. Ensure search paths resolve the same schema for both roles.
- Budget server connections by checking the project limit and reserving headroom for migrations and other clients. Start with a small Gunicorn worker count. Django defaults to closing database connections at request end.
- On Render, the Docker web service uses `backend/Dockerfile` with build context `backend`. Its image writes the CA certificate from `SUPABASE_CA_CERT_B64` and binds Gunicorn to `0.0.0.0:$PORT`. The readiness endpoint is `/api/v1/health/`. Set `DJANGO_ALLOWED_HOSTS` to the Render service hostname and `DJANGO_CSRF_TRUSTED_ORIGINS` to the exact Vercel HTTPS origin used by browsers.
- On Vercel, use the `frontend/` project root. The rewrite in `frontend/vercel.json` forwards `/api/` to the Render HTTPS origin without changing the browser origin. Use the configured Vercel domain for session testing.

## Release and rollback

In a separate release job or maintenance shell, map the migration secret to `DATABASE_URL` for `python manage.py migrate --noinput`. Run `python manage.py check --deploy` with staging settings and review the result. Deploy the same verified Git revision to Render with only the runtime database credential and Auth0 API settings, and to Vercel with the backend origin and Auth0 public app settings. Record the Render deploy and Vercel deployment URLs after smoke passes.

If smoke fails, capture the symptom, roll back Render to its last verified deployment, and promote the corresponding previously verified Vercel deployment when both are compatible with the applied schema. Review Django migration reversibility and restoration options before any schema rollback.

## Phase 7 release verification

- Apply Phase 6 and Phase 7 migrations through the staging release credential. Verify `python manage.py migrate --check` before switching app and worker revisions.
- Grant runtime SELECT and INSERT on support history and USAGE on its ID sequence. For the heartbeat table, grant SELECT, INSERT and column-level UPDATE on `last_completed_at`. Verify that runtime cannot change schema or update, delete or truncate append-only audit records. Verify Data API remains disabled.
- Point the web app and worker at the same private broker. Verify task heartbeats and rehearsal outcomes with the runtime role. [Incident response](incident-response.md) · [Backup and restore](backup-restore.md)

## Smoke evidence

- Verify `GET /api/v1/health/` returns HTTP 200 and `{"status":"ok"}` using the runtime credential.
- Provision dedicated synthetic staging accounts and scope through an authorized Django maintenance process with temporary write privileges. Keep the local fixture command disabled on staging.
- Set `PLAYWRIGHT_BASE_URL`, `SEED_FARMER_USERNAME` and `SEED_PASSWORD` in the smoke runner and run `npx playwright test` from `frontend/`. Record sign-in, role landing, sign-out and denied access. Setting the remote base URL disables trace recording because traces can include credentials.
- Check bad credentials return HTTP 400 and anonymous `/api/v1/me/` returns 403. Confirm a farmer sees only its assigned supplier scope, no unrelated apartment IDs and no company workspace. The cross-supplier and cross-apartment policy denials run through a test-only DRF view in CI during Phase 1.
- Record smoke date, project reference, image revision, connection mode, runner output and rollback target.

## Phase 5 hosted rehearsal with sandbox payments

The rehearsal exercises campaigns, sandbox payments and refunds, fulfillment, and notification delivery on staging. Sandbox integrations only turn on when `APP_ENV=staging` and `SANDBOX_INTEGRATIONS_ENABLED=1`. Production never enables them, whatever its variables say.

### Prepare staging

1. Confirm the active web and worker revisions contain the verified Phase 5 code. Deploy a compatible revision if either service is behind.
2. Create a Render Key Value (Redis) instance in the backend's region. Set `CELERY_BROKER_URL` to its internal URL on the web service and on the worker.
3. Create one Render background worker from the same `backend/Dockerfile` and runtime database credential as the web service. Use the start command `celery -A config.celery:app worker --beat --pool solo --concurrency=1 --schedule=/tmp/celerybeat-schedule --loglevel=INFO`. Run exactly one instance, because it also runs the cutoff, payment, and notification schedules.
4. On the web service and the worker, set `APP_ENV=staging`, `STAGED_CHECKOUT_ENABLED=1`, `SANDBOX_INTEGRATIONS_ENABLED=1`, and the same `SIMULATED_PAYMENT_WEBHOOK_SECRET`. Generate the secret with at least 32 random characters. Django refuses to start with a shorter one.
5. Apply migrations with the release credential, as described above.
6. Through the authorized maintenance process, provision synthetic rehearsal accounts that share one password:
   - A procurement user and a warehouse user, both staff with their role groups.
   - A driver who is staff and in the `driver` group.
   - A test resident with an active membership in a pilot-approved apartment. That apartment needs two future delivery windows with no open or qualified campaign, and a published pack with at least three packs available.

   The rehearsal opts the test resident in to notifications itself.

### Run

From the repository root, with Python 3.12 or later:

```powershell
$env:REHEARSAL_BASE_URL = "https://farm2apt.vercel.app"
$env:REHEARSAL_PASSWORD = "<synthetic account password>"
$env:REHEARSAL_PROCUREMENT = "<procurement username>"
$env:REHEARSAL_WAREHOUSE = "<warehouse username>"
$env:REHEARSAL_DRIVER = "<driver username>"
$env:REHEARSAL_RESIDENT = "<test resident username>"
python scripts/phase5_rehearsal.py rehearsal-evidence.json
```

The script exits with status 0 only if every check passes. It waits for the real cutoff, about two and a half minutes, so the hosted Celery worker makes the cutoff decision. It writes each step and check to the evidence file. Record the evidence file, the Render and Vercel deployment identifiers, and the revision in the Phase 5 evidence, then remove the synthetic password from your shell.

### After the rehearsal

The rehearsal leaves two campaigns and three orders as staging records. Keep `SANDBOX_INTEGRATIONS_ENABLED=1` only while staging rehearsals continue. Before a live pilot, replace the sandbox with verified payment and notification providers. See [launch readiness](../launch-readiness.md).
