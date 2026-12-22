import { FoodArt } from "@/components/FoodArt";
import { priceBandLabel, type RestaurantCardData } from "@/lib/explore";

export function RestaurantCard({
  restaurant,
  onOpen,
}: {
  restaurant: RestaurantCardData;
  onOpen: () => void;
}) {
  const r = restaurant;
  return (
    <button className="rcard" onClick={onOpen} aria-label={`Open ${r.name} menu`}>
      <FoodArt id={r.id} variant="card" label={`${r.name} — generated artwork`} />
      <div className="rcard-body">
        <div className="rcard-top">
          <h3>{r.name}</h3>
          <span className="rate-pill">★ {r.rating.toFixed(1)}</span>
        </div>
        <p className="rcard-meta">
          {r.cuisine} · {priceBandLabel(r.price_band)} · ~{r.eta_minutes} min
        </p>
        <div className="rcard-foot">
          <span className="tag-safe">{r.safe_dish_count} safe for you</span>
          {r.min_safe_price_inr != null && (
            <span className="rcard-from">from ₹{r.min_safe_price_inr}</span>
          )}
        </div>
      </div>
    </button>
  );
}
