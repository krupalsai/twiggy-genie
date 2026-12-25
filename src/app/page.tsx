"use client";
// Genie web app: profile onboarding -> streaming chat, readable tool
// trace, live cart. Cart/preview/order state always from server events,
// never model text. Demo auth: profile form mints per-user token via
// POST /api/eval/token (evaluator contract); token in localStorage.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import { sanitizeModelText } from "@/lib/sanitize";

interface CartView {
  restaurant_name: string | null;
  items: { dish_id: string; name: string; qty: number; line_total_inr: number }[];
  total_inr: number;
  eta_minutes: number | null;
}
interface Preview {
  confirmation_id: string;
  awaiting_reconfirmation?: boolean;
  eta_basis: string;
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


// Chat bubbles render a small, safe subset of markdown instead of raw text:
// bold/italic/inline code, pipe tables and dash bullets. Built as React nodes
// (never innerHTML), so model or tool text cannot inject markup.
function inline(text: string, keyBase: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith("**")) parts.push(<strong key={`${keyBase}-b${i}`}>{tok.slice(2, -2)}</strong>);
    else if (tok.startsWith("`")) parts.push(<code key={`${keyBase}-c${i}`}>{tok.slice(1, -1)}</code>);
    else parts.push(<em key={`${keyBase}-i${i}`}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
    i += 1;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function parseTableCells(line: string): string[] | null {
  if (!line.includes("|")) return null;
  const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
  const cells = trimmed.split("|").map((c) => c.trim());
  return cells.length >= 2 ? cells : null;
}

function isSeparatorRow(cells: string[]): boolean {
  return cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function renderRich(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let table: string[][] = [];
  let listType: "ul" | "ol" | null = null;
  let listItems: string[] = [];

  const flushTable = (k: string) => {
    if (!table.length) return;
    const [head, ...body] = table;
    out.push(
      <div key={`tw-${k}`} className="md-table-wrap">
        <table className="md-table">
          <thead>
            <tr>{head.map((c, i) => <th key={i}>{inline(c, `h${k}${i}`)}</th>)}</tr>
          </thead>
          <tbody>
            {body.map((row, ri) => (
              <tr key={ri}>{row.map((c, ci) => <td key={ci}>{inline(c, `d${k}${ri}${ci}`)}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    table = [];
  };

  const flushList = (k: string) => {
    if (!listType || !listItems.length) return;
    const items = listItems.map((item, i) => <li key={i}>{inline(item, `li${k}${i}`)}</li>);
    out.push(listType === "ol"
      ? <ol key={`ol-${k}`} className="md-list">{items}</ol>
      : <ul key={`ul-${k}`} className="md-list">{items}</ul>);
    listType = null;
    listItems = [];
  };

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let lastWasBlank = false;
  lines.forEach((line, idx) => {
    const raw = line.trim();
    const cells = raw.startsWith("|") || (raw.includes("|") && (table.length > 0 || (lines[idx + 1] && isSeparatorRow(parseTableCells(lines[idx + 1].trim()) ?? []))))
      ? parseTableCells(raw)
      : null;
    if (cells) {
      flushList(String(idx));
      lastWasBlank = false;
      if (isSeparatorRow(cells)) return;
      table.push(cells);
      return;
    }
    flushTable(String(idx));

    if (!raw) {
      flushList(String(idx));
      if (!lastWasBlank && out.length > 0) {
        out.push(<div key={`s${idx}`} className="md-gap" />);
        lastWasBlank = true;
      }
      return;
    }
    lastWasBlank = false;

    const heading = /^#{1,3}\s+(.*)$/.exec(raw);
    if (heading) {
      flushList(String(idx));
      out.push(<div key={`hd${idx}`} className="md-h">{inline(heading[1], `hd${idx}`)}</div>);
      return;
    }
    const ul = /^[-*•]\s+(.*)$/.exec(raw);
    if (ul) {
      if (listType !== "ul") { flushList(String(idx)); listType = "ul"; }
      listItems.push(ul[1]);
      return;
    }
    const ol = /^\d+[.)]\s+(.*)$/.exec(raw);
    if (ol) {
      if (listType !== "ol") { flushList(String(idx)); listType = "ol"; }
      listItems.push(ol[1]);
      return;
    }
    flushList(String(idx));
    out.push(<p key={`p${idx}`} className="md-p">{inline(raw, `p${idx}`)}</p>);
  });
  flushTable("end");
  flushList("end");
  return out;
}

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
    const lat = fd.get("lat"), lng = fd.get("lng");
    if (Boolean(lat) !== Boolean(lng)) {
      setError("Provide both coordinates or leave both blank.");
      setBusy(false);
      return;
    }
    const budget = Number(fd.get("budget")) || undefined;
    try {
      const r = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ city: fd.get("city"), diet: fd.get("diet"), allergens, budget, ...(lat && lng ? {lat:Number(lat),lng:Number(lng)} : {}) }),
      });
      if (!r.ok) { setError((await r.json()).error?.message ?? "Could not create your profile."); return; }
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
    } catch {
      setError("Could not create your profile. Try again.");
    } finally { setBusy(false); }
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean || !token || busy) return;
    setBusy(true); setError(null); setInput("");
    setCheckout(EMPTY_CHECKOUT);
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
        body: JSON.stringify({ messages: history, confirmation_id: preview?.confirmation_id, format: "stream" }),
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
          if (event.type === "text-delta") { const clean = sanitizeModelText(event.text); if (clean) appendAssistant(clean); }
          else if (event.type === "tool-result") {
            setEntries((prev) => [...prev, { kind: "trace", name: event.name, summary: event.summary, error: Boolean(event.error) }]);
            streamingAssistant = false;
            setCheckout((prev) => applyToolResultState(prev, event));
          } else if (event.type === "cart" && event.cart) setCart(event.cart);
          else if (event.type === "done" && event.retain_preview && preview) setCheckout({preview, placed:null});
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

  return !token ? (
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
        <p className="setup-lead">AccioJob India AI Open — Round 2. Order food from any AI assistant, over MCP.</p>
        <ul className="setup-lead" aria-label="What AccioJob asked for">
          <li><strong>MCP</strong> — 8 tools at <code>/mcp</code>: search_restaurants, get_menu, add_to_cart, view_cart, preview_order, place_order, track_order, cancel_order.</li>
          <li><strong>Agent</strong> — Genie chat using the same tools, preview first, order only after your yes.</li>
          <li><strong>Commerce</strong> — 120 restaurants, 3,000 dishes, server-priced cart and order.</li>
          <li><strong>Guardrails</strong> — allergen, diet, budget and confirmation checks in server code.</li>
        </ul>
        <p><a className="nav-link" href="/connect">Connect an AI assistant</a> <a className="nav-link" href="/guardrails">View guardrails</a></p>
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
  ) : (
    <>
      <div className="topbar-wrap">
        <header className="topbar">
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
              <p><span className="sub-long">MCP · Agent · Commerce · Guardrails. </span><span className="sub-short">Guardrails on. </span><a className="nav-link" href="/browse">Browse menu</a> <a className="nav-link" href="/connect">Connect MCP</a> <a className="nav-link" href="/guardrails">Guardrails</a></p>
            </div>
          </div>
          <div className="profile-bar">
            {profileLabel && <span className="profile-pill">{profileLabel}</span>}
            <button className="chip" disabled={busy} onClick={() => resetProfile()}>Change profile</button>
          </div>
        </header>
      </div>

      <main className="shell">
        <div className="layout">
          <section className="card chat-card" aria-label="Chat with Genie">
            <div className="chatlog" ref={logRef} aria-live="polite">
              {entries.map((entry, i) => entry.kind === "msg" ? (
                <div key={i} className={`msg ${entry.role}`}>
                  {entry.role === "assistant" ? renderRich(entry.text) : entry.text}
                </div>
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
              {[profileLabel.startsWith("Bengaluru") ? "dosa under ₹300" : "veg lunch", "show me desserts", "view cart", "preview cart"].map((s) => (
                <button key={s} className="chip" disabled={busy} onClick={() => void send(s)}>{s}</button>
              ))}
            </div>
            <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
              <input value={input} onChange={(e) => setInput(e.target.value)}
                placeholder="Dish and budget, e.g. veg lunch under ₹250" aria-label="Message Genie" disabled={busy} />
              <button className="btn sm" type="submit" disabled={busy || !input.trim()}>Send</button>
            </form>
            {error && <p className="error" role="alert">{error}</p>}
          </section>

          <aside className="card cart" aria-label="Live cart">
            <div className="cart-head">
              <h2>Live cart</h2>
              <span className="count-pill">{cartItemCount} {cartItemCount === 1 ? "item" : "items"}</span>
            </div>
            {cart.items.length === 0 ? (
              <p className="cart-empty">Your cart is empty. Ask Genie for a dish within your diet, allergens and budget.</p>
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
                <p className="muted">ETA ~{preview.eta_minutes} min to {preview.eta_basis === "coordinates" ? "your location" : "the city centre"}. Nothing is ordered yet.</p>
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
                    <button className="btn" disabled={busy} onClick={() => void send("yes")}>{preview.requires_reconfirmation || preview.over_budget ? "Continue to confirmation" : "Yes, place order"}</button>
                  )}
                  <button className="btn ghost" disabled={busy} onClick={() => void send("Not yet")}>Not yet</button>
                </div>
              </div>
            )}
            {placed && <div className="placed" role="status">✅ {placed}</div>}
          </aside>
        </div>
      </main>
    </>
  );
}
