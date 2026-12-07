# Farm to Apartment

Phase 1 application foundation for the pilot. Django owns users, sessions, scope policy and PostgreSQL migrations. React serves the role shell. Browser API requests use the same origin.

## Start locally

Requirements include Docker Desktop with Compose. Local development binds the UI and PostgreSQL to loopback.

For Auth0 sign-in, configure an Auth0 Single Page Application and an API using RS256. Put the tenant domain (without `https://`), SPA client ID, and API identifier in `.env` as `VITE_AUTH0_DOMAIN`, `VITE_AUTH0_CLIENT_ID`, and `VITE_AUTH0_AUDIENCE`. Configure the Auth0 application’s allowed callback and logout URLs to include `http://localhost:5173` (without a trailing slash), its web origin to include `http://localhost:5173`, and enable signups on its database connection. With these values set, the frontend uses Auth0. Without them, the Vite development server keeps the local seeded username/password flow for development only.

```powershell
Copy-Item .env.example .env
# Edit .env with your Auth0 values to enable Auth0 sign-in and signup.
docker compose up --build -d
docker compose exec web python manage.py migrate --noinput
docker compose exec web python manage.py seed_dev
```

Open http://localhost:5173. In local development without Auth0 settings, sign in as `farmer`, `resident`, `coordinator`, `procurement`, `apartment_operator`, `warehouse`, `driver` or `finance` with the `SEED_PASSWORD` in your local .env. There are also second-scope accounts `farmer2`, `resident2` and `coordinator2`. Auth0 signups create a Django account with no roles or workspace. Administrators must assign access; existing Django users are not linked by email and must be explicitly linked to their Auth0 subject.

### Run Django directly in PowerShell

From the project root with your virtual environment active, start PostgreSQL and set the local Django environment. The URL below uses the example development password and the host port published by Compose. If you changed the password in `.env`, use the same password here.

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
docker compose up -d db --wait
$env:APP_ENV = 'development'
$env:DATABASE_URL = 'postgresql://farm:farm-local-only@127.0.0.1:55432/farm'
python backend/manage.py migrate --noinput
python backend/manage.py runserver
```

Check http://127.0.0.1:8000/api/v1/health/. The Compose frontend continues to use the Compose backend. To use the native Django process with the frontend, run `npm.cmd run dev -- --port 5174 --strictPort` from `frontend/` in a second terminal and open http://127.0.0.1:5174.

## Verify

```powershell
docker compose exec web pytest -q
docker compose exec web python manage.py makemigrations --check --dry-run
docker compose exec frontend npm run typecheck
docker compose exec frontend npm run build
$env:SEED_PASSWORD = 'local-pilot-demo-only' # Use the value from your local .env
Set-Location frontend
npm.cmd ci
npx.cmd playwright install chromium
npx.cmd playwright test
```

The health probe is at `/api/v1/health/`. Private API requests bypass caches.

## CI and releases

GitHub Actions runs the PostgreSQL, backend and browser checks on pushes and pull requests. After those checks pass on a push to `main`, the workflow builds and publishes `ghcr.io/vinithreddy7096/farm2apt/backend:<commit-sha>` and `ghcr.io/vinithreddy7096/farm2apt/frontend:<commit-sha>`. Use matching commit tags for both images when deploying or rolling back.

Publishing uses the workflow's built-in GitHub token. Hosted deployment requires a staging host, a Supabase project and the runtime and migration credentials described in the runbook.

See the [Phase 1 evidence](docs/phase-1-evidence.md), [pilot brief](docs/pilot-operating-brief.md), [launch readiness register](docs/launch-readiness.md), [role views](docs/role-views.md) and [staging runbook](docs/runbooks/staging.md).
