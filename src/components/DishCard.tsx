import { FoodArt } from "@/components/FoodArt";
import { spiceLabel, vegLabel, type DishCardData } from "@/lib/explore";
import { dishImage } from "@/lib/food-images";

export function DishCard({
  dish,
  busy,
  onAdd,
}: {
  dish: DishCardData;
  busy: boolean;
  onAdd: (dish: DishCardData) => void;
}) {
  const d = dish;
  return (
    <article className={`dcard${d.safe_for_you ? "" : " dcard-blocked"}`}>
      <FoodArt id={d.id} variant="thumb" photo={d.image_url ?? dishImage(d.name)} label={d.name} />
      <div className="dcard-body">
        <div className="dcard-top">
          <span className={`veg-dot ${d.veg_type}`} aria-hidden="true" />
          <h4>{d.name}</h4>
        </div>
        <p className="dcard-meta">
          ₹{d.price} · {spiceLabel(d.spice_level)} · ★ {d.rating.toFixed(1)}
          {d.jain_friendly ? " · Jain ok" : ""}
        </p>
        <p className="dcard-tags">
          <span className={`tag-veg ${d.veg_type}`}>{vegLabel(d.veg_type)}</span>
          {d.allergens.length > 0 && <span className="tag-allergen">has {d.allergens.join(", ")}</span>}
        </p>
        {!d.safe_for_you && d.blocked_reason && (
          <p className="dcard-reason">{d.blocked_reason}</p>
        )}
      </div>
      <button
        className="btn sm dcard-add"
        disabled={busy || !d.safe_for_you}
        onClick={() => onAdd(d)}
      >
        {d.safe_for_you ? "Add" : "Not for you"}
      </button>
    </article>
  );
}
