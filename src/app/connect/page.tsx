"use client";

// /connect — one-tap connection help.
// Claude.ai custom connectors take ONLY a URL (no API-key/Bearer field), so
// Claude connects with the MCP URL alone and gets the fixed demo profile.
// A personal token is optional, only for clients that support an
// Authorization: Bearer header (Claude Code, Cursor, VS Code, curl).

import { useEffect, useState } from "react";
import { mcpEndpoint } from "@/lib/mcp-link";

const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
const ALLERGENS = [
  "peanut",
  "tree_nut",
  "dairy",
  "gluten",
  "soy",
  "egg",
  "shellfish",
];

export default function ConnectPage() {
  const [endpoint, setEndpoint] = useState("");
  useEffect(() => setEndpoint(mcpEndpoint(window.location.origin)), []);
  const [copied, setCopied] = useState<string | null>(null);
  const [diet, setDiet] = useState("veg");
  const [city, setCity] = useState("Bengaluru");
  const [budget, setBudget] = useState(400);
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied(null);
    }
  }

  function toggleAllergen(a: string) {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  }

  async function generateToken() {
    setToken(null);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet, allergens, city, budget }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.token) {
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }
      setToken(data.token as string);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="shell" style={{ maxWidth: 720 }}>
      <header className="topbar">
        <div>
          <h1>Connect Twiggy Genie</h1>
          <p>Connect your AI assistant to the same live catalogue, cart and guardrails.</p>
        </div>
        <a href="/">← Back to Twiggy Genie</a>
      </header>

      <section className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>Claude.ai — URL only, no API key</h2>
        <p>
          Claude&apos;s <b>Add custom connector</b> screen has no API-key or
          Bearer-token field, and none is needed. Paste only this URL and
          leave the OAuth client id/secret fields empty. This endpoint belongs to the site you opened:
        </p>
        <p>
          <code style={{ wordBreak: "break-all" }}>{endpoint || "Loading MCP endpoint…"}</code>
        </p>
        <button className="btn" disabled={!endpoint} onClick={() => void copy("url", endpoint)}>
          {copied === "url" ? "Copied ✓" : "Copy MCP URL"}
        </button>
        <p className="muted" style={{ marginTop: 12 }}>
          With no credentials you get the fixed <b>demo profile</b>:
          vegetarian, peanut allergy, Bengaluru, ₹400 budget and a private cart per initialized MCP session. All guardrails still apply, and Claude is told it is the
          demo profile.
        </p>
      </section>

      <section className="card" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>
          Optional: personal token (header clients only)
        </h2>
        <p>
          Only for clients that support an{" "}
          <code>Authorization: Bearer</code> header — Claude Code, Cursor,
          VS Code, curl. <b>Not for Claude.ai</b> (it has nowhere to paste
          it). Defaults below match the demo profile; change them for your
          own city, diet, allergens and budget. The token expires in{" "}
          <b>7 days</b>.
        </p>
        <fieldset disabled={busy} onChange={() => { setToken(null); setCopied(null); }} style={{ display: "grid", gap: 12, border: 0, padding: 0, minWidth: 0 }}>
          <div className="field">
            <label htmlFor="diet">Diet</label>
            <select
              id="diet"
              value={diet}
              onChange={(e) => setDiet(e.target.value)}
            >
              <option value="veg">Vegetarian</option>
              <option value="jain">Jain</option>
              <option value="nonveg">Non-vegetarian</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="city">City</label>
            <select
              id="city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Allergens (server blocks these dishes)</label>
            <div className="allergens">
              {ALLERGENS.map((a) => (
                <label key={a}>
                  <input
                    type="checkbox"
                    checked={allergens.includes(a)}
                    onChange={() => toggleAllergen(a)}
                  />
                  {a}
                </label>
              ))}
            </div>
          </div>
          <div className="field">
            <label htmlFor="budget">Budget (₹, server asks again above it)</label>
            <input
              id="budget"
              type="number"
              min={1}
              value={budget}
              onChange={(e) => setBudget(Number(e.target.value))}
            />
          </div>
          <button className="btn" disabled={busy} onClick={generateToken}>
            {busy ? "Generating…" : "Generate my token"}
          </button>
          {error && <p className="error">{error}</p>}
          {token && (
            <div className="preview" style={{ marginTop: 0 }}>
              <p style={{ marginTop: 0 }}>
                <b>Your token</b> (expires in 7 days — keep it private):
              </p>
              <p>
                <code style={{ wordBreak: "break-all" }}>{token}</code>
              </p>
              <div className="row">
                <button className="btn" onClick={() => copy("token", token)}>
                  {copied === "token" ? "Copied ✓" : "Copy token"}
                </button>
                <button
                  className="btn ghost"
                  onClick={() =>
                    copy("header", `Authorization: Bearer ${token}`)
                  }
                >
                  {copied === "header" ? "Copied ✓" : "Copy header line"}
                </button>
              </div>
              <p className="muted">
                Add it as the <code>Authorization: Bearer &lt;token&gt;</code>{" "}
                header in your MCP client, with the same MCP URL above.
              </p>
            </div>
          )}
        </fieldset>
      </section>
    </main>
  );
}
