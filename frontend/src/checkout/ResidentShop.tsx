import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  CheckoutError, formatPaise, formatWindow, shopError, shopRequest,
  type CatalogPack, type Community, type DeliveryWindow, type OrderInput, type OrderQuote,
  type Placement, type ResidentOrder,
} from "./residentApi";
import useOnline from "./useOnline";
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

function OrderTotals({ quote }: { quote: OrderQuote }) {
  return (
    <>
      <div className="shop-window">
        <strong>{quote.apartment_name}</strong>
        <p>Collection window · {formatWindow(quote)}</p>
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

export default function ResidentShop({ heading: Heading = "h1" }: { heading?: "h1" | "h2" }) {
  const online = useOnline();
  const [packs, setPacks] = useState<CatalogPack[]>([]);
  const [search, setSearch] = useState("");
  const [communities, setCommunities] = useState<Community[]>([]);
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
  const inflight = useRef(false);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const reviewing = quote !== null;
  const orderOpen = order !== null;
  const loaded = catalogReady && history !== null;

  useEffect(() => {
    if (reviewing || orderOpen) panelHeading.current?.focus();
  }, [reviewing, orderOpen]);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setLoadError("");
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
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!apartmentId || !windowId || !cart.length || !loaded || loadError || recoveryRequired || !beginRequest()) return;
    setOrder(null);
    try {
      setQuote(await shopRequest<OrderQuote>("checkout/quote/", {
        body: { apartment_id: apartmentId, window_id: windowId, items: cart.map(({ pack, quantity }) => ({ pack_id: pack.id, quantity })) } satisfies OrderInput,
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
      items: quote.items.map(({ pack_id, quantity }) => ({ pack_id, quantity })),
      quote_version: quote.quote_version,
      request_key: crypto.randomUUID(),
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
    } catch (error) {
      setMessage(shopError(error));
    } finally {
      finishRequest();
    }
  }

  const availableById = new Map(packs.map(({ id, available_packs }) => [id, available_packs]));
  const searchTerm = search.trim().toLocaleLowerCase();
  const visiblePacks = packs.filter((pack) => [pack.product_name, pack.name, pack.description]
    .some((text) => text.toLocaleLowerCase().includes(searchTerm)));
  const apartment = communities.find(({ id }) => id === apartmentId);
  const countByPack = new Map(cart.map(({ pack, quantity }) => [pack.id, quantity]));
  const cartHasShortage = cart.some(({ pack, quantity }) => quantity > (availableById.get(pack.id) ?? 0));
  const canEdit = online && !busy && !reviewing && !orderOpen && !recoveryRequired;
  const windowIsCurrent = windows.some((window) => window.id === windowId);
  const sectionTitle = quote ? "Review your order" : order ? "Order #" + order.id : "Your cart";

  return (
    <section className="shop" aria-label="Resident shop">
      <div className="shop-header">
        <div>
          <Heading>Resident workspace</Heading>
          {apartment && <p>{apartment.name}</p>}
        </div>
        <img src="/landing/produce.jpg" alt="" />
      </div>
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
      {loaded && !communities.length && <p>Ordering is available through an approved apartment community.</p>}
      {loaded && communities.length > 0 && !reviewing && !orderOpen && (
        <nav className="shop-navigation" aria-label="Shop sections">
          <a href="#resident-catalog-title">Catalog</a>
          <a href="#resident-cart-title">Cart ({cart.reduce((total, { quantity }) => total + quantity, 0)})</a>
          <a href="#resident-history-title">Orders</a>
        </nav>
      )}
      {loaded && (communities.length > 0 || !!quote || !!order) && (
        <div className={reviewing || orderOpen ? "shop-layout shop-layout--focused" : "shop-layout"}>
          <section className="shop-catalog" aria-labelledby="resident-catalog-title">
            <h2 id="resident-catalog-title" tabIndex={-1}>Seasonal produce</h2>
            {packs.length === 0 && <p>No packs are listed right now.</p>}
            {packs.length > 0 && (
              <label className="shop-search">
                <span className="sr-only">Search produce</span>
                <input type="search" value={search} placeholder="Search produce" onChange={(event) => setSearch(event.currentTarget.value)} />
              </label>
            )}
            {packs.length > 0 && visiblePacks.length === 0 && <p role="status">No packs match your search.</p>}
            <ul className="shop-packs">
              {visiblePacks.map((pack) => (
                <li key={pack.id} className={pack.available_packs ? "shop-pack" : "shop-pack shop-pack--sold-out"}>
                  <div>
                    <h3>{pack.product_name}</h3>
                    <p>{pack.name}</p>
                    {pack.description && <p className="shop-muted">{pack.description}</p>}
                  </div>
                  <div className="shop-pack-actions">
                    <div>
                      <strong>{formatPaise(pack.price_paise)}</strong>
                      <p className={pack.available_packs ? "shop-muted" : "shop-sold-out"}>{pack.available_packs ? pack.available_packs + " available" : "Sold out"}</p>
                    </div>
                    {pack.available_packs > 0 && (
                      <button
                        type="button"
                        aria-label={"Add " + pack.name + " of " + pack.product_name}
                        disabled={!canEdit || (countByPack.get(pack.id) ?? 0) >= pack.available_packs}
                        onClick={() => changeQuantity(pack, (countByPack.get(pack.id) ?? 0) + 1)}
                      >Add</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </section>
          <section className="shop-panel" aria-labelledby="resident-cart-title" aria-busy={busy}>
            <h2 id="resident-cart-title" tabIndex={-1} ref={panelHeading}>{sectionTitle}</h2>
            {message && <p className="shop-feedback" role="alert">{message}</p>}
            {quote && (
              <>
                <OrderTotals quote={quote} />
                <p className="shop-muted">{pending ? "Reconnect and retry this same order to check the result." : "This stages your order. No payment is due now."}</p>
                <div className="shop-buttons">
                  <button type="button" disabled={!online || busy} onClick={() => void submit()}>
                    {busy ? "Submitting…" : pending ? "Retry same order" : "Place staged order"}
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
                <p className="shop-order-status" role="status">{order.status === "staged" ? "Order staged" : "Order cancelled"}</p>
                <OrderTotals quote={order} />
                <p>No payment collected.</p>
                <div className="shop-buttons">
                  <button type="button" className="shop-outline" onClick={() => { setOrder(null); setMessage(""); }}>Back to shop</button>
                </div>
              </>
            )}
            {!quote && !order && (
              <form onSubmit={review}>
                {cart.length === 0 && <p>Add packs to start your order.</p>}
                <ul className="shop-lines shop-cart">
                  {cart.map(({ pack, quantity }) => {
                    const maximum = availableById.get(pack.id) ?? 0;
                    return (
                      <li key={pack.id}>
                        <div><strong>{pack.product_name}</strong><p>{pack.name}{quantity > maximum && " · update quantity"}</p></div>
                        <div className="shop-quantity">
                          <button type="button" className="shop-outline" aria-label={"Remove one " + pack.name + " of " + pack.product_name} disabled={!canEdit} onClick={() => changeQuantity(pack, quantity - 1)}>−</button>
                          <span aria-label={"Quantity " + quantity}>{quantity}</span>
                          <button type="button" className="shop-outline" aria-label={"Add one " + pack.name + " of " + pack.product_name} disabled={!canEdit || quantity >= maximum} onClick={() => changeQuantity(pack, quantity + 1)}>+</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                <label>
                  Apartment
                  <select value={apartmentId ?? ""} disabled={!canEdit} onChange={(event) => {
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
                  <select value={windowId ?? ""} disabled={!canEdit || windowsLoading || !windows.length} onChange={(event) => {
                    setWindowId(Number(event.currentTarget.value) || null);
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
                <button type="submit" disabled={!canEdit || !cart.length || cartHasShortage || !windowIsCurrent || !!loadError || windowsLoading}>
                  {busy ? "Preparing quote…" : "Review order"}
                </button>
              </form>
            )}
          </section>
        </div>
      )}
      {history && (
        <section className="shop-history" aria-labelledby="resident-history-title">
          <h2 id="resident-history-title" tabIndex={-1}>Your orders</h2>
          {history.length === 0 && <p>No orders yet.</p>}
          <ul className="shop-lines">
            {history.map((entry) => (
              <li key={entry.id}>
                <div>
                  <strong>Order #{entry.id}</strong>
                  <p>{entry.status === "staged" ? "Staged" : "Cancelled"} · {formatPaise(entry.total_paise)}</p>
                </div>
                <button type="button" className="shop-outline" disabled={!online || busy || !!pending} aria-label={"View order " + entry.id} onClick={() => void showOrder(entry.id)}>View</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
