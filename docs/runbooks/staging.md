# Staging release and smoke test

The [Vercel frontend](https://farm2apt.vercel.app) routes its API requests to the [Render backend](https://farm2apt-backend.onrender.com/api/v1/health/). The dedicated [Supabase staging project](https://supabase.com/dashboard/project/bgrzzkffpxeegrpqogcj) runs PostgreSQL 17 in Mumbai. Django owns the tables in the private `farm2apt` schema and uses separate migration and runtime database roles.

## Provisioning

- Use a dedicated staging project and a separate production project before launch. Disable the Data API. Check the staging PostgreSQL major against the local and CI major of 17 before claiming parity.
- Use the direct port 5432 endpoint when reachable or the Session pooler on port 5432 on an IPv4-only network. Use the host and username shown by Supabase. Enable SSL enforcement and set `sslmode=verify-full` and `sslrootcert` in `DATABASE_URL`. Install the project's CA certificate in both runtime and migration containers. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)
- Set backend secrets `DATABASE_URL` for runtime, `MIGRATION_DATABASE_URL` for the isolated release job, and `DJANGO_SECRET_KEY` for Django. Set `APP_ENV=staging`, `DJANGO_ALLOWED_HOSTS` to the staging hostname and `DJANGO_CSRF_TRUSTED_ORIGINS` to the full HTTPS origin. Keep all database settings out of the frontend.
- Give the migration credential ownership of Django's schema objects. Give runtime schema usage, table privileges needed by the application and usage on needed sequences. It needs to read identity and groups, update last login, and create, read and delete sessions. It does not need DDL. Ensure search paths resolve the same schema for both roles.
- Budget server connections by checking the project limit and reserving headroom for migrations and other clients. Start with a small Gunicorn worker count. Django defaults to closing database connections at request end.
- On Render, the Docker web service uses `backend/Dockerfile` with build context `backend`. Its image writes the CA certificate from `SUPABASE_CA_CERT_B64` and binds Gunicorn to `0.0.0.0:$PORT`. The readiness endpoint is `/api/v1/health/`. Set `DJANGO_ALLOWED_HOSTS` to the Render service hostname and `DJANGO_CSRF_TRUSTED_ORIGINS` to the exact Vercel HTTPS origin used by browsers.
- On Vercel, use the `frontend/` project root. The rewrite in `frontend/vercel.json` forwards `/api/` to the Render HTTPS origin without changing the browser origin. Use the configured Vercel domain for session testing.

## Release and rollback

In a separate release job or maintenance shell, map the migration secret to `DATABASE_URL` for `python manage.py migrate --noinput`. Run `python manage.py check --deploy` with staging settings and review the result. Deploy the same verified Git revision to Render with only the runtime database credential and to Vercel with only the backend origin. Record the Render deploy and Vercel deployment URLs after smoke passes.

If smoke fails, capture the symptom, roll back Render to its last verified deployment, and promote the corresponding previously verified Vercel deployment when both are compatible with the applied schema. Review Django migration reversibility and restoration options before any schema rollback.

## Smoke evidence

- Verify `GET /api/v1/health/` returns HTTP 200 and `{"status":"ok"}` using the runtime credential.
- Provision dedicated synthetic staging accounts and scope through an authorized Django maintenance process with temporary write privileges. Keep the local fixture command disabled on staging.
- Set `PLAYWRIGHT_BASE_URL`, `SEED_FARMER_USERNAME` and `SEED_PASSWORD` in the smoke runner and run `npx playwright test` from `frontend/`. Record sign-in, role landing, sign-out and denied access. Setting the remote base URL disables trace recording because traces can include credentials.
- Check bad credentials return HTTP 400 and anonymous `/api/v1/me/` returns 403. Confirm a farmer sees only its assigned supplier scope, no unrelated apartment IDs and no company workspace. The cross-supplier and cross-apartment policy denials run through a test-only DRF view in CI during Phase 1.
- Record smoke date, project reference, image revision, connection mode, runner output and rollback target.
