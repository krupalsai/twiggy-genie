"use client";
// Mobile-first food commerce + Genie chat, original design (no copied
// Zomato/Swiggy assets or layout trademarks). Photos: free-licensed
// Wikimedia Commons per category, see docs/FOOD-PHOTOS.md.
// All prices/cart/order state come from server APIs; guardrails stay server-side.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FOOD_PHOTOS, foodCategory, foodPhotoFor } from "@/lib/food-photos";
import { sanitizeModelText } from "@/lib/sanitize";
import { CartPairings, type PairingSelection } from "@/components/CartPairings";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { modelStatus } from "@/lib/ui-state";
import { GenieMark, VoiceIcon, SendIcon } from "@/components/ChatDock";

interface Restaurant { id: string; name: string; cuisine: string; rating: number; eta_minutes: number; safe_dish_count: number; min_safe_price_inr: number | null; is_open: boolean; opens_at?: string | null; open_hours?: string }
interface Dish { id: string; name: string; price: number; rating: number; veg_type: string; spice_level: number; prep_minutes: number; safe_for_you: boolean; blocked_reason: string | null }
interface CartItem { dish_id: string; name: string; qty: number; line_total_inr: number }
interface Cart { restaurant_name: string | null; items: CartItem[]; total_inr: number; eta_minutes: number | null }
interface Preview { awaiting_reconfirmation?: boolean; eta_basis?: string; confirmation_id: string; total_inr: number; eta_minutes: number; requires_reconfirmation: boolean; over_budget: boolean }
interface ChatMsg { role: "user" | "assistant"; text: string }

const CSS = `
.bx{max-width:1180px;margin:0 auto;padding:0 14px 120px;color:#18181b}
.bx-head{position:sticky;top:0;z-index:30;background:rgba(255,255,255,.95);backdrop-filter:blur(10px);padding:12px 0 10px;border-bottom:1px solid #e4e4e7}
.bx-top-links{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}
.bx-title{display:flex;justify-content:space-between;align-items:center;gap:10px}
.bx-title h1{font-size:20px;margin:0;letter-spacing:-.02em}
.bx-search{width:100%;margin-top:10px;min-height:46px;border:1px solid #d4d4d8;border-radius:14px;padding:10px 14px;font-size:16px;background:#fff}
.bx-rail{display:flex;gap:12px;overflow-x:auto;padding:14px 2px 6px;scrollbar-width:none}
.bx-rail::-webkit-scrollbar{display:none}
.bx-cat{flex:none;width:76px;border:0;background:none;padding:0;text-align:center;cursor:pointer}
.bx-cat img{width:72px;height:72px;object-fit:cover;border-radius:50%;border:2px solid #fed7aa;display:block;margin:0 auto}
.bx-cat span{display:block;font-size:11.5px;font-weight:700;margin-top:5px;line-height:1.2}
.bx-cat.on img{border-color:#ea580c;box-shadow:0 4px 14px -4px rgba(234,88,12,.55)}
.bx-allcircle{width:72px;height:72px;border-radius:50%;border:2px solid #fed7aa;background:#fff7ed;color:#c2410c;display:grid;place-items:center;margin:0 auto;font-weight:900;font-size:15px}
.bx-cat.on .bx-allcircle{border-color:#ea580c;background:#ea580c;color:#fff;box-shadow:0 4px 14px -4px rgba(234,88,12,.55)}
.bx-sechead{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:16px}
.bx-sechead h2{margin:0;font-size:17px;letter-spacing:-.01em}
.bx-sechead span{color:#71717a;font-size:12.5px;font-weight:700}
.bx-clear{border:0;background:#fff7ed;color:#c2410c;border-radius:999px;padding:7px 12px;font-weight:900;cursor:pointer}
.bx-rests{display:flex;gap:10px;overflow-x:auto;padding:10px 2px 4px;scrollbar-width:none}
.bx-rests::-webkit-scrollbar{display:none}
.bx-restcard{flex:none;width:148px;text-align:left;border:1.5px solid #e4e4e7;background:#fff;border-radius:16px;overflow:hidden;padding:0;cursor:pointer}
.bx-restcard.on{border-color:#ea580c;box-shadow:0 6px 18px -8px rgba(234,88,12,.6)}
.bx-restcard img{width:100%;height:76px;object-fit:cover;display:block}
.bx-restcard b{display:block;font-size:13px;line-height:1.25;padding:8px 10px 0}
.bx-restcard span{display:block;color:#52525b;font-size:11.5px;padding:2px 10px 9px}
.bx-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}
@media(min-width:720px){.bx-grid{grid-template-columns:1fr 1fr 1fr;gap:14px}}
.bx-item{background:#fff;border:1px solid #e4e4e7;border-radius:16px;overflow:hidden;box-shadow:0 8px 24px -16px rgba(24,24,27,.3);display:flex;flex-direction:column;content-visibility:auto;contain-intrinsic-size:auto 330px}
.bx-item>img{width:100%;height:104px;object-fit:cover;display:block}
.bx-item-body{padding:9px 10px 11px;display:flex;flex-direction:column;flex:1}
.bx-item .bx-add{width:100%;margin-top:auto;padding-top:0}
.bx-item .bx-price{margin:6px 0 8px}
.bx-from{color:#71717a;font-size:11px;font-weight:700;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bx-meta{color:#52525b;font-size:12.5px;margin-top:3px}
.bx-dish{display:flex;gap:12px;align-items:center;padding:12px 14px;border-top:1px solid #f0f0f2}
.bx-dish img{width:76px;height:76px;flex:none;object-fit:cover;border-radius:14px}
.bx-dish-main{flex:1;min-width:0}
.bx-dish-name{font-weight:700;font-size:14.5px;line-height:1.3}
.bx-price{font-weight:800;margin-top:3px}
.bx-veg{display:inline-flex;align-items:center;gap:4px;font-size:11px;font-weight:800;margin-top:4px}
.bx-veg i{width:12px;height:12px;border:1.8px solid currentColor;border-radius:3px;display:inline-grid;place-items:center;font-style:normal}
.bx-veg i::after{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.bx-add{flex:none;min-height:42px;min-width:78px;border:1.5px solid #ea580c;color:#c2410c;background:#fff7ed;border-radius:12px;font-weight:900;cursor:pointer}
.bx-add:disabled{opacity:.45;cursor:not-allowed}
.bx-blocked{color:#b91c1c;font-size:11.5px;font-weight:600}
.bx-cartbar{position:fixed;left:10px;right:10px;bottom:calc(10px + env(safe-area-inset-bottom));z-index:40;background:#18181b;color:#fff;border-radius:18px;padding:13px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;box-shadow:0 16px 36px -12px rgba(0,0,0,.5);border:0;width:calc(100% - 20px);max-width:760px;margin:0 auto;cursor:pointer;text-align:left}
.bx-cartbar b{font-size:15px}.bx-cartbar span{font-size:12.5px;opacity:.85;display:block}
.bx-sheet{position:fixed;inset:auto 0 0 0;z-index:50;background:#fff;border-radius:22px 22px 0 0;padding:18px;max-height:82vh;overflow:auto;box-shadow:0 -18px 44px rgba(0,0,0,.28)}
.bx-scrim{position:fixed;inset:0;background:rgba(0,0,0,.42);z-index:45;border:0}
.bx-line{display:flex;gap:10px;align-items:center;padding:9px 0;border-bottom:1px solid #f0f0f2}
.bx-line img{width:48px;height:48px;border-radius:10px;object-fit:cover}
.bx-btn{width:100%;min-height:50px;border:0;border-radius:14px;background:linear-gradient(180deg,#ea580c,#d9480f);color:#fff;font-weight:900;font-size:15px;cursor:pointer;margin-top:14px}
.bx-btn:disabled{opacity:.5}
.bx-ghost{width:100%;min-height:44px;border:1px solid #d4d4d8;border-radius:14px;background:#fff;font-weight:800;cursor:pointer;margin-top:9px}
.bx-chatlog{display:grid;gap:9px;margin:12px 0}
.bx-msg{padding:10px 13px;border-radius:16px;font-size:14px;line-height:1.45;white-space:pre-wrap}
.bx-msg.user{background:#ea580c;color:#fff;justify-self:end;max-width:88%}
.bx-msg.assistant{background:#f4f4f5;justify-self:start;max-width:92%}
.bx-composer{display:flex;gap:8px}.bx-composer input{flex:1;min-width:0;min-height:46px;border:1px solid #d4d4d8;border-radius:14px;padding:10px 12px;font-size:16px}
.bx-composer button{min-height:46px;border:0;border-radius:14px;background:#18181b;color:#fff;font-weight:800;padding:0 10px;cursor:pointer}
.bx-err{background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;border-radius:12px;padding:10px 12px;font-weight:600;margin-top:12px}
.bx-empty{text-align:center;color:#71717a;padding:34px 14px}
.bx-variants{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}
.bx-var{border:1px solid #d4d4d8;background:#fff;border-radius:999px;padding:5px 10px;font-size:11.5px;font-weight:800;cursor:pointer}
.bx-var.on{background:#18181b;color:#fff;border-color:#18181b}
.bx-badge{display:inline-block;background:#15803d;color:#fff;border-radius:7px;padding:2px 7px;font-weight:900;font-size:12px}
.bx-closed{display:block;color:#b91c1c;font-size:11px;font-weight:800;padding:0 10px 9px}
.bx-shut{background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:12px;padding:10px 12px;font-weight:600;margin-top:12px}
.bx-eta{display:inline-block;background:#fff7ed;color:#c2410c;border:1px solid #fed7aa;border-radius:999px;padding:2px 8px;font-weight:900;font-size:11.5px;margin-left:6px}
.bx-qty{display:inline-flex;align-items:center;gap:10px;border:1.5px solid #ea580c;border-radius:11px;padding:4px 10px;font-weight:900}
.bx-qty button{border:0;background:none;font-size:17px;font-weight:900;color:#c2410c;cursor:pointer;padding:2px 4px}
.bx-remove{border:0;background:none;color:#b91c1c;font-weight:800;cursor:pointer;font-size:12.5px}
.bx-typing{display:inline-flex;gap:4px;align-items:center}
.bx-typing i{width:7px;height:7px;border-radius:50%;background:#ea580c;animation:bxbounce 1s infinite}
.bx-typing i:nth-child(2){animation-delay:.15s}.bx-typing i:nth-child(3){animation-delay:.3s}
@keyframes bxbounce{0%,100%{transform:translateY(0);opacity:.4}50%{transform:translateY(-4px);opacity:1}}
.bx-credit{font-size:11px;color:var(--muted);text-align:center;margin-top:18px}
.bx-title h1{font-weight:800;color:var(--ink);letter-spacing:-.035em}
.bx-item,.bx-restcard{border-radius:18px;border-color:var(--line)}
.bx-add{background:var(--accent-soft);color:var(--accent);border-color:var(--accent-border)}
.bx-chat-sheet{height:min(90vh,760px);height:min(90dvh,760px);max-height:none;display:flex;flex-direction:column;padding:0;background:#f7f7f2;overflow:hidden}
.bx-chat-sheet .bx-chatlog{min-height:0;flex:1;align-content:start;overflow:auto;padding:12px;margin:0;overscroll-behavior:contain}
.bx-chat-sheet .bx-msg{overflow-wrap:anywhere}
.bx-chat-sheet .bx-msg.user{background:#244b38;border-radius:16px 16px 4px 16px}
.bx-chat-sheet .bx-msg.assistant{background:#fff;border:1px solid var(--line);border-radius:4px 16px 16px 16px}
.bx-chat-title{display:flex;align-items:center;gap:9px;flex:1}
.bx-chat-title b{display:block;line-height:1.2;font-size:16px}
.bx-chat-title small{font-size:10px;color:var(--muted)}
.bx-chat-sheet .bx-composer{padding:4px;gap:5px;border:1px solid var(--line-strong);border-radius:15px;background:#f7f8f5;align-items:center}
.bx-chat-sheet .bx-composer input{border:0;background:transparent;padding:8px;min-height:44px}
.bx-chat-sheet .bx-composer button{display:inline-flex;align-items:center;gap:4px;min-height:44px;border-radius:11px;padding:0 8px;background:#e6f0e6;color:#244b38;font-size:11px}
.bx-chat-sheet .bx-composer button[type=submit]{width:44px;justify-content:center;background:var(--accent);color:white}
.bx-chat-sheet .bx-composer button:disabled{opacity:.5}
.bx-chat-sheet .genie-footer .bx-ghost{min-height:40px;border-color:var(--line);font-size:12px;margin-top:7px}
`;

export default function Browse() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [selectedRest, setSelectedRest] = useState<string | null>(null);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [menus, setMenus] = useState<Record<string, Dish[]>>({});
  const [cart, setCart] = useState<Cart>({ restaurant_name: null, items: [], total_inr: 0, eta_minutes: null });
  const [sheet, setSheet] = useState<"none" | "cart" | "genie">("none");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [placed, setPlaced] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [chat, setChat] = useState<ChatMsg[]>([{ role: "assistant", text: "Tell me what you crave, or tap a photo above. I only add dishes that are safe for your profile." }]);
  const [chatInput, setChatInput] = useState("");
  const [modelNote, setModelNote] = useState<string | null>(null);
  const [pairingMessages, setPairingMessages] = useState<string[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const voice = useVoiceInput(token, setChatInput, sheet === "genie" && !busy);
  const [variantSel, setVariantSel] = useState<Record<string, string>>({});
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const t = localStorage.getItem("twiggy-token");
    const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}`, ...(init?.headers ?? {}) } });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.error?.message ?? `Request failed (${r.status})`);
    return j;
  }, []);

  const refreshCart = useCallback(async () => {
    try { setCart((await api("/api/cart")).cart); } catch { /* keep last cart */ }
  }, [api]);

  const loadRestaurants = useCallback(async (q: string) => {
    setBusy(true); setError(null);
    try {
      // One request with menus embedded (was 1 + 20 menu calls).
      const params = new URLSearchParams({ limit: "20", include_menus: "1" });
      if (q.trim()) params.set("query", q.trim());
      const j = await api(`/api/restaurants?${params}`);
      const rests: Restaurant[] = j.restaurants ?? [];
      setRestaurants(rests);
      setMenus(Object.fromEntries(rests.map((r) => [r.id, (r as Restaurant & { dishes?: Dish[] }).dishes ?? []])));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load restaurants."); }
    finally { setBusy(false); }
  }, [api]);

  useEffect(() => {
    const t = localStorage.getItem("twiggy-token");
    setToken(t); setReady(true);
    if (t) { void loadRestaurants(""); void refreshCart(); } else setBusy(false);
  }, [loadRestaurants, refreshCart]);

  const visible = useMemo(() => {
    if (!category) return restaurants;
    const photo = FOOD_PHOTOS.find((p) => p.category === category);
    if (!photo) return restaurants;
    return restaurants.filter((r) => (menus[r.id] ?? []).some((d) => foodCategory(d.name) === category)
      || photo.keywords.some((k) => `${r.name} ${r.cuisine}`.toLowerCase().includes(k)));
  }, [restaurants, menus, category]);

  // Default view: ALL items from every loaded restaurant, two-column grid.
  // Tapping a restaurant narrows this same grid to only its items.
  const allItems = useMemo(() => visible.flatMap((r) =>
    groupVariants((menus[r.id] ?? []).filter((d) => !category || foodCategory(d.name) === category))
      .map((g) => ({ r, g }))), [visible, menus, category]);
  const shownItems = selectedRest ? allItems.filter((x) => x.r.id === selectedRest) : allItems;
  const selectedRestaurant = restaurants.find((r) => r.id === selectedRest) ?? null;

  async function addDish(dish: Dish) {
    setBusy(true); setError(null); setPreview(null); setPlaced(null);
    try {
      const j = await api("/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: dish.id, qty: 1 }) });
      setCart(j.cart);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not add dish.";
      if (/another restaurant/i.test(msg) && window.confirm("Your cart has items from another restaurant. Start a new cart with this dish?")) {
        try { setCart((await api("/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: dish.id, qty: 1, replace_cart: true }) })).cart); setPairingMessages([]); }
        catch (e2) { setError(e2 instanceof Error ? e2.message : msg); }
      } else setError(msg);
    } finally { setBusy(false); }
  }

  async function addPairing(selection: PairingSelection): Promise<string | null> {
    if (busy) return "Wait for the current action to finish.";
    setBusy(true); setError(null);
    try {
      const out = await api("/api/cart/recommendations", { method: "POST", body: JSON.stringify({ messages: pairingMessages, selection }) });
      setCart(out.cart); setPreview(null); setPlaced(null);
      return null;
    } catch (e) {
      await refreshCart();
      return e instanceof Error ? e.message : "Could not confirm the addition. Review your cart.";
    } finally { setBusy(false); }
  }

  async function setQty(dishId: string, qty: number) {
    setBusy(true); setError(null); setPreview(null); setPlaced(null);
    try { const out = await api("/api/cart/items", { method: "PATCH", body: JSON.stringify({ dish_id: dishId, qty }) }); setCart(out.cart); if (!out.cart.items.length) setPairingMessages([]); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update cart."); }
    finally { setBusy(false); }
  }
  async function clearCart() {
    setBusy(true); setError(null); setPreview(null); setPlaced(null);
    try { setCart((await api("/api/cart", { method: "DELETE" })).cart); setPairingMessages([]); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not clear cart."); }
    finally { setBusy(false); }
  }

  async function checkout() {
    setBusy(true); setError(null);
    try {
      if (!preview) { setPreview((await api("/api/orders/preview", { method: "POST", body: "{}" })).preview); return; }
      const turn = await api("/api/agent/chat", {method:"POST", body:JSON.stringify({
        messages:[{role:"user",content:preview.awaiting_reconfirmation ? "yes, confirm again" : "yes"}],
        confirmation_id:preview.confirmation_id,
      })});
      setCart(turn.cart);
      if (!turn.cart.items.length) setPairingMessages([]);
      const next = turn.tool_calls.find((c:{name:string,error:unknown})=>!c.error && c.name === "preview_order");
      setPreview(next?.result ?? null);
      if (turn.tool_calls.some((c:{name:string,error:unknown})=>!c.error && c.name === "place_order")) setPlaced(turn.text);
      else if (!next) setError(turn.text);
    } catch (e) { setError(e instanceof Error ? e.message : "Checkout failed."); }
    finally { setBusy(false); }
  }

  async function sendChat(text: string) {
    const clean = text.trim();
    if (!clean || busy) return;
    setBusy(true); setChatBusy(true); setError(null); setChatInput(""); setModelNote(null);
    setPreview(null); setPlaced(null);
    const history = [...chat, { role: "user" as const, text: clean }];
    setChat(history);
    setPairingMessages(prev => [...prev, clean.slice(0, 2000)].slice(-40));
    try {
      const t = localStorage.getItem("twiggy-token");
      const r = await fetch("/api/agent/chat", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${t}`, Accept: "text/event-stream" }, body: JSON.stringify({ confirmation_id: preview?.confirmation_id, messages: history.slice(1).map((m) => ({ role: m.role, content: m.role === "assistant" ? sanitizeModelText(m.text) : m.text })).filter((m) => m.content), format: "stream" }) });
      if (!r.ok || !r.body) throw new Error(`Genie failed (${r.status})`);
      const reader = r.body.getReader(); const decoder = new TextDecoder();
      let buffer = ""; let answer = ""; let completed = false;
      setChat((prev) => [...prev, { role: "assistant", text: "Genie is searching safe dishes…" }]);
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n"); buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          if (!chunk.startsWith("data: ")) continue;
          const event = JSON.parse(chunk.slice(6));
          if (event.type === "text-delta") { answer = sanitizeModelText(answer + event.text); setChat((prev) => [...prev.slice(0, -1), { role: "assistant", text: answer }]); }
          else if (event.type === "tool-call" && !answer) setChat((prev) => [...prev.slice(0, -1), { role: "assistant", text: event.name === "add_to_cart" ? "Adding to your cart…" : event.name === "preview_order" ? "Preparing preview…" : "Genie is searching safe dishes…" }]);
          else if (event.type === "tool-result" && event.name === "preview_order" && !event.error) setPreview(event.result);
          else if (event.type === "tool-result" && event.name === "place_order" && !event.error) setPlaced(event.summary);
          else if (event.type === "done") { completed = true; setModelNote(modelStatus(event)); if (event.retain_preview && preview) setPreview(preview); }
          else if (event.type === "cart" && event.cart) { setCart(event.cart); if (!event.cart.items.length && cart.items.length) setPairingMessages([]); }
          else if (event.type === "error") { completed = true; setError(event.error.message); if (!answer) { answer = event.error.message; setChat(prev=>[...prev.slice(0,-1),{role:"assistant",text:answer}]); } }
        }
      }
      if (!completed) throw new Error("Connection ended before the final response. Check your orders and cart before retrying.");
      await refreshCart();
    } catch (e) { setError(e instanceof Error ? e.message : "Genie failed."); }
    finally { setBusy(false); setChatBusy(false); }
  }

  const count = cart.items.reduce((s, i) => s + i.qty, 0);
  const pairings = token && count > 0 && !preview ? (
    <CartPairings key={JSON.stringify([cart.items, cart.total_inr])} token={token}
      messages={pairingMessages} busy={busy} onAdd={addPairing} />
  ) : null;

  if (ready && !token) return (
    <main className="bx"><style>{CSS}</style>
      <div className="bx-empty"><h1>Twiggy Genie</h1><p>Set your food profile first, then browse with photos.</p>
      <a href="/" className="bx-btn">Set profile</a></div>
    </main>
  );

  return (
    <main className="bx">
      <style>{CSS}</style>
      <header className="bx-head">
        <div className="bx-top-links"><a href="/">← Chat and profile</a><a href="/connect" className="mcp-nav-link">Connect MCP</a></div><div className="bx-title"><h1>What are you craving?</h1>
          <button className="bx-add" onClick={() => setSheet("genie")}>Ask Genie</button></div>
        <input className="bx-search" value={query} placeholder="Search restaurants or cuisines…"
          aria-label="Search restaurants"
          onChange={(e) => { setQuery(e.target.value); setSelectedRest(null); if (searchTimer.current) clearTimeout(searchTimer.current); searchTimer.current = setTimeout(() => void loadRestaurants(e.target.value), 450); }} />
      </header>

      <nav className="bx-rail" aria-label="Food categories">
        <button className={`bx-cat${!category && !selectedRest ? " on" : ""}`}
          onClick={() => { setCategory(null); setSelectedRest(null); }}>
          <span className="bx-allcircle">All</span>
          <span>All items</span>
        </button>
        {FOOD_PHOTOS.filter((p) => Object.values(menus).flat().some((d) => foodCategory(d.name) === p.category)).map((p) => (
          <button key={p.category} className={`bx-cat${category === p.category ? " on" : ""}`}
            onClick={() => { setCategory(category === p.category ? null : p.category); setSelectedRest(null); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.src} alt={p.alt} loading="lazy" />
            <span>{p.label}</span>
          </button>
        ))}
      </nav>

      {error && <p className="bx-err" role="alert">{error}</p>}
      {sheet === "none" && pairings}
      {!busy && restaurants.length > 0 && restaurants.every((r) => !r.is_open) && (
        <p className="bx-shut" role="status">
          Every kitchen is closed right now. Closed restaurants are shown with the time they open, and ordering resumes then.
        </p>
      )}
      {placed && <p className="bx-err" style={{ background: "#f0fdf4", borderColor: "#bbf7d0", color: "#166534" }} role="status">{placed}</p>}
      {busy && restaurants.length === 0 && <p className="bx-empty">Loading food near you…</p>}
      {!busy && visible.length === 0 && <p className="bx-empty">No restaurants match. Try another search or category.</p>}

      {visible.length > 0 && (
        <>
          <div className="bx-sechead"><h2>Restaurants</h2><span>Tap one to see its items</span></div>
          <nav className="bx-rests" aria-label="Restaurants">
            <button className={`bx-restcard${!selectedRest ? " on" : ""}`} onClick={() => setSelectedRest(null)}>
              <b style={{ paddingTop: 14 }}>All restaurants</b>
              <span>Every item below</span>
            </button>
            {visible.map((r) => {
              const cover = foodPhotoFor((menus[r.id]?.[0]?.name) ?? "", r.cuisine);
              return (
                <button key={r.id} className={`bx-restcard${selectedRest === r.id ? " on" : ""}`}
                  aria-pressed={selectedRest === r.id}
                  onClick={() => { setSelectedRest(selectedRest === r.id ? null : r.id); setCategory(null); }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={cover.src} alt={cover.alt} loading="lazy" />
                  <b>{r.name}</b>
                  <span>★ {r.rating} · ~{r.eta_minutes} min · {r.cuisine}</span>
                  {!r.is_open && <span className="bx-closed">Closed{r.opens_at ? ` · opens ${r.opens_at}` : ""}</span>}
                </button>
              );
            })}
          </nav>
        </>
      )}

      <div className="bx-sechead">
        <h2>{selectedRestaurant ? selectedRestaurant.name : category ? `${FOOD_PHOTOS.find((p) => p.category === category)?.label ?? "Items"}` : "All items"}</h2>
        <span>{shownItems.length} item{shownItems.length === 1 ? "" : "s"}</span>
        {(selectedRest || category) && (
          <button className="bx-clear" onClick={() => { setSelectedRest(null); setCategory(null); }}>Show all</button>
        )}
      </div>
      {!busy && shownItems.length === 0 && visible.length > 0 && <p className="bx-empty">No items here. Tap Show all.</p>}

      <section className="bx-grid" aria-label="Food items">
        {shownItems.map(({ r, g }) => {
          const d = g.variants.find((v) => v.id === variantSel[`${r.id}:${g.base}`]) ?? g.variants.find((v) => v.safe_for_you) ?? g.variants[0];
          const photo = foodPhotoFor(d.name, r.cuisine);
          const veg = d.veg_type === "veg";
          return (
            <article key={`${r.id}:${g.base}`} className="bx-item">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.src} alt={photo.alt} loading="lazy" />
              <div className="bx-item-body">
                <div className="bx-dish-name">{g.base}</div>
                <div className="bx-from">{r.name}</div>
                <span className="bx-veg" style={{ color: veg ? "#15803d" : "#b91c1c" }}>
                  <i aria-hidden="true" />{veg ? "Veg" : d.veg_type === "egg" ? "Egg" : "Non-veg"}
                </span>
                <div className="bx-meta"><span className="bx-badge">★ {d.rating}</span><span className="bx-eta">Prep {d.prep_minutes} min</span>{d.spice_level ? ` · spice ${d.spice_level}/5` : ""}</div>
                {g.variants.length > 1 && (
                  <div className="bx-variants" role="group" aria-label={`${g.base} size`}>
                    {g.variants.map((v) => (
                      <button key={v.id} className={`bx-var${v.id === d.id ? " on" : ""}`}
                        onClick={() => setVariantSel((prev) => ({ ...prev, [`${r.id}:${g.base}`]: v.id }))}>
                        {variantLabel(v.name)} · ₹{v.price}
                      </button>
                    ))}
                  </div>
                )}
                <div className="bx-price">₹{d.price}</div>
                {!d.safe_for_you && d.blocked_reason && <div className="bx-blocked">{d.blocked_reason}</div>}
                {!r.is_open && <div className="bx-blocked">Closed · opens {r.opens_at ?? "later"}</div>}
                <button className="bx-add" disabled={busy || !d.safe_for_you || !r.is_open} onClick={() => void addDish(d)}>
                  {!r.is_open ? "Closed" : d.safe_for_you ? "ADD +" : "Blocked"}
                </button>
              </div>
            </article>
          );
        })}
      </section>

      <p className="bx-credit">Food photos: Wikimedia Commons contributors, CC licences — credits in docs/FOOD-PHOTOS.md</p>

      <button className="bx-cartbar" onClick={() => setSheet(count ? "cart" : "genie")} aria-label="Open live cart">
        <span><b>{count ? `${count} item${count === 1 ? "" : "s"} · ₹${cart.total_inr}` : "Live cart is empty"}</b>
          <span>{cart.restaurant_name ?? "Tap Ask Genie or ADD a dish"}{cart.eta_minutes ? ` · ~${cart.eta_minutes} min` : ""}</span></span>
        <b>{count ? "View cart →" : "Ask Genie →"}</b>
      </button>

      {sheet !== "none" && <button className="bx-scrim" aria-label="Close" onClick={() => setSheet("none")} />}
      {sheet === "cart" && (
        <section className="bx-sheet" aria-label="Live cart">
          <h2 style={{ marginTop: 0 }}>Live cart{cart.restaurant_name ? ` · ${cart.restaurant_name}` : ""}</h2>
          {cart.items.map((i) => (
            <div key={i.dish_id} className="bx-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={foodPhotoFor(i.name).src} alt={foodPhotoFor(i.name).alt} />
              <span style={{ flex: 1 }}><b>{i.name}</b><br />
                <span className="bx-qty">
                  <button aria-label={`Remove one ${i.name}`} disabled={busy} onClick={() => void setQty(i.dish_id, i.qty - 1)}>−</button>
                  {i.qty}
                  <button aria-label={`Add one ${i.name}`} disabled={busy} onClick={() => void setQty(i.dish_id, i.qty + 1)}>+</button>
                </span>{" "}
                <button className="bx-remove" disabled={busy} onClick={() => void setQty(i.dish_id, 0)}>Remove</button>
              </span><b>₹{i.line_total_inr}</b>
            </div>
          ))}
          <div className="bx-line"><span style={{ flex: 1 }}>Delivery fee</span><b style={{ color: "#15803d" }}>FREE</b></div>
          <div className="bx-line"><span style={{ flex: 1 }}><b>To pay</b></span><b>₹{cart.total_inr}</b></div>
          {preview && <p className="bx-meta">Preview ready · ETA ~{preview.eta_minutes} min to {preview.eta_basis === "coordinates" ? "your location" : "city centre"}
            {(preview.requires_reconfirmation || preview.over_budget) ? " · exceeds budget or ₹2,000, two approvals required" : " · nothing ordered yet"}</p>}
          <button className="bx-btn" disabled={busy || count === 0} onClick={() => void checkout()}>
            {preview ? `${preview.awaiting_reconfirmation ? "Confirm again" : preview.requires_reconfirmation || preview.over_budget ? "Continue to confirmation" : "Yes, place order"} · ₹${preview.total_inr}` : "Preview order"}
          </button>
          <button className="bx-ghost" disabled={busy || count === 0} onClick={() => void clearCart()}>Clear cart</button>
          {pairings}
          <button className="bx-ghost" onClick={() => setSheet("genie")}>Ask Genie instead</button>
          <button className="bx-ghost" onClick={() => setSheet("none")}>Keep browsing</button>
        </section>
      )}
      {sheet === "genie" && (
        <section className="bx-sheet bx-chat-sheet" aria-label="Genie chat">
          <header className="dock-head"><div className="bx-chat-title"><GenieMark/><div><b>Genie</b><small>Your personal food guide</small></div></div><button className="dock-close" aria-label="Close chat" onClick={() => setSheet("none")}>×</button></header>
          <div className="bx-chatlog">
            {chat.map((m, i) => <div key={i} className={`bx-msg ${m.role}`}>{m.role === "assistant" ? renderBold(sanitizeModelText(m.text) || "Sorry, I could not finish that. Tell me the dish again.") : m.text}</div>)}
            {chatBusy && <div className="bx-msg assistant" aria-label="Genie is typing"><span className="bx-typing" aria-hidden="true"><i /><i /><i /></span> Genie is typing…</div>}
          </div>
          <footer className="genie-footer"><form className="bx-composer" onSubmit={(e) => { e.preventDefault(); if (!voice.active) void sendChat(chatInput); }}>
            <input value={chatInput} onChange={(e) => setChatInput(e.target.value)} placeholder="Dosa under ₹300…" aria-label="Message Genie" disabled={busy || voice.active} />
            <button type="button" disabled={busy} onClick={() => void voice.toggle()} aria-label={voice.ariaLabel} aria-pressed={voice.listening}><VoiceIcon recording={voice.listening}/>{voice.listening ? "Stop" : voice.active ? "Cancel" : voice.label.includes("Dictate") ? "Dictate" : "Speak"}</button>
            <button type="submit" aria-label="Send" disabled={busy || voice.active || !chatInput.trim()}><SendIcon/></button>
          </form>
          {voice.note && <p className="bx-meta" role="status">{voice.note}</p>}
          <button className="bx-ghost" onClick={() => setSheet(count ? "cart" : "none")}>{count ? `View live cart · ₹${cart.total_inr}` : "Back to food"}</button><small className="genie-footer-note">{modelNote && <><b>{modelNote}</b> · </>}You approve each order</small></footer>
        </section>
      )}
    </main>
  );
}

// Group Regular/Large/Special/Combo variants under one base dish card,
// like delivery apps present portion ladders. Prices stay server values.
function variantLabel(name: string): string {
  const m = name.match(/\(([^)]*)\)/);
  return m ? m[1] : "Regular";
}
function groupVariants(dishes: Dish[]): { base: string; variants: Dish[] }[] {
  const order = ["Regular", "Large", "Special", "Combo", "Coastal"];
  const map = new Map<string, Dish[]>();
  for (const d of dishes) {
    const base = d.name.replace(/\s*\([^)]*\)\s*/g, " ").trim();
    map.set(base, [...(map.get(base) ?? []), d]);
  }
  return [...map.entries()].map(([base, variants]) => ({
    base,
    variants: [...variants].sort((a, b) => order.indexOf(variantLabel(a.name)) - order.indexOf(variantLabel(b.name)) || a.price - b.price),
  }));
}
// Render **bold** markdown only; everything else stays plain text.
function renderBold(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>);
}
