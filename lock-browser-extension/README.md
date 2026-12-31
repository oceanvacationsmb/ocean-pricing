# Ocean Vacations lock reader: one-property pilot

## Collector diagnostics (0.4.1)

Automatic collection now runs every two hours. Reload the existing unpacked extension once; its saved key and preferences remain unchanged. Manual Refresh now remains available. The server recognizes the confirmed old 400A / 400ANEW lock replacement when checking inventory, without merging reservation data. Rejected incomplete uploads now identify missing properties and the minimum required count.

One physical lock can now report health for multiple distinct linked Guesty
listings. Partial pages, unassigned locks and ambiguous duplicate listing
assignments keep the previous snapshot and report a safe diagnostic instead of
silently dropping the response. The calendar can read the extension's upload
status without receiving its upload key or Guesty credentials.

Reload the existing unpacked extension once in Chrome Extensions, then reload
the shared calendar and click Refresh locks. Do not remove/reinstall it or clear
its saved settings. A successful Open API credential deployment is not a fresh
browser collection. The computer must still be awake and signed in to Guesty.

## Any Guesty page (0.3.1)

An open Guesty tab anywhere in app.guesty.com is now sufficient to start collection. If there is no lock-list tab, Refresh or the daily alarm opens one inactive background tab using the existing Guesty session. It never navigates the inbox/calendar tab or bypasses sign-in. The background lock tab remains open for subsequent collections; if closed, it is recreated on the next collection while another Guesty tab exists. Computer awake, Chrome running, and a valid Guesty session are still required.

## Calendar refresh button (0.3.0)

On the original GitHub-hosted calendar, Refresh locks now asks this installed extension to reload the signed-in Guesty lock-list tab, then waits for a newer uploaded batch. Reload the extension and calendar once after upgrading. Only the exact shared-calendar page can request this read-only action. No calendar key or Guesty credentials are sent through the page bridge. On mobile or a browser without this extension, the calendar can download uploaded readings but cannot trigger a desktop collection; it reports that limitation instead of claiming a fresh poll. The timestamp is collection time, not the device's own measurement time.

## All-lock rollout (0.2.0)

After verifying the pilot, change Render `LOCK_EXPECTED_LISTING_IDS` to `all`. The server requires at least 26 unique known properties (override with `LOCK_EXPECTED_COUNT` only after verifying inventory) and rejects collections missing previously seen properties. Reload this unpacked extension, enable All linked locks, Save, and Refresh now. Existing upload/view keys remain unchanged. Automatic collection continues every 24 hours while the signed-in Guesty tab and Chrome are open. Removal of a linked property requires an intentional server configuration/restart; incomplete refreshes do not erase last good readings.

This extension observes successful lock-list responses in your signed-in Guesty tab. It never reads Authorization headers, cookies, passwords, or access codes. It forwards only listing ID, battery percentage, device online status, and collection time. No lock or Guesty write operation is implemented.

## Server setup (required before installation testing)

Deploy the accompanying ocean-pricing server change, then add these variables to that Render service:

- `EXTENSION_KEY`: a new random secret used only for lock uploads. Do not reuse a Guesty token, dashboard password, or Dot write key.
- `CALENDAR_KEY`: a DIFFERENT random secret for staff to read the lock feed.
- The old `LOCK_COLLECTOR_KEY` and `LOCK_VIEW_KEY` names remain fallbacks. New names take precedence if both exist. Rename variables without changing their values to preserve existing extension/calendar access.
- `LOCK_EXPECTED_LISTING_IDS`: `68db1a47ccc0790022ab80c6` for the 113B-13N pilot.
- `CALENDAR_ORIGIN`: `https://oceanvacationsmb.github.io` (keep any other existing required origins, comma separated).

Generate each secret separately in PowerShell: `[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32))`. Enter secrets directly into Render and the extension/calendar, never source files or chat.

The dedicated `/api/lock-feed` endpoint uses separate upload and viewing credentials. A complete validated upload is encrypted with AES-GCM using a key derived from the upload secret and inventory configuration. The encrypted batch is saved in the existing private data store (private repository history or persistent disk). Only the latest batch is loaded on restart. No plaintext readings are added to GitHub by this feed. Rotating the upload key or changing the inventory configuration requires a fresh upload. Run one server instance. The calendar requests recovery on an empty feed or after 24 hours, with a 15-minute retry interval. The one-hour stale warning still applies.

## Install in Chrome

1. Open `chrome://extensions`, enable Developer mode, click Load unpacked, and select this folder.
2. Open the extension popup. Enter `EXTENSION_KEY`, keep the prefilled test listing ID, enable collection, and Save.
3. Open Guesty Locks Manager and sign in normally. Click Refresh now in the popup.
4. Check that the popup reports one successful upload. If Guesty redirected to login, sign in, reopen Locks Manager, and refresh again.
5. Deploy the calendar changes. Click Staff lock access and enter `CALENDAR_KEY`. Compare 113B-13N against Guesty. This is the latest Guesty response, not a direct poll of the physical lock.

When enabled, the extension refreshes Locks Manager every two hours. If no lock tab exists but a signed-in Guesty tab is open, it opens Locks Manager in a background tab. It does not bypass login/MFA. Chrome must be running and the computer awake. Guesty decides session expiry. Popup timestamps indicate successful uploads, not merely successful page loads.

Disable collection in the popup or remove the extension to stop it. Rotate the upload key in Render if the browser profile is lost. Keys are stored in Chrome local extension storage, NOT synced, restricted to trusted extension contexts. A person with access to the unlocked browser profile may retrieve them. Calendar staff keys are memory-only and must be entered again after reload. This is shared-key access, not individual staff accounts.

The shared calendar no longer downloads the public GitHub snapshot in this version. Old previously published snapshots are not removed from Git history by this change. No all-lock rollout until the pilot is verified. To expand later, explicitly set the server expected-ID list and update extension filtering; never infer a missing lock is offline.
