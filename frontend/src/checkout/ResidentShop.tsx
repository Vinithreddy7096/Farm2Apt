import { useEffect, useRef, useState, type FormEvent } from "react";
import { campaignLabel, canJoinCampaign, formatIndiaTime, type Campaign } from "../campaigns/campaign";
import ResidentCampaigns from "../campaigns/ResidentCampaigns";
import ResidentPayment from "../payments/ResidentPayment";
import {
  CheckoutError, defaultPreferences, formatPaise, formatWindow, shopError, shopRequest,
  type CatalogPack, type Community, type DeliveryWindow, type OrderInput, type OrderQuote,
  type DeliveryPreferences, type Placement, type ResidentOrder, type SavedBasket,
} from "./residentApi";
import { CartItems, PreferenceFields, ShopNavigation, preferenceSummary, type ShopView } from "./CartParts";
import OrdersPage, { OrderCard, OrderTimeline, PickupPass } from "./OrdersPage";
import ShopCatalog, { groupProducts, type CategoryFilter } from "./ShopCatalog";
import {
  AccountPage, CategoriesPage, FavoritesPage, HomeShelves, ShopHero, SupportPage, savedDeliveryDefaults, storeDeliveryDefaults,
} from "./ShopPages";
import useOnline from "./useOnline";
import useResidentExtras, { type TicketDraft } from "./useResidentExtras";
import { EmptyState } from "../intake/presentation";
import { Icon } from "../landing/icons";
import "./shop.css";

interface CartLine {
  pack: CatalogPack;
  quantity: number;
}

const recoveryMarker = "farm2apt-checkout-in-progress";

function hasOrderToCheck() {
  try {
    return sessionStorage.getItem(recoveryMarker) === "1";
  } catch {
    return false;
  }
}

function rememberAttempt(uncertain: boolean) {
  try {
    if (uncertain) sessionStorage.setItem(recoveryMarker, "1");
    else sessionStorage.removeItem(recoveryMarker);
  } catch {
    // The pending request remains available in memory if browser storage is disabled.
  }
}

function untilText(target: number, now: number) {
  const minutes = Math.floor((target - now) / 60000);
  if (minutes < 1) return "Ordering closes now";
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const parts = days ? [days + "d", hours + "h"] : hours ? [hours + "h", (minutes % 60) + "m"] : [minutes + "m"];
  return "Order closes in " + parts.join(" ");
}

/** Counts down to the moment this delivery stops taking orders. */
function OrderCutoff({ at }: { at: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const target = Date.parse(at);
  return (
    <div className="shop-deadline">
      <p className="shop-next-label">Ordering deadline</p>
      {target <= now
        ? <p className="shop-cutoff">Ordering closed for this delivery</p>
        : <p className="shop-cutoff"><span>{untilText(target, now)}</span> <small>Cutoff {formatIndiaTime(at)}</small></p>}
    </div>
  );
}

function OrderTotals({ quote }: { quote: OrderQuote }) {
  return (
    <>
      <div className="shop-window">
        <strong>{quote.apartment_name}</strong>
        <p>Collection window · {formatWindow(quote)}</p>
        {quote.campaign && (
          <>
            <p>Campaign #{quote.campaign.id} · Minimum {quote.campaign.minimum_orders} paid orders · Cutoff {formatIndiaTime(quote.campaign.cutoff_at)}</p>
            <p className="shop-policy">You can cancel this order yourself until the cutoff. After the cutoff, contact support.</p>
          </>
        )}
      </div>
      <ul className="shop-lines">
        {quote.items.map((item) => (
          <li key={item.pack_id}>
            <div>
              <strong>{item.product_name} · {item.name}</strong>
              <p>{item.quantity} × {formatPaise(item.price_paise)}</p>
            </div>
            <strong>{formatPaise(item.line_total_paise)}</strong>
          </li>
        ))}
      </ul>
      <dl className="shop-totals">
        <div><dt>Subtotal</dt><dd>{formatPaise(quote.subtotal_paise)}</dd></div>
        <div><dt>Delivery</dt><dd>{formatPaise(quote.delivery_fee_paise)}</dd></div>
        <div><dt>Total</dt><dd>{formatPaise(quote.total_paise)}</dd></div>
      </dl>
    </>
  );
}

/** A printable bill for one order, built from the order snapshot. */
function OrderInvoice({ order, close }: { order: ResidentOrder; close: () => void }) {
  return (
    <section className="order-invoice" aria-labelledby={"invoice-" + order.id}>
      <div className="order-invoice-head">
        <div>
          <p className="pickup-eyebrow">Order bill</p>
          <h3 id={"invoice-" + order.id}>Farm2Apartment · Order #{order.id}</h3>
          <p className="shop-muted">Placed {formatIndiaTime(order.created_at)} · {order.apartment_name}</p>
        </div>
        <div className="shop-buttons">
          <button type="button" onClick={() => window.print()}><Icon name="download" size={18} /> Print or save as PDF</button>
          <button type="button" className="shop-link" onClick={close}>Close bill</button>
        </div>
      </div>
      <table className="order-invoice-table">
        <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Rate</th><th scope="col">Amount</th></tr></thead>
        <tbody>
          {order.items.map((item) => (
            <tr key={item.pack_id}>
              <td>{item.product_name} · {item.name}</td><td>{item.quantity}</td>
              <td>{formatPaise(item.price_paise)}</td><td>{formatPaise(item.line_total_paise)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><th scope="row" colSpan={3}>Subtotal</th><td>{formatPaise(order.subtotal_paise)}</td></tr>
          <tr><th scope="row" colSpan={3}>Delivery</th><td>{formatPaise(order.delivery_fee_paise)}</td></tr>
          {(order.tracking?.refund_paise ?? 0) > 0 && <tr><th scope="row" colSpan={3}>Refunded</th><td>−{formatPaise(order.tracking!.refund_paise)}</td></tr>}
          <tr className="order-invoice-total"><th scope="row" colSpan={3}>Order total</th><td>{formatPaise(order.total_paise)}</td></tr>
        </tfoot>
      </table>
      <p className="shop-muted">Delivery {formatWindow(order)}. {order.campaign_id ? "Group-buy order; payment shown under Payment and refunds." : "Regular pilot orders are staged without online payment."}</p>
    </section>
  );
}

const cancelledBy = {
  resident: "You cancelled this order.",
  support: "Support cancelled this order.",
  campaign: "This order was cancelled with its campaign.",
};

function OrderCancellation({ order, online, onCancelled }: {
  order: ResidentOrder; online: boolean; onCancelled: (order: ResidentOrder) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { cancellation } = order;
  // Regular checkout orders and older responses carry no cancellation policy.
  if (!cancellation) return null;
  if (cancellation.cancelled_by) return <p>{cancelledBy[cancellation.cancelled_by]}</p>;
  if (!cancellation.self_service_until) return null;
  if (!cancellation.self_service_available) {
    return <p>Self-service cancellation closed at the cutoff, {formatIndiaTime(cancellation.self_service_until)}. Contact support for help.</p>;
  }

  async function cancel() {
    setBusy(true);
    setError("");
    try {
      onCancelled(await shopRequest<ResidentOrder>("orders/" + order.id + "/cancel/", { body: {} }));
    } catch (cause) {
      setError(shopError(cause));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="shop-cancel">
      <p>You can cancel until {formatIndiaTime(cancellation.self_service_until)}. Any payment is refunded.</p>
      {error && <p role="alert">{error}</p>}
      {confirming ? (
        <div className="shop-buttons">
          <button type="button" className="shop-danger" disabled={busy || !online} onClick={() => void cancel()}>
            {busy ? "Cancelling…" : "Confirm cancellation"}
          </button>
          <button type="button" className="shop-outline" disabled={busy} onClick={() => setConfirming(false)}>Keep order</button>
        </div>
      ) : (
        <button type="button" className="shop-outline" disabled={!online} onClick={() => setConfirming(true)}>Cancel order</button>
      )}
    </div>
  );
}

export default function ResidentShop({ heading: Heading = "h1" }: { heading?: "h1" | "h2" }) {
  const online = useOnline();
  const [packs, setPacks] = useState<CatalogPack[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [campaignError, setCampaignError] = useState(false);
  const [history, setHistory] = useState<ResidentOrder[] | null>(null);
  const [catalogReady, setCatalogReady] = useState(false);
  const [apartmentId, setApartmentId] = useState<number | null>(null);
  const [windowId, setWindowId] = useState<number | null>(null);
  const [windows, setWindows] = useState<DeliveryWindow[]>([]);
  const [windowsLoading, setWindowsLoading] = useState(false);
  const [windowError, setWindowError] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [quote, setQuote] = useState<OrderQuote | null>(null);
  const [order, setOrder] = useState<ResidentOrder | null>(null);
  const [pending, setPending] = useState<Placement | null>(null);
  const [recoveryRequired, setRecoveryRequired] = useState(hasOrderToCheck);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loadCount, setLoadCount] = useState(0);
  const [windowRefresh, setWindowRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<ShopView>("shop");
  const [defaults, setDefaults] = useState<DeliveryPreferences>(() => ({ ...defaultPreferences, ...savedDeliveryDefaults() }));
  const [preferences, setPreferences] = useState<DeliveryPreferences>(defaults);
  const [category, setCategory] = useState<CategoryFilter>("all");
  const [openKey, setOpenKey] = useState<string>();
  const [justPlaced, setJustPlaced] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [basketName, setBasketName] = useState("");
  const [basketNotice, setBasketNotice] = useState("");
  const [ticketDraft, setTicketDraft] = useState<TicketDraft>({ category: "missing_item", subject: "", description: "" });
  const inflight = useRef(false);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const reviewing = quote !== null;
  const orderOpen = order !== null;
  const loaded = catalogReady && history !== null;
  const extras = useResidentExtras(online, catalogReady && communities.length > 0);
  const favourites = { ids: extras.favorites, toggle: (id: number) => void extras.toggleFavorite(id) };
  const apartmentCampaigns = campaigns.filter((campaign) => campaign.apartment_id === apartmentId);
  // Cancelled and missed campaigns return the window to regular checkout.
  const windowCampaigns = apartmentCampaigns.filter((campaign) =>
    campaign.window_id === windowId && (campaign.state === "open" || campaign.state === "qualified"));
  const selectedCampaign = windowCampaigns.find(canJoinCampaign);
  const campaignUnavailable = windowCampaigns.length > 0 && !selectedCampaign;

  useEffect(() => {
    if (reviewing || orderOpen) {
      setView("checkout");
      panelHeading.current?.focus();
    }
  }, [reviewing, orderOpen]);

  function go(next: ShopView) {
    // A quote under review keeps checkout in front until it is placed or edited.
    if (reviewing) return;
    if (orderOpen) {
      setOrder(null);
      setMessage("");
      setJustPlaced(false);
      setInvoiceOpen(false);
    }
    setOpenKey(undefined);
    setBasketNotice("");
    setView(next);
    window.scrollTo({ top: 0 });
  }

  /** Opens a product page from anywhere in the shop. */
  function openProduct(pack: CatalogPack) {
    const key = groupProducts(packs).find((group) => group.packs.some((entry) => entry.id === pack.id))?.key;
    go("shop");
    setOpenKey(key);
  }

  function chooseCategory(next: CategoryFilter) {
    go("shop");
    setCategory(next);
    window.requestAnimationFrame(() => document.getElementById("resident-catalog-title")?.scrollIntoView({ block: "start" }));
  }

  /** Adds a saved basket to the cart, limited to what is listed and in stock today. */
  function addBasket(basket: SavedBasket) {
    let missing = 0;
    const next = cart.map((line) => ({ ...line }));
    for (const item of basket.items) {
      const pack = packs.find((entry) => entry.id === item.pack_id);
      const existing = next.find((line) => line.pack.id === item.pack_id);
      const wanted = (existing?.quantity ?? 0) + item.quantity;
      const quantity = Math.min(wanted, pack?.available_packs ?? 0);
      if (!pack || quantity < wanted) missing += 1;
      if (!pack || quantity < 1) continue;
      if (existing) existing.quantity = quantity;
      else next.push({ pack, quantity });
    }
    setCart(next);
    go("cart");
    setMessage(missing ? `${missing} ${missing === 1 ? "item is" : "items are"} unavailable or short this week and ${missing === 1 ? "was" : "were"} left out or reduced.` : "");
    setBasketNotice(`Added “${basket.name}” to your cart.`);
  }

  async function saveCartAsBasket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apartmentId || !cart.length || !basketName.trim()) return;
    setBasketNotice("");
    try {
      const saved = await extras.saveBasket({
        name: basketName.trim(), apartment_id: apartmentId,
        items: cart.map(({ pack, quantity }) => ({ pack_id: pack.id, quantity: Math.min(quantity, 20) })),
      });
      setBasketName("");
      setBasketNotice(`Saved “${saved.name}”. Find it under Favourites.`);
    } catch (error) {
      setBasketNotice(shopError(error));
    }
  }

  function askForHelp(orderId: number) {
    setTicketDraft({ category: "missing_item", subject: "", description: "", order_id: orderId });
    go("support");
  }

  /** Puts a past basket back in the cart, limited to what is in stock today. */
  function reorder(past: ResidentOrder) {
    const lines: CartLine[] = [];
    let missing = 0;
    for (const item of past.items) {
      const pack = packs.find((entry) => entry.id === item.pack_id);
      const quantity = Math.min(item.quantity, pack?.available_packs ?? 0);
      if (pack && quantity > 0) lines.push({ pack, quantity });
      if (!pack || quantity < item.quantity) missing += 1;
    }
    setCart(lines);
    setMessage(missing ? `${missing} ${missing === 1 ? "item is" : "items are"} unavailable or short this week and ${missing === 1 ? "was" : "were"} left out or reduced.` : "");
    setView("cart");
    window.scrollTo({ top: 0 });
  }

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setLoadError("");
    setCampaignError(false);
    void shopRequest<{ campaigns: Campaign[] }>("campaigns/", options).then((result) => {
      if (!controller.signal.aborted) setCampaigns(result.campaigns);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted && !(error instanceof CheckoutError && error.status === 404)) setCampaignError(true);
    });
    const communityRequest = shopRequest<{ communities: Community[] }>("communities/", options);
    const catalogRequest = communityRequest.then(({ communities }) => communities.length
      ? shopRequest<{ packs: CatalogPack[] }>("catalog/", options)
      : { packs: [] });
    void shopRequest<{ orders: ResidentOrder[] }>("orders/", options).then(({ orders }) => {
      if (!controller.signal.aborted) setHistory(orders);
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setLoadError(shopError(error));
    });
    Promise.all([communityRequest, catalogRequest]).then(([nextCommunities, nextCatalog]) => {
      if (controller.signal.aborted) return;
      setCommunities(nextCommunities.communities);
      setPacks(nextCatalog.packs);
      setCatalogReady(true);
      setApartmentId((current) => nextCommunities.communities.some((entry) => entry.id === current)
        ? current : nextCommunities.communities[0]?.id ?? null);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setLoadError(shopError(error));
    });
    return () => controller.abort();
  }, [loadCount, online]);

  useEffect(() => {
    if (!apartmentId || !online) return;
    const controller = new AbortController();
    setWindowsLoading(true);
    setWindowError("");
    shopRequest<{ windows: DeliveryWindow[] }>(
      "communities/" + apartmentId + "/delivery-windows/",
      { signal: controller.signal },
    ).then(({ windows: result }) => {
      if (controller.signal.aborted) return;
      setWindows(result);
      setWindowId((current) => result.some((item) => item.id === current) ? current : null);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setWindows([]);
      setWindowError(shopError(error));
    }).finally(() => {
      if (!controller.signal.aborted) setWindowsLoading(false);
    });
    return () => controller.abort();
  }, [apartmentId, online, windowRefresh]);

  function changeQuantity(pack: CatalogPack, quantity: number) {
    setCart((current) => {
      const others = current.filter((line) => line.pack.id !== pack.id);
      if (quantity < 1) return others;
      const existing = current.find((line) => line.pack.id === pack.id);
      if (existing) return current.map((line) => line === existing ? { pack, quantity } : line);
      return [...current, { pack, quantity }];
    });
    setMessage("");
  }

  function beginRequest() {
    if (!online || inflight.current) return false;
    inflight.current = true;
    setBusy(true);
    setMessage("");
    return true;
  }

  function finishRequest() {
    inflight.current = false;
    setBusy(false);
  }

  function handleConflict(error: CheckoutError) {
    setMessage(error.message);
    if (error.code === "quote_changed" && error.quote) {
      setQuote(error.quote);
    } else if (error.code === "window_unavailable") {
      setWindowId(null);
      setWindows([]);
      setWindowRefresh((current) => current + 1);
      setQuote(null);
    } else if (error.code === "stock_unavailable") {
      setLoadCount((current) => current + 1);
      setQuote(null);
    } else if (error.code.startsWith("campaign_")) {
      setLoadCount((current) => current + 1);
      setQuote(null);
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apartmentId || !windowId || !cart.length || !loaded || loadError || recoveryRequired || campaignUnavailable || !beginRequest()) return;
    setOrder(null);
    try {
      setQuote(await shopRequest<OrderQuote>("checkout/quote/", {
        body: {
          apartment_id: apartmentId, window_id: windowId,
          ...(selectedCampaign && { campaign_id: selectedCampaign.id }),
          items: cart.map(({ pack, quantity }) => ({ pack_id: pack.id, quantity })),
        } satisfies OrderInput,
      }));
    } catch (error) {
      if (error instanceof CheckoutError) handleConflict(error);
      else setMessage(shopError(error));
    } finally {
      finishRequest();
    }
  }

  async function submit() {
    if (!quote || recoveryRequired || !beginRequest()) return;
    const request: Placement = pending ?? {
      apartment_id: quote.apartment_id,
      window_id: quote.window_id,
      ...(quote.campaign_id !== undefined && { campaign_id: quote.campaign_id }),
      items: quote.items.map(({ pack_id, quantity }) => ({ pack_id, quantity })),
      quote_version: quote.quote_version,
      request_key: crypto.randomUUID(),
      ...preferences,
      handover_note: preferences.handover_note.trim(),
    };
    rememberAttempt(true);
    try {
      const confirmed = await shopRequest<ResidentOrder>("checkout/", { body: request });
      rememberAttempt(false);
      setHistory((current) => [confirmed, ...(current ?? []).filter((entry) => entry.id !== confirmed.id)]);
      setPending(null);
      setCart([]);
      setQuote(null);
      setOrder(confirmed);
      setJustPlaced(true);
      setLoadCount((current) => current + 1);
    } catch (error) {
      if (error instanceof CheckoutError && [400, 403, 409].includes(error.status) && (!pending || error.status === 409)) {
        setPending(null);
        if (error.code === "request_key_conflict") {
          setRecoveryRequired(true);
          setQuote(null);
          setLoadCount((current) => current + 1);
        } else {
          rememberAttempt(false);
          handleConflict(error);
        }
      } else {
        setPending(request);
        setMessage("We could not confirm whether your order was placed.");
      }
    } finally {
      finishRequest();
    }
  }

  async function showOrder(id: number) {
    if (pending || !beginRequest()) return;
    try {
      setOrder(await shopRequest<ResidentOrder>("orders/" + id + "/"));
      setQuote(null);
      setJustPlaced(false);
      setInvoiceOpen(false);
    } catch (error) {
      setMessage(shopError(error));
    } finally {
      finishRequest();
    }
  }

  const availableById = new Map(packs.map(({ id, available_packs }) => [id, available_packs]));
  const apartment = communities.find(({ id }) => id === apartmentId);
  const countByPack = new Map(cart.map(({ pack, quantity }) => [pack.id, quantity]));
  const cartHasShortage = cart.some(({ pack, quantity }) => quantity > (availableById.get(pack.id) ?? 0));
  const canEdit = online && !busy && !reviewing && !orderOpen && !recoveryRequired;
  const windowIsCurrent = windows.some((window) => window.id === windowId);
  const sectionTitle = quote ? "Review your order" : order ? "Order #" + order.id : "Your cart";
  const nextWindow = [...windows].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0];
  const nextCampaign = nextWindow && apartmentCampaigns.find((campaign) => campaign.window_id === nextWindow.id && canJoinCampaign(campaign));
  // Campaign orders close at the campaign cutoff; regular orders close when the window starts.
  const cutoff = nextCampaign?.cutoff_at ?? nextWindow?.starts_at;
  const cartControls = {
    quantity: (pack: CatalogPack) => countByPack.get(pack.id) ?? 0,
    change: changeQuantity,
    canEdit,
  };

  const cartCount = cart.reduce((total, { quantity }) => total + quantity, 0);
  const cartSubtotal = cart.reduce((total, { pack, quantity }) => total + pack.price_paise * quantity, 0);
  const chosenWindow = windows.find((item) => item.id === windowId);
  const shopping = view === "shop" && !reviewing && !orderOpen;
  const deliveryCard = (
    <div className="shop-header">
      <div className="shop-header-main">
        <Heading>Resident workspace</Heading>
        {apartment && <p className="shop-deliver-to">Delivering to <strong>{apartment.name}</strong></p>}
        {!nextWindow && apartment && !windowsLoading && <p className="shop-muted">No delivery is scheduled yet. Check back soon.</p>}
      </div>
      {nextWindow && (
        <div className="shop-next">
          <p className="shop-next-label">Next scheduled delivery</p>
          <p className="shop-next-slot">{formatWindow(nextWindow)}</p>
        </div>
      )}
      {nextWindow && cutoff && <OrderCutoff at={cutoff} key={cutoff} />}
    </div>
  );

  return (
    <section className={"shop shop--" + (shopping ? "browse" : view)} aria-label="Resident shop">
      {deliveryCard}
      {recoveryRequired && (
        <section className="shop-feedback" aria-labelledby="checkout-recovery-title">
          <h2 id="checkout-recovery-title">Check your orders first</h2>
          <p>Your previous checkout may have been placed. Check <a href="#resident-history-title">your order history</a> before starting again.</p>
          <button type="button" className="shop-outline" disabled={!online || !history || !!loadError} onClick={() => {
            rememberAttempt(false);
            setRecoveryRequired(false);
          }}>I checked my orders</button>
        </section>
      )}
      {!loaded && !loadError && online && <p role="status">Loading catalog and order history…</p>}
      {loadError && (
        <div className="shop-feedback">
          <p role="alert">{loadError}</p>
          <button type="button" className="shop-outline" disabled={!online} onClick={() => setLoadCount((current) => current + 1)}>Reload shop</button>
        </div>
      )}
      {loaded && !communities.length && (
        <EmptyState title="Join your apartment community to start ordering."
          action={<a href="/join-community">Join your community</a>}>
          Ordering is available through an approved apartment community. Ask your coordinator for an invite code, or send a join request.
        </EmptyState>
      )}
      {loaded && communities.length > 0 && <ShopNavigation view={shopping ? "shop" : orderOpen ? "orders" : view} count={cartCount} go={go} />}
      {loaded && communities.length > 0 && shopping && !openKey && apartment && !windowsLoading && (
        <ShopHero apartment={apartment.name} nextWindow={nextWindow} orders={() => go("orders")}
          browse={() => document.getElementById("resident-catalog-title")?.scrollIntoView({ behavior: "smooth", block: "start" })} />
      )}
      {shopping && !openKey && apartmentCampaigns.length > 0 && (
        <ResidentCampaigns campaigns={apartmentCampaigns} selected={selectedCampaign?.id ?? null} editable={canEdit} choose={(campaign) => {
          setWindowId(campaign.window_id);
          setMessage("");
        }} />
      )}
      {campaignError && communities.length > 0 && shopping && (
        <div className="shop-feedback">
          <p>Group buying campaigns could not be refreshed.</p>
          <button type="button" className="shop-outline" disabled={!online} onClick={() => setLoadCount((value) => value + 1)}>Refresh campaigns</button>
        </div>
      )}

      {loaded && communities.length > 0 && shopping && (
        <section className="shop-catalog" aria-labelledby="resident-catalog-title">
          <h2 id="resident-catalog-title" tabIndex={-1}>This week&rsquo;s fresh produce</h2>
          <ShopCatalog packs={packs} cart={cartControls} category={category} onCategory={setCategory} favourites={favourites}
            openKey={openKey} onOpen={(key) => { setOpenKey(key); if (!key) window.scrollTo({ top: 0 }); }}
            delivery={nextWindow ? "Delivered " + formatWindow(nextWindow) : "Delivered in your next community slot"} />
          {cartCount > 0 && (
            <div className="shop-cart-bar">
              <span>{cartCount} {cartCount === 1 ? "item" : "items"} · {formatPaise(cartSubtotal)}</span>
              <button type="button" onClick={() => go("cart")}>View cart</button>
            </div>
          )}
        </section>
      )}

      {loaded && (communities.length > 0 || !!quote || !!order) && view === "cart" && !reviewing && !orderOpen && (
        <div className="cart-page">
          <div className="cart-main">
            <div className="cart-head">
              <h2 id="resident-cart-title" tabIndex={-1} ref={panelHeading}>Your cart</h2>
              {cart.length > 0 && <button type="button" className="cart-clear" disabled={!canEdit} onClick={() => setCart([])}>Clear cart</button>}
            </div>
            {apartment && (
              <div className="cart-delivery">
                <Icon name="pin" size={22} />
                <div>
                  <p className="shop-next-label">Delivering to</p>
                  <p><strong>{apartment.name}</strong></p>
                  <p className="shop-muted">{nextWindow ? formatWindow(nextWindow) : "No delivery scheduled yet"}</p>
                </div>
                {nextWindow && cutoff && <OrderCutoff at={cutoff} key={"cart-" + cutoff} />}
              </div>
            )}
            {message && <p className="shop-feedback" role="alert">{message}</p>}
            {basketNotice && !message && <p className="shop-success" role="status">{basketNotice}</p>}
            {cart.length === 0 ? (
              <div className="cart-empty">
                <img className="cart-empty-art" src="/landing/join-basket.jpg" alt="" />
                <p><strong>Your basket is empty</strong></p>
                <p className="shop-muted">Add fresh fruits and vegetables{nextWindow ? " before the cutoff for " + formatWindow(nextWindow) : ""}.</p>
                <button type="button" onClick={() => go("shop")}>Browse this week&rsquo;s harvest</button>
                {history?.some((entry) => entry.status !== "cancelled") && (
                  <button type="button" className="shop-outline" disabled={!canEdit}
                    onClick={() => reorder(history.find((entry) => entry.status !== "cancelled")!)}>
                    <Icon name="repeat" size={18} /> Reorder your last basket
                  </button>
                )}
                {extras.baskets?.filter((entry) => entry.active).slice(0, 2).map((basket) => (
                  <button key={basket.id} type="button" className="shop-outline" disabled={!canEdit} onClick={() => addBasket(basket)}>
                    Add &ldquo;{basket.name}&rdquo;
                  </button>
                ))}
              </div>
            ) : (
              <CartItems lines={cart} editable={canEdit} change={changeQuantity} available={(pack) => availableById.get(pack.id) ?? 0} />
            )}
          </div>
          {cart.length > 0 && (
            <aside className="cart-summary" aria-labelledby="cart-bill-title">
              <h3 id="cart-bill-title">Bill summary</h3>
              <dl className="shop-totals">
                <div><dt>Produce subtotal</dt><dd>{formatPaise(cartSubtotal)}</dd></div>
                <div><dt>Delivery</dt><dd>{chosenWindow ? formatPaise(chosenWindow.delivery_fee_paise) : "Set by your delivery slot"}</dd></div>
                <div><dt>Estimated total</dt><dd>{formatPaise(cartSubtotal + (chosenWindow?.delivery_fee_paise ?? 0))}</dd></div>
              </dl>
              <button type="button" className="cart-proceed" disabled={cartHasShortage || recoveryRequired} onClick={() => setView("checkout")}>
                Proceed to checkout
              </button>
              <button type="button" className="shop-link" onClick={() => go("shop")}>← Continue shopping</button>
              {extras.baskets && apartmentId && (
                <form className="cart-save-basket" onSubmit={(event) => void saveCartAsBasket(event)}>
                  <label>Save as weekly basket
                    <input value={basketName} maxLength={80} required placeholder="e.g., Saturday essentials"
                      onChange={(event) => setBasketName(event.currentTarget.value)} />
                  </label>
                  <button type="submit" className="shop-outline" disabled={!online}>Save basket</button>
                </form>
              )}
            </aside>
          )}
        </div>
      )}

      {loaded && (communities.length > 0 || !!quote || !!order) && view === "checkout" && (
        <div className="cart-page checkout-page">
          {!reviewing && !orderOpen && (
            <button type="button" className="shop-link checkout-back" onClick={() => setView("cart")}>← Back to cart</button>
          )}
          <section className="shop-panel" aria-labelledby="resident-cart-title" aria-busy={busy}>
            <h2 id="resident-cart-title" tabIndex={-1} ref={panelHeading}>{quote || order ? sectionTitle : "Checkout"}</h2>
            {message && <p className="shop-feedback" role="alert">{message}</p>}
            {quote && (
              <>
                <OrderTotals quote={quote} />
                <ul className="checkout-preferences" aria-label="Delivery preferences">
                  {preferenceSummary(pending ? { ...defaultPreferences, ...pending } as DeliveryPreferences : preferences).map((line) => <li key={line}>{line}</li>)}
                </ul>
                <p className="shop-muted">{pending ? "Reconnect and retry this same order to check the result." :
                  quote.campaign_id ? "Complete payment from the order before the campaign cutoff." : "This stages your order. No payment is due now."}</p>
                <div className="shop-buttons">
                  <button type="button" disabled={!online || busy} onClick={() => void submit()}>
                    {busy ? "Submitting…" : pending ? "Retry same order" : quote.campaign_id ? "Place campaign order" : "Place staged order"}
                  </button>
                  {!pending && (
                    <button type="button" className="shop-outline" disabled={busy} onClick={() => { setQuote(null); setMessage(""); }}>
                      Edit cart
                    </button>
                  )}
                </div>
              </>
            )}
            {order && (
              <>
                {justPlaced && order.status === "staged" && (
                  <div className="order-confirmed">
                    <span className="order-confirmed-icon" aria-hidden="true"><Icon name="checkCircle" size={36} /></span>
                    <div>
                      <p className="order-confirmed-title">Order placed. Thank you!</p>
                      <p className="shop-muted">We&rsquo;ve reserved your produce for {formatWindow(order)}.
                        {order.campaign_id ? " Complete payment below before the campaign cutoff." : " Track it here or from My orders."}</p>
                    </div>
                  </div>
                )}
                <p className="shop-order-status" role="status">{order.status === "staged" ? "Order staged" : "Order cancelled"}</p>
                <div className="order-detail">
                  <div className="order-detail-main">
                    {order.tracking && order.status === "staged" && (
                      <section className="order-detail-card" aria-labelledby={"tracking-" + order.id}>
                        <h3 id={"tracking-" + order.id}>Live order tracking</h3>
                        <OrderTimeline tracking={order.tracking} />
                      </section>
                    )}
                    <section className="order-detail-card" aria-labelledby={"items-" + order.id}>
                      <h3 id={"items-" + order.id}>Order summary</h3>
                      <OrderTotals quote={order} />
                    </section>
                    {order.campaign_state && <p>Campaign status · {campaignLabel[order.campaign_state]}</p>}
                    <OrderCancellation order={order} online={online} key={"cancel-" + order.id + order.status} onCancelled={(next) => {
                      setOrder(next);
                      setHistory((current) => current?.map((entry) => entry.id === next.id ? next : entry) ?? current);
                    }} />
                    {order.campaign_id ? (
                      <ResidentPayment order={order} key={order.id} refreshOrder={() => void showOrder(order.id)} />
                    ) : <p className="shop-muted">No payment collected.</p>}
                  </div>
                  <aside className="order-detail-side">
                    <section className="order-detail-card" aria-labelledby={"handover-" + order.id}>
                      <h3 id={"handover-" + order.id}>Delivery</h3>
                      <p><strong>{order.apartment_name}</strong></p>
                      <p className="shop-muted">{formatWindow(order)}</p>
                      {order.preferences && (
                        <ul className="checkout-preferences" aria-label="Delivery preferences">
                          {preferenceSummary(order.preferences).map((line) => <li key={line}>{line}</li>)}
                        </ul>
                      )}
                    </section>
                    <PickupPass order={order} onOrderUpdate={setOrder} />
                    <div className="order-detail-actions">
                      {extras.tickets && (
                        <button type="button" className="shop-outline" onClick={() => askForHelp(order.id)}>
                          <Icon name="support" size={18} /> Get help with this order
                        </button>
                      )}
                      <button type="button" className="shop-outline" aria-expanded={invoiceOpen} onClick={() => setInvoiceOpen((value) => !value)}>
                        <Icon name="receipt" size={18} /> {invoiceOpen ? "Hide bill" : "View bill"}
                      </button>
                      <button type="button" className="shop-outline" onClick={() => { setOrder(null); setMessage(""); setJustPlaced(false); setInvoiceOpen(false); setView("shop"); }}>Back to shop</button>
                    </div>
                  </aside>
                </div>
                {invoiceOpen && <OrderInvoice order={order} close={() => setInvoiceOpen(false)} />}
              </>
            )}
            {!quote && !order && (
              <form onSubmit={review} className="checkout-form">
                <fieldset className="checkout-step" disabled={!canEdit}>
                  <legend><span className="checkout-step-number">1</span>Delivery location &amp; slot</legend>
                  <label>
                    Apartment
                    <select value={apartmentId ?? ""} onChange={(event) => {
                      const id = Number(event.currentTarget.value);
                      if (id === apartmentId) return;
                      setApartmentId(id);
                      setWindowId(null);
                      setWindows([]);
                      setMessage("");
                    }}>
                      {communities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <label>
                    Delivery window
                    <select value={windowId ?? ""} disabled={windowsLoading || !windows.length} onChange={(event) => {
                      const id = Number(event.currentTarget.value) || null;
                      setWindowId(id);
                      setMessage("");
                    }}>
                      <option value="">Choose a window</option>
                      {windows.map((item) => <option key={item.id} value={item.id}>{formatWindow(item)} · {formatPaise(item.delivery_fee_paise)}</option>)}
                    </select>
                  </label>
                  {windowsLoading && <p role="status">Checking delivery windows…</p>}
                  {windowError && (
                    <div className="shop-feedback">
                      <p role="alert">{windowError}</p>
                      <button type="button" className="shop-outline" disabled={!online} onClick={() => setWindowRefresh((current) => current + 1)}>Retry windows</button>
                    </div>
                  )}
                  {online && !windowsLoading && !windowError && !windows.length && <p>No delivery windows are available.</p>}
                  {windowCampaigns.length > 0 && (
                    <ResidentCampaigns campaigns={windowCampaigns} selected={selectedCampaign?.id ?? null} editable={canEdit} choose={(campaign) => {
                      setWindowId(campaign.window_id);
                      setMessage("");
                    }} />
                  )}
                  {selectedCampaign && <p>Campaign #{selectedCampaign.id} applies to this delivery window.</p>}
                  {campaignUnavailable && <p>Campaign checkout for this window is closed or full. Choose another delivery window.</p>}
                </fieldset>
                <fieldset className="checkout-step" disabled={!canEdit}>
                  <legend><span className="checkout-step-number">2</span>Delivery &amp; substitution preferences</legend>
                  <PreferenceFields value={preferences} disabled={!canEdit} change={setPreferences} />
                </fieldset>
                <section className="checkout-step checkout-payment" aria-labelledby="checkout-payment-title">
                  <h3 id="checkout-payment-title"><span className="checkout-step-number">3</span>Payment</h3>
                  {selectedCampaign ? (
                    <div className="checkout-pay-option is-selected">
                      <Icon name="payments" size={22} />
                      <span><strong>UPI · after you place the order</strong>
                        Pay from the order page before the campaign cutoff. If the campaign misses its minimum, you&rsquo;re refunded automatically.</span>
                    </div>
                  ) : (
                    <div className="checkout-pay-option is-selected">
                      <Icon name="checkCircle" size={22} />
                      <span><strong>No payment due now</strong>
                        Regular pilot orders are staged with your community. Nothing is charged online for this delivery.</span>
                    </div>
                  )}
                </section>
                <div className="checkout-summary">
                  <h3>Order summary</h3>
                  {cart.length === 0 && <p>Your cart is empty. Add packs to start your order.</p>}
                  <ul className="shop-lines">
                    {cart.map(({ pack, quantity }) => (
                      <li key={pack.id}>
                        <div><strong>{pack.product_name}</strong><p>{pack.name} × {quantity}</p></div>
                        <strong>{formatPaise(pack.price_paise * quantity)}</strong>
                      </li>
                    ))}
                  </ul>
                  <dl className="shop-totals">
                    <div><dt>Subtotal</dt><dd>{formatPaise(cartSubtotal)}</dd></div>
                    <div><dt>Delivery</dt><dd>{chosenWindow ? formatPaise(chosenWindow.delivery_fee_paise) : "Choose a slot"}</dd></div>
                    <div><dt>Total</dt><dd>{formatPaise(cartSubtotal + (chosenWindow?.delivery_fee_paise ?? 0))}</dd></div>
                  </dl>
                  <button type="submit" disabled={!canEdit || !cart.length || cartHasShortage || !windowIsCurrent || !!loadError || windowsLoading || campaignUnavailable}>
                    {busy ? "Preparing quote…" : "Review order"}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      )}

      {loaded && communities.length > 0 && shopping && !openKey && history && (
        <HomeShelves history={history} packs={packs} cart={cartControls} favourites={extras.favorites} baskets={extras.baskets}
          open={openProduct} addBasket={addBasket} go={go} />
      )}
      {history && shopping && !openKey && (
        <section className="shop-history" aria-labelledby="resident-history-title">
          <div className="cart-head">
            <h2 id="resident-history-title" tabIndex={-1}>Your orders</h2>
            {history.length > 3 && <button type="button" className="shop-link" onClick={() => go("orders")}>See all {history.length} orders</button>}
          </div>
          {history.length === 0 && <p>No orders yet.</p>}
          <ul className="order-list">
            {history.slice(0, 3).map((entry) => (
              <OrderCard key={entry.id} order={entry} busy={!online || busy || !!pending} open={(id) => void showOrder(id)} reorder={reorder} />
            ))}
          </ul>
        </section>
      )}
      {history && view === "orders" && !reviewing && !orderOpen && (
        <OrdersPage orders={history} busy={!online || busy || !!pending} open={(id) => void showOrder(id)} reorder={reorder}
          tickets={extras.tickets} help={() => go("support")} />
      )}
      {loaded && communities.length > 0 && view === "categories" && !reviewing && !orderOpen && (
        <CategoriesPage packs={packs} choose={chooseCategory} extras={extras} />
      )}
      {loaded && communities.length > 0 && view === "favorites" && !reviewing && !orderOpen && history && (
        <FavoritesPage packs={packs} history={history} cart={cartControls} extras={extras} go={go}
          open={(group) => openProduct(group.lead)} addBasket={addBasket} />
      )}
      {loaded && view === "account" && !reviewing && !orderOpen && (
        <AccountPage account={extras.account} communities={communities} ordersCount={history?.length ?? 0} go={go}
          favouritesCount={extras.favorites?.size} basketsCount={extras.baskets?.length}
          defaults={defaults} saveDefaults={(value) => {
            setDefaults(value);
            storeDeliveryDefaults(value);
            setPreferences((current) => ({ ...current, handover: value.handover, if_unavailable: value.if_unavailable }));
          }} />
      )}
      {loaded && view === "support" && !reviewing && !orderOpen && (
        <SupportPage orders={history ?? []} extras={extras} draft={ticketDraft} setDraft={setTicketDraft} />
      )}
    </section>
  );
}
