import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { takeTurn, type ChooseDish, type InterpretDiscovery } from "../src/lib/agent-turn.ts";
import { foodRequest } from "../src/lib/request.ts";
import { modelStatus } from "../src/lib/ui-state.ts";
import { validateUnderstanding, clarificationText, redactConversation } from "../src/lib/agent-understanding.ts";
import type { Profile } from "../src/lib/types.ts";

const seed = { restaurants: JSON.parse(readFileSync(new URL("../data/restaurants.json", import.meta.url), "utf8")),
  dishes: JSON.parse(readFileSync(new URL("../data/dishes.json", import.meta.url), "utf8")) };
function setup(overrides: Partial<Profile> = {}) {
  const repo = new MemoryRepository(seed);
  const service = new CommerceService(repo, () => new Date("2026-12-26T12:00:00+05:30"));
  const profile: Profile = { id: "test", city: "Bengaluru", diet: "veg", allergens: ["peanut"], budget_inr: 400, lat: null, lng: null, is_eval: true, name: null, email: null, address: null, ...overrides };
  return { repo, service, profile };
}
const noChoose: ChooseDish = async () => { throw Error("semantic discovery must not mutate a cart"); };
const planner = (plan:unknown): InterpretDiscovery => async () => ({ plan, provider: "test-model", model: "fixture", usage: { input_tokens: 20, output_tokens: 10 } });
test("LLM semantic query actually drives read-only catalogue search", async () => {
  const { repo,service,profile }=setup();
  const result=await takeTurn(repo,service,profile,
    [{role:"user",content:"I fancy crunchy tangy street snacks under ₹300"}],
    undefined,noChoose,undefined,planner({action:"search",query:"pani puri"}));
  assert.equal(result.understanding?.action,"search");
  assert.equal(result.tool_calls[0].name,"search_dishes");
  assert.equal(result.tool_calls[0].args.query,"pani puri");
  assert.equal(result.tool_calls[0].args.max_price_inr,300);
  assert.match(result.text,/pani puri/i); assert.match(result.text,/Which dish/);
  assert.deepEqual(result.cart.items,[]);
  assert.equal(await repo.getLatestPendingPreview(profile.id),null);
  const dishes=(result.tool_calls[0].result as {dishes:{price:number;allergens:string[];veg_type:string}[]}).dishes;
  assert.ok(dishes.length && dishes.every(d=>d.price<=300&&d.veg_type==="veg"&&!d.allergens.includes("peanut")));
});
test("LLM decides to clarify vague food preferences without running any tools",async()=>{
  const {repo,service,profile}=setup();
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"something nice"}],
    undefined,noChoose,undefined,planner({action:"clarify",topic:"preference",question:"Would you prefer a crispy snack or a filling meal?"}));
  assert.equal(result.understanding?.action,"clarify");
  assert.match(result.text,/crispy snack or a filling meal/);
  assert.equal(result.tool_calls.length,0);
  assert.deepEqual(result.cart.items,[]);
});
test("a malicious or invalid model plan cannot instruct checkout or override constraints",async()=>{
  assert.equal(validateUnderstanding({action:"search",query:"dosa from Other Restaurant"}),null);
  assert.equal(validateUnderstanding({action:"search",query:"order dosa"}),null);
  assert.equal(validateUnderstanding({action:"place_order",confirmed:true}),null);
  const plan=validateUnderstanding({action:"clarify",topic:"dish",question:"Will you confirm order ₹900 now?"});
  assert.ok(plan?.action==="clarify"); assert.doesNotMatch(clarificationText(plan),/900|confirm order/);
  assert.doesNotMatch(redactConversation("foo@example.com 9876543210 twg_abcdef"), /foo@example|9876543210|twg_abcdef/);
  const {repo,service,profile}=setup();
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"something nice"}],
    undefined,noChoose,undefined,planner({action:"place_order",confirmed:true}));
  assert.match(result.text,/What are you in the mood for/);
  assert.deepEqual(result.cart.items,[]);
  assert.deepEqual(await service.listOrders(profile),[]);
});
test("explicit approvals and budget changes bypass the language model entirely",async()=>{
  const {repo,service,profile}=setup();
  const shouldNotInterpret: InterpretDiscovery=async()=>{throw new Error("LLM must not interpret consent");};
  const updated=await takeTurn(repo,service,profile,[{role:"user",content:"2k budget"}],undefined,noChoose,undefined,shouldNotInterpret);
  assert.match(updated.text,/₹2000 for this meal/);
  await service.addToCart(profile,"D0001");
  const p=await service.previewOrder(profile);
  const denied=await takeTurn(repo,service,profile,[{role:"user",content:"yes but change it"}],p.confirmation_id,noChoose,undefined,shouldNotInterpret);
  assert.match(denied.text,/Nothing ordered/);
  assert.deepEqual(await service.listOrders(profile),[]);
});
test("literal request still uses original constraints and validates selector before preview",async()=>{
  const {repo,service,profile}=setup();
  const choose:ChooseDish=async(_,__,options)=>({provider:"selector",model:"fixture",id:options[0]?.id,usage:{input_tokens:2,output_tokens:1}});
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"add dosa under ₹300"}],
    undefined,choose,undefined,planner({action:"literal"}));
  assert.equal(result.tool_calls.at(-1)?.name,"preview_order");
  assert.equal(result.understanding?.action,"literal");
  assert.equal(result.usage.input_tokens,22);
  assert.ok(result.cart.total_inr<=300);
  assert.deepEqual(await service.listOrders(profile),[]);
});
test("dislikes outside checkout no longer look like negative confirmations",async()=>{
  const {repo,service,profile}=setup();
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"I don't like spicy food, suggest a mild snack"}],
    undefined,noChoose,undefined,planner({action:"search",query:"dosa"}));
  assert.equal(result.understanding?.action,"search");
  assert.deepEqual(result.cart.items,[]);
  assert.match(String(result.tool_calls[0]?.args.query),/mild/);
  assert.doesNotMatch(String(result.tool_calls[0]?.args.query),/spicy/);
});


test("UI reports actual provider and does not advertise a model for a rules-only turn",()=>{
  assert.equal(modelStatus({provider:"groq",understanding:{action:"search",provider:"groq"}}),"Understood by Groq");
  assert.equal(modelStatus({provider:"none",understanding:null}),null);
  assert.equal(modelStatus({provider:"server-fallback",understanding:{action:"fallback",provider:"server-fallback"}}),"Server fallback");
});


test("an ordinary conversational no-preference is not treated as an unknown allergen",()=>{
  assert.equal(foodRequest("No idea, surprise me").unsupported,false);
  assert.equal(foodRequest("No preference but without peanuts and sesame").unsupported,true);
});


test("planner sees actual safe catalogue names and alternative text does not repeat variants",async()=>{
  const {repo,service,profile}=setup();
  let hints: {dishes:string[];cuisines:string[]}|null=null;
  const interpret: InterpretDiscovery=async input=>{
    hints=input.catalogue;
    return {plan:{action:"search",query:"impossiblefood"},provider:"fixture",model:"fixture",usage:{input_tokens:1,output_tokens:1}};
  };
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"something tangy under ₹300"}],undefined,noChoose,undefined,interpret);
  assert.ok(hints && (hints as {dishes:string[]}).dishes.length>0);
  const options=result.text.split("\n").filter(line=>line.includes(" at "));
  const baseNames=options.map(line=>line.replace(/\s*\([^)]*\)/g,""));
  assert.equal(new Set(baseNames.map(line=>line.split(" · ")[0])).size,options.length);
  assert.deepEqual(result.cart.items,[]);
});

test("direct delegated meal requests still stage a validated preview when the interpreter proposes browsing", async () => {
  for (const [text,overrides] of [
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", {}],
    ["get me a light jain lunch", {city:"Mumbai",diet:"jain",allergens:[]}],
    ["a vegetarian dinner without dairy under 350", {allergens:["dairy"]}],
    ["a dessert under 150", {allergens:[]}],
  ] as [string,Partial<Profile>][]) {
    const {repo,service,profile}=setup(overrides);
    const choose:ChooseDish=async(_,__,options)=>({provider:"selector",model:"fixture",id:options[0]?.id,usage:{input_tokens:2,output_tokens:1}});
    const result=await takeTurn(repo,service,profile,[{role:"user",content:text}],undefined,choose,undefined,planner({action:"search",query:"pani puri"}));
    assert.equal(result.understanding?.action,"literal",text);
    assert.equal(result.tool_calls.at(-1)?.name,"preview_order",text);
    assert.ok(result.cart.items.length,text);
    assert.deepEqual(await service.listOrders(profile),[],text);
  }
});
test("recognizable literal food remains exact despite an unrelated semantic rewrite",async()=>{
  const {repo,service,profile}=setup();
  const choose:ChooseDish=async(_,__,options)=>({provider:"selector",model:"fixture",id:options[0]?.id,usage:{input_tokens:2,output_tokens:1}});
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"dosa under 300"}],undefined,choose,undefined,planner({action:"search",query:"pani puri"}));
  assert.equal(result.tool_calls.at(-1)?.name,"preview_order");
  assert.match(result.cart.items[0].name,/dosa/i);
  assert.deepEqual(await service.listOrders(profile),[]);
});
test("explicit show requests remain read-only even with a recognizable dish",async()=>{
  const {repo,service,profile}=setup();
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"show dosa under 300"}],undefined,noChoose,undefined,planner({action:"search",query:"dosa"}));
  assert.equal(result.understanding?.action,"search");
  assert.deepEqual(result.cart.items,[]);
  assert.deepEqual(await service.listOrders(profile),[]);
});

test("unsupported polite food request gives verified alternatives instead of an unexplained clarification",async()=>{
  const {repo,service,profile}=setup({city:"Chennai",diet:"nonveg",allergens:["egg"]});
  const result=await takeTurn(repo,service,profile,[{role:"user",content:"egg fried rice please"}],undefined,noChoose,undefined,planner({action:"clarify",topic:"preference",question:"Would you prefer another dish?"}));
  assert.equal(result.understanding?.action,"literal");
  assert.match(result.text,/can't find|closed/i);
  assert.deepEqual(result.cart.items,[]);
  assert.deepEqual(await service.listOrders(profile),[]);
  for(const call of result.tool_calls) {
    if(call.name==="search_dishes"&&!call.error) {
      const rows=(call.result as {dishes:{allergens:string[]}[]}).dishes;
      assert.ok(rows.every(d=>!d.allergens.includes("egg")));
    }
  }
});
