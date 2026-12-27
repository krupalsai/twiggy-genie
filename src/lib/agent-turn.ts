import {
  AgentToolExecutor,
  clarificationFor,
  checkoutConsent,
  orderPlacedText,
  previewConfirmationText,
  type ChatMessage,
  type ToolTraceEntry,
} from "./agent-core.ts";
import type { CommerceService } from "./commerce.ts";
import type { Repository } from "./repository.ts";
import { dishBlockReason } from "./guardrails.ts";
import type { Profile } from "./types.ts";
import { hinglishHint } from "./bonus.ts";
import { budgetUpdate, constrainedProfile, foodRequest, mealBudgetContext } from "./request.ts";
import { familyPlan, similarNames } from "./discovery.ts";
import { validateUnderstanding, clarificationText, redactConversation, type UnderstandingPlan } from "./agent-understanding.ts";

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
function distinctDishOptions(dishes: Candidate[], max = 3) {
  const seen = new Set<string>();
  return dishes.filter(d => {
    const key = d.restaurant_id + ":" + d.name.toLowerCase().replace(/\s*\([^)]*\)\s*$/g, "").trim();
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, max);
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

export type InterpretDiscovery = (input: {
  messages: ChatMessage[];
  profile: Pick<Profile, "city" | "diet" | "allergens" | "budget_inr">;
  mealBudget: number | null;
  etaLimit: number | null;
  restaurant: string | null;
  catalogue: { dishes: string[]; cuisines: string[] };
}) => Promise<{
  plan: unknown;
  provider: string;
  model: string;
  usage: { input_tokens: number; output_tokens: number };
  attempts?: ModelAttempt[];
}>;
export async function takeTurn(
  repo: Repository,
  service: CommerceService,
  base: Profile,
  messages: ChatMessage[],
  confirmationId: unknown,
  choose: ChooseDish,
  onTrace?: (entry: ToolTraceEntry) => void,
  interpret?: InterpretDiscovery,
) {
  const text = messages[messages.length - 1].content.trim();
  const updatedBudget = budgetUpdate(text);
  const family = familyPlan(messages);
  const request = foodRequest(family?.text ?? text);
  const [cart, pending] = await Promise.all([
    service.viewCart(base),
    repo.getLatestPendingPreview(base.id),
  ]);
  // Explicit standalone budget updates replace a temporary search cap, not
  // the saved profile's reconfirmation threshold. Diet and allergens never loosen.
  const userTexts = messages.filter(m => m.role === "user").map(m => hinglishHint(m.content));
  const budgetContext = mealBudgetContext(userTexts, base.budget_inr, cart.items.length > 0);
  const preferenceHistory = budgetContext.active.slice(0, -1).map(foodRequest);
  const prior = cart.items.length || budgetContext.explicit ? preferenceHistory : [];
  // Discovery often spans several messages before a cart exists. Keep the
  // user's declared temporary diet/allergens until an explicit cart reset,
  // and never relax the authenticated profile. Other ordinary limits keep
  // their existing active-cart/budget-context rules.
  const profile = [...preferenceHistory, request].reduce(constrainedProfile, base);
  const tightest = (values: (number | null)[]) => {
    const limits = values.filter((v): v is number => v !== null);
    return limits.length ? Math.min(...limits) : null;
  };
  const maxTotal = budgetContext.explicit
    ? budgetContext.requested
    : tightest([...prior, request].map(r => r.maxTotal));
  const mealBudget = budgetContext.explicit
    ? maxTotal ?? Infinity
    : Math.min(maxTotal ?? Infinity, base.budget_inr ?? Infinity);
  const budgetNotice = base.budget_inr !== null && mealBudget > base.budget_inr && budgetContext.explicit
    ? ` Your usual profile budget is still ₹${base.budget_inr}. An order above that amount requires a second confirmation.`
    : "";
  const maxMinutes = tightest([...prior, request].map(r => r.maxMinutes));
  const limits = { max_total_inr: maxTotal ?? undefined, max_eta_minutes: maxMinutes ?? undefined };
  const exec = new AgentToolExecutor(service, profile, text, limits, onTrace);
  let model: Omit<Awaited<ReturnType<ChooseDish>>, "id"> = {
    provider: "none",
    model: "server",
    usage: { input_tokens: 0, output_tokens: 0 },
  };
  let understanding: {action: string; provider: string; model: string} | null = null;
  const reply = async (answer: string, retainPreview = false) => ({
    retain_preview: retainPreview,
    ...model,
    understanding,
    text: answer,
    tool_calls: exec.trace,
    cart: await service.viewCart(profile),
  });
  const run = async (name: string, args: Record<string, unknown> = {}) => {
    await exec.execute(name, args);
    return exec.trace[exec.trace.length - 1];
  };
  const checkMealLimits = async () => {
    const current = await service.viewCart(profile);
    if (maxTotal !== null && current.total_inr > maxTotal)
      return `Your cart totals ₹${current.total_inr}, above your requested ₹${maxTotal} limit. Reduce it before checkout.`;
    if (maxMinutes !== null && (current.eta_minutes ?? 0) > maxMinutes)
      return `Your cart ETA exceeds your ${maxMinutes}-minute limit. Review it before checkout.`;
    return null;
  };
  const preview = async (acknowledged_id?: string) => {
    const blocked = await checkMealLimits();
    if (blocked) return reply(blocked);
    const entry = await run("preview_order", acknowledged_id ? { acknowledged_id } : {});
    return reply(entry.error?.message ?? previewConfirmationText(exec.trace), !entry.error);
  };

  // Only the current, displayed preview can be approved. A second approval
  // gets its own server-issued ID and keeps the first preview's deadline.
  const consent = checkoutConsent(text);
  // Explicit commands are handled without any model consent classification.
  const explicitCommand = updatedBudget !== null ||
    /^(?:remove |make (?:it|that) |(?:empty|clear|view) (?:my |the )?cart|preview\b|check ?out\b|(?:track|cancel) (?:order )?[a-f0-9-]{36}$|(?:please )?(?:add|find|show me|search for) )/i.test(
      text.trim(),
    );
  // A model never interprets consent. An ambiguous answer cannot acknowledge
  // a high-value preview or expire a valid preview based on model output.
  if (consent) {
    if (!pending || confirmationId !== pending.id)
      return reply("Please preview your current cart before confirming.");
    const blocked = await checkMealLimits();
    if (blocked) { await repo.expirePending(profile.id); return reply(blocked); }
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
  if (confirmationId && pending?.id !== confirmationId && updatedBudget === null)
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
    /\b(?:do not|don't|don’t|never)\s+(?:order|add|place|confirm|approve|proceed|pay|continue|submit)\b|\b(?:not now|not confirm|no thanks|hold off|no thank you)\b|^no,/i.test(text)
  ) {
    return reply("Nothing ordered. Your cart is unchanged.");
  }
  if (updatedBudget !== null && !family) {
    const cap = `Got it — ₹${updatedBudget} for this meal.`;
    if (cart.items.length) {
      const left = updatedBudget - cart.total_inr;
      return reply(cap + budgetNotice + (left < 0
        ? ` Your cart already totals ₹${cart.total_inr}, so it is ₹${-left} over the new budget. Which item would you like to remove?`
        : ` Your cart totals ₹${cart.total_inr}, leaving ₹${left}. Would you like to browse more dishes or review your cart?`)
        + " Nothing changed.");
    }
    return reply(cap + budgetNotice + " What are you in the mood for — biryani, dosa, a thali, or something else? I can also plan a family meal. Nothing added.");
  }
  const question = clarificationFor(messages, cart);
  // Let the model handle broad food preferences; keep special checkout or
  // quantity clarification deterministic.
  if (question && (!interpret || !question.startsWith("What are you in the mood for"))) return reply(question);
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
  if (/^(?:track (?:my |the )?(?:latest )?order|where is my order|order status)[?!. ]*$/i.test(text)) {
    const latest = (await service.listOrders(profile)).sort((a,b) => b.placed_at.localeCompare(a.placed_at))[0];
    if (!latest) return reply("You have no orders yet.");
    const entry = await run("track_order", { order_id: latest.id });
    return reply(entry.error?.message ?? entry.summary);
  }
  if (/^(?:(?:order|add|get) (?:me )?)?(?:my usual|my favourite|my favorite)[.! ]*$/i.test(text)) {
    if (cart.items.length) return reply("Your cart already contains food. Clear it before repeating a past order.");
    const history = (await service.listOrders(profile)).filter(o => o.status === "DELIVERED");
    const counts = new Map<string, number>();
    for (const order of history) for (const item of order.items) counts.set(item.dish_id, (counts.get(item.dish_id) ?? 0) + item.qty);
    const ranked = [...counts].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    for (const [id] of ranked) {
      const dish = await repo.getDish(id);
      if (!dish || dishBlockReason(dish, profile) || dish.price > mealBudget) continue;
      const restaurant = await repo.getRestaurant(dish.restaurant_id);
      if (!restaurant || restaurant.city !== profile.city) continue;
      const current = (await service.searchDishes(profile, {restaurant_id: restaurant.id, query: dish.name, limit: 25})).find(d => d.id === id && d.restaurant_is_open);
      if (!current) continue;
      const added = await run("add_to_cart", { dish_id: id, qty: 1 });
      if (added.error) return reply(added.error.message);
      return preview();
    }
    return reply("I couldn't find an available usual from your delivered orders that fits your current profile. Which dish would you like?");
  }
  const remove = text.match(/^remove (.+?)(?: from (?:my |the )?cart)?[.! ]*$/i);
  if (remove) {
    const matches = cart.items.filter(
      (i) => i.name.toLowerCase().includes(remove[1].toLowerCase()) || i.dish_id === remove[1].toUpperCase(),
    );
    if (matches.length !== 1) return reply("Which item in your cart should I remove? Nothing changed.");
    return reply((await run("remove_from_cart", { dish_id: matches[0].dish_id })).summary);
  }
  const quantity = text.match(/^(?:please )?make (?:it|that) (zero|one|two|three|\d+)(?:[, ]+?(?:but )?(?:keep (?:my |the )?(?:total|it) )?(?:under|below|within|up to)\s*(?:₹|rs\.?|inr)?\s*\d+)?[.! ]*$/i);
  if (quantity) {
    if (cart.items.length !== 1) return reply("Which dish should I update?");
    const qty = /^\d+$/.test(quantity[1]) ? Number(quantity[1])
      : ["zero", "one", "two", "three"].indexOf(quantity[1].toLowerCase());
    const edit = await run("update_cart_item", { dish_id: cart.items[0].dish_id, qty });
    if (edit.error) return reply(edit.error.message);
    return reply(edit.summary);

  }
  if (request.unsupported)
    return reply(
      "I can't verify that restriction against the catalog. Which supported diet or allergen should I use?",
    );
  if (cart.items.length && ([...prior, request].some(r => r.allergens.length || r.jain || r.veg))) {
    for (const dish of await repo.getDishes(cart.items.map((i) => i.dish_id))) {
      if (dishBlockReason(dish, profile))
        return reply("An existing cart item conflicts with this restriction. Please remove it first.");
    }
  }
  if (request.restaurant) {
    const result = await run("search_restaurants", { query: request.restaurant, open_only: true });
    const found = result.result as { name: string }[];
    if (result.error || !Array.isArray(found) || !found.some((r) => r.name.toLowerCase() === request.restaurant)) {
      // A spoken near-match is offered for confirmation, never substituted.
      const words = request.restaurant.replace(/\d+$/, "").trim().split(/\s+/);
      const hint = words.at(-1) ?? "";
      const lookup = hint.length >= 4 ? await run("search_restaurants", { query: hint, open_only: true, limit: 20 }) : null;
      const candidates = lookup && !lookup.error && Array.isArray(lookup.result)
        ? similarNames(request.restaurant, lookup.result as { name: string; safe_dish_count?: number; is_open?: boolean }[])
          .filter(r => r.is_open === true && (r.safe_dish_count ?? 0) > 0)
        : [];
      return reply(candidates.length
        ? "I couldn't find that exact restaurant in " + profile.city + ". Did you mean " + candidates.map(r => r.name).join(" or ") + "? Please tell me the exact name before I search its dishes. Nothing added."
        : "I couldn't find that exact restaurant in " + profile.city + ". Could you check its name, or tell me a cuisine to find other restaurants? Nothing added.");
    }
  }
  if (family) {
    // Family planning is discovery, not an exact product name or an order.
    // Use the active cart and strictest request/profile budget; never invent
    // servings, bundle pricing, or a multi-restaurant cart.
    const size = family.size;
    const budget = mealBudget;
    const budgetLabel = Number.isFinite(budget)
      ? (budgetContext.explicit ? ` I'll keep this meal within ₹${budget}.` + budgetNotice
        : base.budget_inr !== null && maxTotal !== null && base.budget_inr < maxTotal
        ? ` Your profile budget is ₹${base.budget_inr}, lower than the ₹${maxTotal} requested. I'll keep the total within ₹${budget}.`
        : ` I'll keep the total within ₹${budget}.`)
      : "";
    if (size === null) return reply("How many people are eating? For example, 2, 3 or 4." + budgetLabel
      + (Number.isFinite(budget) ? "" : " What's your total budget?") + " I'll suggest available portions from one restaurant. Nothing added.");
    if (!Number.isFinite(budget)) return reply(`What total budget should I use for your family meal for ${size} people? Nothing added.`);
    const remaining = budget - cart.total_inr;
    const perPerson = Math.floor(remaining / size);
    if (perPerson <= 0) return reply(`There is no remaining budget for ${size} portions under ₹${budget}. Would you like to change the quantity or edit the cart? Nothing added.`);
    const query = [request.restaurant ? "from " + request.restaurant : "", request.spicy ? "spicy" : request.mild ? "mild" : "",
      maxMinutes === null ? "" : "within " + maxMinutes + " minutes"].filter(Boolean).join(", ");
    const entry = await run("search_dishes", { query, restaurant_id: cart.restaurant_id ?? undefined, max_price_inr: perPerson, safe_only: true, meal_only: true, limit: 25 });
    const available = entry.error ? [] : (entry.result as { dishes: Candidate[] }).dishes.filter(d =>
      d.safe_for_you && d.restaurant_is_open && d.price * size <= remaining &&
      (maxMinutes === null || Math.max(cart.eta_minutes ?? 0, d.eta_minutes) <= maxMinutes));
    const distinct = new Set<string>();
    const choices = available.filter(d => {
      const key = d.name.replace(/\s*\([^)]*\)/g, "").toLowerCase();
      if (distinct.has(key)) return false;
      distinct.add(key); return true;
    }).slice(0, 3);
    if (!choices.length) return reply(`I couldn't find available portions for ${size} people at ₹${perPerson} each in ${profile.city}.` + budgetLabel
      + " Would you prefer fewer portions, another cuisine, or a different budget? Nothing added.");
    return reply(`For ${size} people, these are meal-style dishes available by individual portion (one portion each, not a verified family pack).` + budgetLabel + "\n"
      + choices.map(d=>`• ${size} × ${d.name} at ${d.restaurant_name} · ₹${d.price * size} for the portions${cart.items.length ? ` · ₹${cart.total_inr + d.price * size} including your cart` : ""} · ~${Math.max(cart.eta_minutes ?? 0, d.eta_minutes)} min`).join("\n")
      + "\nWhich option would you like? You can say the dish, number of portions, restaurant and budget. Nothing added.");
  }
  const readOnlyRequest = /[?]|\b(?:show|list|compare|recommend|price|cost|options|what|how|which|available|why|where|browse|find|suggest|can you|could you|only show)\b/i.test(text);
  const exploratory = /\b(?:craving|fancy|feel like|in the mood|don['’]t know|no idea|surprise me|something|anything|whatever)\b/i.test(text);
  const explicitFoodRequest = /^(?:please\s+)?(?:order|add|get me|bring me|give me|i want|i need|i would like|i['’]d like)\b/i.test(text);
  const mealRequest = /\b(?:breakfast|lunch|dinner|spicy|mild|jain|vegetarian|meal|veg)\b/i.test(text) && !request.words.length;
  // The user, not the language interpreter, decides whether to stage a meal.
  // Preserve a direct food request when the original query is recognizable;
  // ambiguous or exploratory model rewrites remain strictly read-only.
  let directRequest = !readOnlyRequest && !question &&
    (explicitFoodRequest || (!exploratory && (mealRequest || (request.words.length > 0 && /\bplease[.! ]*$/i.test(text)))));
  if (!directRequest && !readOnlyRequest && !question && !exploratory && request.words.length) {
    try {
      const literalMatches = await service.searchDishes(profile, {query: text, safe_only: false, limit: 1});
      directRequest = literalMatches.length > 0;
    } catch { /* No recognition evidence: keep semantic suggestions read-only. */ }
  }
  let plan: UnderstandingPlan | null = null;
  if (interpret) {
    try {
      // Ground the planner in current, server-filtered catalogue hints; these
      // are internal read-only context, not a claimed menu recommendation.
      let catalogue: {dishes: string[]; cuisines: string[]} = {dishes: [], cuisines: []};
      try {
        const hintQuery = [request.restaurant ? "from " + request.restaurant : "",
          request.spicy ? "spicy" : request.mild ? "mild" : "",
          maxMinutes === null ? "" : "within " + maxMinutes + " minutes"].filter(Boolean).join(", ");
        const hintCap = Number.isFinite(mealBudget) ? Math.floor((mealBudget-cart.total_inr) / Math.max(1,request.qty)) : undefined;
        const [dishes, restaurants] = await Promise.all([
          service.searchDishes(profile, {query: hintQuery, restaurant_id: cart.restaurant_id ?? undefined, safe_only: true, max_price_inr: hintCap, limit: 25}),
          service.searchRestaurants(profile, {open_only:true, limit:50, max_eta_minutes:maxMinutes ?? undefined}),
        ]);
        catalogue = {
          dishes: [...new Set(dishes.filter(d => d.safe_for_you && d.restaurant_is_open).map(d => d.name.replace(/\s*\([^)]*\)\s*$/g,"").trim()))].slice(0,15),
          cuisines: [...new Set(restaurants.filter(r => r.is_open && r.safe_dish_count > 0 && (!cart.restaurant_id || r.id===cart.restaurant_id) &&
            (!request.restaurant || r.name.toLowerCase()===request.restaurant)).map(r => r.cuisine))].slice(0,12),
        };
      } catch { /* optional grounding unavailable; the server still verifies results */ }
      // Do not pass profile names, addresses, identifiers, tokens, or order records.
      const result = await interpret({
        messages: messages.slice(-7).map(m => ({ role: m.role, content: redactConversation(m.content) })),
        profile: { city: profile.city, diet: profile.diet, allergens: profile.allergens, budget_inr: profile.budget_inr },
        mealBudget: Number.isFinite(mealBudget) ? mealBudget : null,
        etaLimit: maxMinutes, restaurant: request.restaurant ?? cart.restaurant_name, catalogue,
      });
      plan = validateUnderstanding(result.plan);
      // If the user asked for a specific meal or explicitly delegated choice,
      // do not let a discovery rewrite silently turn the request into browsing.
      // The original query and the normal inventory checks still govern staging.
      if (directRequest) plan = { action: "literal" };
      understanding = { action: plan?.action ?? "fallback", provider: result.provider, model: result.model };
      if (plan) model = { provider: result.provider, model: result.model, usage: result.usage, attempts: result.attempts };
    } catch { /* bounded server fallback is always available */ }
  }
  if (plan?.action === "clarify") return reply(clarificationText(plan));
  if (question && (!plan || plan.action === "literal")) return reply(question);
  const semantic = plan?.action === "search" ? plan : null;
  const inquiry = Boolean(semantic) || readOnlyRequest;
  // "Show another items" is a browse intent, not a dish name: show other
  // safe items within profile/budget instead of literal-searching it.
  const browseAnother =
    /^(?:please )?(?:show|list|give|suggest)(?: me)? (?:another|other|more|different)(?: items?| dishes| options| food)?[.! ]*$/i.test(text) ||
    /^(?:another|other|more) (?:items?|dishes|options)[.! ]*$/i.test(text);
  const search = semantic
    ? [semantic.query, request.restaurant ? "from " + request.restaurant : "",
      request.spicy ? "spicy" : request.mild ? "mild" : "",
      maxMinutes === null ? "" : "within " + maxMinutes + " minutes"].filter(Boolean).join(", ")
    : browseAnother ? "" : text.replace(
    /\b(?:what|how|much|does|is|the|price|cost|of|show|list|compare|recommend|options|which|available|where|browse|find|suggest|can you|could you)\b/gi,
    " ",
  );
  if (
    !semantic && !browseAnother &&
    !request.restaurant &&
    !foodRequest(search).words.length &&
    !/\b(?:breakfast|lunch|dinner|spicy|mild|jain|vegetarian|meal|veg)\b/i.test(text)
  ) {
    return reply("Which dish or cuisine would you like?");
  }

  if (request.qty < 1 || request.qty > 50) return reply("Please choose between 1 and 50 portions.");
  const budget = mealBudget;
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
      (maxMinutes === null || Math.max(cart.eta_minutes ?? 0, d.eta_minutes) <= maxMinutes),
  );
  const available = options.filter(d => d.restaurant_is_open);
  if (options.length && !available.length) {
    return reply("Matching dishes are listed, but their kitchens are closed: " + options.slice(0, 3)
      .map(d => `${d.name} at ${d.restaurant_name}${d.restaurant_opens_at ? " · opens " + d.restaurant_opens_at + " IST" : ""}`).join("; ") + ". Nothing added. Which other dish or cuisine should I look for at an open kitchen?");
  }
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
    // A different dish is an explicit suggestion, never a substitution.
    // Preserve diet, allergies, portion budget, ETA, spice and restaurant scope.
    const alternativeQuery = [request.restaurant ? "from " + request.restaurant : "", request.spicy ? "spicy" : request.mild ? "mild" : "", maxMinutes === null ? "" : "within " + maxMinutes + " minutes"].filter(Boolean).join(", ");
    const alternative = await run("search_dishes", {
      query: alternativeQuery, restaurant_id: cart.restaurant_id ?? undefined,
      max_price_inr: cap, safe_only: true, limit: 10,
    });
    const alternatives = alternative.error ? [] : distinctDishOptions((alternative.result as { dishes: Candidate[] }).dishes
      .filter(d => d.restaurant_is_open && (maxMinutes === null || Math.max(cart.eta_minutes ?? 0, d.eta_minutes) <= maxMinutes)));
    const choices = alternatives.length ? "\nOther matching options (not added):\n" + alternatives.map(d => `${d.name} at ${d.restaurant_name} · ₹${d.price} each · ~${d.eta_minutes} min`).join("\n") : "";
    return reply(
      (semantic?.query ? `I looked for ${semantic.query}, but couldn't find a match in ${profile.city}${portions} within your restrictions.` : `I can't find a matching item in ${profile.city}${portions} with your restrictions.`) +
        price + note + " Nothing added." + choices + "\nWhich other dish or cuisine should I search for?" + (alternatives.length ? " You can also name one of the options above." : " You could change the quantity or budget while keeping your diet and allergens unchanged."),
    );
  }
  const suggestions = distinctDishOptions(available)
    .map((d) => `${d.name} at ${d.restaurant_name} · ₹${d.price} · ~${d.eta_minutes} min`)
    .join("\n");
  if (inquiry) return reply((semantic ? (semantic.query ? `I looked for ${semantic.query} based on what you told me. Here are available matches:\n` : "Here are available options for your preferences:\n") : "")
    + suggestions + (semantic ? "\nWhich dish would you like? Your cart is unchanged." : "\nYour cart is unchanged."));
  // All candidates are already server-filtered. The model can propose one
  // candidate or decline. Neither arbitrary IDs nor a model's consent are trusted.
  const choice = await choose(profile, text, available, request.qty);
  model = { provider: choice.provider, model: choice.model,
    usage: { input_tokens: model.usage.input_tokens + choice.usage.input_tokens, output_tokens: model.usage.output_tokens + choice.usage.output_tokens },
    attempts: [...(model.attempts ?? []), ...(choice.attempts ?? [])] };
  const selected = available.find((d) => d.id === choice.id);
  if (!selected) return reply("Nothing added. Here are matching options.\n" + suggestions);
  const latest = await service.viewCart(profile);
  if (JSON.stringify(cart) !== JSON.stringify(latest))
    return reply("Cart changed. Please review it before continuing.");
  const added = await run("add_to_cart", { dish_id: selected.id, qty: request.qty });
  if (added.error) return reply(added.error.message);
  const updated = await service.viewCart(profile);
  if (
    (maxTotal !== null && updated.total_inr > maxTotal) ||
    (maxMinutes !== null && (updated.eta_minutes ?? Infinity) > maxMinutes)
  ) {
    return reply("The cart changed. Review it before continuing.");
  }
  return preview();
}
