# Verified collection rehearsal

Enable this feature only in the local rehearsal. Set `VERIFIED_COLLECTION=1` and supply a dedicated, securely generated `COLLECTION_SECRET` to each Django instance. Keep the same value across instances for the duration of the rehearsal. Rotating it invalidates outstanding codes and previous verification replay receipts.

## Local browser check

1. Start local PostgreSQL with Docker Compose. Create a disposable database named `collection_browser` on the loopback PostgreSQL instance.
2. Set `APP_ENV=development`, `DATABASE_URL` for that database, `VERIFIED_COLLECTION=1`, `COLLECTION_SECRET`, and a local synthetic `SEED_PASSWORD`. Include `testserver` in `DJANGO_ALLOWED_HOSTS` while seeding.
3. Run `python backend/manage.py migrate --noinput` and `python scripts/seed_verified_collection.py`. Record only the printed order ID. The script uses synthetic procurement, checkout, captured payment, qualification and dispatch fixtures.
4. Start Django and Vite with the normal local settings. Point Vite at Django if using a custom port and include the Vite origin in `DJANGO_CSRF_TRUSTED_ORIGINS` as needed.
5. Set `COLLECTION_ORDER_ID`, `PLAYWRIGHT_BASE_URL` and `SEED_PASSWORD` and run `npx playwright test verified-collection.spec.ts` from `frontend`. Seed a fresh disposable database for a second run because the first run completes the order.

For a device rehearsal, use the same flow with an approved camera-capable Chrome on Android session and verify scanning, camera denial, and six-digit PIN fallback. Verify manual PIN entry on mobile Safari. Camera access requires a secure browser context. Keep any real account or order information out of rehearsal evidence.

## Deployment and recovery

Deploy the additive fulfillment migration before enabling the flag. Cycle all API instances to the new version before enforcement. Older staff clients receive a credential-required response when they try to complete a verified order. Pause delivery writes before any rollback to code without enforcement. Keep the flag off for live buying pending approval. Use the current application role for normal database operations and grant schema changes only to the deployment migration role.

For a missing or expired code, the resident can request a fresh one subject to the three-issue limit. The resident screen reports when issuance can resume. A lockout persists across code regeneration. Refresh the roster after a lost handoff response and retry with the same code and request key if the stop is still dispatched. A no-show or incorrect building drop-off goes to support for manual reconciliation. Keep fulfillment dispatched pending verified collection.

The migration leaves historical legacy PIN data in place for rollback compatibility. Enabled flows hide legacy PINs and reject legacy-only delivery requests. Removing the legacy field requires a later reviewed migration once all callers are upgraded and rollback no longer needs it.
