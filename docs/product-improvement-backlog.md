# Product improvement backlog

This backlog records useful next steps verified against current source. Priorities are indicative; scope them before implementation. It does not change existing product or commercial rules.

## P1 — Reliability and readiness

1. **Isolated Supabase preview environment** — make migrations and rollback paths testable before production; the current project plan does not expose a database branch.
2. **Repair baseline CI** — investigate the `verify` and `migrations` failures present on main and on the feature branch. Job-log archives were unavailable during this audit.
3. **Accessible end-to-end regression suite** — cover quick start, publish, share, team invite acceptance/revocation, public wedding routing and payment-option visibility using isolated data.
4. **Migration release checklist** — document required migration order, backup/restore, post-migration health checks and rollback constraints for DDL that includes data.

## P2 — Wedding updates

1. Optional image attachments through an existing controlled storage path, after retention and access rules are specified.
2. Scheduled publication and expiry, with clear timezone behavior.
3. Opt-in guest notifications only after consent, delivery, unsubscribe and abuse controls are designed.
4. Automatic fundraising milestone suggestions, always reviewed by the couple before publication.
5. Per-update share links and engagement measurements, subject to privacy review.

## P2 — Website management and committees

1. Fine-grained manager permissions, if couples need to delegate only some currently allowed public fields.
2. An owner-visible change history for public copy and update actions, with restoration for accidental edits.
3. A dedicated owner view for multiple weddings managed by one trusted person, if usage data shows demand.
4. Safer committee task and budget workflows that distinguish private committee notes from guest-facing website content.

## Future — Treasurer payout option

Let a couple appoint a **Treasurer** as a distinct wedding committee role, separate from a website manager. If the couple chooses, allow payouts to go to the Treasurer’s M-Pesa number. Before implementation, define owner authorization and change/revocation controls, recipient phone verification and consent, any identity/KYC requirements, payout eligibility and audit records. Keep the couple in control of the payout destination, and present the option as a way to work with the committee’s existing treasurer rather than replace their role. This is a future financial workflow and is not part of the current site-manager release.

## P3 — Guest and Brand Ambassador experience

1. More contextual help at the point a couple configures payment methods, fundraising choices and guest visibility.
2. Brand Ambassador onboarding guide links and tracked, privacy-safe guide engagement.
3. Improve empty states where a wedding has not configured a particular guest feature.
4. Guide content review cadence so it stays aligned with production behavior.

## Explicitly excluded

- Commission disclosure requirements, revised Brand Ambassador rates or attribution, new fees, payout schedules, eligibility rules, written consent, or multi-level recruitment commissions.
- Automatic payout, guaranteed fundraising outcomes, automatic guest notifications, or features not supported by the current product.
