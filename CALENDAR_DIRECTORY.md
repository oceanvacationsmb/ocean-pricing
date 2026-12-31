# Supplemental Calendar Directory

The shared calendar merges verified Guesty listing metadata into its reservation
feed so configured properties can appear even without reservations. No fake
stays are created, and the pricing catalog is not changed.

The last successful directory is retained in `calendarPropertyDirectory` in the
existing private backend data store. Only listing ID, nickname, city, and the
verification timestamp are saved. It uses the existing server/private-backup
storage; no customer records are added to the source repository.

On a temporary upstream error, the endpoint returns the saved list with
`stale: true`, its original `verifiedAt`, and a warning. Failed refreshes are
not retried on every page request. A successful refresh replaces the snapshot;
an ambiguous identity or explicitly missing requested directory is not treated
as a transient failure. Without any saved snapshot, errors remain explicit.

The initial snapshot requires one successful Guesty read. This cannot restore
listing identities that have never been captured. Metadata retention does not
provide fresh lock readings or change the lock collector.
