// Pure rules for the unattended KES payout worker. No provider calls or writes.
const MAX = 9007199254740991n;
const minor = value => {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new TypeError("Invalid minor amount");
  if (typeof value !== "number" && typeof value !== "string" && typeof value !== "bigint") throw new TypeError("Invalid minor amount");
  if (!/^\d+$/.test(String(value))) throw new TypeError("Invalid minor amount");
  const n = BigInt(value);
  if (n > MAX) throw new TypeError("Invalid minor amount");
  return n;
};
const smallest = (...values) => values.reduce((a, b) => a < b ? a : b);

export function planAutonomousKesPayout(input) {
  const hold = reason => ({ state: "hold", reason });
  if (!input || input.currency !== "KES" || !["couple", "facilitator"].includes(input.beneficiary)) return hold("unsupported_route");
  if (input.balanceOwner !== (input.beneficiary === "couple" ? "wedding" : "platform_commission")) return hold("wrong_fund_source");
  if (input.activeClaim !== false) return hold("existing_or_unknown_claim");
  if (input.recipientVerified !== true || input.consentCurrent !== true || input.recipientRevisionCurrent !== true) return hold("recipient_not_ready");
  if (input.custodyVerified !== true || input.settlementVerified !== true) return hold("funds_not_verified");
  if (input.disputeOrRefundHold !== false) return hold("unclear_or_disputed_balance");
  try {
    const balance = minor(input.availableMinor), funds = minor(input.disbursableMinor), fee = minor(input.feeMinor);
    // Caps are maximum total debits, including the outward fee.
    const debitRoom = smallest(funds, minor(input.perPayoutLimitMinor), minor(input.dailyRemainingMinor));
    if (debitRoom <= fee) return hold("debit_limit");
    const allocatable = smallest(balance, debitRoom - fee);
    const amount = allocatable - allocatable % 100n;
    if (amount < 100n) return hold("below_rail_minimum");
    return { state: "candidate", amountMinor: amount.toString(), providerFeeMinor: fee.toString(),
      custodyDebitMinor: (amount + fee).toString(), balanceRemainderMinor: (balance - amount).toString() };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return hold("invalid_or_unconfirmed_amounts");
  }
}

// Only a trusted integration should mark a statement or receipt authoritative.
// A provider callback alone is deliberately not an accepted settlement proof.
export function reconcileAutonomousKesPayout(claim, receipt, statement) {
  const hold = reason => ({ state: "hold", reason });
  if (!claim || claim.currency !== "KES" || claim.active !== true ||
      receipt?.source !== "provider_receipt" || receipt?.verified !== true ||
      statement?.source !== "provider_statement" || statement?.verified !== true) return hold("missing_verified_evidence");
  if (typeof claim.dispatchId !== "string" || !claim.dispatchId || typeof claim.account !== "string" || !claim.account ||
      !/^254[17][0-9]{8}$/.test(claim.destination || "") || typeof statement.lineId !== "string" ||
      !/^[A-Z0-9]{6,32}$/.test(receipt.reference || "") || receipt.reference !== statement.reference ||
      !statement.lineId || receipt.dispatchId !== claim.dispatchId ||
      receipt.destination !== claim.destination || statement.destination !== claim.destination ||
      receipt.account !== claim.account || statement.account !== claim.account ||
      receipt.currency !== claim.currency || statement.currency !== claim.currency ||
      receipt.conflicted !== false || statement.conflicted !== false) return hold("evidence_mismatch");
  try {
    const sent = minor(claim.amountMinor), charge = minor(claim.feeMinor);
    if (sent < 100n || sent % 100n || minor(receipt.amountMinor) !== sent ||
        minor(statement.amountMinor) !== sent || minor(statement.feeMinor) !== charge ||
        minor(statement.debitMinor) !== sent + charge) return hold("amount_or_fee_mismatch");
    return { state: "eligible_for_atomic_settlement", reference: receipt.reference, statementLineId: statement.lineId };
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return hold("invalid_amount_evidence");
  }
}
