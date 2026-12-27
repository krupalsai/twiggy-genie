"use client";

import { useEffect, useState } from "react";
import { FoodArt } from "./FoodArt";
import { dishImage } from "@/lib/food-images";
import { vegLabel } from "@/lib/explore";
import type { MealPairing, PairingResult } from "@/lib/pairings";

export type PairingSelection = { dish_id: string; cart_version: string; total_inr: number };

export function CartPairings({ token, messages, busy, onAdd }: {
  token: string;
  messages: string[];
  busy: boolean;
  onAdd: (selection: PairingSelection, dish: MealPairing) => Promise<string | null>;
}) {
  const [result, setResult] = useState<PairingResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [addError, setAddError] = useState<string | null>(null);
  const context = JSON.stringify(messages);

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    setResult(null);
    setFailed(false);
    fetch("/api/cart/recommendations", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: JSON.parse(context) }),
      signal: controller.signal,
    }).then(async r => {
      if (!r.ok) throw new Error("Could not load recommendations");
      const data: PairingResult = await r.json();
      if (!controller.signal.aborted) setResult(data);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [token, context, retry, busy]);

  return (
    <section className="pairing-panel" aria-label="Meal recommendations">
      <div className="pairing-heading">
        <div>
          <h3>Complete your meal</h3>
          <p>From the same restaurant</p>
        </div>
        {result?.remaining_budget_inr !== null && result?.remaining_budget_inr !== undefined &&
          <span className="pairing-budget">₹{result.remaining_budget_inr} left</span>}
      </div>
      {addError && <p className="error" role="alert">{addError}</p>}
      {failed ? <div className="pairing-empty">
        <span>Recommendations unavailable.</span>
        <button className="btn sm ghost" onClick={() => setRetry(n => n + 1)} disabled={busy}>Retry</button>
      </div> : !result ? <p className="pairing-empty" role="status">Finding meal pairings…</p> : result.recommendations.length === 0 ? (
        <p className="pairing-empty">{result.message}</p>
      ) : (
        <div className="pairing-grid">
          {result.recommendations.map(d => (
            <article className="pairing-item" key={d.id}>
              <FoodArt id={d.id} variant="thumb" photo={d.image_url ?? dishImage(d.name)} label={d.name} />
              <div className="pairing-item-body">
                <h4><span className={`veg-dot ${d.veg_type}`} aria-hidden="true" /> {d.name}</h4>
                <p className="pairing-reason">{d.reason}</p>
                <p className="pairing-meta">{vegLabel(d.veg_type)} · ₹{d.price} · ★ {d.rating.toFixed(1)}</p>
                <p className="pairing-total">Cart ₹{d.combined_total_inr} · ~{d.combined_eta_minutes} min</p>
                {d.allergens.length > 0 && <p className="pairing-allergens">Contains {d.allergens.join(", ")}</p>}
              </div>
              <button className="btn sm pairing-add" aria-label={`Add recommended ${d.name}`}
                disabled={busy || !result.cart_version}
                onClick={() => {
                  if (!result.cart_version) return;
                  setAddError(null);
                  void onAdd({ dish_id: d.id, cart_version: result.cart_version, total_inr: d.combined_total_inr }, d)
                    .then(setAddError).finally(() => setRetry(n => n + 1));
                }}>+ Add</button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
