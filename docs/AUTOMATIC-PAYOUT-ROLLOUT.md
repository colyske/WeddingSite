# Automatic M-Pesa payout rollout

Goal: after one-time onboarding and authorization, eligible couple and facilitator payouts are scheduled, submitted, and reconciled without an operator sending individual transfers. Exceptions stay held for review. Remove no identity, duplicate-transfer, custody, or evidence safeguards to get there.

## 1. Confirm the production rail

Use the account-specific Safaricom agreement or authenticated Daraja portal to verify the production shortcode and authorized command, which account can disburse the collected money, production balance/statement access, transaction fees, and authoritative transfer-status/statement fields. Credentials belong in the deployment secret manager only. Bind verified funds to the existing custody ledger. Set explicit per-transfer and daily limits and approve only the two recipients for the first pilot. Live dispatch stays off until these gates pass.

## 2. Build the unattended portions in staging

- Trigger a durable payout eligibility check on verified settlement; use a scheduler to recover missed events. An accepted collection is not a verified settlement.
- Use existing request/custody/claim/receipt controls for couple transfers. Add a separate facilitator payout source backed by earned, eligible platform commission; never reserve or debit wedding funds for it. Have manual and automated paths share one durable claim per payout.
- Once the recipient has enrolled and been verified, use their saved, versioned destination and consent. A changed number invalidates the old verification. Never infer account control from the inbound payment number.
- Reconcile with authoritative provider or statement evidence (reference, destination, amount, fee and fee currency). API acceptance and ambiguous callbacks alone cannot mark a payout Paid. Never auto-retry an uncertain transfer. Preserve audit trails, spend bounds, a kill switch and exception alerts.
- With a zero platform minimum, request only positive whole KES after reserving any applicable fee. Retain fractional amounts in their original ledger rather than rounding them away, overpaying, or diverting them.

## 3. Acceptance gates

Run provider-fixture tests for duplicate workers/webhooks, uncertain acceptance, delayed/mismatched evidence, reversals, stale balances, unverified/changed recipients, and amount/fee mismatches. Reconcile both balances and two distinct receipts for a single capped live test, then verify no additional money moved when replaying the same events. A KSh 50 test checks the payment split; outbound amounts must separately meet provider rules. Confirm the legacy manual path cannot resend an automatically claimed transfer.

Existing baseline: the targeted dispatch, Daraja adapter, API and manual payout tests were run on the current code (15 passed). That baseline verifies existing controls with fixtures, not live provider entitlement or settlement.
