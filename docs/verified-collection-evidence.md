# Verified collection evidence

Implementation commit `95994d3` on `feature/verified-collection`. Verification ran locally on December 14, 2026, using synthetic accounts and isolated PostgreSQL 17 databases.

| Check | Command | Result |
| --- | --- | --- |
| Backend baseline | `python -m pytest -q` from backend before implementation | Exit 0, 206 passed |
| Backend regression suite | `python -m pytest -q` from backend | Exit 0, 213 passed |
| Focused acceptance | `python -m pytest tests/test_verified_collection.py -q` | Exit 0, 7 passed, including single delivery event and notification on replay |
| PostgreSQL concurrency | `python -m pytest tests/test_verified_collection.py -q -k concurrent` | Exit 0 in three runs with separate connections |
| Schema consistency | `python manage.py makemigrations --check --dry-run` | Exit 0, no changes detected |
| Migration rehearsal | `python manage.py migrate --noinput`, plus `python manage.py migrate fulfillment 0002 --noinput` followed by forward migration on a disposable clone | Exit 0, fresh schema and completed handoff preserved |
| Frontend | `npm run typecheck` and `npm run build` | Exit 0, existing build-size warning |
| Browser regression suite | `npx playwright test --workers=1` | Exit 0, 43 passed, 5 skipped by test conditions |
| Enabled local browser flow | `npx playwright test verified-collection.spec.ts --workers=1` with the synthetic dispatched order | Exit 0, 1 passed at 320px with resident code display, driver drop-off, coordinator PIN redemption, and automatic code removal |

The enabled browser test starts from a seeded qualified and dispatched order. PostgreSQL API tests cover QR redemption, expiry, replay and assignment revocation. The browser suite covers simulated camera denial and PIN fallback. Physical Android QR scanning, mobile Safari and the hosted pilot remain unverified. The live pilot stays on hold. See the [rehearsal runbook](runbooks/verified-collection.md).
