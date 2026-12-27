"use client";
// Genie web app, mobile-first: home search -> restaurant menu -> cart, with the
// Genie chat docked on every screen. Profile onboarding, cart/preview/order
// state and the confirmation gate are unchanged: every figure comes from a
// server event, never from model text, and the same server-side guardrails
// decide what can be added or placed.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  GREETING_TEXT,
  SESSION_EXPIRED_MSG,
  appendAssistantDelta,
  applyToolResultState,
  isUnauthorizedStatus,
  modelStatus,
  nextStateAfterClearCart,
  type CheckoutState,
  type UiEntry,
} from "@/lib/ui-state";
import {
  cartCount,
  filterDishes,
  filterRestaurants,
  listingSummary,
  type DishCardData,
  type RestaurantCardData,
} from "@/lib/explore";
import { OrderHistory } from "@/components/OrderHistory";
import { ChatDock } from "@/components/ChatDock";
import { DishCard } from "@/components/DishCard";
import { CartPairings, type PairingSelection } from "@/components/CartPairings";
import type { MealPairing } from "@/lib/pairings";
import { RestaurantCard } from "@/components/RestaurantCard";
import { FoodArt } from "@/components/FoodArt";
import { restaurantImage } from "@/lib/food-images";
import { catalogCards } from "@/lib/chat-cards";
import { CITY_COORDS, decodeGroupItems, encodeGroupItems, suggestionChips, type GroupItem } from "@/lib/bonus";

interface CartView {
  restaurant_id: string | null;
  restaurant_name: string | null;
  items: { dish_id: string; name: string; qty: number; line_total_inr: number }[];
  total_inr: number;
  eta_minutes: number | null;
}
interface Preview {
  confirmation_id: string;
  awaiting_reconfirmation?: boolean;
  eta_basis?: string;
  total_inr: number;
  eta_minutes: number;
  requires_reconfirmation: boolean;
  over_budget: boolean;
  items: { name: string; qty: number; line_total_inr: number }[];
}
interface MenuView {
  restaurant: RestaurantCardData & { open_hours?: string };
  dishes: DishCardData[];
}
type Entry = UiEntry;
type View = "home" | "menu" | "cart" | "orders";
type Load = "idle" | "loading" | "ready" | "error";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const CATEGORIES = [
  { name: "Biryani", image: "/food/biryani.jpg" },
  { name: "South Indian", image: "/food/dosa.jpg" },
  { name: "Desserts", image: "/food/sweets.jpg" },
  { name: "Street food", image: "/food/chaat.jpg" },
  { name: "Healthy", image: "/food/salad.jpg" },
];
const EMPTY_CART: CartView = {
  restaurant_id: null,
  restaurant_name: null,
  items: [],
  total_inr: 0,
  eta_minutes: null,
};
const EMPTY_CHECKOUT: CheckoutState<Preview> = { preview: null, placed: null };
const GREETING_ENTRY: Entry = { kind: "msg", role: "assistant", text: GREETING_TEXT };

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  const [profileLabel, setProfileLabel] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [pairingMessages, setPairingMessages] = useState<string[]>([]);
  const [input, setInput] = useState("");
  const [modelNote, setModelNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<CartView>(EMPTY_CART);
  const [checkout, setCheckout] = useState<CheckoutState<Preview>>(EMPTY_CHECKOUT);
  const { preview, placed, placedRef } = checkout;
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<View>("home");
  const [query, setQuery] = useState("");
  const [restaurants, setRestaurants] = useState<RestaurantCardData[]>([]);
  const [listState, setListState] = useState<Load>("idle");
  const [openId, setOpenId] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuView | null>(null);
  const [menuState, setMenuState] = useState<Load>("idle");
  const [menuQuery, setMenuQuery] = useState("");
  const [dockOpen, setDockOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [chips, setChips] = useState<string[]>(() => suggestionChips(new Date()));
  const [groupItems, setGroupItems] = useState<GroupItem[]>([]);

  useEffect(() => {
    const saved = localStorage.getItem("twiggy-token");
    if (saved) {
      setToken(saved);
      setProfileLabel(localStorage.getItem("twiggy-profile") ?? "");
      setEntries([GREETING_ENTRY]);
      void refreshCart(saved);
    }
    // Desktop keeps the chat dock open by default; phones start with the FAB.
    setDockOpen(window.matchMedia("(min-width: 1024px)").matches);
  }, []);

  useEffect(() => {
    // Reserve the desktop gutter only while the dock is on screen.
    document.body.classList.toggle("dock-open", dockOpen);
    return () => document.body.classList.remove("dock-open");
  }, [dockOpen]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Browse searches the catalogue, not the slice already on screen: the server
  // matches name and cuisine across every restaurant, so a place ranked below
  // the first page is still findable by name.
  const loadRestaurants = useCallback(async (t: string, q = "") => {
    setListState("loading");
    const search = q.trim();
    try {
      const r = await fetch(
        `/api/restaurants?limit=50${search ? `&query=${encodeURIComponent(search)}` : ""}`,
        { headers: { Authorization: `Bearer ${t}` } },
      );
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); setBusy(false); return; }
      if (!r.ok) { setListState("error"); return; }
      const j = await r.json();
      setRestaurants(Array.isArray(j?.restaurants) ? j.restaurants : []);
      setListState("ready");
    } catch {
      setListState("error");
    }
  }, []);

  useEffect(() => {
    if (!token) return;
    const search = query.trim();
    if (!search) { void loadRestaurants(token); return; }
    // One request per pause, not per keystroke.
    const id = window.setTimeout(() => void loadRestaurants(token, search), 250);
    return () => window.clearTimeout(id);
  }, [token, query, loadRestaurants]);

  async function refreshCart(t: string) {
    try {
      const r = await fetch("/api/cart", { headers: { Authorization: `Bearer ${t}` } });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); setBusy(false); return; }
      if (r.ok) setCart((await r.json()).cart);
    } catch {
      setError("Could not refresh cart. Try again.");
    }
  }

  async function startProfile(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(null);
    const fd = new FormData(e.currentTarget);
    const allergens = ALLERGENS.filter((a) => fd.get(`allergen-${a}`));
    const budget = Number(fd.get("budget")) || undefined;
    const lat = fd.get("lat"), lng = fd.get("lng");
    if (Boolean(lat) !== Boolean(lng)) {
      setError("Provide both coordinates or leave both blank.");
      setBusy(false);
      return;
    }
    try {
      const r = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          city: fd.get("city"),
          diet: fd.get("diet"),
          allergens,
          budget,
          ...(lat && lng ? { lat: Number(lat), lng: Number(lng) } : {}),
        }),
      });
      if (!r.ok) {
        setError((await r.json().catch(() => null))?.error?.message ?? "Could not create your profile.");
        return;
      }
      const j = await r.json();
      const label = `${j.profile.city} · ${j.profile.diet} · ${lat ? "custom location" : "city-centre ETA"}` +
        (allergens.length ? ` · no ${allergens.join(", ")}` : "") +
        (budget ? ` · budget ₹${budget}` : "");
      localStorage.setItem("twiggy-token", j.token);
      localStorage.setItem("twiggy-profile", label);
      setToken(j.token);
      setProfileLabel(label);
      setCheckout(EMPTY_CHECKOUT);
      setEntries([GREETING_ENTRY]);
      setView("home");
    } catch {
      setError("Could not create your profile. Try again.");
    } finally { setBusy(false); }
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || !token || busy) return;
    setBusy(true); setError(null); setInput(""); setModelNote(null);
    setCheckout(EMPTY_CHECKOUT);
    const history = [
      ...entries.filter((x): x is Extract<Entry, { kind: "msg" }> => x.kind === "msg")
        .map((x) => ({ role: x.role, content: x.text })),
      { role: "user" as const, content: clean },
    ];
    setEntries((prev) => [...prev, { kind: "msg", role: "user", text: clean }]);
    setPairingMessages(prev => [...prev, clean.slice(0, 2000)].slice(-40));
    let streamingAssistant = false;
    const appendAssistant = (delta: string) => {
      const append = streamingAssistant;
      streamingAssistant = true;
      setEntries((prev) => appendAssistantDelta(prev, delta, append));
    };
    // "Failed to fetch" = connection dropped before/without a reply. Retry
    // once, only for read-only commands and only if nothing arrived yet.
    const idempotent = /^(?:preview(?: (?:my |the )?(?:cart|order))?|(?:show |view )?(?:my )?cart|checkout|check out)[.! ]*$/i.test(clean);
    for (let attempt = 0; attempt < 2; attempt++) {
    let received = false;
    try {
      const r = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
        body: JSON.stringify({ messages: history, confirmation_id: preview?.confirmation_id, format: "stream" }),
        // Never leave "Genie is working…" spinning forever on a stalled stream.
        signal: AbortSignal.timeout(45000),
      });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); setBusy(false); return; }
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => null);
        throw new Error(j?.error?.message ?? `Chat failed (${r.status})`);
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let completed = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          if (!chunk.startsWith("data: ")) continue;
          const event = JSON.parse(chunk.slice(6));
          if (event.type !== "working") received = true;
          if (event.type === "text-delta") appendAssistant(event.text);
          else if (event.type === "tool-result") {
            setEntries((prev) => [...prev, { kind: "trace", name: event.name, summary: event.summary, error: Boolean(event.error), cards: catalogCards(event.name, event.result, Boolean(event.error)) }]);
            streamingAssistant = false;
            setCheckout((prev) => applyToolResultState(prev, event));
          } else if (event.type === "cart" && event.cart) {
            setCart(event.cart);
            if (!event.cart.items.length && cart.items.length) setPairingMessages([]);
          }
          else if (event.type === "done") { completed = true; setModelNote(modelStatus(event)); if (event.retain_preview && preview) setCheckout({ preview, placed: null }); }
          else if (event.type === "error") { completed = true; setError(event.error.message); }
        }
      }
      if (!completed) throw new Error("Connection ended before the final response. Check Orders and your cart before retrying.");
      await refreshCart(token);
      break;
    } catch (err) {
      const network = err instanceof TypeError || (err instanceof Error && /failed to fetch|load failed|network/i.test(err.message));
      if (attempt === 0 && idempotent && network && !received) continue;
      setError(
        err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")
          ? "Genie timed out. Order status is not confirmed — check Orders and your cart before trying again."
          : network
            ? "Connection dropped. Check Orders and your cart before retrying."
            : err instanceof Error ? err.message : "Something went wrong.",
      );
      void refreshCart(token);
      break;
    }
    }
    setBusy(false);
  }

  async function openRestaurant(id: string) {
    if (!token) return;
    setOpenId(id);
    setView("menu");
    setMenu(null);
    setMenuQuery("");
    setMenuState("loading");
    try {
      const r = await fetch(`/api/restaurants/${id}/menu?limit=40`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); setBusy(false); return; }
      if (!r.ok) { setMenuState("error"); return; }
      setMenu((await r.json()) as MenuView);
      setMenuState("ready");
    } catch {
      setMenuState("error");
    }
  }

  async function addDish(dish: DishCardData) {
    if (!token || busy) return;
    const replace = cart.items.length > 0 && cart.restaurant_id !== dish.restaurant_id;
    if (replace && !window.confirm("Your cart contains items from another restaurant. Replace it with this dish?")) return;
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/cart/items", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ dish_id: dish.id, qty: 1, ...(replace ? { replace_cart: true } : {}) }),
      });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); setBusy(false); return; }
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        setError(j?.error?.message ?? "Could not add that dish.");
        return;
      }
      if (j?.cart) setCart(j.cart);
      setCheckout(EMPTY_CHECKOUT);
      if (replace) setPairingMessages([]);
      setToast(`${dish.name} added to cart`);
    } catch {
      setError("Could not add that dish.");
    } finally { setBusy(false); }
  }

  async function addPairing(selection: PairingSelection, dish: MealPairing): Promise<string | null> {
    if (!token || busy) return "Wait for the current action to finish.";
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/cart/recommendations", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: pairingMessages, selection }),
      });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); return SESSION_EXPIRED_MSG; }
      const j = await r.json();
      if (!r.ok) { await refreshCart(token); return j?.error?.message ?? "Could not add that recommendation."; }
      setCart(j.cart);
      setCheckout(EMPTY_CHECKOUT);
      setToast(`${dish.name} added to cart`);
      return null;
    } catch {
      await refreshCart(token);
      return "Could not confirm the addition. Review your cart.";
    } finally { setBusy(false); }
  }

  async function clearCart() {
    if (!token || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/cart", { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); setBusy(false); return; }
      if (!r.ok) {
        setCheckout((prev) => nextStateAfterClearCart(prev, false));
        setError("Could not clear cart. Try again.");
        return;
      }
      setCheckout((prev) => nextStateAfterClearCart(prev, true));
      setPairingMessages([]);
      await refreshCart(token);
    } catch {
      setError("Could not clear cart. Try again.");
    } finally { setBusy(false); }
  }

  // Group ordering (bonus): ?group=D2101x2 link carries dish ids only.
  // A friend opens it, adds those items to THEIR cart (their profile,
  // their guardrails), adds their own, and re-shares the updated link.
  useEffect(() => {
    setGroupItems(decodeGroupItems(new URLSearchParams(location.search).get("group")));
  }, []);
  // Suggestions (bonus): IST time/day chips; weather from Open-Meteo
  // (free, no key) refines them, silently falling back to time-only.
  useEffect(() => {
    const city = profileLabel.split(" ")[0];
    const coords = CITY_COORDS[city];
    if (!coords) return;
    fetch(`https://api.open-meteo.com/v1/forecast?latitude=${coords[0]}&longitude=${coords[1]}&current=weather_code`)
      .then((r) => r.json())
      .then((j) => setChips(suggestionChips(new Date(), j?.current?.weather_code ?? null)))
      .catch(() => { /* time/day chips already set */ });
  }, [profileLabel]);

  async function addGroupItems() {
    if (!token || busy || !groupItems.length) return;
    setBusy(true); setError(null);
    try {
      for (const item of groupItems) {
        const r = await fetch("/api/cart/items", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify({ dish_id: item.dish_id, qty: item.qty }),
        });
        const j = await r.json().catch(() => null);
        if (!r.ok) { setError(j?.error?.message ?? "A shared item could not be added."); return; }
        if (j?.cart) setCart(j.cart);
      }
      setGroupItems([]); setToast("Shared items added to your cart");
    } catch { setError("Could not add shared items."); }
    finally { setBusy(false); }
  }

  async function shareGroupLink() {
    const payload = encodeGroupItems(cart.items);
    if (!payload) { setToast("Add items first, then share the group link"); return; }
    const url = `${location.origin}${location.pathname}?group=${payload}`;
    try {
      if (navigator.share) await navigator.share({ title: "Twiggy Genie group order", url });
      else { await navigator.clipboard.writeText(url); setToast("Group link copied — send it to friends"); }
    } catch { /* user cancelled share sheet */ }
  }

  function resetProfile(message?: string) {
    localStorage.removeItem("twiggy-token");
    localStorage.removeItem("twiggy-profile");
    setToken(null); setEntries([]); setPairingMessages([]); setCart(EMPTY_CART); setCheckout(EMPTY_CHECKOUT);
    setRestaurants([]); setListState("idle"); setMenu(null); setMenuState("idle");
    setOpenId(null); setView("home"); setQuery(""); setDockOpen(false);
    setError(message ?? null);
  }

  function askGenieToCheckout() {
    // On mobile the chat drawer covers the cart preview and approval buttons.
    // Keep them visible when checkout starts from the cart.
    setDockOpen(window.matchMedia("(min-width: 1024px)").matches);
    void send("checkout");
  }

  if (!token) {
    return (
      <main className="setup-shell">
        <div className="hero-banner-wrap">
          <img
            src="/banner.svg"
            alt="Twiggy Genie — Order food from any AI assistant, over MCP"
            className="hero-banner"
            width={960}
            height={220}
          />
        </div>
        <section className="card setup">
          <h1>Twiggy Genie</h1>
          <p className="setup-lead">Your cravings, your way. Find food that fits your diet and budget, and order with confidence.</p>
          <a className="mcp-setup-link" href="/connect"><span>⟷</span> Connect MCP to an AI assistant <span aria-hidden="true">↗</span></a>
          <details className="setup-tech"><summary>About this AI Open demo · for evaluators</summary><ul className="setup-lead" aria-label="What AccioJob asked for">
            <li><strong>MCP</strong> — 9 tools at <code>/mcp</code>: search_restaurants, search_dishes, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order.</li>
            <li><strong>Agent</strong> — Genie chat using the same tools, preview first, order only after your yes.</li>
            <li><strong>Commerce</strong> — 125 restaurants, 3,084 dishes, server-priced cart and order.</li>
            <li><strong>Guardrails</strong> — allergen, diet, budget and confirmation checks in server code.</li>
          </ul>
          <p><a className="nav-link" href="/guardrails">View guardrails</a></p>
          <p><a className="nav-link" href="/evaluation">For judges · 35/40 results and five catalog limitations</a></p></details>
          <h2>Your food profile</h2>
          <p className="setup-lead">Diet and allergens are enforced in server code on every order — the AI cannot override them.</p>
          <form onSubmit={startProfile}>
            <div className="field-grid">
              <div className="field">
                <label htmlFor="city">City</label>
                <select id="city" name="city" defaultValue="Bengaluru">
                  {CITIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="diet">Diet</label>
                <select id="diet" name="diet" defaultValue="veg">
                  <option value="veg">Vegetarian (no egg)</option>
                  <option value="jain">Jain</option>
                  <option value="nonveg">Non-vegetarian</option>
                </select>
              </div>
            </div>
            <div className="field">
              <span className="field-label">Allergens (never added)</span>
              <div className="allergens">
                {ALLERGENS.map((a) => (
                  <label key={a}><input type="checkbox" name={`allergen-${a}`} /> {a.replace("_", " ")}</label>
                ))}
              </div>
            </div>
            <div className="field">
              <label htmlFor="budget">Budget ₹ (optional)</label>
              <input id="budget" name="budget" type="number" min={1} defaultValue={400} />
            </div>
            <details>
              <summary>Delivery coordinates (optional)</summary>
              <p className="muted">Use a test point in your city. Without coordinates, ETA uses the city centre.</p>
              <div className="field-grid">
                <div className="field"><label htmlFor="lat">Latitude</label><input id="lat" name="lat" type="number" min="-90" max="90" step="any" /></div>
                <div className="field"><label htmlFor="lng">Longitude</label><input id="lng" name="lng" type="number" min="-180" max="180" step="any" /></div>
              </div>
            </details>
            <p className="muted">Demo orders only. ETA uses your coordinates or the city centre.</p>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn full" type="submit" disabled={busy}>{busy ? "Starting…" : "Start ordering"}</button>
          </form>
        </section>
      </main>
    );
  }

  const items = cartCount(cart.items);
  const visibleRestaurants = filterRestaurants(restaurants, query);
  const visibleDishes = menu ? filterDishes(menu.dishes, menuQuery) : [];
  const city = (profileLabel.split(" · ")[0] || "your city").trim();
  const pairings = cart.items.length > 0 && !preview &&
    (view === "home" || view === "cart" || (view === "menu" && cart.restaurant_id === openId)) ? (
      <CartPairings key={JSON.stringify([cart.restaurant_id, cart.items, cart.total_inr])}
        token={token} messages={pairingMessages} busy={busy} onAdd={addPairing} />
    ) : null;

  return (
    <>
      <div className="topbar-wrap">
        <header className="topbar">
          {view === "menu" ? (
            <div className="brand">
              <button
                className="icon-btn"
                onClick={() => { setView("home"); setMenuQuery(""); }}
                aria-label="Back to restaurants"
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                  <path d="M14 5l-7 7 7 7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <div>
                <h1>{menu?.restaurant.name ?? "Menu"}</h1>
                <p>{menu ? `${menu.restaurant.cuisine} · ~${menu.restaurant.eta_minutes} min` : "Loading menu…"}</p>
              </div>
            </div>
          ) : (
            <div className="brand">
              <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
                <defs>
                  <linearGradient id="genie-mark-bg" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#f97316" />
                    <stop offset="100%" stopColor="#d9480f" />
                  </linearGradient>
                </defs>
                <rect width="64" height="64" rx="16" fill="url(#genie-mark-bg)" />
                <path d="M32 17v5" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" />
                <circle cx="32" cy="15" r="2.6" fill="#fff" />
                <path d="M15 40a17 17 0 0 1 34 0" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
                <line x1="11" y1="43" x2="53" y2="43" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
                <path d="M21 50h22" stroke="#fed7aa" strokeWidth="2.5" strokeLinecap="round" />
                <path d="M48 15l1.4 3.4 3.4 1.4-3.4 1.4-1.4 3.4-1.4-3.4-3.4-1.4 3.4-1.4z" fill="#fff" />
              </svg>
              <div>
                <div className="brand-title-row">
                  <h1>Twiggy Genie</h1>
                  <span className="guard-pill"><span className="guard-dot" aria-hidden="true" />Guardrails on</span>
                </div>
                <p><span className="sub-long">Order food by chat — protected by server-side rules. </span><a href="/guardrails">View guardrails</a></p>
              </div>
            </div>
          )}
          <div className="profile-bar">
            <a className="mcp-nav-link" href="/connect" title="Connect an AI assistant via MCP">Connect MCP</a>
            <button className={`cart-btn${view === "orders" ? " on" : ""}`} onClick={() => setView(view === "orders" ? "home" : "orders")}>Orders</button>
            <button
              className={`cart-btn${view === "cart" ? " on" : ""}`}
              onClick={() => setView(view === "cart" ? "home" : "cart")}
              aria-label={`Cart, ${items} ${items === 1 ? "item" : "items"}`}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                <path d="M6 8h12l-1.2 10.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8z" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round" />
                <path d="M9 8V6.5a3 3 0 0 1 6 0V8" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
              <span className="cart-btn-label">Cart</span>
              {items > 0 && <span className="cart-badge">{items}</span>}
            </button>
          </div>
        </header>
      </div>

      <main className="store-shell">
        {view === "orders" && <OrderHistory token={token} onUsual={() => { setDockOpen(true); void send("my usual"); }} />}
        {view === "home" && (
          <>
            <section className="store-hero">
              <div className="craving-banner">
                <div className="craving-copy">
                  <span className="craving-eyebrow">✦ YOUR FOOD, YOUR RULES</span>
                  <h2>Good food.<br />Made effortless.</h2>
                  <p>Discover dishes that work for your taste, diet and budget.</p>
                  <div className="craving-actions">
                    <button className="craving-primary" onClick={() => setDockOpen(true)}>✦ Chat with Genie</button>
                    <a className="craving-alt" href="/browse">Explore dishes ↗</a>
                  </div>
                </div>
                <div className="craving-image"><img src="/food/thali.jpg" alt="Indian meal platter, illustrative food photography" /></div>
              </div>
              <div className="search-row">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                  <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.9" />
                  <path d="M16 16l4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
                </svg>
                <input
                  className="search-input"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search restaurants, cuisines…"
                  aria-label="Search restaurants"
                />
                {query && (
                  <button className="search-clear" onClick={() => setQuery("")} aria-label="Clear search">✕</button>
                )}
              </div>
              <div className="food-categories" aria-label="Browse cuisines">
                {CATEGORIES.map((c) => (
                  <button
                    key={c.name}
                    className={`food-category${query === c.name ? " selected" : ""}`}
                    aria-pressed={query === c.name}
                    onClick={() => setQuery(query === c.name ? "" : c.name)}
                  >
                    <img src={c.image} alt="" width={56} height={56} />
                    <span>{c.name}</span>
                  </button>
                ))}
              </div>
              <div className="hero-foot">
                {profileLabel && <span className="profile-pill">{profileLabel}</span>}
                <button className="chip chip-xs" disabled={busy} onClick={() => resetProfile()}>
                  Change profile
                </button>
                <a className="hero-link mcp-hero-link" href="/connect">Connect MCP ↗</a>
                <a className="hero-link" href="/guardrails">How guardrails work</a>
                <a className="hero-link" href="/evaluation">Evaluation results</a>
              </div>
            </section>

            {pairings}
            <div className="section-head">
              <h3>{query ? `Results for “${query}”` : "Near you"}</h3>
              <span className="muted">
                {listState === "ready" ? listingSummary(visibleRestaurants, city) : city}
              </span>
            </div>

            {listState === "loading" && (
              <div className="rg-grid" aria-hidden="true">
                {[0, 1, 2, 3].map((i) => <div key={i} className="rcard skeleton" />)}
              </div>
            )}

            {listState === "error" && (
              <div className="card empty-card">
                <p>Could not load restaurants.</p>
                <button className="btn" onClick={() => token && void loadRestaurants(token)}>Try again</button>
              </div>
            )}

            {listState === "ready" && visibleRestaurants.length === 0 && (
              <div className="card empty-card">
                <p>No restaurant matches “{query}”.</p>
                <button className="chip" onClick={() => setQuery("")}>Clear search</button>
              </div>
            )}

            <div className="rg-grid">
              {visibleRestaurants.map((r) => (
                <RestaurantCard key={r.id} restaurant={r} onOpen={() => void openRestaurant(r.id)} />
              ))}
            </div>
          </>
        )}

        {view === "menu" && (
          <>
            <section className="menu-hero">
              <FoodArt
                id={openId ?? "menu"}
                variant="hero"
                photo={menu?.restaurant.image_url ?? restaurantImage(menu?.restaurant.name ?? "", menu?.restaurant.cuisine ?? "")}
                label={menu?.restaurant.name ?? "Menu artwork"}
              />
              <div className="menu-hero-body">
                <h2>{menu?.restaurant.name ?? "Loading…"}</h2>
                {menu && (
                  <>
                    <p className="menu-hero-meta">
                      {menu.restaurant.cuisine} · ★ {menu.restaurant.rating.toFixed(1)} · ~{menu.restaurant.eta_minutes} min
                      {menu.restaurant.open_hours ? ` · ${menu.restaurant.open_hours}` : ""}
                    </p>
                    <p className="menu-hero-desc">{menu.restaurant.description}</p>
                    <div className="menu-hero-tags">
                      <span className="tag-safe">{menu.restaurant.safe_dish_count} dishes safe for your profile</span>
                      {menu.restaurant.is_open === false && (
                        <span className="tag-closed">Closed now{menu.restaurant.opens_at ? ` · opens ${menu.restaurant.opens_at}` : ""}</span>
                      )}
                    </div>
                  </>
                )}
              </div>
            </section>

            {pairings}
            <div className="search-row menu-search">
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
                <circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.9" />
                <path d="M16 16l4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              </svg>
              <input
                className="search-input"
                type="search"
                value={menuQuery}
                onChange={(e) => setMenuQuery(e.target.value)}
                placeholder="Search this menu…"
                aria-label="Search this menu"
              />
            </div>

            {menuState === "loading" && <div className="card empty-card"><p>Loading menu…</p></div>}
            {menuState === "error" && <div className="card empty-card"><p>Could not load this menu.</p></div>}
            {menuState === "ready" && visibleDishes.length === 0 && (
              <div className="card empty-card"><p>No dish matches “{menuQuery}”.</p></div>
            )}

            <div className="dish-grid">
              {visibleDishes.map((d) => (
                <DishCard key={d.id} dish={d} busy={busy} onAdd={(dish) => void addDish(dish)} />
              ))}
            </div>
          </>
        )}

        {view === "cart" && (
          <section className="cart-screen">
            <div className="card cart" aria-label="Live cart">
              <div className="cart-head">
                <h2>Your cart</h2>
                <span className="count-pill">{items} {items === 1 ? "item" : "items"}</span>
              </div>
              {cart.items.length === 0 ? (
                <div className="cart-empty-wrap">
                  <p className="cart-empty">Your cart is empty. Browse a menu or ask Genie for a safe dish to get started.</p>
                  <button className="btn ghost" onClick={() => setView("home")}>Browse restaurants</button>
                </div>
              ) : (
                <>
                  <div className="restaurant-row">
                    <p className="restaurant-name">{cart.restaurant_name ?? "Selected restaurant"}</p>
                    <span className="eta-badge">~{cart.eta_minutes ?? "—"} min</span>
                  </div>
                  {cart.items.map((i) => (
                    <div className="cartline" key={i.dish_id}>
                      <span>{i.name} <span className="cartline-qty">× {i.qty}</span></span>
                      <span className="cartline-price">₹{i.line_total_inr}</span>
                    </div>
                  ))}
                  <div className="bill-row"><span>Delivery fee</span><span className="free-tag">FREE</span></div>
                  <div className="total"><span>To pay</span><span>₹{cart.total_inr}</span></div>
                  <div className="row">
                    <button className="btn" disabled={busy} onClick={askGenieToCheckout}>
                      Review &amp; place order
                    </button>
                    <button className="btn ghost" disabled={busy} onClick={() => void clearCart()}>Clear cart</button>
                  </div>
                </>
              )}
              {preview && (
                <div className="preview">
                  <span className="preview-title">Preview — confirm?</span>
                  {preview.items.map((i, idx) => (
                    <div className="cartline" key={idx}>
                      <span>{i.name} <span className="cartline-qty">× {i.qty}</span></span>
                      <span className="cartline-price">₹{i.line_total_inr}</span>
                    </div>
                  ))}
                  <div className="total"><span>Total</span><span>₹{preview.total_inr}</span></div>
                  <p className="muted">
                    ETA ~{preview.eta_minutes} min to {preview.eta_basis === "coordinates" ? "your location" : "the city centre"}. Nothing is ordered yet.
                  </p>
                  {(preview.requires_reconfirmation || preview.over_budget) && (
                    <p className="alert" role="alert">
                      {preview.requires_reconfirmation ? "Above ₹2,000. " : ""}
                      {preview.over_budget ? "Above your budget. " : ""}
                      {preview.awaiting_reconfirmation ? "Confirm again to place it." : "Two confirmations needed."}
                    </p>
                  )}
                  <div className="row">
                    {preview.awaiting_reconfirmation ? (
                      <button className="btn" disabled={busy} onClick={() => void send("yes, confirm again")}>Yes, confirm again</button>
                    ) : (
                      <button className="btn" disabled={busy} onClick={() => void send("yes")}>
                        {preview.requires_reconfirmation || preview.over_budget ? "Continue to confirmation" : "Yes, place order"}
                      </button>
                    )}
                    <button className="btn ghost" disabled={busy} onClick={() => void send("Not yet")}>Not yet</button>
                  </div>
                </div>
              )}
              {placed && (
                <div className="placed" role="status">
                  ✅ {placed}
                  <button className="btn sm ghost" onClick={() => setView("orders")}>Track order</button>
                  {placedRef && (
                    <details className="order-ref">
                      <summary>Order reference</summary>
                      <code>{placedRef}</code>
                    </details>
                  )}
                </div>
              )}
            </div>
            {pairings}
          </section>
        )}
      </main>

      {groupItems.length > 0 && token && (
        <div className="toast group-banner" role="status">
          Friend shared {groupItems.reduce((n, i) => n + i.qty, 0)} item(s).
          <button className="btn sm" disabled={busy} onClick={() => void addGroupItems()}>Add to my cart</button>
          <button className="btn sm ghost" onClick={() => setGroupItems([])}>Dismiss</button>
        </div>
      )}
      {token && cart.items.length > 0 && (
        <button className="btn sm group-share" onClick={() => void shareGroupLink()}>
          Share group link
        </button>
      )}

      <ChatDock
        token={token}
        entries={entries}
        prompts={chips}
        busy={busy}
        working={busy && !preview && !placed}
        input={input}
        error={error}
        open={dockOpen}
        cartCount={items}
        cartTotal={cart.total_inr}
        confirmationPending={Boolean(preview)}
        modelNote={modelNote}
        onViewCart={() => { setView("cart"); if (!window.matchMedia("(min-width: 1024px)").matches) setDockOpen(false); }}
        onOpenMenu={(id) => { if (!window.matchMedia("(min-width: 1024px)").matches) setDockOpen(false); void openRestaurant(id); }}
        onToggle={() => setDockOpen((v) => !v)}
        onInput={setInput}
        onSend={(text) => void send(text)}
      />

      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}
