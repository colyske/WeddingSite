import test from "node:test";
import assert from "node:assert/strict";
import {planAutonomousKesPayout, reconcileAutonomousKesPayout} from "../server/autonomous-payout-rules.js";
const base = {currency:"KES", beneficiary:"couple", balanceOwner:"wedding",
  activeClaim:false, recipientVerified:true, consentCurrent:true, recipientRevisionCurrent:true,
  custodyVerified:true, settlementVerified:true, disputeOrRefundHold:false, disbursableMinor:"5000",
  perPayoutLimitMinor:"5000", dailyRemainingMinor:"5000", feeMinor:"0"};
test("the KSh 50 fixture can represent both balances without rounding away cents", () => {
  assert.deepEqual(planAutonomousKesPayout({...base,availableMinor:"4756"}),{
    state:"candidate",amountMinor:"4700",providerFeeMinor:"0",custodyDebitMinor:"4700",balanceRemainderMinor:"56"});
  assert.deepEqual(planAutonomousKesPayout({...base,beneficiary:"facilitator",balanceOwner:"platform_commission",availableMinor:"100"}),{
    state:"candidate",amountMinor:"100",providerFeeMinor:"0",custodyDebitMinor:"100",balanceRemainderMinor:"0"});
  assert.equal(planAutonomousKesPayout({...base,availableMinor:"4756",feeMinor:"275",dailyRemainingMinor:"4500"}).amountMinor,"4200");
});
test("eligibility fails closed on existing claims, unevidenced funds, wrong sources or stale recipients", () => {
  for (const patch of [{activeClaim:true},{activeClaim:undefined},{settlementVerified:false},{custodyVerified:undefined},
      {beneficiary:"facilitator"},{recipientRevisionCurrent:false},{disputeOrRefundHold:true},{feeMinor:null},
      {dailyRemainingMinor:"99"},{availableMinor:"99"},{consentCurrent:false}]) {
    assert.equal(planAutonomousKesPayout({...base,availableMinor:"4756",...patch}).state,"hold",JSON.stringify(patch));
  }
});
test("only exact, independent receipt and statement evidence can be passed to the ledger finalizer", () => {
  const claim={active:true,dispatchId:"test-dispatch",destination:"254700000000",account:"test-account",currency:"KES",amountMinor:"4700",feeMinor:"200"};
  const evidence={reference:"ABC1234",destination:claim.destination,account:claim.account,currency:"KES",verified:true,conflicted:false,amountMinor:"4700"};
  const receipt={...evidence,source:"provider_receipt",dispatchId:claim.dispatchId};
  const statement={...evidence,source:"provider_statement",feeMinor:"200",debitMinor:"4900",lineId:"fixture-statement-line"};
  assert.equal(reconcileAutonomousKesPayout(claim,receipt,statement).state,"eligible_for_atomic_settlement");
  assert.equal(reconcileAutonomousKesPayout(claim,receipt,null).state,"hold");
  assert.equal(reconcileAutonomousKesPayout({...claim,destination:undefined},{...receipt,destination:undefined},{...statement,destination:undefined}).state,"hold");
  for (const patch of [{source:"provider_callback"},{verified:false},{destination:"wrong"},{reference:"OTHER11"},{feeMinor:"100"},{debitMinor:"4700"},{conflicted:true}])
    assert.equal(reconcileAutonomousKesPayout(claim,receipt,{...statement,...patch}).state,"hold",JSON.stringify(patch));
});
