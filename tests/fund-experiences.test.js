import test from "node:test";
import assert from "node:assert/strict";
import { validateExperience, validateExperienceChoice, FLOWERS } from "../server/fund-experiences.js";
const wedding="00000000-0000-4000-8000-000000000001", stream="00000000-0000-4000-8000-000000000002";
test("honeymoon stops validate coordinates and choices",()=>{
  const cfg=validateExperience("honeymoon",{items:[{label:"Diani",lat:-4.3,lng:39.6}]},wedding,stream);
  assert.equal(cfg.items[0].id,"stop0");
  assert.equal(validateExperienceChoice("honeymoon",cfg,"stop0").choice,"stop0");
  assert.throws(()=>validateExperienceChoice("honeymoon",cfg,"elsewhere"));
  assert.throws(()=>validateExperience("honeymoon",{items:[{label:"Bad",lat:91,lng:1}]},wedding,stream));
});
test("challenge and bouquet accept only known options",()=>{
  assert.deepEqual(validateExperience("challenge",{sides:["A","B"]},wedding,stream).sides,["A","B"]);
  assert.throws(()=>validateExperienceChoice("challenge",{},"2"));
  assert.equal(validateExperienceChoice("bouquet",{},FLOWERS[0].id).choice,FLOWERS[0].id);
  assert.throws(()=>validateExperienceChoice("bouquet",{},"unknown"));
});
test("letters are private and bounded",()=>{
  assert.equal(validateExperienceChoice("letters",{},""," Love ").letter,"Love");
  assert.throws(()=>validateExperienceChoice("letters",{},"",""));
  assert.throws(()=>validateExperienceChoice("letters",{},"","x".repeat(1001)));
});
test("reveals validate targets and restrict image paths to their campaign",()=>{
  assert.equal(validateExperience("unlocks",{levels:[{targetMinor:100,reveal:"A surprise"}]},wedding,stream).levels[0].targetMinor,100);
  assert.throws(()=>validateExperience("unlocks",{levels:[{targetMinor:0,reveal:"A surprise"}]},wedding,stream));
  assert.throws(()=>validateExperience("mosaic",{tiles:["other"]},wedding,stream));
});
