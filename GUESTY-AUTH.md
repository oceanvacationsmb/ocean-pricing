# Guesty Open API authentication and recovery

## Failure and scope

The connector previously cached Guesty credentials for a single process lifetime.
After a deploy, restart or cold start, a worker could request a new token even if
another process held a valid token. The old connector did not retain a 429 wait.
Guesty documents [five token requests per key per 24 hours](https://open-api-docs.guesty.com/docs/authentication).
[Resource limits](https://open-api-docs.guesty.com/docs/rate-limits) are shared across the account.
An inbox response of 200 can coexist with a limit on new tokens.

The connector's MCP tools, dashboard calendar and property refreshes, pricing
agent, lock reader and listing verification all use the same Providers instance
in server.cjs. The saved property catalog alone does not prove live authorization.
ChatGPT client consent, access grants and refresh grants are separate from the
Guesty client-credentials flow. No interactive Guesty login is part of this flow.

## Shared storage

All workers for a client must use the same existing private data repo and branch,
or the same persistent filesystem supporting atomic hard links. The remote
backend uses a dedicated encrypted file with conditional writes against its
GitHub content SHA. The disk backend publishes complete revisions atomically.
Use persistent storage in production. Separate local container disks cannot
coordinate. Restoring a historical backup can roll back counters.

The encrypted state is keyed by a client ID digest. AES-256-GCM uses a fresh IV
and a separate HKDF key derived from the existing secret and client ID. No new
credentials are needed. Private Git history retains encrypted versions. The
dashboard export excludes this state. Corrupt or inaccessible storage fails
closed. Rotation of a secret for the same ID requires a coordinated migration
of the encrypted state before service resumes. Never delete state to skip a wait.

A conditional write reserves one attempt and a two-minute lease before sending
the OAuth request. Contenders reread the result. A failed or abandoned attempt
still counts for 24 hours. There is a five-attempt rolling ceiling across the
participating workers. Cache lifetime uses expires_in with a 60-second margin.
A rejected GET may renew once. Two consecutive 401s stop further renewals for
an hour. No guest message, rate change or other write is automatically retried.

On 429, use the later valid Retry-After or reset deadline. Without usable headers,
wait 24 hours for authentication or five seconds for an ordinary API request.
If durable storage fails after a response, the worker cannot guarantee that
another worker knows the new deadline. Investigate storage failures promptly.
The lease and reserved request count survive that failure.

## Rollout and evidence

1. Confirm the active token-issuance wait has expired. The first deployment
   replaces process-only state. Previous attempts cannot be reconstructed
   from the new store. Drain old workers before accepting new traffic.
2. Verify that all instances share the same private storage. Keep the existing
   client ID, secret, OAuth grants and monitoring permissions.
3. From the affected ChatGPT installation use read_inbox, read_messages for a
   conversation returned by the inbox, and read_property if exposed. Use only
   an existing authorized read-only reservation lookup if available. This
   connector has no dedicated reservation tool. Do not add write scopes.
4. Compare token_attempt, token_issued, token_failed, rate_limited and
   token_budget_exhausted events across workers. Check issued24h, attempts24h,
   status and retryAt. A warm read should produce no token issuance. After a
   worker restart the same should hold until expiry. Do not log request bodies,
   token values, headers or guest data.
5. Correlate sanitized UTC issuance events with deployment and job times.
   Match other deployments by comparing client ID digests privately. Sharing
   environment variable names alone does not establish a shared ID. Separate
   services need the same coordinator if they share this key. Do not grant
   unrelated systems access to the entire pricing store.

Run node --test tests/*.test.cjs lock-browser-extension/*.test.cjs with local
loopback available. The Guesty integration fixtures use synthetic data only.
