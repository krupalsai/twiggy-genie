"use client";

import { useEffect, useState } from "react";
import type { Order } from "@/lib/types";

type Tracked = Order & { minutes_remaining?: number };
const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
const labels = ["Placed", "Accepted", "Preparing", "On the way", "Delivered"];

export function OrderHistory({ token, onUsual }: {token: string; onUsual: () => void}) {
  const [orders, setOrders] = useState<Tracked[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [cancelling, setCancelling] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const get = async (path: string) => {
      const response = await fetch(path, {headers:{Authorization: "Bearer " + token}, cache:"no-store", signal:controller.signal});
      if (!response.ok) throw Error(response.status === 401 ? "Session expired. Restart your demo profile." : "Could not refresh orders.");
      return response.json();
    };
    const load = async () => {
      try {
        const { orders: rows } = await get("/api/orders") as {orders: Order[]};
        const recent = rows.sort((a,b) => b.placed_at.localeCompare(a.placed_at)).slice(0, 10);
        const next = await Promise.all(recent.map(async order => {
          if (order.status === "DELIVERED" || order.status === "CANCELLED") return order;
          return (await get("/api/orders/" + encodeURIComponent(order.id))).order as Tracked;
        }));
        if (active) {setOrders(next);setError("");}
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Could not refresh orders.");
      } finally {
        if (active) {setLoading(false);timer = setTimeout(load, 10000);}
      }
    };
    void load();
    return () => {active = false; clearTimeout(timer);controller.abort();};
  }, [token, refresh]);

  async function cancel(id: string) {
    if (cancelling || !window.confirm("Cancel this simulated order?")) return;
    setCancelling(id);
    try {
      const res = await fetch("/api/orders/" + encodeURIComponent(id) + "/cancel", {method:"POST",headers:{Authorization:"Bearer "+token}});
      if (!res.ok) {const body=await res.json().catch(()=>null);throw Error(body?.error?.message || "Cancellation could not be confirmed.");}
      setRefresh(v=>v+1);
    } catch(e) {setError(e instanceof Error ? e.message : "Cancellation could not be confirmed.");}
    finally {setCancelling(null);}
  }

  return <section className="card order-history">
    <div className="order-heading">
      <div><h2>Your orders</h2><p className="muted">Simulated only · status refreshes every 10 seconds</p></div>
      <button className="btn ghost sm" onClick={onUsual}>Ask for my usual</button>
    </div>
    {error && <p role="alert" className="error">{error} <button className="chip" onClick={()=>setRefresh(v=>v+1)}>Retry</button></p>}
    {loading ? <p role="status">Loading orders…</p> : !orders.length && !error ? <p className="muted">No orders yet. Your confirmed orders will appear here.</p> : null}
    {orders.map(order => {
      const step = stages.indexOf(order.status as typeof stages[number]);
      return <article className="order-record" key={order.id}>
        <div className="order-heading">
          <div><strong>{order.items.map(i=>i.qty+" × "+i.name).join(", ")}</strong><p className="muted">{new Date(order.placed_at).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</p></div>
          <strong>₹{order.total_inr}</strong>
        </div>
        {order.status === "CANCELLED" ? <p>Cancelled</p> : <ol className="order-stages" aria-label={"Order status: "+order.status}>
          {labels.map((label,index)=><li key={label} className={index<=step?"reached":""} aria-current={index===step?"step":undefined}><span className="order-stage-dot" />{label}</li>)}
        </ol>}
        <div className="order-heading">
          <span className="muted">{order.minutes_remaining !== undefined && order.status !== "DELIVERED" && order.status !== "CANCELLED" ? "~"+order.minutes_remaining+" min remaining" : order.status === "DELIVERED" ? "Delivered" : ""}</span>
          {["PLACED","ACCEPTED"].includes(order.status) && <button className="btn sm ghost" disabled={cancelling!==null} onClick={()=>void cancel(order.id)}>Cancel order</button>}
        </div>
        <details className="order-ref"><summary>Order reference</summary><code>{order.id}</code></details>
      </article>;
    })}
  </section>;
}
