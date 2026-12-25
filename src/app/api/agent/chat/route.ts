import { generateText, tool } from "ai";
import { z } from "zod";
import { buildSystemPrompt, parseChatMessages, formatProviderFailure } from "@/lib/agent-core";
import { modelCandidates } from "@/lib/agent-model";
import { takeTurn, type ChooseDish } from "@/lib/agent-turn";
import { resolveProfile } from "@/lib/auth";
import { fail, getRepo, getService, ok } from "@/lib/http";

export const maxDuration = 60;

// The model can request a tool, but has no direct access to writes or checkout.
// A failure here is always read-only. Retries cannot duplicate a cart change.
const choose: ChooseDish = async (profile, message, dishes, qty) => {
  const candidates = modelCandidates();
  const deadline = Date.now() + 30000;
  for (const {model, modelId, provider} of candidates) {
    const remaining = deadline - Date.now();
    if (remaining < 1000) break;
    try {
      const result = await generateText({
        model, system:buildSystemPrompt(profile), maxRetries:0,
        abortSignal:AbortSignal.timeout(Math.min(12000,remaining)),
        prompt: JSON.stringify({message, qty, options:dishes.map(d => ({
          id:d.id, name:d.name, restaurant:d.restaurant_name, price:d.price, eta:d.eta_minutes,
          spice:d.spice_level, rating:d.rating,
        }))}),
        tools: {
          add_to_cart: tool({description:"Propose one exact match from options by its dish ID.",
            parameters:z.object({dish_id:z.string()})}),
          clarify: tool({description:"Ambiguous, negative or informational message. Do not add anything.",
            parameters:z.object({})}),
        },
        toolChoice:"required",
      });
      const call = result.toolCalls.length === 1 ? result.toolCalls[0] : undefined;
      return {
        provider, model:modelId, id:call?.toolName === "add_to_cart" ? call.args.dish_id : undefined,
        usage:{input_tokens:result.usage.promptTokens || 0,output_tokens:result.usage.completionTokens || 0},
      };
    } catch(error) {
      console.warn(formatProviderFailure([{provider,modelId,error}]));
    }
  }
  return {provider:"server-fallback",model:candidates.length ? "provider-error" : "unconfigured",
    usage:{input_tokens:0,output_tokens:0}};
};

export async function POST(req: Request) {
  try {
    const repo = getRepo();
    const profile = await resolveProfile(repo, req.headers.get("authorization"));
    const body = await req.json();
    const messages = parseChatMessages(body?.messages);
    const turn = takeTurn(repo, getService(), profile, messages, body.confirmation_id, choose);
    if (body.format !== "stream" && !req.headers.get("accept")?.includes("text/event-stream")) {
      return ok(await turn);
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (event:unknown) => controller.enqueue(encoder.encode("data: "+JSON.stringify(event)+"\n\n"));
        try {
          send({type:"working"});
          const {cart, ...done} = await turn;
          for (const call of done.tool_calls) {
            send({type:"tool-call",name:call.name,args:call.args});
            send({type:"tool-result",...call});
          }
          send({type:"cart",cart});
          send({type:"text-delta",text:done.text});
          send({type:"done",...done});
        } catch (error) {
          send({type:"error",...await fail(error).json()});
        } finally { controller.close(); }
      },
    });
    return new Response(stream,{headers:{"Content-Type":"text/event-stream","Cache-Control":"no-store, no-transform"}});
  } catch (error) { return fail(error); }
}
