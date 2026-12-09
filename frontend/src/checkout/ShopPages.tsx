import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { csrfToken } from "../api/session";
import { formatIndiaTime } from "../campaigns/campaign";
import { Icon, type IconName } from "../landing/icons";
import { supportEmail } from "../landing/siteLinks";
import {
  categories, groupProducts, productImage, ProductCard,
  type CartControls, type CategoryFilter, type Favourites, type ProductGroup,
} from "./ShopCatalog";
import {
  formatPaise, formatWindow, shopError, shopRequest, ticketCategoryLabel, ticketStatusLabel,
  type CatalogPack, type DeliveryPreferences, type DeliveryWindow, type ResidentAccount, type ResidentOrder,
  type SavedBasket, type SupportTicket, type TicketCategory,
} from "./residentApi";
import type { ShopView } from "./CartParts";
import type { ResidentExtras, TicketDraft } from "./useResidentExtras";

const categoryImages: Record<string, string> = {
  vegetables: "/landing/produce-okra.jpg",
  fruits: "/landing/produce-mango.jpg",
  leafy: "/landing/join-basket.jpg",
  roots: "/landing/produce.jpg",
  herbs: "/landing/home-farm.jpg",
  staples: "/landing/home-crates.jpg",
};

const categoryNotes: Record<string, string> = {
  vegetables: "Everyday farm vegetables harvested for your delivery day.",
  fruits: "Tree-ripened seasonal fruit picked close to delivery.",
  leafy: "Spinach, methi and greens cut the morning before.",
  roots: "Potatoes, onions, carrots and beets, washed and graded.",
  herbs: "Coriander, mint and curry leaves in small bunches.",
  staples: "Millets, pulses and pantry staples from farmer groups.",
};

function Panel({ title, id, action, children, className = "" }: {
  title: string; id: string; action?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section className={"shop-panel-card " + className} aria-labelledby={id}>
      <div className="shop-panel-head">
        <h2 id={id}>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function PanelIcon({ name }: { name: IconName }) {
  return <span className="shop-panel-icon" aria-hidden="true"><Icon name={name} size={22} /></span>;
}

/* ---------- Home ---------- */

/** The home banner, or the closed-window notice when nothing can be ordered right now. */
export function ShopHero({ apartment, nextWindow, browse, orders }: {
  apartment: string; nextWindow?: DeliveryWindow; browse: () => void; orders: () => void;
}) {
  if (!nextWindow) {
    return (
      <section className="shop-hero shop-hero--closed" aria-labelledby="shop-hero-title">
        <div className="shop-hero-text">
          <p className="shop-hero-eyebrow"><Icon name="clock" size={18} /> Ordering window closed</p>
          <h2 id="shop-hero-title">No delivery is open for ordering right now</h2>
          <p>Farmers harvest only for confirmed community orders. The next ordering window for {apartment} opens once your
            apartment&rsquo;s next delivery is scheduled.</p>
          <div className="shop-hero-actions">
            <button type="button" onClick={orders}>View my orders</button>
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className="shop-hero" aria-labelledby="shop-hero-title">
      <div className="shop-hero-text">
        <p className="shop-hero-eyebrow"><Icon name="leaf" size={18} /> Direct from partner farms</p>
        <h2 id="shop-hero-title">Fresh farm harvest for {apartment}</h2>
        <p>Harvested for your community&rsquo;s order and delivered {formatWindow(nextWindow)}. Every crate is traceable to the farm.</p>
        <div className="shop-hero-actions">
          <button type="button" onClick={browse}>Explore this week&rsquo;s harvest</button>
        </div>
      </div>
      <img className="shop-hero-image" src="/landing/home-crates.jpg" alt="" />
    </section>
  );
}

/** A compact row with its own quick-add button, so it never repeats the catalog's Add button names. */
function QuickRow({ pack, cart, open }: { pack: CatalogPack; cart: CartControls; open: () => void }) {
  const count = cart.quantity(pack);
  return (
    <li className="shop-quick">
      <img src={productImage(pack)} alt="" loading="lazy" />
      <span className="shop-quick-text">
        <button type="button" className="shop-card-open" onClick={open}>{pack.product_name}</button>
        <small>{pack.name} · {formatPaise(pack.price_paise)}{count > 0 && ` · ${count} in cart`}</small>
      </span>
      {pack.available_packs > 0 ? (
        <button type="button" className="shop-add" aria-label={`Quick add ${pack.product_name} (${pack.name})`}
          disabled={!cart.canEdit || count >= pack.available_packs} onClick={() => cart.change(pack, count + 1)}>+ Add</button>
      ) : <span className="shop-sold-out">Out this week</span>}
    </li>
  );
}

function recentPacks(history: ResidentOrder[], packs: CatalogPack[]) {
  const seen = new Set<number>();
  const found: CatalogPack[] = [];
  for (const order of history) {
    for (const item of order.items) {
      const pack = packs.find((entry) => entry.id === item.pack_id);
      if (pack && !seen.has(pack.id)) {
        seen.add(pack.id);
        found.push(pack);
      }
    }
  }
  return found;
}

/** Recently ordered, favourites and the next weekly basket, each one tap from the cart. */
export function HomeShelves({ history, packs, cart, favourites, baskets, open, addBasket, go }: {
  history: ResidentOrder[];
  packs: CatalogPack[];
  cart: CartControls;
  favourites: Set<number> | null;
  baskets: SavedBasket[] | null;
  open: (pack: CatalogPack) => void;
  addBasket: (basket: SavedBasket) => void;
  go: (view: ShopView) => void;
}) {
  const recent = recentPacks(history, packs).slice(0, 3);
  const loved = favourites ? groupProducts(packs).filter((group) => group.lead.product_id !== undefined && favourites.has(group.lead.product_id)).slice(0, 3) : [];
  const basket = baskets?.find((entry) => entry.active);
  if (!recent.length && !favourites && !baskets) return null;
  return (
    <div className="shop-shelves">
      <Panel title="Recently ordered" id="shelf-recent" action={history.length > 0 && <button type="button" className="shop-link" onClick={() => go("orders")}>All orders</button>}>
        {recent.length ? <ul className="shop-quick-list">{recent.map((pack) => <QuickRow key={pack.id} pack={pack} cart={cart} open={() => open(pack)} />)}</ul>
          : <p className="shop-muted">Your past orders will appear here for quick reordering.</p>}
      </Panel>
      {favourites && (
        <Panel title="Your favourites" id="shelf-favourites" action={<button type="button" className="shop-link" onClick={() => go("favorites")}>See all</button>}>
          {loved.length ? <ul className="shop-quick-list">{loved.map((group) => <QuickRow key={group.key} pack={group.lead} cart={cart} open={() => open(group.lead)} />)}</ul>
            : <p className="shop-muted">Tap the heart on any product to keep it here.</p>}
        </Panel>
      )}
      {baskets && (
        <Panel title="Weekly basket" id="shelf-basket" className="shop-panel-card--accent"
          action={<button type="button" className="shop-link" onClick={() => go("favorites")}>Manage</button>}>
          {basket ? (
            <>
              <p className="shop-basket-name">{basket.name}</p>
              <p className="shop-muted">{basket.items.length} {basket.items.length === 1 ? "item" : "items"} · about {formatPaise(basket.estimated_total_paise)}</p>
              <button type="button" disabled={!cart.canEdit} onClick={() => addBasket(basket)}>Add basket to cart</button>
            </>
          ) : <p className="shop-muted">Save a cart as a weekly basket to refill it in one tap.</p>}
        </Panel>
      )}
    </div>
  );
}

/* ---------- Categories ---------- */

export function CategoriesPage({ packs, choose, extras }: {
  packs: CatalogPack[]; choose: (category: CategoryFilter) => void; extras: ResidentExtras;
}) {
  const products = groupProducts(packs);
  return (
    <section className="shop-page" aria-labelledby="categories-title">
      <header className="shop-page-head">
        <h2 id="categories-title" tabIndex={-1}>Categories</h2>
        <p className="shop-muted">Fresh, traceable produce harvested for your community&rsquo;s next delivery.</p>
      </header>
      <ul className="shop-category-grid">
        {categories.map(({ id, label }) => {
          const count = products.filter((group) => group.lead.category === id).length;
          return (
            <li key={id}>
              <button type="button" className="shop-category-tile" disabled={!count} onClick={() => choose(id)}
                aria-label={`${label}, ${count ? count + (count === 1 ? " product" : " products") : "coming soon"}`}>
                <img src={categoryImages[id]} alt="" loading="lazy" />
                <span className="shop-category-text">
                  <strong>{label}</strong>
                  <small>{categoryNotes[id]}</small>
                  <span className="shop-category-count">{count ? `${count} ${count === 1 ? "product" : "products"}` : "Coming soon"}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {extras.tickets && <ProduceRequest extras={extras} />}
    </section>
  );
}

/** Asks the procurement team to source something the shop does not list, as a support request. */
export function ProduceRequest({ extras }: { extras: ResidentExtras }) {
  const [item, setItem] = useState("");
  const [quantity, setQuantity] = useState("");
  const [state, setState] = useState<{ busy: boolean; message: string; error: string }>({ busy: false, message: "", error: "" });
  const [key, setKey] = useState(() => crypto.randomUUID());

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item.trim()) return;
    setState({ busy: true, message: "", error: "" });
    try {
      await extras.createTicket({
        category: "other", subject: "Produce request: " + item.trim(),
        description: `Please source ${item.trim()} for our community.${quantity.trim() ? " Preferred weekly quantity: " + quantity.trim() + "." : ""}`,
      }, key);
      setItem("");
      setQuantity("");
      setKey(crypto.randomUUID());
      setState({ busy: false, message: "Request sent. Our procurement team reviews requests before each harvest cycle.", error: "" });
    } catch (cause) {
      setState({ busy: false, message: "", error: shopError(cause) });
    }
  }

  return (
    <section className="shop-panel-card shop-request" aria-labelledby="produce-request-title">
      <div className="shop-panel-head">
        <PanelIcon name="basket" />
        <div>
          <h2 id="produce-request-title">Request unavailable produce</h2>
          <p className="shop-muted">Looking for a regional variety or seasonal item? Ask our farm partners to grow or source it.</p>
        </div>
      </div>
      <form className="shop-request-form" onSubmit={submit}>
        <label>Produce name<input value={item} maxLength={80} required placeholder="e.g., Gongura leaves, red bananas" onChange={(event) => setItem(event.currentTarget.value)} /></label>
        <label>Preferred weekly quantity (optional)<input value={quantity} maxLength={40} placeholder="e.g., 500 g a week" onChange={(event) => setQuantity(event.currentTarget.value)} /></label>
        <button type="submit" disabled={state.busy}>{state.busy ? "Sending…" : "Send request"}</button>
      </form>
      {state.message && <p className="shop-success" role="status">{state.message}</p>}
      {state.error && <p className="shop-feedback" role="alert">{state.error}</p>}
    </section>
  );
}

/* ---------- Favourites & weekly baskets ---------- */

function frequentProducts(history: ResidentOrder[], products: ProductGroup[]) {
  const counts = new Map<string, number>();
  for (const order of history) {
    if (order.status === "cancelled") continue;
    for (const item of order.items) counts.set(item.product_name, (counts.get(item.product_name) ?? 0) + 1);
  }
  return products.filter((group) => (counts.get(group.name) ?? 0) > 0)
    .sort((a, b) => (counts.get(b.name) ?? 0) - (counts.get(a.name) ?? 0)).slice(0, 4);
}

function BasketCard({ basket, extras, canEdit, addBasket }: {
  basket: SavedBasket; extras: ResidentExtras; canEdit: boolean; addBasket: (basket: SavedBasket) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const unavailable = basket.items.filter((item) => !item.available).length;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(shopError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="basket-card" aria-label={basket.name}>
      <div className="basket-card-head">
        <div>
          <h3>{basket.name}</h3>
          <p className="shop-muted">{basket.apartment_name}</p>
        </div>
        <span className={"order-badge " + (basket.active ? "order-badge--done" : "order-badge--closed")}>{basket.active ? "Active" : "Paused"}</span>
      </div>
      <ul className="basket-items">
        {basket.items.map((item) => (
          <li key={item.pack_id} className={item.available ? undefined : "is-unavailable"}>
            {item.product_name} · {item.name} × {item.quantity}{!item.available && " · not listed this week"}
          </li>
        ))}
      </ul>
      <dl className="basket-facts">
        <div><dt>Estimated total</dt><dd>{formatPaise(basket.estimated_total_paise)}</dd></div>
        <div><dt>Updated</dt><dd>{formatIndiaTime(basket.updated_at)}</dd></div>
      </dl>
      {unavailable > 0 && <p className="shop-muted">{unavailable} {unavailable === 1 ? "item isn’t" : "items aren’t"} listed this week and won’t be added.</p>}
      {error && <p className="shop-feedback" role="alert">{error}</p>}
      <div className="shop-buttons">
        <button type="button" disabled={!canEdit || !basket.active || busy} onClick={() => addBasket(basket)}>Add basket to cart</button>
        <button type="button" className="shop-outline" disabled={busy} onClick={() => void run(() => extras.updateBasket(basket.id, { active: !basket.active }))}>
          {basket.active ? "Pause" : "Resume"}
        </button>
        {confirming ? (
          <>
            <button type="button" className="shop-danger" disabled={busy} onClick={() => void run(() => extras.deleteBasket(basket.id))}>Delete basket</button>
            <button type="button" className="shop-link" disabled={busy} onClick={() => setConfirming(false)}>Keep</button>
          </>
        ) : <button type="button" className="shop-link" disabled={busy} onClick={() => setConfirming(true)}>Delete</button>}
      </div>
    </li>
  );
}

export function FavoritesPage({ packs, history, cart, extras, open, addBasket, go }: {
  packs: CatalogPack[];
  history: ResidentOrder[];
  cart: CartControls;
  extras: ResidentExtras;
  open: (group: ProductGroup) => void;
  addBasket: (basket: SavedBasket) => void;
  go: (view: ShopView) => void;
}) {
  const products = groupProducts(packs);
  const favourites: Favourites = { ids: extras.favorites, toggle: (id) => void extras.toggleFavorite(id) };
  const loved = extras.favorites ? products.filter((group) => group.lead.product_id !== undefined && extras.favorites!.has(group.lead.product_id)) : [];
  const frequent = frequentProducts(history, products);
  return (
    <section className="shop-page" aria-labelledby="favorites-title">
      <header className="shop-page-head">
        <h2 id="favorites-title" tabIndex={-1}>Favourites &amp; weekly baskets</h2>
        <p className="shop-muted">Saved produce, your most-ordered items and baskets you can refill in one tap.</p>
      </header>
      {frequent.length > 0 && (
        <section aria-labelledby="frequent-title" className="shop-section">
          <h3 id="frequent-title">Frequently purchased</h3>
          <ul className="shop-grid">{frequent.map((group) => <ProductCard key={group.key} group={group} cart={cart} favourites={favourites} open={open} />)}</ul>
        </section>
      )}
      <section aria-labelledby="loved-title" className="shop-section">
        <h3 id="loved-title">Your favourites</h3>
        {!extras.favorites && <p className="shop-feedback">Favourites are unavailable right now.</p>}
        {extras.favorites && loved.length === 0 && (
          <div className="cart-empty">
            <p><strong>No favourites yet</strong></p>
            <p className="shop-muted">Tap the heart on any product to save it here.</p>
            <button type="button" onClick={() => go("shop")}>Browse this week&rsquo;s harvest</button>
          </div>
        )}
        {loved.length > 0 && <ul className="shop-grid">{loved.map((group) => <ProductCard key={group.key} group={group} cart={cart} favourites={favourites} open={open} />)}</ul>}
      </section>
      <section aria-labelledby="baskets-title" className="shop-section">
        <h3 id="baskets-title">Weekly baskets</h3>
        <p className="shop-muted">Baskets never order on their own. Add one to your cart each week, then check out before the cutoff.</p>
        {!extras.baskets && <p className="shop-feedback">Saved baskets are unavailable right now.</p>}
        {extras.baskets?.length === 0 && (
          <div className="cart-empty">
            <p><strong>No weekly baskets yet</strong></p>
            <p className="shop-muted">Fill your cart, then choose &ldquo;Save as weekly basket&rdquo; on the cart page.</p>
            <button type="button" onClick={() => go("cart")}>Go to cart</button>
          </div>
        )}
        {!!extras.baskets?.length && (
          <ul className="basket-list">
            {extras.baskets.map((basket) => <BasketCard key={basket.id} basket={basket} extras={extras} canEdit={cart.canEdit} addBasket={addBasket} />)}
          </ul>
        )}
      </section>
      {extras.tickets && <ProduceRequest extras={extras} />}
    </section>
  );
}

/* ---------- Account ---------- */

const defaultsKey = "farm2apt-delivery-defaults";

export function savedDeliveryDefaults(): Partial<DeliveryPreferences> {
  try {
    const value = JSON.parse(localStorage.getItem(defaultsKey) ?? "{}") as Partial<DeliveryPreferences>;
    const handover = ["doorstep", "lobby", "security"].includes(value.handover ?? "") ? value.handover : undefined;
    const unavailable = ["refund", "call"].includes(value.if_unavailable ?? "") ? value.if_unavailable : undefined;
    return { ...(handover && { handover }), ...(unavailable && { if_unavailable: unavailable }) };
  } catch {
    return {};
  }
}

function initials(name: string) {
  return name.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";
}

function NotificationToggle() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    shopRequest<{ enabled: boolean }>("notifications/preferences/", { signal: controller.signal })
      .then((value) => setEnabled(value.enabled), () => { if (!controller.signal.aborted) setEnabled(null); });
    return () => controller.abort();
  }, []);
  if (enabled === null) return <p className="shop-muted">Order updates are sent by your apartment coordinator for now.</p>;

  async function change(next: boolean) {
    setBusy(true);
    setError("");
    try {
      const saved = await fetch("/api/v1/notifications/preferences/", {
        method: "PUT", headers: { "Content-Type": "application/json", "X-CSRFToken": await csrfToken() },
        body: JSON.stringify({ enabled: next }),
      });
      if (!saved.ok) throw new Error(saved.status === 403 ? "Notification preferences can’t be changed in this environment." : "Could not save your preference.");
      setEnabled(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your preference.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <label className="shop-switch">
        <input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => void change(event.currentTarget.checked)} />
        <span><strong>Order updates</strong> Messages when your order is packed, out for delivery and delivered.</span>
      </label>
      {error && <p className="shop-feedback" role="alert">{error}</p>}
    </>
  );
}

const handoverLabels: Record<DeliveryPreferences["handover"], string> = {
  doorstep: "Doorstep drop", lobby: "Tower lobby crate", security: "Leave with security",
};

export function AccountPage({ account, communities, ordersCount, favouritesCount, basketsCount, defaults, saveDefaults, go }: {
  account: ResidentAccount | null;
  favouritesCount?: number;
  basketsCount?: number;
  communities: Array<{ id: number; name: string }>;
  ordersCount: number;
  defaults: DeliveryPreferences;
  saveDefaults: (value: DeliveryPreferences) => void;
  go: (view: ShopView) => void;
}) {
  const [saved, setSaved] = useState(false);
  const name = account?.name || account?.username || "Resident";
  const homes = account?.homes.length ? account.homes : communities.map((home) => ({
    apartment_id: home.id, name: home.name, locality: "", city: "", tower: "", flat_number: "",
  }));
  return (
    <section className="shop-page" aria-labelledby="account-title">
      <header className="shop-page-head">
        <h2 id="account-title" tabIndex={-1}>Account &amp; preferences</h2>
        <p className="shop-muted">Your profile, apartment membership and delivery defaults.</p>
      </header>
      <div className="account-grid">
        <section className="shop-panel-card account-profile" aria-label="Profile">
          <span className="account-avatar" aria-hidden="true">{initials(name)}</span>
          <div>
            <p className="account-name">{name}</p>
            {account && <p className="shop-muted">@{account.username}{account.email && " · " + account.email}</p>}
          </div>
          <dl className="account-stats">
            {account?.member_since && <div><dt>Member since</dt><dd>{new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(new Date(account.member_since))}</dd></div>}
            <div><dt>Total orders</dt><dd>{ordersCount}</dd></div>
            {favouritesCount !== undefined && <div><dt>Favourites</dt><dd>{favouritesCount}</dd></div>}
            {basketsCount !== undefined && <div><dt>Weekly baskets</dt><dd>{basketsCount}</dd></div>}
          </dl>
        </section>
        <Panel title="Verified apartment membership" id="account-homes">
          <ul className="account-homes">
            {homes.map((home) => (
              <li key={home.apartment_id}>
                <PanelIcon name="apartment" />
                <span>
                  <strong>{home.name}</strong>
                  {(home.tower || home.flat_number) && <small>{[home.tower && "Tower " + home.tower, home.flat_number && "Flat " + home.flat_number].filter(Boolean).join(" · ")}</small>}
                  {(home.locality || home.city) && <small>{[home.locality, home.city].filter(Boolean).join(", ")}</small>}
                </span>
                <span className="order-badge order-badge--done">Verified</span>
              </li>
            ))}
          </ul>
          <p className="shop-muted">Moving flats? Contact <a href={"mailto:" + supportEmail}>{supportEmail}</a> and your coordinator will update it.</p>
        </Panel>
        <Panel title="Delivery defaults" id="account-defaults">
          <p className="shop-muted">Used to pre-fill checkout. Saved on this device.</p>
          <fieldset className="cart-choices">
            <legend>Default handover</legend>
            <div className="cart-choice-grid">
              {(Object.keys(handoverLabels) as DeliveryPreferences["handover"][]).map((value) => (
                <label key={value} className={defaults.handover === value ? "is-selected" : undefined}>
                  <input type="radio" name="default-handover" checked={defaults.handover === value} onChange={() => {
                    saveDefaults({ ...defaults, handover: value });
                    setSaved(true);
                  }} />
                  <span><strong>{handoverLabels[value]}</strong></span>
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="cart-choices">
            <legend>If an item is unavailable</legend>
            <div className="cart-choice-grid">
              {([["refund", "Auto-refund it"], ["call", "Call me first"]] as const).map(([value, label]) => (
                <label key={value} className={defaults.if_unavailable === value ? "is-selected" : undefined}>
                  <input type="radio" name="default-unavailable" checked={defaults.if_unavailable === value} onChange={() => {
                    saveDefaults({ ...defaults, if_unavailable: value });
                    setSaved(true);
                  }} />
                  <span><strong>{label}</strong></span>
                </label>
              ))}
            </div>
          </fieldset>
          {saved && <p className="shop-success" role="status">Delivery defaults saved.</p>}
        </Panel>
        <Panel title="Notifications" id="account-notifications">
          <NotificationToggle />
        </Panel>
        <nav className="account-links" aria-label="More">
          <button type="button" onClick={() => go("orders")}><Icon name="receipt" size={20} />My orders</button>
          <button type="button" onClick={() => go("favorites")}><Icon name="heartOutline" size={20} />Favourites &amp; weekly baskets</button>
          <button type="button" onClick={() => go("support")}><Icon name="support" size={20} />Help &amp; support</button>
        </nav>
      </div>
    </section>
  );
}

export function storeDeliveryDefaults(value: DeliveryPreferences) {
  try {
    localStorage.setItem(defaultsKey, JSON.stringify({ handover: value.handover, if_unavailable: value.if_unavailable }));
  } catch {
    // Defaults are a convenience; checkout still works without storage.
  }
}

/* ---------- Help & support ---------- */

const quickActions: Array<{ category: TicketCategory; title: string; text: string; icon: IconName }> = [
  { category: "missing_item", title: "Missing item", text: "Something you paid for wasn’t in your bag.", icon: "bag" },
  { category: "damaged_item", title: "Damaged or poor quality", text: "Bruised, spoiled or below grade produce.", icon: "factCheck" },
  { category: "refund", title: "Refund or payment", text: "Check a refund or a payment that failed.", icon: "payments" },
  { category: "delivery", title: "Delivery or handover", text: "Late, failed or wrong handover point.", icon: "truck" },
];

function TicketForm({ orders, draft, setDraft, extras }: {
  orders: ResidentOrder[];
  draft: TicketDraft;
  setDraft: (draft: TicketDraft) => void;
  extras: ResidentExtras;
}) {
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<{ busy: boolean; message: string; error: string }>({ busy: false, message: "", error: "" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setState({ busy: true, message: "", error: "" });
    try {
      const ticket = await extras.createTicket({
        category: draft.category, subject: draft.subject.trim(), description: draft.description.trim(),
        ...(draft.order_id && { order_id: draft.order_id }),
      }, key);
      setKey(crypto.randomUUID());
      setDraft({ category: draft.category, subject: "", description: "" });
      setState({ busy: false, message: `Request #${ticket.id} sent. We reply here, usually within a day.`, error: "" });
    } catch (cause) {
      setState({ busy: false, message: "", error: shopError(cause) });
    }
  }

  const change = (next: Partial<TicketDraft>) => {
    setDraft({ ...draft, ...next });
    setState((current) => ({ ...current, message: "" }));
  };

  return (
    <form className="support-form" onSubmit={submit} aria-labelledby="ticket-form-title">
      <h3 id="ticket-form-title">Raise a support request</h3>
      <div className="support-form-pair">
        <label>Topic
          <select value={draft.category} onChange={(event) => change({ category: event.currentTarget.value as TicketCategory })}>
            {(Object.keys(ticketCategoryLabel) as TicketCategory[]).map((value) => <option key={value} value={value}>{ticketCategoryLabel[value]}</option>)}
          </select>
        </label>
        <label>Order (optional)
          <select value={draft.order_id ?? ""} onChange={(event) => change({ order_id: Number(event.currentTarget.value) || undefined })}>
            <option value="">Not about an order</option>
            {orders.map((order) => <option key={order.id} value={order.id}>Order #{order.id} · {formatWindow(order)}</option>)}
          </select>
        </label>
      </div>
      <label>Subject<input value={draft.subject} maxLength={120} required onChange={(event) => change({ subject: event.currentTarget.value })} /></label>
      <label>What happened?
        <textarea value={draft.description} maxLength={1000} rows={4} required placeholder="Tell us what went wrong and what you’d like us to do."
          onChange={(event) => change({ description: event.currentTarget.value })} />
      </label>
      <button type="submit" disabled={state.busy}>{state.busy ? "Sending…" : "Send request"}</button>
      {state.message && <p className="shop-success" role="status">{state.message}</p>}
      {state.error && <p className="shop-feedback" role="alert">{state.error}</p>}
    </form>
  );
}

function TicketList({ tickets }: { tickets: SupportTicket[] }) {
  if (!tickets.length) return <p className="shop-muted">You haven&rsquo;t raised any requests yet.</p>;
  return (
    <ul className="ticket-list" aria-label="My support requests">
      {tickets.map((ticket) => (
        <li key={ticket.id} className="ticket" aria-label={"Request " + ticket.id}>
          <div className="ticket-head">
            <strong>#{ticket.id} · {ticket.subject}</strong>
            <span className={"order-badge order-badge--" + (ticket.status === "resolved" ? "done" : ticket.status === "in_review" ? "live" : "closed")}>
              {ticketStatusLabel[ticket.status]}
            </span>
          </div>
          <p className="shop-muted">{ticketCategoryLabel[ticket.category]}{ticket.order_id && ` · Order #${ticket.order_id}`} · {formatIndiaTime(ticket.created_at)}</p>
          <p>{ticket.description}</p>
          {ticket.response && <p className="ticket-response"><strong>Farm2Apartment support</strong> {ticket.response}</p>}
        </li>
      ))}
    </ul>
  );
}

export function SupportPage({ orders, extras, draft, setDraft }: {
  orders: ResidentOrder[];
  extras: ResidentExtras;
  draft: TicketDraft;
  setDraft: (draft: TicketDraft) => void;
}) {
  return (
    <section className="shop-page" aria-labelledby="support-title">
      <header className="shop-page-head shop-page-head--banner">
        <p className="shop-hero-eyebrow"><Icon name="support" size={18} /> Farm2Apartment care</p>
        <h2 id="support-title" tabIndex={-1}>Help &amp; support</h2>
        <p>Report a problem with an order, follow up on a refund or ask us anything.</p>
      </header>
      {extras.tickets ? (
        <>
          <div className="support-actions" role="group" aria-label="Common problems">
            {quickActions.map((action) => (
              <button key={action.category} type="button" aria-pressed={draft.category === action.category}
                onClick={() => setDraft({ ...draft, category: action.category, subject: draft.subject || action.title })}>
                <PanelIcon name={action.icon} />
                <strong>{action.title}</strong>
                <small>{action.text}</small>
              </button>
            ))}
          </div>
          <div className="support-grid">
            <div className="shop-panel-card"><TicketForm orders={orders} draft={draft} setDraft={setDraft} extras={extras} /></div>
            <aside className="support-side">
              <Panel title="My support requests" id="tickets-title"><TicketList tickets={extras.tickets} /></Panel>
              <ContactCard />
            </aside>
          </div>
        </>
      ) : (
        <>
          <p className="shop-feedback">Online support requests are unavailable right now. Email us and we&rsquo;ll help.</p>
          <ContactCard />
        </>
      )}
    </section>
  );
}

function ContactCard() {
  return (
    <Panel title="Contact us" id="contact-title">
      <p className="shop-muted">For anything urgent about today&rsquo;s delivery, email our support team.</p>
      <a className="shop-contact" href={"mailto:" + supportEmail}><Icon name="chat" size={20} />{supportEmail}</a>
    </Panel>
  );
}
