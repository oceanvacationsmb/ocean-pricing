# Ocean Pricing

A local pricing calendar for comparing saved Guesty accommodation rates with selected Airbnb competitors using AirROI. Guesty rate updates are disabled.

## Run

Install Node.js 20 or newer, then double-click **Start.cmd**. There are no package dependencies to install. The app opens at http://127.0.0.1:8772/ and runs on your computer only.

## Use

- Update hosted Guesty and AirROI credentials in **Settings → API keys**. They are saved in Render environment variables. The old temporary Connections form is removed.
- **Import Guesty** reads active listing metadata. The import allows studios and 1, 3, 4, 5, or 6 bedrooms, with a specific two-bedroom exception for 204-2D.
- In **Settings**, select properties, drag them into your preferred order, and assign up to five comps per property. Property gear icons open the relevant comp settings.
- Link similar properties to a master to reuse its assignments and saved results. Followers have no separate comp scan controls. Linking preserves previous independent assignments; unlinking restores them.
- **Refresh Guesty · 12 months** requests and saves rates, availability and minimum stays from today through the same date next year. The refresh icon in a property row refreshes only that property's Guesty calendar. Requests are spaced and do not automatically retry failures. Guesty's own limits still apply.
- Saved Guesty rates display in the overview. Click a property to work in a focused comparison view; **All properties** returns to the overview.
- **COMP RATES** lets you choose a property and all its comps or one comp. The estimated cost appears automatically. Clicking Scan requests fresh full calendars, with rates, minimum stays, cleaning fees and availability. Standard AirROI pricing is estimated at $0.20 per unique listing. Listing IDs are deduplicated within each scan.
- The scan window closes when the local server accepts the job. Progress appears under the master property, while other property controls remain usable. Only one paid scan job runs at a time.
- Suggestions use the median of available comp prices, with optional single-comp comparisons. Green means INCREASE and red means DECREASE relative to your saved Guesty accommodation rate. One- or two-comp suggestions have limited supporting data. Unavailable and locked own nights are skipped. Gray prices with a marker are booked or blocked, not proof of availability.
- Airbnb titles are requested directly from the canonical listing page and cached. Airbnb may deny that request; manual names remain supported. Title lookup does not use AirROI.

## Saved data and credentials

Settings, assignments, master links, Guesty calendars, AirROI snapshots and an estimated request ledger are stored in **.local/data.json**. Existing results remain until a manually confirmed refresh replaces them. Opening, scrolling, editing settings and reading saved results do not contact Guesty or AirROI.

The Git repository excludes **.local/**, environment files, logs, node_modules and local preview screenshots. API keys are not included in repository files or data backups. This repository contains application code, not your saved account data.

The server binds to loopback only and protects local API routes with a same-site session and request header. GitHub Pages alone cannot run this app or save edits. Remote hosting requires a hosted backend, authentication, protected API credentials and persistent shared storage; this local server should not be exposed publicly as-is.

## Data limitations

AirROI rates are provider estimates, not guaranteed checkout quotes or achieved ADR. Cleaning fees are separate from nightly accommodation rates, and a short-stay fee may differ. Guesty's displayed default cleaning fee may differ from channel overrides. Missing values are not assumed to be zero. Comparison does not account for every stay-specific discount or difference between properties. No automated schedule or Guesty write operation is enabled.

## Tests

Run:

    node --test tests/core.test.cjs tests/pricing.test.cjs

Tests use simulated providers and temporary data. Browser QA fixtures also use simulated providers and must not be confused with a live scan. Real API availability, limits, account permissions and response coverage depend on your provider account.

Provider documentation: [Guesty Open API](https://open-api-docs.guesty.com/) and [AirROI](https://www.airroi.com/api/documentation).

## Render deployment

## Guesty MCP Connector

The connector URL is `https://ocean-pricing.onrender.com/mcp`. Add it as a custom
MCP server with OAuth authentication. The consent screen uses the existing Ocean
Pricing dashboard password; Guesty credentials remain server-side. No additional
Render environment variables are needed for MCP. Do not configure authentication
as "None" or share Guesty tokens with a chat.

Tools: `list_properties`, `read_nightly_rate`, `read_inbox`, `read_messages`,
`read_property`, `read_lock_status`, `update_nightly_rate`, and `send_guest_reply`. Read tools need `guesty:read`;
write tools additionally need `guesty:write` and explicit user instructions.
The consent form grants read-only access by default. The owner must explicitly
check "Allow rate changes and sending guest replies" to grant write access.
Connecting never executes a Guesty update. Use `read_inbox` with `listingId` for
single-property testing. `read_lock_status` does not publish to the calendar and
does not silently fall back to stored snapshots if lock authentication fails.
Rate changes affect one date only and require the expected live rate, reject
unavailable/locked dates, and attempt read-back verification. Message sends use
persisted action IDs to prevent duplicate retries; an uncertain send requires
checking the conversation, not a new action ID. The comps UI remains read-only.

Public OAuth client registrations are saved in the existing private data store,
so ChatGPT's registered client ID survives a restart. No client secrets are saved.
Access and refresh authorization records now survive restarts in the existing
private data store. Tokens are indexed by SHA-256 digest; records are AES-GCM
encrypted with a key derived from ADMIN_PASSWORD. Raw bearer/refresh tokens are
not saved. Issuance, rotation, and revocation wait for durable storage confirmation.
Access tokens last one hour and clients renew them automatically with rotating
refresh tokens (30-day inactivity window). Changing ADMIN_PASSWORD, revoking the
connection, losing private storage, or exceeding that window requires reconnecting.
Authorization codes remain short-lived and process-local; restarts during the
code exchange may require restarting that one sign-in attempt.
The password form carries an encrypted, ten-minute consent ticket so a restart
between opening the form and submitting it does not discard that sign-in attempt.
Changing the dashboard password invalidates outstanding consent tickets and grants.
Clients use PKCE S256; authorization codes are single-use. OAuth credentials are
never written in plaintext to data backups. Encrypted grants are saved only in the
configured private data repository or persistent disk, never the public source
repository. Message-action receipts contain no body text.

Guesty credentials are a separate connection: expired Guesty tokens are renewed
with the existing client credentials. A read-only GET rejected with 401 refreshes
the provider token and retries once. Writes, paid requests, and 429 responses are
not automatically retried. Concurrent identical reads share a single in-flight request.
Guesty token state, request counts and separate API and authentication
deadlines persist across workers using the same private store. See
[Guesty authentication and recovery](GUESTY-AUTH.md) for deployment and verification.
Queued writes are never replayed.
Restart/expiry/inbox renewal tests use mocked Guesty
responses and do not modify live reservations, rates, or messages.

Maintenance: source is `mcp-server.cjs` and `mcp-auth.cjs`; tests are
`tests/mcp.test.cjs`. Run `npm test`, commit, and push to `main` for Render to deploy.
Refresh the connector's tool list after changing tools. Existing shared-calendar
task connections are independent and must not be modified by this connector.

This connector does not solve the separate Guesty Locks Manager authentication
problem. Do not represent saved lock snapshots as current live lock readings.

## Render Deployment Settings

Use Node, branch main, build command `npm install`, start command `npm start`.
For Render Free, set `GITHUB_DATA_REPO=oceanvacationsmb/ocean-pricing-data` and `GITHUB_DATA_TOKEN` to a fine-grained credential with Contents read/write limited to that private repository. Keep a README on its main branch. Do not set DATA_DIR for this option.
Set `ADMIN_PASSWORD` (at least 8 characters).
Render supplies `RENDER_EXTERNAL_URL` and `PORT`. If using a custom domain, set `APP_ORIGIN` to its HTTPS origin.
Use `/healthz` as the health check path. The browser login username is `admin`.
Optional secret environment variables: `GUESTY_CLIENT_ID`, `GUESTY_CLIENT_SECRET`, `AIRROI_API_KEY`.
Credentials configured as environment variables survive restarts.
The hosted app requires authentication for both pages and API, enforces the configured host/origin, and uses a Secure session cookie.
Existing computer data is not uploaded with source code: privately upload `.local/data.json` as `data.json` at the root of the private data repository before using the hosted app. Never upload it to the public code repository. No API keys belong in this file.
GitHub storage loads before serving requests. Saves are serialized and successful API responses wait for GitHub confirmation. Paid calls wait for their attempt ledger to be saved first. A changed file SHA causes a storage error instead of overwriting another writer. Failed GitHub saves are reported; keep the running app open and resolve storage errors before restarting. No automatic paid retries are made.
Run one service instance and one writer. GitHub storage creates commits for settings and scan updates; it is intended for this small manually refreshed dashboard. Render Free can sleep and interrupt background scans; saved completed results are restored at startup. A persistent disk with DATA_DIR remains an alternative for a paid service.

## Update API keys from Settings

On the hosted service, set `RENDER_API_KEY` once in Render Environment, then deploy. Render supplies `RENDER_SERVICE_ID` automatically. Create the management credential in Render Account Settings > API Keys. If scoped keys are available, restrict it to this service's environment-variable updates and deployments; otherwise a Render account key has broader access and must stay server-side.

Settings > API keys > Save keys to Render accepts any subset of Guesty Client ID, Guesty Client Secret, and AirROI key. Blank values are unchanged. It updates only the corresponding service environment variables through Render's per-variable API, then requests a deploy. Existing saved data is flushed before the deploy request. Wait for Live and reload. A scan/rate refresh must finish before rotation; mutations are blocked during the update. No Guesty or paid AirROI call tests new credentials automatically.

No submitted credential is written to app files, GitHub, localStorage, backup JSON, or responses. Input fields clear on submit or when Settings closes. Partial provider-management failures name only affected variable names and require checking Render before retrying. The management credential itself is never exposed to the browser or accepted through this form.

## Dashboard sign-in and logout

Hosted dashboards use a normal sign-in page with username `admin` and the existing `ADMIN_PASSWORD`. A Secure, HttpOnly, SameSite=Strict cookie identifies a server-side session for up to 12 hours. Log out ends only that browser session and returns to sign-in; it does not erase saved data, remove API credentials, or end already-authorized scans. Previously cached HTTP Basic credentials are no longer accepted as a login. Sessions are intentionally cleared on a service restart or deployment. Local loopback use still does not require a hosted login.
