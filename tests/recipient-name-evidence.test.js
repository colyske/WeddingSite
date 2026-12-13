import test from "node:test";
import assert from "node:assert/strict";
import {recordFacilitatorNameCheck,publicFacilitatorProfile} from "../server/recipient-name-evidence.js";
test("absent or unconfirmed evidence is never recorded", async () => {
  const request = async () => assert.fail("unexpected evidence write");
  for (const result of [{}, {verified:false,nameMatches:true}, {verified:true,nameMatches:null}]) {
    assert.equal(await recordFacilitatorNameCheck({userId:"u",profile:{recipientRevision:"r"},result},request),false);
  }
});
test("only the signed account and exact revision are recorded, including confirmed mismatches", async () => {
  for(const check of [true,false]) {
    let call;
    const request = async (...args) => { call=args; return true; };
    assert.equal(await recordFacilitatorNameCheck({userId:"u",profile:{recipientRevision:"r",mpesaNumber:"phone"},
      result:{verified:true,nameMatches:check,maskedName:"Name"}},request),true);
    assert.deepEqual(call,["/rest/v1/rpc/facilitator_record_recipient_name_check",{
      service:true,method:"POST",body:{p_user_id:"u",p_recipient_revision:"r",p_name_matches:check}
    }]);
  }
  assert.equal(await recordFacilitatorNameCheck({userId:"u",profile:{recipientRevision:"obsolete"},
    result:{verified:true,nameMatches:true}},async()=>false),false);
  assert.deepEqual(publicFacilitatorProfile({fullName:"Name",mpesaNumber:"phone",recipientRevision:"r"}),
    {fullName:"Name",mpesaNumber:"phone",registeredNameCheckedAt:null});
});
