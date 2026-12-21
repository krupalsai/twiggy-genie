"use client";
// Genie web app: profile onboarding -> streaming chat, readable tool
// trace, live cart. Cart/preview/order state always from server events,
// never model text. Demo auth: profile form mints per-user token via
// POST /api/eval/token (evaluator contract); token in localStorage.
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  GREETING_TEXT,
  SESSION_EXPIRED_MSG,
  appendAssistantDelta,
  applyToolResultState,
  isUnauthorizedStatus,
  nextStateAfterClearCart,
  type CheckoutState,
  type UiEntry,
} from "@/lib/ui-state";

interface CartView {
  restaurant_name: string | null;
  items: { dish_id: string; name: string; qty: number; line_total_inr: number }[];
  total_inr: number;
  eta_minutes: number | null;
}
interface Preview {
  confirmation_id: string;
  total_inr: number;
  eta_minutes: number;
  requires_reconfirmation: boolean;
  over_budget: boolean;
  items: { name: string; qty: number; line_total_inr: number }[];
}
type Entry = UiEntry;

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];
const EMPTY_CART: CartView = { restaurant_name: null, items: [], total_inr: 0, eta_minutes: null };
const EMPTY_CHECKOUT: CheckoutState<Preview> = { preview: null, placed: null };
const GREETING_ENTRY: Entry = { kind: "msg", role: "assistant", text: GREETING_TEXT };

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  const [profileLabel, setProfileLabel] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [cart, setCart] = useState<CartView>(EMPTY_CART);
  const [checkout, setCheckout] = useState<CheckoutState<Preview>>(EMPTY_CHECKOUT);
  const { preview, placed } = checkout;
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const saved = localStorage.getItem("twiggy-token");
    if (saved) {
      setToken(saved);
      setProfileLabel(localStorage.getItem("twiggy-profile") ?? "");
      setEntries([GREETING_ENTRY]);
      void refreshCart(saved);
    }
  }, []);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [entries]);

  async function refreshCart(t: string) {
    try {
      const r = await fetch("/api/cart", { headers: { Authorization: `Bearer ${t}` } });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); return; }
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
    try {
      const r = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: fd.get("city"), diet: fd.get("diet"), allergens, budget }),
      });
      if (!r.ok) { setError("Could not create your profile. Try again."); return; }
      const j = await r.json();
      const label = `${j.profile.city} · ${j.profile.diet}` +
        (allergens.length ? ` · no ${allergens.join(", ")}` : "") +
        (budget ? ` · budget ₹${budget}` : "");
      localStorage.setItem("twiggy-token", j.token);
      localStorage.setItem("twiggy-profile", label);
      setToken(j.token);
      setProfileLabel(label);
      setCheckout(EMPTY_CHECKOUT);
      setEntries([GREETING_ENTRY]);
    } catch {
      setError("Could not create your profile. Try again.");
    } finally { setBusy(false); }
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || !token || busy) return;
    setBusy(true); setError(null); setInput("");
    const history = [
      ...entries.filter((x): x is Extract<Entry, { kind: "msg" }> => x.kind === "msg")
        .map((x) => ({ role: x.role, content: x.text })),
      { role: "user" as const, content: clean },
    ];
    setEntries((prev) => [...prev, { kind: "msg", role: "user", text: clean }]);
    let streamingAssistant = false;
    const appendAssistant = (delta: string) => {
      const append = streamingAssistant;
      streamingAssistant = true;
      setEntries((prev) => appendAssistantDelta(prev, delta, append));
    };
    try {
      const r = await fetch("/api/agent/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, Accept: "text/event-stream" },
        body: JSON.stringify({ messages: history, format: "stream" }),
      });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); return; }
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => null);
        throw new Error(j?.error?.message ?? `Chat failed (${r.status})`);
      }
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          if (!chunk.startsWith("data: ")) continue;
          const event = JSON.parse(chunk.slice(6));
          if (event.type === "text-delta") appendAssistant(event.text);
          else if (event.type === "tool-result") {
            setEntries((prev) => [...prev, { kind: "trace", name: event.name, summary: event.summary, error: Boolean(event.error) }]);
            streamingAssistant = false;
            setCheckout((prev) => applyToolResultState(prev, event));
          } else if (event.type === "cart" && event.cart) setCart(event.cart);
          else if (event.type === "error") setError(event.error.message);
        }
      }
      await refreshCart(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally { setBusy(false); }
  }

  async function clearCart() {
    if (!token || busy) return;
    setBusy(true); setError(null);
    try {
      const r = await fetch("/api/cart", { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
      if (isUnauthorizedStatus(r.status)) { resetProfile(SESSION_EXPIRED_MSG); return; }
      if (!r.ok) {
        setCheckout((prev) => nextStateAfterClearCart(prev, false));
        setError("Could not clear cart. Try again.");
        return;
      }
      setCheckout((prev) => nextStateAfterClearCart(prev, true));
      await refreshCart(token);
    } catch {
      setError("Could not clear cart. Try again.");
    } finally { setBusy(false); }
  }
  function resetProfile(message?: string) {
    localStorage.removeItem("twiggy-token");
    localStorage.removeItem("twiggy-profile");
    setToken(null); setEntries([]); setCart(EMPTY_CART); setCheckout(EMPTY_CHECKOUT);
    setError(message ?? null);
  }

  const cartItemCount = cart.items.reduce((sum, i) => sum + i.qty, 0);

  return (
    <main className="shell">
      {!token ? (
        <div className="setup-wrap">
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
            <h1>Your food profile</h1>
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
                <input id="budget" name="budget" type="number" min={1} placeholder="400" />
              </div>
              {error && <p className="error" role="alert">{error}</p>}
              <button className="btn full" type="submit" disabled={busy}>{busy ? "Starting…" : "Start ordering"}</button>
            </form>
          </section>
        </div>
      ) : (
        <>
          <header className="topbar">
            <div className="brand">
              <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
                <defs>
                  <linearGradient id="genie-mark-bg" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#ea580c" />
                    <stop offset="100%" stopColor="#c2410c" />
                  </linearGradient>
                </defs>
                <rect width="64" height="64" rx="16" fill="url(#genie-mark-bg)" />
                <path d="M32 17v5" stroke="#fff7ed" strokeWidth="2.8" strokeLinecap="round" />
                <circle cx="32" cy="15" r="2.6" fill="#fff7ed" />
                <path d="M15 40a17 17 0 0 1 34 0" fill="none" stroke="#fff7ed" strokeWidth="3" strokeLinecap="round" />
                <line x1="11" y1="43" x2="53" y2="43" stroke="#fff7ed" strokeWidth="3.2" strokeLinecap="round" />
                <path d="M21 50h22" stroke="#fed7aa" strokeWidth="2.5" strokeLinecap="round" />
                <path d="M48 15l1.4 3.4 3.4 1.4-3.4 1.4-1.4 3.4-1.4-3.4-3.4-1.4 3.4-1.4z" fill="#fff7ed" />
              </svg>
              <div>
                <h1>Twiggy Genie</h1>
                <p>Order food by chat — same guardrails as <code>/mcp</code></p>
              </div>
            </div>
            <div className="profile-bar">
              {profileLabel && <span className="profile-pill">{profileLabel}</span>}
              <button className="chip chip-dark" disabled={busy} onClick={() => resetProfile()}>Change profile</button>
            </div>
          </header>

          <div className="layout">
            <section className="card chat-card" aria-label="Chat with Genie">
              <div className="chatlog" ref={logRef} aria-live="polite">
                {entries.map((entry, i) => entry.kind === "msg" ? (
                  <div key={i} className={`msg ${entry.role}`}>{entry.text}</div>
                ) : (
                  <div key={i} className={`trace${entry.error ? " error" : ""}`}>
                    <span className="trace-dot" aria-hidden="true" />
                    <div className="trace-body">
                      <b>{entry.name}</b>
                      <span className="trace-summary">{entry.summary}</span>
                    </div>
                  </div>
                ))}
                {busy && (
                  <div className="msg assistant working">
                    <span className="pulse-dot" aria-hidden="true" />
                    Genie is working…
                  </div>
                )}
              </div>
              <div className="chips" aria-label="Quick prompts">
                {["spicy biryani under ₹300", "something nice", "jain lunch under ₹250"].map((s) => (
                  <button key={s} className="chip" disabled={busy} onClick={() => void send(s)}>{s}</button>
                ))}
              </div>
              <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
                <input value={input} onChange={(e) => setInput(e.target.value)}
                  placeholder="Tell Genie what you crave…" aria-label="Message Genie" disabled={busy} />
                <button className="btn" type="submit" disabled={busy || !input.trim()}>Send</button>
              </form>
              {error && <p className="error" role="alert">{error}</p>}
            </section>

            <aside className="card cart" aria-label="Live cart">
              <div className="cart-head">
                <h2>Live cart</h2>
                <span className="count-pill">{cartItemCount} {cartItemCount === 1 ? "item" : "items"}</span>
              </div>
              {cart.items.length === 0 ? (
                <p className="cart-empty">Your cart is empty. Ask Genie for a safe dish to get started.</p>
              ) : (
                <>
                  {cart.restaurant_name && <p className="restaurant-name">{cart.restaurant_name}</p>}
                  {cart.items.map((i) => (
                    <div className="cartline" key={i.dish_id}>
                      <span>{i.name} <span className="cartline-qty">× {i.qty}</span></span>
                      <span className="cartline-price">₹{i.line_total_inr}</span>
                    </div>
                  ))}
                  <div className="total"><span>Total (fee ₹0)</span><span>₹{cart.total_inr}</span></div>
                  <div className="cart-meta">
                    <span>ETA estimate</span>
                    <span className="eta-badge">~{cart.eta_minutes ?? "—"} min</span>
                  </div>
                  <button className="btn ghost full" disabled={busy} onClick={() => void clearCart()}>Clear cart</button>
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
                  <p className="muted">ETA estimate ~{preview.eta_minutes} min. Nothing is ordered yet.</p>
                  {(preview.requires_reconfirmation || preview.over_budget) && (
                    <p className="alert" role="alert">
                      {preview.requires_reconfirmation ? "Above ₹2,000. " : ""}
                      {preview.over_budget ? "Above your budget. " : ""}
                      Confirm again to place it.
                    </p>
                  )}
                  <div className="row">
                    {preview.requires_reconfirmation || preview.over_budget ? (
                      <button className="btn" disabled={busy} onClick={() => void send("yes, confirm again")}>Yes, confirm again</button>
                    ) : (
                      <button className="btn" disabled={busy} onClick={() => void send("yes")}>Yes, place order</button>
                    )}
                    <button className="btn ghost" disabled={busy} onClick={() => setCheckout((prev) => ({ ...prev, preview: null }))}>Not yet</button>
                  </div>
                </div>
              )}
              {placed && <div className="placed" role="status">✅ {placed}</div>}
            </aside>
          </div>
        </>
      )}
    </main>
  );
}
