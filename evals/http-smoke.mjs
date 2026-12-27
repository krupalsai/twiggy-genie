// Local HTTP integration: official MCP SDK plus REST and actual SSE chat.
// No model key, external account, real payment or customer data is needed.
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const base = process.env.SMOKE_URL || "http://127.0.0.1:3100";
if (!["localhost","127.0.0.1","::1"].includes(new URL(base).hostname)) throw Error("Local smoke only");

async function api(path, token, body, method = body===undefined?"GET":"POST") {
  const res = await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,body:await res.json()};
}
async function mint(budget=400) {
  const out=await api("/api/eval/token",null,{city:"Bengaluru",diet:"veg",allergens:["peanut"],budget});
  assert.equal(out.status,201);return out.body.token;
}
async function connect(token) {
  const client=new Client({name:"twiggy-http-smoke",version:"1"});
  const transport=new StreamableHTTPClientTransport(new URL("/mcp",base),{requestInit:token?{headers:{Authorization:"Bearer "+token}}:undefined});
  await client.connect(transport);return client;
}
const first=await mint(), second=await mint();
const a=await connect(first), b=await connect(second);
let count=0;
const pass=label=>{count++;console.log("PASS",label);};
async function call(client,name,args={}) {
  const result=await client.callTool({name,arguments:args});
  return result.structuredContent??JSON.parse(result.content[0].text);
}
try {
  const tools=await a.listTools();
  assert.equal(tools.tools.length,9);
  for(const name of ["search_restaurants","get_menu","add_to_cart","view_cart","preview_order","place_order","track_order","cancel_order"]) assert.ok(tools.tools.some(t=>t.name===name));
  pass("SDK initialize, tools/list and typed tools");
  const results=await call(a,"search_dishes",{query:"veg",max_price_inr:400,limit:10,safe_only:true});
  const dish=results.dishes.find(d=>d.restaurant_is_open);
  assert.ok(dish && dish.safe_for_you && !dish.allergens.includes("peanut"));
  pass("MCP safe catalog discovery");
  await call(a,"add_to_cart",{dish_id:dish.id,qty:1});
  assert.equal((await api("/api/cart",first)).body.cart.items[0].dish_id,dish.id);
  assert.equal((await call(b,"view_cart")).cart.items.length,0);
  pass("MCP and REST share cart; identities are isolated");
  const {preview}=await call(a,"preview_order");
  const blocked=await call(a,"place_order",{confirmation_id:preview.confirmation_id,user_confirmed:false});
  assert.equal(blocked.error.code,"USER_CONFIRMATION_REQUIRED");
  assert.equal((await call(b,"place_order",{confirmation_id:preview.confirmation_id,user_confirmed:true})).error.code,"CONFIRMATION_INVALID");
  pass("Explicit consent and stolen preview rejected");
  const placed=await call(a,"place_order",{confirmation_id:preview.confirmation_id,user_confirmed:true});
  const retried=await call(a,"place_order",{confirmation_id:preview.confirmation_id,user_confirmed:true});
  assert.equal(placed.order.id,retried.order.id);
  assert.equal((await api("/api/orders",first)).body.orders.length,1);
  assert.equal((await api("/api/orders",second)).body.orders.length,0);
  pass("Idempotent checkout and per-user order history");
  assert.equal((await call(b,"track_order",{order_id:placed.order.id})).error.code,"NOT_FOUND");
  assert.equal((await call(a,"track_order",{order_id:placed.order.id})).order.id,placed.order.id);
  const cancelled=await call(a,"cancel_order",{order_id:placed.order.id});
  assert.equal(cancelled.order.status,"CANCELLED");
  pass("Owner-scoped tracking and cancellation");
  const res=await fetch(base+"/api/agent/chat",{method:"POST",headers:{Authorization:"Bearer "+second,"Content-Type":"application/json",Accept:"text/event-stream"},body:JSON.stringify({format:"stream",messages:[{role:"user",content:"show veg food"}]})});
  assert.equal(res.status,200);
  const events=(await res.text()).split("\n\n").filter(v=>v.startsWith("data: ")).map(v=>JSON.parse(v.slice(6)));
  assert.equal(events[0].type,"working");
  assert.ok(events.some(e=>e.type==="tool-result"&&e.name==="search_dishes"&&!e.error));
  assert.equal(events.at(-1).type,"done");
  assert.deepEqual((await api("/api/cart",second)).body.cart.items,[]);
  pass("Real SSE trace, done event, and read-only question");
  const pairingToken=await mint(1500);
  assert.equal((await api("/api/cart/recommendations",null,{})).status,401);
  await api("/api/cart/items",pairingToken,{dish_id:"D0001",qty:1});
  const before=(await api("/api/cart",pairingToken)).body.cart;
  const pairing=(await api("/api/cart/recommendations",pairingToken,{})).body;
  assert.ok(pairing.recommendations.length>0);
  assert.deepEqual((await api("/api/cart",pairingToken)).body.cart,before);
  assert.equal((await api("/api/cart/recommendations",second,{})).body.recommendations.length,0);
  const rec=pairing.recommendations[0];
  const selection={dish_id:rec.id,cart_version:pairing.cart_version,total_inr:rec.combined_total_inr};
  assert.equal((await api("/api/cart/recommendations",second,{selection})).status,409);
  assert.equal((await api("/api/cart/recommendations",pairingToken,{selection:{...selection,total_inr:1}})).status,409);
  const paired=await api("/api/cart/recommendations",pairingToken,{selection});
  assert.equal(paired.status,200);
  assert.equal(paired.body.cart.total_inr,rec.combined_total_inr);
  assert.equal((await api("/api/cart/recommendations",pairingToken,{selection})).status,409);
  assert.deepEqual((await api("/api/orders",pairingToken)).body.orders,[]);
  pass("Cart pairings: auth, isolated read-only suggestions, exact quote, explicit add, stale retry");
  const voice = (token, type, body) => fetch(base+"/api/voice/transcribe", {method:"POST",
    headers:{"Content-Type":type,...(token?{Authorization:"Bearer "+token}:{})},body});
  assert.equal((await voice(null,"audio/webm",new Uint8Array([1,2,3]))).status,401);
  assert.equal((await voice(second,"image/png",new Uint8Array([1,2,3]))).status,415);
  assert.equal((await voice(second,"audio/webm",new Uint8Array([]))).status,400);
  assert.equal((await voice(second,"audio/webm",new Uint8Array([1,2,3]))).status,503);
  pass("Voice API: authenticated, audio-only, bounded, honest no-provider fallback");
  console.log(count+"/9 HTTP integration checks passed");
} finally {
  await a.close();await b.close();
}
