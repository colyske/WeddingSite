import test from "node:test";
import assert from "node:assert/strict";
import { displayKenyanNumber, validNumberConfirmation } from "../payout-recipient-number.js";
import { mayUsePayoutNumberFallback } from "../server/recipient-lookup-fallback.js";

test("international and local entries must resolve to the exact saved recipient", () => {
  assert.equal(displayKenyanNumber("0724 000 001"), "+254724000001");
  assert.equal(displayKenyanNumber("254724000001"), "+254724000001");
  assert.equal(displayKenyanNumber("0100 000 001"), "+254100000001");
  assert.equal(validNumberConfirmation("+254724000001","0724000001","0724000001"),true);
  assert.equal(validNumberConfirmation("+254724000001","0724000002","0724000001"),false);
  assert.equal(validNumberConfirmation("+254724000002","0724000002","0724000001"),false);
  assert.equal(validNumberConfirmation("0724000001","0724000001","0724000001"),false);
  assert.equal(validNumberConfirmation("+254724000001","+254724000001","0724000001"),false);
  assert.equal(validNumberConfirmation("+254100000001","0100000001","254100000001"),true);
  assert.equal(validNumberConfirmation("+254100000001","0100 000 001","254100000001"),false);
  assert.equal(validNumberConfirmation("+254100000001",100000001,"254100000001"),false);
});
test("fallback is available only for inability to check, not bad inputs or a negative name check", () => {
  const test = (recipientLookupCode,providerStatus) => mayUsePayoutNumberFallback({
    name:"RecipientLookupError",recipientLookupCode,providerStatus
  });
  for(const status of [401,403,404,429,500,503,null]) assert.ok(test("provider_request",status),String(status));
  assert.equal(test("provider_request",400),false);
  for(const code of ["invalid_number","provider_not_confirmed","name_missing","unrecognized_response"]) assert.equal(test(code,null),false);
});
