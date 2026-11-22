# Mira guest invitation retry and test isolation — 2026-11-22

Task: TRAVELGTC-INTEGRATION-001. Owner approved fixes and separation of test accesses.

## Behavior

- Explicit repeat requests and short contextual repeats use the server-bound contact's existing invitation only. No assignment means an explanatory response, never silent new allocation or model-generated code.
- Fresh provider verification and the original reservation date remain mandatory. Source failure, expired/redeemed status and reassigned historical codes cannot disclose another recipient's invitation.
- CRM lists default to `dataset=customer`; `test` and `all` are explicit alternatives. `travelgtc_customer_interactions` is the reporting view for customer-only analysis. Queries against raw tables must join contacts and filter `not c.is_test`.
- `/crm/mira-tests/test-chat/` starts an admin-only, separate cookie/session/contact. Invitations are dry-run only; the real ledger, reader, registrations, purchase tasks and email notifications are not used. Other questions use the current Mira model. No new password/account is created; the existing admin role is required on every test endpoint call.
- Classification is explicit, reversible and audited with actor/time/reason. Marking a contact affects all its CRM records. Do not classify all Owner/team traffic as test or infer tests from an unfamiliar email. No existing customer was reclassified automatically.
- Historical evaluation answers remain unchanged; the UI labels them historical synthetic evidence rather than current production behavior.

## Verification

177 unit/API checks; 9 real isolated PostgreSQL integration scenarios in `isolated-results.json`; 6 mocked browser UI checks at widths 390/1280. No real invitations allocated or activated and no model calls during automated checks. An outdated test expecting mandatory signup was aligned with the existing guest-chat feature-disabled response.

Reproduce the database integration test in a fresh PostgreSQL 14 instance listening only on Unix socket `/tmp/gtc-mira-fix-20261122/socket`, port 55489, database `postgres`, current OS user. It imports synthetic fixtures only. Build the app, then run `node scripts/test-guest-isolated.mjs` from the app directory. Never point it at production or reuse a nonempty database. Unit suite: `npm run check`.

## Independent live provider limitation

2026-11-22T15:10Z read-only provider probe returned `unknown`. Separate bounded browser verification returned `LOGIN_REQUIRED`, login path `/Home/Login`, no authenticated logout marker. No code was issued. The stored MWR session must be renewed by Owner before live availability/issuance can be verified. Do not weaken fresh-status checks or claim successful customer registration.

Owner login recovery uses the existing GTC1 operator browser and `gtc-mira-online` runbook. Preserve the currently open Travel Advantage context before switching. Credentials/CAPTCHA belong to Owner. After encrypted save, recheck a selected code read-only; do not allocate a real code for smoke tests.

## Deployment and rollback

Apply migration 006 before restarting the updated application. Back up all changed source, compiled JS and both static copies. Restart only `travelgtc-api.service`, verify public health, authorized behavior in isolation and denial of anonymous CRM test access. Post-deployment synthetic smoke records must be marked `is_test=true` before any interaction.

Rollback: restore backed-up runtime/static files and restart the API. Leave the additive classification columns/table/view and audit/test records in place; do not remove customer records, reset guest reservations or truncate the invitation pool. Git commits and deployment hashes are recorded in the release receipt.

## Release receipt

Published 2026-11-22 17:14:26 Asia/Jerusalem (15:14:26 UTC). [Receipt](release.json).
Source commit `a0a2dd7`, installed source commit `789fe24`. Backup `/var/backups/travelgtc-guest-tests-20261122T1515`.
All 31 installed file hashes and six HTTPS assets matched. API active; anonymous test API denied403. One explicit deployment test dialog with four messages is visible under the Test filter. Customer interaction totals and real invitation assignments unchanged; zero real allocations.

- [CRM: customer/test/all filter](https://travelgtc.com/crm/)
- [Admin test access](https://travelgtc.com/crm/mira-tests/test-chat/)
- [Historical evaluation](https://travelgtc.com/crm/mira-tests/)

Existing 15 contacts were not automatically marked as tests because verified attribution was absent. Admin may classify an identified test contact with a recorded reason; the control applies to all its records.

## Remaining Owner login step (GTC1, not GTC-AGENT-01)

The existing protected operator browser currently has Travel Advantage open. Preserve its encrypted state before opening MWR Life. At Owner's login time, an authorized operator runs:

```sh
sudo /opt/gtc-mira-browser/bin/control.py save-close
sudo /opt/gtc-mira-browser/bin/control.py open mwrlife
```

Owner connects via the existing SSH tunnel/noVNC at `http://127.0.0.1:6091/vnc.html`. If needed, on Owner's computer: `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:6091:127.0.0.1:6091 gtc1`. Credentials/CAPTCHA are entered by Owner; never shared in chat. After successful login, the operator verifies, saves and restores the original provider:

```sh
sudo /opt/gtc-mira-browser/bin/control.py verify-session
sudo /opt/gtc-mira-browser/bin/control.py save-close
sudo /opt/gtc-mira-browser/bin/control.py open traveladvantage
```

Only `AUTHENTICATED_UI_VERIFIED` establishes authenticated UI. Finally repeat the bounded voucher status check without allocation. Until then, do not report real issuance as restored. No operator window was switched during this release.
