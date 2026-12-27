import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { takeTurn, type ChooseDish } from "../src/lib/agent-turn.ts";
import { budgetUpdate, foodRequest, mealBudgetContext } from "../src/lib/request.ts";
import { pairingConstraints } from "../src/lib/pairings.ts";
import type { ChatMessage } from "../src/lib/agent-core.ts";
import type { Profile } from "../src/lib/types.ts";

const seed={restaurants:JSON.parse(readFileSync(new URL("../data/restaurants.json",import.meta.url),"utf8")),
  dishes:JSON.parse(readFileSync(new URL("../data/dishes.json",import.meta.url),"utf8"))};
const noModel: ChooseDish=async()=>{throw Error("read-only turn must not call model or add")};
function setup(){
  const repo=new MemoryRepository(seed);
  const service=new CommerceService(repo,()=>new Date("2026-12-26T12:00:00+05:30"));
  const profile:Profile={id:"test",city:"Bengaluru",diet:"veg",allergens:["peanut"],lat:null,lng:null,is_eval:true,budget_inr:400,address:null,name:null,email:null};
  const messages:ChatMessage[]=[];
  async function turn(content:string, id?:string) {
    messages.push({role:"user",content});
    const result=await takeTurn(repo,service,profile,messages,id,noModel);
    messages.push({role:"assistant",content:result.text});
    return result;
  }
  return {repo,service,profile,turn};
}
test("budget shorthand parses amounts and does not become a food term",()=>{
  for (const [raw, amount] of [["1k budget",1000],["2K budget",2000],["my budget is 1.5k",1500],["increase my budget to ₹2,000",2000],["budget 0",0]] as const) {
    assert.equal(budgetUpdate(raw),amount,raw);
    assert.equal(foodRequest(raw).maxTotal,amount,raw);
  }
  assert.equal(foodRequest("dosa under 1k").maxTotal,1000);
  assert.deepEqual(foodRequest("dosa under 1k").words,["dosa"]);
  assert.equal(foodRequest("dosa from Urban Junction 109 under 1k").restaurant,"urban junction 109");
  assert.equal(foodRequest("dosa within 30 minutes").maxTotal,null);
  assert.equal(foodRequest("dosa within 30 minutes").maxMinutes,30);
  assert.equal(budgetUpdate("add 2 dosas under 1k"),null);
  assert.equal(budgetUpdate("yes but budget 1k"),null);
});
test("1k then 2k budget updates acknowledge and replace conversational limit", async()=>{
  const {turn,repo,profile,service}=setup();
  const first=await turn("1k budget");
  assert.match(first.text,/₹1000 for this meal/);
  assert.match(first.text,/₹400.*second confirmation/);
  assert.deepEqual(first.tool_calls,[]);
  assert.match(first.text,/What are you in the mood for/);
  const second=await turn("2k budget");
  assert.match(second.text,/₹2000 for this meal/);
  assert.deepEqual(second.tool_calls,[]);
  const inquiry=await turn("show dosa");
  assert.equal(inquiry.tool_calls[0].args.max_price_inr,2000);
  assert.deepEqual(inquiry.cart.items,[]);
  assert.equal(await repo.getLatestPendingPreview(profile.id),null);
  assert.deepEqual(await service.listOrders(profile),[]);
  assert.equal(profile.budget_inr,400);
});
test("budget update retains family context and reuses the new total",async()=>{
  const {turn}=setup();
  await turn("weekend family pack under ₹800");
  const changed=await turn("1k budget");
  assert.match(changed.text,/How many people are eating/);
  assert.match(changed.text,/within ₹1000/);
  const choices=await turn("2 people");
  assert.match(choices.text,/For 2 people/);
  assert.equal(choices.tool_calls[0].args.max_price_inr,500);
  const changedAgain=await turn("2k budget");
  assert.match(changedAgain.text,/For 2 people/);
  assert.equal(changedAgain.tool_calls[0].args.max_price_inr,1000);
  assert.deepEqual(changedAgain.cart.items,[]);
});
test("raised meal cap never removes saved profile approval threshold",async()=>{
  const {turn,service,profile}=setup();
  await service.addToCart(profile,"D0001",2);
  const update=await turn("1k budget");
  assert.match(update.text,/Your usual profile budget is still ₹400/);
  const preview=await turn("preview cart");
  const p=preview.tool_calls.at(-1)?.result as {confirmation_id:string;over_budget:boolean;total_inr:number};
  assert.ok(p.over_budget && p.total_inr < 1000);
  const first=await turn("yes",p.confirmation_id);
  assert.equal(first.tool_calls.at(-1)?.name,"preview_order");
  assert.deepEqual(await service.listOrders(profile),[]);
  const secondId=(first.tool_calls.at(-1)?.result as {confirmation_id:string}).confirmation_id;
  await turn("confirm again",secondId);
  assert.equal((await service.listOrders(profile)).length,1);
});
test("explicit lowering supersedes the earlier budget, ordinary limits tighten",()=>{
  assert.equal(mealBudgetContext(["1k budget","budget ₹300","show dosa"],400,false).effective,300);
  assert.equal(mealBudgetContext(["1k budget","dosa under ₹200"],400,true).effective,200);
  assert.equal(mealBudgetContext(["1k budget","clear cart","show dosa"],400,false).effective,400);
  assert.equal(mealBudgetContext(["dosa under ₹1000"],400,false).effective,400);
  const {profile}=setup();
  const pair=pairingConstraints(profile,["1k budget","2k budget","no dairy"]);
  assert.equal(pair.max_total_inr,2000);
  assert.equal(pair.profile.budget_inr,400);
  assert.deepEqual(pair.profile.allergens.sort(),["dairy","peanut"]);
});
