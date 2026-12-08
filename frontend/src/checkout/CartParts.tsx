import { Icon } from "../landing/icons";
import { productImage } from "./ShopCatalog";
import { formatPaise, type CatalogPack, type DeliveryPreferences } from "./residentApi";

export type ShopView = "shop" | "cart" | "checkout" | "orders";

/** Shop, Cart and Orders: a top tab row on wide screens, a bottom tab bar on phones. */
export function ShopNavigation({ view, count, go }: { view: ShopView; count: number; go: (view: ShopView) => void }) {
  return (
    <nav className="shop-tabs" aria-label="Shop sections">
      <button type="button" aria-current={view === "shop" ? "page" : undefined} onClick={() => go("shop")}>
        <Icon name="leaf" size={20} />Shop
      </button>
      <button type="button" aria-current={view === "cart" || view === "checkout" ? "page" : undefined} onClick={() => go("cart")}>
        <Icon name="cart" size={20} />Cart{count > 0 && <span className="shop-tab-count">{count}</span>}
        <span className="sr-only"> ({count} {count === 1 ? "item" : "items"})</span>
      </button>
      <button type="button" aria-current={view === "orders" ? "page" : undefined} onClick={() => go("orders")}>
        <Icon name="receipt" size={20} />Orders
      </button>
    </nav>
  );
}

export interface CartRow {
  pack: CatalogPack;
  quantity: number;
}

export function CartItems({ lines, available, editable, change }: {
  lines: CartRow[];
  available: (pack: CatalogPack) => number;
  editable: boolean;
  change: (pack: CatalogPack, quantity: number) => void;
}) {
  return (
    <ul className="cart-items" aria-label="Items in your cart">
      {lines.map(({ pack, quantity }) => {
        const maximum = available(pack);
        return (
          <li key={pack.id}>
            <img src={productImage(pack)} alt="" loading="lazy" />
            <div className="cart-item-body">
              {pack.origin && <span className="shop-badge">{pack.origin}</span>}
              <strong>{pack.product_name}</strong>
              <p className="shop-muted">Pack size: {pack.name}{quantity > maximum && <span className="cart-short"> · only {maximum} left, update quantity</span>}</p>
            </div>
            <div className="shop-quantity">
              <button type="button" className="shop-outline" aria-label={"Remove one " + pack.name + " of " + pack.product_name}
                disabled={!editable} onClick={() => change(pack, quantity - 1)}>−</button>
              <span aria-label={"Quantity " + quantity}>{quantity}</span>
              <button type="button" className="shop-outline" aria-label={"Add one " + pack.name + " of " + pack.product_name}
                disabled={!editable || quantity >= maximum} onClick={() => change(pack, quantity + 1)}>+</button>
            </div>
            <strong className="cart-line-total">{formatPaise(pack.price_paise * quantity)}</strong>
            <button type="button" className="cart-remove" aria-label={"Remove " + pack.product_name + " " + pack.name + " from cart"}
              disabled={!editable} onClick={() => change(pack, 0)}>Remove</button>
          </li>
        );
      })}
    </ul>
  );
}

const handoverOptions: Array<{ value: DeliveryPreferences["handover"]; title: string; text: string }> = [
  { value: "doorstep", title: "Doorstep drop", text: "Delivered to your flat door." },
  { value: "lobby", title: "Tower lobby crate", text: "Collect from your tower's crate at your convenience." },
  { value: "security", title: "Leave with security", text: "Handed to the gate or security desk." },
];

const unavailableOptions: Array<{ value: DeliveryPreferences["if_unavailable"]; title: string; text: string }> = [
  { value: "refund", title: "Auto-refund unavailable items", text: "Refunded to your original payment method." },
  { value: "call", title: "Call me first", text: "Our team calls before changing your order." },
];

/** Handover and quality-check choices, stored on the order for the warehouse and the driver. */
export function PreferenceFields({ value, disabled, change }: {
  value: DeliveryPreferences;
  disabled: boolean;
  change: (next: DeliveryPreferences) => void;
}) {
  return (
    <>
      <fieldset className="cart-choices" disabled={disabled}>
        <legend>Handover preference</legend>
        <div className="cart-choice-grid">
        {handoverOptions.map((option) => (
          <label key={option.value} className={value.handover === option.value ? "is-selected" : undefined}>
            <input type="radio" name="handover" value={option.value} checked={value.handover === option.value}
              onChange={() => change({ ...value, handover: option.value })} />
            <span><strong>{option.title}</strong>{option.text}</span>
          </label>
        ))}
        </div>
      </fieldset>
      <label className="cart-note">
        Gate pass or security note (optional)
        <input value={value.handover_note} maxLength={200} disabled={disabled} placeholder="e.g., MyGate passcode, or leave with Tower B security"
          onChange={(event) => change({ ...value, handover_note: event.currentTarget.value })} />
      </label>
      <fieldset className="cart-choices" disabled={disabled}>
        <legend>If a farm item fails quality check or is unavailable</legend>
        <div className="cart-choice-grid">
        {unavailableOptions.map((option) => (
          <label key={option.value} className={value.if_unavailable === option.value ? "is-selected" : undefined}>
            <input type="radio" name="if_unavailable" value={option.value} checked={value.if_unavailable === option.value}
              onChange={() => change({ ...value, if_unavailable: option.value })} />
            <span><strong>{option.title}</strong>{option.text}</span>
          </label>
        ))}
        </div>
      </fieldset>
    </>
  );
}

export function preferenceSummary(value: DeliveryPreferences) {
  const handover = handoverOptions.find((option) => option.value === value.handover)?.title ?? value.handover;
  const unavailable = value.if_unavailable === "call" ? "Call me about unavailable items" : "Auto-refund unavailable items";
  return [handover + (value.handover_note.trim() ? " · " + value.handover_note.trim() : ""), unavailable];
}
