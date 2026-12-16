# Phase 10 in-app notifications verification

December 16, 2026. Implementation commit `63fb6a8` on `feature/phase-10-notification-center`. Tests used local PostgreSQL 17 and synthetic accounts.

| Check | Command | Result |
| --- | --- | --- |
| Baseline backend | `python -m pytest -q` from backend | 244 passed |
| Feature disabled backend | `IN_APP_NOTIFICATIONS=0 python -m pytest -q` | 254 passed, exit 0 |
| Feature enabled backend | `IN_APP_NOTIFICATIONS=1 python -m pytest -q` | 254 passed, exit 0 |
| Inbox-focused tests | `python -m pytest tests/test_inbox.py -q` | 10 passed, exit 0 |
| Incident replay | `python -m pytest tests/test_inbox.py -q -k concurrent` | Passed in the focused suite and two additional runs after reproducing the duplicate-key error |
| Disabled browser suite | `npx playwright test --workers=2` against a flag-off server | 50 passed, 5 skipped, exit 0 |
| Enabled browser suite | `PHASE10_INBOX=1 npx playwright test --workers=2` against an enabled server | 50 passed, 5 skipped, exit 0 |
| Database upgrade | `python manage.py migrate --noinput` then `python manage.py migrate --check` on disposable PostgreSQL | Exit 0. A populated legacy sandbox history matched before and after migration, and the new inbox was empty |
| Django schema and configuration | `python manage.py makemigrations --check --dry-run` and `python manage.py check` | Exit 0, no model drift or system-check issues |
| Frontend | `npm run typecheck` and `npm run build` | Exit 0, existing Vite bundle-size warning |

The enabled browser suite uses real Django and PostgreSQL for the purchase-order issuance and farmer inbox flow. The 320px drawer test uses mocked responses. The backend tests cover publication and recipient scope across all eight workspaces, including simulated payment copy, membership revocation, driver reassignment, rollback, pagination and read snapshots. The review found a concurrent incident retry that returned a database error. The fix returns the recorded incident and publishes one notice.

An initial enabled browser run timed out during campaign selection. The isolated baseline test and both final full suites passed. The five conditioned skips are availability, invite, live join approval, apartment registration, and the optional dedicated verified-collection device fixture. Hosted and physical-device rehearsals and remote CI remain unverified. The feature defaults to off. See the [rehearsal runbook](runbooks/in-app-notifications.md).
