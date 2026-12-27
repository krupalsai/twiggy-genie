import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { takeTurn, type ChooseDish } from "../src/lib/agent-turn.ts";
import { familyPlan, similarNames } from "../src/lib/discovery.ts";
import { suggestionChips } from "../src/lib/bonus.ts";
import { isMealStyleDish } from "../src/lib/request.ts";
import type { Profile } from "../src/lib/types.ts";
const seed={restaurants:JSON.parse(readFileSync(new URL("../data/restaurants.json",import.meta.url),"utf8")),
  dishes:JSON.parse(readFileSync(new URL("../data/dishes.json",import.meta.url),"utf8"))};
const noModel: ChooseDish=async()=>{throw Error("discovery must not call a model to add an item")};
function setup(overrides:Partial<Profile>={}){
  const repo=new MemoryRepository(seed);
  const service=new CommerceService(repo,()=>new Date("2026-12-26T12:00:00+05:30"));
  const profile:Profile={id:"test",city:"Bengaluru",diet:"veg",allergens:["peanut"],lat:null,lng:null,is_eval:true,budget_inr:400,address:null,name:null,email:null,...overrides};
  return {repo,service,profile};
}
test("weekend family meal is planning, not a made-up exact dish",async()=>{
  const {repo,service,profile}=setup();
  const question="weekend family pack under ₹800";
  const first=await takeTurn(repo,service,profile,[{role:"user",content:question}],undefined,noModel);
  assert.match(first.text,/How many people are eating/);
  assert.match(first.text,/profile budget is ₹400/);
  assert.equal(first.cart.items.length,0);
  assert.equal(first.tool_calls.length,0);
  const second=await takeTurn(repo,service,profile,[{role:"user",content:question},
    {role:"assistant",content:first.text},{role:"user",content:"2 people"}],undefined,noModel);
  assert.match(second.text,/For 2 people/);
  assert.match(second.text,/Nothing added/);
  assert.match(second.text,/Which option/);
  assert.equal(second.cart.items.length,0);
  assert.equal(await repo.getLatestPendingPreview(profile.id),null);
  assert.deepEqual(await service.listOrders(profile),[]);
  const dishes=(second.tool_calls[0].result as {dishes:{name:string,price:number,allergens:string[],veg_type:string}[]}).dishes;
  assert.ok(dishes.length);
  assert.ok(dishes.every(d=>d.price*2<=400&&d.veg_type==="veg"&&!d.allergens.includes("peanut")&&isMealStyleDish(d.name)));
});
test("family plan with specified size and budget suggests read-only options",async()=>{
  const {repo,service,profile}=setup({budget_inr:800});
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"family meal for 4 people under ₹800"}],undefined,noModel);
  assert.match(result.text,/For 4 people/);
  assert.match(result.text,/₹800/);
  assert.equal(result.cart.items.length,0);
  assert.ok(result.tool_calls.every(t=>t.name==="search_dishes"));
});
test("family clarification remembers count when budget is supplied later",()=>{
  const messages=[{role:"user" as const,content:"family meal"},{role:"assistant" as const,content:"How many people are eating?"},
    {role:"user" as const,content:"4"},{role:"assistant" as const,content:"What total budget should I use for your family meal for 4 people?"},
    {role:"user" as const,content:"₹800"}];
  const result=familyPlan(messages);
  assert.equal(result?.size,4); assert.match(result?.text??"",/budget ₹800/);
  assert.equal(familyPlan([{role:"user",content:"4"}]),null);
});
test("unknown spoken restaurant name suggests verified city match and asks",async()=>{
  const {repo,service,profile}=setup();
  const outcome=await takeTurn(repo,service,profile,[{role:"user",content:"I want panipuri from Arriban Junction"}],undefined,noModel);
  assert.match(outcome.text,/Did you mean Urban Junction 109/);
  assert.match(outcome.text,/Please tell me the exact name/);
  assert.deepEqual(outcome.cart.items,[]);
  assert.equal(await repo.getLatestPendingPreview(profile.id),null);
  assert.equal(similarNames("Totally unknown", [{name:"Urban Junction 109"}]).length,0);
});
test("suggestion chip asks for meal planning, not a fake bundle",()=>{
  const prompts=suggestionChips(new Date("2026-12-26T12:00:00+05:30"));
  assert.ok(prompts.some(p=>p.includes("plan a family meal")));
});


test("meal search filters before taking the cheapest results", async () => {
  const {service,profile}=setup();
  const dishes=await service.searchDishes(profile,{query:"",max_price_inr:200,safe_only:true,meal_only:true,limit:3});
  assert.equal(dishes.length,3);
  assert.ok(dishes.every(d=>isMealStyleDish(d.name)));
  assert.equal(isMealStyleDish("Fruit Custard"),false);
  assert.equal(isMealStyleDish("Pani Puri"),false);
});
