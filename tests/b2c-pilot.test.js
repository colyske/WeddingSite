import test from "node:test";
import assert from "node:assert/strict";
import { runB2cWorker } from "../server/b2c.js";

const wedding = "10000000-0000-4000-8000-000000000001";
const pilot = {currency:"KES",published:true,policyEnabled:false,autoApprovalConfigured:false,
  limitsConfigured:false,fundingConfigured:false,coupleRecipientEvidence:false,facilitatorNameEvidence:false,
  coupleHasPriorClaim:false,paymentEvidence:{count:1,grossMinor:"5000",coupleNetMinor:"4756",
    facilitatorEarnedMinor:"100",feePendingCount:1,approvedSettlementCount:0}};
test("one-wedding shadow worker observes the real ledger shape and cannot dispatch", async () => {
  const calls=[];
  const result=await runB2cWorker({env:{DARAJA_B2C_SHADOW_WEDDING_ID:wedding,
    DARAJA_B2C_ENABLED:"true",DARAJA_B2C_AUTO_APPROVAL_ENABLED:"true"},
    rpc:async(...args)=>{calls.push(args);return pilot;},
    fetcher:async()=>assert.fail("provider must not be called in shadow mode")});
  assert.deepEqual(calls,[["b2c_pilot_observation",{p_wedding_id:wedding},undefined,true]]);
  assert.equal(result.mode,"shadow");
  assert.equal(result.fundsMoved,false);
  assert.equal(result.canDispatch,false);
  assert.deepEqual(result.collections,{grossMinor:"5000",coupleNetMinor:"4756",facilitatorEarnedMinor:"100"});
  for(const code of ["collection_provider_fee_pending","verified_custody_allocation_missing",
    "couple_recipient_not_verified_and_approved","facilitator_name_evidence_missing",
    "automatic_reconciliation_not_wired","facilitator_dispatch_not_wired"]) assert.ok(result.blockers.includes(code));
});
test("a bad shadow target cannot fall through to the real worker", async () => {
  const result=await runB2cWorker({env:{DARAJA_B2C_SHADOW_WEDDING_ID:"typo",DARAJA_B2C_ENABLED:"true"},
    rpc:async()=>assert.fail("bad target must not run any RPC")});
  assert.deepEqual(result,{mode:"shadow",fundsMoved:false,blockers:["invalid_pilot_wedding"]});
});
