# Join Our Wedding platform audit

**Audit baseline:** repository `main` at `139b0b2b9311b0e6a4dafbaa3217c803631c3b68` and the current feature branch source. This is a source-code audit, not a fresh live production test. See [FEATURE-MATRIX.md](FEATURE-MATRIX.md) for the broader field-by-field surface map.

## Architecture and source of truth

The application is a static web frontend with serverless API handlers and Supabase Auth/Postgres RPCs. Wedding subdomains are routed through the guest handler. Protected writes are performed through authenticated API routes and database functions. The client/editor, helper team, payment providers and public guest pages are separate surfaces; changes to public copy must not create a shortcut into finance or private guest data.

Relevant source: `api/guest.js`, `api/weddings.js`, `api/team.js`, `api/guest.js`, `server/`, `supabase/migrations/`, `guest.html`, `wedding.html`, `dashboard.html`, `team.html`, `referrals.html`, `admin.html`.

## Feature matrix

| Feature | Status | Workflow / permissions | Notes and action |
|---|---|---|---|
| Personalized wedding page and subdomain | Fully implemented | Owner creates and edits; public guest route renders published wedding | Preserve slug, routing and existing links. |
| Quick-start and publishing | Fully implemented | Names/date/goal lead into an owner editor; publish flow applies current requirements and fee policy | Do not promise a free publication or that every payment method is live. |
| Wedding story, details and venues | Fully implemented | Owner edits in wedding editor; guests see content configured as public | Owners may keep details hidden while preparing them. |
| Wedding Fund and fundraising campaigns | Fully implemented | Owners configure currency-bound goals, milestones and visibility; guest payment depends on configured capability | Never convert values automatically or treat payment initiation as settlement. |
| Contribution history | Fully implemented | Public projection contains eligible confirmed paid contributions; guest names follow opt-in | Organizer ledger is private and richer. |
| Song bidding | Fully implemented | Guests bid through configured payment flow; leaderboard aggregates eligible verified/paid bids by normalized song/artist | Totals represent summed eligible bids, not highest single bid; funds follow wedding collection flow. |
| Gift registry, sponsors, VIP seating | Fully implemented with per-wedding configuration | Owner configures choices/offers/visibility; public checkout uses existing collection flow | Availability and terms depend on configured wedding and payment support. |
| RSVP, e-card, QR check-in | Fully implemented | Guest uses invitation details; owner/team handles guest operations | Protect guest identity and pass details. |
| Guestbook, travel, FAQ, calendar and programme | Fully implemented | Owner controls public content; guests view enabled sections | Keep public copy separate from private committee records. |
| Wedding team roles | Fully implemented | Owner invites email-bound helpers, controls expiration/revocation; task-based API/RPC permissions | Existing coordinator role can see private committee budget/contribution notes. |
| Brand Ambassador referrals and estimates | Fully implemented | Referral attribution and Brand Ambassador dashboard follow existing rules | Do not alter rates, attribution, eligibility or payout terms; dashboard estimates are not a new payout promise. |
| KYC and payout requests | Fully implemented | Private organizer workflow; both partners' KYC is required before payout request | KYC is not a guest-facing section or publication prerequisite. No automatic transfer promise. |
| Admin/operations controls | Fully implemented | Restricted platform roles | Keep moderation, operations and privileged data out of public views. |
| Website manager | Implemented on this branch; requires migration | Owner explicitly invites a separate `site_manager`; new role can edit an allowlist of public copy and manage updates | Not a committee coordinator; no payout, finance, wedding ownership, guest, RSVP or bid data access. Migration has not been applied. |
| Wedding updates | Implemented on this branch; requires migration | Owner or invited site manager drafts, publishes, pins or unpublishes updates; only published updates are public | Manual posts and supported actions only; no image upload, scheduled publishing or notification delivery. |

## Journeys and business rules

- **Couple:** start a ready-made page, enter core details, publish under the current flow, share the page and continue setup. Details may be edited later. KYC is required for withdrawal requests, not guest access.
- **Guest:** visit the public link, read current public details, RSVP or use configured guest features. Payment options vary by currency and setup. Private records and unconfirmed transactions are not public contribution history.
- **Committee helper:** receives an explicit, email-bound invitation and only the permissions attached to the assigned role. Coordinator is a broader private role; choose carefully.
- **Brand Ambassador:** uses referral links and dashboard under existing programme rules. Brand Ambassador status alone does not grant access to a wedding.
- **Website manager:** owner explicitly invites the person. The role is narrowly scoped to selected public copy and guest updates.

## Security and compatibility observations

Existing team invitations use single-use tokens, expiry/revocation and audit records. Existing database functions use security-definer patterns with fixed search paths and perform ownership/membership checks server-side. The new manager and updates RPCs follow that boundary: tables are not directly exposed to anonymous/authenticated clients, writes are checked in SQL, content is allowlisted, and update changes are audited.

The migration and transactional SQL tests still require execution against an isolated Supabase database. This project account currently has no available database branch on its plan; do not apply unverified DDL to production. Existing weddings without updates remain valid and receive an empty public updates feed.

## Verification limits

GitHub Actions reports failures on the baseline and on this feature branch, including verify and migrations jobs. The available GitHub connector could not return the job log archive, so the underlying cause is not established. These failures cannot be reported as passing, nor can they be attributed to this change. The migration has not been run against a preview database. No live production end-to-end check was performed.
