import {
  AgentToolExecutor,
  clarificationFor,
  checkoutConsent,
  parseConsentClass,
  orderPlacedText,
  previewConfirmationText,
  type ChatMessage,
} from "./agent-core.ts";
import type { CommerceService } from "./commerce.ts";
import type { Repository } from "./repository.ts";
import { dishBlockReason } from "./guardrails.ts";
import type { Profile } from "./types.ts";
import { constrainedProfile, foodRequest } from "./request.ts";

export type Candidate = Awaited<ReturnType<CommerceService["searchDishes"]>>[number];
export function modelOption(d: Candidate) {
  return {
    id: d.id,
    name: d.name,
    restaurant: d.restaurant_name,
    price: d.price,
    eta: d.eta_minutes,
    spice: d.spice_level,
    rating: d.rating,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    allergens: d.allergens,
  };
}
export type ModelAttempt = {
  provider: string;
  model: string;
  first_output_ms: number | null;
  model_ms: number;
  input_tokens: number | null;
  output_tokens: number | null;
};
export type ChooseDish = (
  profile: Profile,
  message: string,
  dishes: Candidate[],
  qty: number,
) => Promise<{
  id?: string;
  attempts?: ModelAttempt[];
  provider: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number };
}>;

export type ClassifyConsent = (text: string) => Promise<string>;
export async function takeTurn(
  repo: Repository,
  service: CommerceService,
  base: Profile,
  messages: ChatMessage[],
  confirmationId: unknown,
  choose: ChooseDish,
  classify?: ClassifyConsent,
) {
  const text = messages[messages.length - 1].content.trim();
  const request = foodRequest(text);
  const profile = constrainedProfile(base, request);
  const exec = new AgentToolExecutor(service, profile, text);
  const [cart, pending] = await Promise.all([
    service.viewCart(profile),
    repo.getLatestPendingPreview(profile.id),
  ]);
  let model: Omit<Awaited<ReturnType<ChooseDish>>, "id"> = {
    provider: "none",
    model: "server",
    usage: { input_tokens: 0, output_tokens: 0 },
  };
  const reply = async (answer: string, retainPreview = false) => ({
    retain_preview: retainPreview,
    ...model,
    text: answer,
    tool_calls: exec.trace,
    cart: await service.viewCart(profile),
  });
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    await exec.execute(name, args);
    return exec.trace[exec.trace.length - 1];
  };
  const preview = async (acknowledged_id?: string) => {
    const entry = await run("preview_order", acknowledged_id ? { acknowledged_id } : {});
    return reply(entry.error?.message ?? previewConfirmationText(exec.trace), !entry.error);
  };

  // Only the current, displayed preview can be approved. A second approval
  // gets its own server-issued ID and keeps the first preview's deadline.
  let consent = checkoutConsent(text);
  // Deterministic commands (e.g. "preview cart" tapped again while a preview
  // is shown) must never wait on the LLM consent classifier: a slow provider
  // there hung the chat on "Genie is working…" with no timeout.
  const explicitCommand =
    /^(?:remove |make (?:it|that) |(?:empty|clear|view) (?:my |the )?cart|preview\b|check ?out\b|(?:track|cancel) (?:order )?[a-f0-9-]{36}$|(?:please )?(?:add|find|show me|search for) )/i.test(
      text.trim(),
    );
  // Unknown slang + displayed preview only: LLM classifies, server decides.
  if (!consent && !explicitCommand && classify && pending && confirmationId === pending.id && text.length <= 80) {
    try {
      const cls = parseConsentClass(await classify(text));
      if (cls === "approve") consent = "approve";
      else if (cls === "decline") {
        await repo.expirePending(profile.id);
        return reply("Checkout stopped. Nothing ordered. Your cart is unchanged.");
      }
    } catch { /* fail closed: fall through to existing unclear handling */ }
  }
  if (consent) {
    if (!pending || confirmationId !== pending.id)
      return reply("Please preview your current cart before confirming.");
    const high =
      pending.total_inr > 2000 || (base.budget_inr !== null && pending.total_inr > base.budget_inr);
    if (high && !pending.cart_hash.startsWith("ack:")) return preview(pending.id);
    if (high && consent !== "reconfirm")
      return reply("Please say “confirm again” to approve this higher total.", true);
    const placed = await run("place_order", {
      confirmation_id: pending.id,
      user_confirmed: true,
      reconfirmed: high,
    });
    return reply(placed.error?.message ?? orderPlacedText(exec.trace));
  }
  // Follow-ups belong to the displayed preview, not to the menu search.
  // Only explicit cart commands or new food requests can leave checkout.
  if (confirmationId && pending?.id !== confirmationId)
    return reply("This preview is no longer current. Please review your cart again.");
  if (pending && confirmationId === pending.id) {
    const message = text.toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ").trim();
    if (
      /^(?:no\b|nope\b|nah\b|stop\b|cancel(?: checkout| it| (?:my |the )?order)?[.! ]*$|wait\b|hold\b|not yet\b|never ?mind\b)|\b(?:don't|do not|not now|don't proceed|not confirm|hold off|never)\b/.test(
        message,
      )
    ) {
      await repo.expirePending(profile.id);
      return reply("Checkout stopped. Nothing ordered. Your cart is unchanged.");
    }
    if (
      /^(?:ok|okay|sure|sounds good|fine|alright|haan|maybe|thanks|thank you)[.! ]*$/.test(message) ||
      /^(?:what(?:'s| is) (?:my |the )?(?:total|price|cost|eta|delivery time)|how much(?: is it| is the total| does it cost)?|when will it arrive|how long(?: will it take)?|show (?:my |the )?(?:cart|order)|what(?:'s| is) in my cart)[?!. ]*$/.test(
        message,
      )
    ) {
      const items = pending.items.map((i) => i.qty + " × " + i.name).join(", ");
      const prompt = pending.cart_hash.startsWith("ack:")
        ? "Say “confirm again” to approve."
        : "Shall I place this order?";
      return reply(
        items + " · ₹" + pending.total_inr + " · ETA ~" + pending.eta_minutes + " min. " + prompt,
        true,
      );
    }
    if (!explicitCommand) {
      await repo.expirePending(profile.id);
      return reply(
        "Nothing ordered. I couldn't confirm the order as shown. Tell me what to change, or type “preview” to review it again.",
      );
    }
  }
  if (pending && (!confirmationId || confirmationId === pending.id)) await repo.expirePending(profile.id);
  if (
    /^(?:no|not yet|stop|never mind|never mind the order|cancel checkout)[.! ]*$/i.test(text) ||
    /\b(?:do not|don't|don’t|never|not now|not confirm|no thanks|hold off|no,|no thank you)\b/i.test(text)
  ) {
    return reply("Nothing ordered. Your cart is unchanged.");
  }
  const question = clarificationFor(messages, cart);
  if (question) return reply(question);
  if (/^(?:preview|checkout|check out|preview (?:my |the )?(?:order|cart))[.! ]*$/i.test(text))
    return preview();
  if (/^(?:show |view )?(?:my )?cart[.!? ]*$/i.test(text)) return reply((await run("view_cart")).summary);
  if (/^(?:empty|clear) (?:my |the )?cart[.! ]*$/i.test(text))
    return reply((await run("clear_cart")).summary);
  const manage = text.match(/^(track|cancel) (?:order )?([a-f0-9-]{36})[.! ]*$/i);
  if (manage) {
    const entry = await run(manage[1].toLowerCase() + "_order", { order_id: manage[2] });
    return reply(entry.error?.message ?? entry.summary);
  }
  const remove = text.match(/^remove (.+?)(?: from (?:my |the )?cart)?[.! ]*$/i);
  if (remove) {
    const matches = cart.items.filter(
      (i) => i.name.toLowerCase().includes(remove[1].toLowerCase()) || i.dish_id === remove[1].toUpperCase(),
    );
    if (matches.length !== 1) return reply("Which item in your cart should I remove? Nothing changed.");
    return reply((await run("remove_from_cart", { dish_id: matches[0].dish_id })).summary);
  }
  const quantity = text.match(/^make (?:it|that) (zero|one|two|three|\d+)[.! ]*$/i);
  if (quantity) {
    if (cart.items.length !== 1) return reply("Which dish should I update?");
    const qty = /^\d+$/.test(quantity[1]) ? Number(quantity[1])
      : ["zero", "one", "two", "three"].indexOf(quantity[1].toLowerCase());
    return reply((await run("update_cart_item", { dish_id: cart.items[0].dish_id, qty })).summary);
  }
  if (request.unsupported)
    return reply(
      "I can't verify that restriction against the catalog. Which supported diet or allergen should I use?",
    );
  if (cart.items.length && (request.allergens.length || request.jain || request.veg)) {
    for (const dish of await repo.getDishes(cart.items.map((i) => i.dish_id))) {
      if (dishBlockReason(dish, profile))
        return reply("An existing cart item conflicts with this restriction. Please remove it first.");
    }
  }
  if (request.restaurant) {
    const result = await run("search_restaurants", { query: request.restaurant, open_only: true });
    const found = result.result as { name: string }[];
    if (result.error || !found.some((r) => r.name.toLowerCase() === request.restaurant)) {
      return reply("I can't find that exact open restaurant in your city. Could you check its name?");
    }
  }
  const inquiry =
    /[?]|\b(?:show|list|compare|recommend|price|cost|options|what|how|which|available|why|where|browse|find|suggest|can you|could you|only show)\b/i.test(
      text,
    );
  // "Show another items" is a browse intent, not a dish name: show other
  // safe items within profile/budget instead of literal-searching it.
  const browseAnother =
    /^(?:please )?(?:show|list|give|suggest)(?: me)? (?:another|other|more|different)(?: items?| dishes| options| food)?[.! ]*$/i.test(text) ||
    /^(?:another|other|more) (?:items?|dishes|options)[.! ]*$/i.test(text);
  const search = browseAnother ? "" : text.replace(
    /\b(?:what|how|much|does|is|the|price|cost|of|show|list|compare|recommend|options|which|available|where|browse|find|suggest|can you|could you)\b/gi,
    " ",
  );
  if (
    !browseAnother &&
    !request.restaurant &&
    !foodRequest(search).words.length &&
    !/\b(?:breakfast|lunch|dinner|spicy|mild|jain|vegetarian|meal|veg)\b/i.test(text)
  ) {
    return reply("Which dish or cuisine would you like?");
  }

  if (request.qty < 1 || request.qty > 50) return reply("Please choose between 1 and 50 portions.");
  const budget = Math.min(request.maxTotal ?? Infinity, base.budget_inr ?? Infinity);
  const cap = !Number.isFinite(budget) ? undefined
    : Math.floor(((browseAnother ? budget : budget - cart.total_inr)) / request.qty);
  const entry = await run("search_dishes", {
    query: search, restaurant_id: browseAnother ? undefined : cart.restaurant_id ?? undefined,
    max_price_inr: cap, safe_only: true, limit: 10,
  });
  if (entry.error) return reply(entry.error.message);
  const options = (entry.result as { dishes: Candidate[] }).dishes.filter(
    (d) =>
      (!browseAnother || !cart.items.some((i) => i.dish_id === d.id)) &&
      (browseAnother || !cart.restaurant_id || cart.restaurant_id === d.restaurant_id) &&
      (request.maxMinutes === null || (cart.eta_minutes ?? 0) <= request.maxMinutes),
  );
  if (!options.length) {
    // A yes/no offer here used to route "yes" to checkout without a preview.
    // Ask for an explicit new request and keep the current cart untouched.
    const portions = request.qty > 1 ? ` for ${request.qty} portions` : "";
    let price = "";
    if (cap !== undefined) {
      price = ` The total budget is ₹${budget}.`;
      if (cap <= 0) price += " There isn't enough left for this quantity.";
      else if (request.qty > 1 || cart.items.length) price += ` That leaves ₹${cap} per portion.`;
    }
    const note = cart.items.length ? " I searched only your cart's restaurant." : "";
    return reply(
      `I can't find a matching item in ${profile.city}${portions} with your restrictions.` +
        price + note + " Nothing added. Which other dish or cuisine should I search for?",
    );
  }
  const suggestions = options
    .slice(0, 3)
    .map((d) => `${d.name} at ${d.restaurant_name} · ₹${d.price} · ~${d.eta_minutes} min`)
    .join("\n");
  if (inquiry) return reply(suggestions + "\nYour cart is unchanged.");
  // All candidates are already server-filtered. The model can propose one
  // candidate or decline. Neither arbitrary IDs nor a model's consent are trusted.
  const choice = await choose(profile, text, options, request.qty);
  model = { provider: choice.provider, model: choice.model, usage: choice.usage, attempts: choice.attempts };
  const selected = options.find((d) => d.id === choice.id);
  if (!selected) return reply("Nothing added. Here are matching options.\n" + suggestions);
  const latest = await service.viewCart(profile);
  if (JSON.stringify(cart) !== JSON.stringify(latest))
    return reply("Cart changed. Please review it before continuing.");
  const added = await run("add_to_cart", { dish_id: selected.id, qty: request.qty });
  if (added.error) return reply(added.error.message);
  const updated = await service.viewCart(profile);
  if (
    (request.maxTotal !== null && updated.total_inr > request.maxTotal) ||
    (request.maxMinutes !== null && (updated.eta_minutes ?? Infinity) > request.maxMinutes)
  ) {
    return reply("The cart changed. Review it before continuing.");
  }
  return preview();
}
