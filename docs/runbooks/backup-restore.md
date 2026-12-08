# Backup and isolated recovery

The provisional local targets are a 30-minute recovery time and a 24-hour recovery point. Confirm hosted targets, backup retention, point-in-time recovery, and the restore destination with the staging owner before a hosted drill. [Supabase database backups](https://supabase.com/docs/guides/platform/backups)

1. Record the source database, PostgreSQL major, app revision, backup timestamp and recovery cutoff. Keep export credentials and backup artifacts in the release environment.
2. Provision an isolated, empty recovery database with private access and matching extensions. Keep workers, schedulers, gateway callbacks and outgoing notices disconnected. Use distinct credentials for the source and recovery environments.
3. For the local exercise, capture a custom-format PostgreSQL archive with `pg_dump --format=custom`, then load it into the empty recovery database using `pg_restore --exit-on-error`. Follow the selected provider's recovery process for managed schemas. [Restore to a new project](https://supabase.com/docs/guides/platform/restore-to-a-new-project)
4. Record restore start, completion and validation times. Compare counts and digests for orders, payments, refunds, lots, movements, reservations, settlement sources, payout references and handoff records. Reconcile lot balances and active reservations against their ledgers.
5. Verify private proof access, role permissions, migration consistency and read paths using both the intended and rollback builds. The current handoff proof is database text. Back up object bytes separately if media is introduced, and test authorized retrieval and unauthorized denial afterward.
6. Measure recovery time through service validation. Compare the latest durable source event to the restored cutoff to estimate data loss. Record whether source writes were paused.
7. Reconcile provider events after the backup cutoff before reopening processing. Verify refund references and notice outcomes, then start one scheduler after Engineering and Finance sign off.
