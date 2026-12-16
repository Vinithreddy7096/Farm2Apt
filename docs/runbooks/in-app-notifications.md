# In-app notifications

The inbox is shared across authenticated workspaces. The Django backend derives each recipient, event, safe record reference, and workspace from a committed business transition. The same current-scope rules govern list, unread counts, and read actions.

## Rehearse locally

1. Use a disposable PostgreSQL database and the existing synthetic seed accounts. Run `python backend/manage.py migrate --noinput`. The additive migration creates inbox and routine-preference tables.
2. Set `IN_APP_NOTIFICATIONS=1` for the Django process, or in the local Compose environment before recreating the web container. The default is off.
3. Start Django and Vite. Set `PHASE10_INBOX=1`, `SEED_PASSWORD`, and `PLAYWRIGHT_BASE_URL` for the browser runner. Run `npx playwright test phase4-integration.spec.ts phase10-notifications.spec.ts` from `frontend`. The first spec issues a purchase order through Django and verifies the farmer can read its notice. The second spec exercises drawer interactions with mocked responses.
4. Open the inbox with the bell. Verify explicit read, the unread filter, pagination, and mark-all through the snapshot from the first page. An ID above the snapshot remains unread. IDs reflect allocation order and can commit out of order. Open workspace uses the existing role navigation.
5. Disable Routine updates and confirm that future dispatch notices for the resident are suppressed. Operational notices remain available. Changing the preference preserves existing notices. Disable a test membership or driver assignment and confirm the relevant notices disappear from both the list and unread count.

The badge polls every 60 seconds while online and visible. The workspace refreshes it on focus, reconnect, and inbox activity. Messages are held in the current workspace session's memory. A disabled feature returns 404 for authenticated inbox requests. Access restored to a source can make its existing notices visible again.

## Rollout and troubleshooting

Apply the migration with the release credential before enabling the flag in an authorized staging rehearsal. Grant the runtime role SELECT and INSERT on the inbox and preference tables, UPDATE on the inbox read timestamp and preference value, and USAGE on their generated sequences. Keep schema ownership with the migration role. Disable the feature to roll back the UI and publishing while preserving stored notices.

For a missing notice, check the feature flag, committed source state, current recipient scope, and routine preference. Notices are produced only by future transitions. The legacy sandbox delivery preferences and worker operate independently. In-app notices require no delivery worker.
