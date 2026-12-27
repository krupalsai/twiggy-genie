import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { mcpEndpoint } from "../src/lib/mcp-link.ts";
import { CommerceService } from "../src/lib/commerce.ts";
import { MemoryRepository } from "../src/lib/memory-repo.ts";
import { takeTurn, type ChooseDish } from "../src/lib/agent-turn.ts";
import type { Profile } from "../src/lib/types.ts";
const seed={restaurants:JSON.parse(readFileSync(new URL("../data/restaurants.json",import.meta.url),"utf8")),
  dishes:JSON.parse(readFileSync(new URL("../data/dishes.json",import.meta.url),"utf8"))};
const noChoose: ChooseDish=async()=>{throw Error("discovery must not change cart");};
const setup=()=>{
  const repo=new MemoryRepository(seed), service=new CommerceService(repo,()=>new Date("2026-12-26T12:00:00+05:30"));
  const profile:Profile={id:"audit",city:"Bengaluru",diet:"nonveg",allergens:[],budget_inr:400,lat:null,lng:null,is_eval:true,name:null,email:null,address:null};
  return {repo,service,profile};
};
test("MCP connection URL uses the current origin, never a hardcoded production host",()=>{
  assert.equal(mcpEndpoint("https://preview.example.com"),"https://preview.example.com/mcp");
  assert.equal(mcpEndpoint("http://127.0.0.1:3100"),"http://127.0.0.1:3100/mcp");
});
test("temporary diet and allergy stay active through read-only discovery before a cart exists",async()=>{
  const {repo,service,profile}=setup();
  const firstMsg="show vegetarian food without dairy";
  const first=await takeTurn(repo,service,profile,[{role:"user",content:firstMsg}],undefined,noChoose);
  const second=await takeTurn(repo,service,profile,[{role:"user",content:firstMsg},{role:"assistant",content:first.text},{role:"user",content:"show more options"}],undefined,noChoose);
  const rows=(second.tool_calls[0].result as {dishes:{veg_type:string,allergens:string[]}[]}).dishes;
  assert.ok(rows.length);
  assert.ok(rows.every(d=>d.veg_type==="veg"&&!d.allergens.includes("dairy")));
  assert.deepEqual(second.cart.items,[]);
  assert.deepEqual(profile.allergens,[]);
  assert.equal(profile.diet,"nonveg");
});
